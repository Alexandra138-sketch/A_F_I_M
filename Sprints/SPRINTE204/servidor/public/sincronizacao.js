// sincronizacao.js — corre no service worker (importScripts). Depende de bd.js.
// Só o service worker envia pedidos POST; a página limita-se a gravar pendentes e a pedir a sincronização.

const TEMPO_LIMITE_PEDIDO = 20000;   // ms: um pedido que não responde conta como falha de rede

// Blob -> "data:image/jpeg;base64,..." (sem FileReader, que não existe em todos os contextos)
async function blobParaDataUrl(blob) {

    const bytes = new Uint8Array(await blob.arrayBuffer());

    let texto = '';

    for (let i = 0; i < bytes.length; i += 0x8000) {
        texto += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }

    return 'data:image/jpeg;base64,' + btoa(texto);
}

// Constrói o pedido a partir da pendente. O corpo é sempre igual para a mesma pendente,
// por isso uma repetição com a mesma Idempotency-Key é reconhecida pelo servidor.
async function construirPedido(pendente) {

    if (pendente.tipo === 'reforco') {
        return {
            url: '/v1/ocorrencias/' + encodeURIComponent(pendente.ocorrenciaId) + '/reforcos',
            corpo: {}
        };
    }

    const corpo = {
        categoria: pendente.categoria,
        descricao: pendente.descricao,
        localizacao: pendente.localizacao
    };

    if (pendente.recusadas && pendente.recusadas.length > 0) {
        corpo.recusadas = pendente.recusadas;
    }

    if (pendente.fotografia) {
        corpo.fotografia = await blobParaDataUrl(pendente.fotografia);
    }

    return { url: '/v1/ocorrencias', corpo };
}

// Como cada pedido diz quem é o cidadão. Cada pendente guarda a identidade com que foi criada:
//   - anónima (UUID do dispositivo): X-Cidadao e credentials 'omit'. Sem 'omit', o browser juntava
//     o cookie de sessão (se existir) e o servidor passava a ver a conta, atribuindo a pendente
//     a quem não a criou.
//   - de conta ("github:<id>"): credentials 'same-origin' (o cookie, que o service worker não lê,
//     vai pelo browser) e sem X-Cidadao. Se a sessão acabou, o servidor responde 401 em vez de
//     a tratar como anónima.
function parametrosDeIdentidade(identidade) {

    return ehConta(identidade)
        ? { credentials: 'same-origin', cabecalhos: {} }
        : { credentials: 'omit', cabecalhos: { 'X-Cidadao': identidade } };
}

async function enviarPendente(pendente, identidade) {

    const { url, corpo } = await construirPedido(pendente);
    const { credentials, cabecalhos } = parametrosDeIdentidade(identidade);

    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': pendente.chave,
            ...cabecalhos
        },
        credentials,
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(TEMPO_LIMITE_PEDIDO)
    });
}

// Pendentes de uma identidade que ainda vão ser enviadas (as com erro ficam na fila, mas não se reenviam)
async function contarPorEnviar(identidade) {

    const pendentes = await lerPendentesDe(identidade);

    return pendentes.filter(p => !p.erro).length;
}

// O mesmo, para todas as identidades do dispositivo
async function contarPorEnviarTotal() {

    const pendentes = await lerTodasPendentes();

    return pendentes.filter(p => !p.erro).length;
}

// Push e pull de UMA identidade. Devolve:
//   'ok'              terminou (ou ficou com pendentes por enviar, sem pull)
//   'sessao-expirada' 401 numa identidade de conta: parar, sem erro e sem apagar nada
//   'parar'           401 numa identidade anónima (não devia acontecer): parar sem erro
// Lança um erro em falhas de rede e 5xx (nada é apagado), para quem chamou decidir repetir.
async function sincronizarIdentidade(identidade, resumo) {

    const { credentials, cabecalhos } = parametrosDeIdentidade(identidade);
    const semSessao = ehConta(identidade) ? 'sessao-expirada' : 'parar';

    // ---------- PUSH: uma pendente de cada vez, por ordem de idLocal ----------
    const pendentes = (await lerPendentesDe(identidade)).filter(p => !p.erro);

    for (const pendente of pendentes) {

        // Antes do envio: se a resposta se perder, a tentativa fica contada
        await registarTentativa(pendente.idLocal);

        // Uma falha de rede lança aqui: paramos, sem apagar nada
        const resposta = await enviarPendente(pendente, identidade);

        // 201 (criada ou reforçada) e 200 (já comunicada, ou repetição reconhecida)
        if (resposta.status === 200 || resposta.status === 201) {

            const dados = await resposta.json();

            await confirmarPendente(pendente.idLocal, dados.resultado, dados.ocorrencia);

            if (dados.resultado === 'criada') {
                resumo.criadas++;
            } else if (dados.resultado === 'reforcada') {
                resumo.reforcadas++;
            }

            continue;
        }

        // 401: sem identificação válida (sessão terminada ou expirada). Parar sem erro; ficam todas na fila
        if (resposta.status === 401) {
            return semSessao;
        }

        // 5xx, 408 e 429 são temporários: parar com erro, sem apagar nada
        if (resposta.status >= 500 || resposta.status === 408 || resposta.status === 429) {
            throw new Error('O servidor respondeu ' + resposta.status);
        }

        // 400, 404, 409, 410... o servidor recusou este pedido e repeti-lo não adianta.
        // Marca-se o erro e continua-se para a pendente seguinte.
        const corpoErro = await resposta.json().catch(() => ({}));

        await marcarErro(
            pendente.idLocal,
            resposta.status + ': ' + (corpoErro.erro || 'Pedido recusado pelo servidor')
        );

        resumo.recusadas++;
    }

    // Com pendentes por enviar, o pull ficava à frente do push: fica para a próxima
    if (await contarPorEnviar(identidade) > 0) {
        return 'ok';
    }

    // ---------- PULL: alterações desde o cursor desta identidade ----------
    const cursor = (await lerMeta('cursor:' + identidade)) || 0;

    const resposta = await fetch('/v1/ocorrencias/alteracoes?desde=' + cursor, {
        headers: cabecalhos,
        credentials,
        signal: AbortSignal.timeout(TEMPO_LIMITE_PEDIDO)
    });

    if (resposta.status === 401) {
        return semSessao;
    }

    if (!resposta.ok) {
        throw new Error('O servidor respondeu ' + resposta.status);
    }

    const dados = await resposta.json();

    // O contrato desta API chama "ocorrencias" à lista; aceita-se também "alteracoes"
    const lista = dados.alteracoes || dados.ocorrencias || [];

    resumo.recebidas += await aplicarAlteracoes(identidade, lista, dados.cursor);

    return 'ok';
}

// Uma sincronização completa. Primeiro a identidade anónima, depois a conta (se há sessão válida).
// Devolve { tipo: 'sincronizado', criadas, reforcadas, recusadas, recebidas, porEnviar }
// ou, se a sessão terminou com pendentes de conta na fila, o mesmo com tipo: 'sessao-expirada'.
async function executarSincronizacao() {

    console.log('[sync]', new Date().toISOString(), 'início');

    const anonima = await obterCidadao();
    const sessao = await lerMeta('sessao');

    const resumo = {
        tipo: 'sincronizado',
        criadas: 0,
        reforcadas: 0,
        recusadas: 0,
        recebidas: 0,
        porEnviar: 0
    };

    const identidades = [anonima];

    if (sessaoValida(sessao)) {
        identidades.push(sessao.cidadao);
    }

    let expirada = false;

    for (const identidade of identidades) {

        const resultado = await sincronizarIdentidade(identidade, resumo);

        if (resultado === 'sessao-expirada') {
            expirada = true;
            break;
        }

        if (resultado === 'parar') {
            break;
        }
    }

    // Pendentes de uma conta sem sessão válida (a sessão expirou, a pessoa saiu, ou entrou com
    // outra conta): não se enviam como anónimas nem se apagam. Esperam que a conta volte a entrar.
    if (!expirada) {

        const todas = await lerTodasPendentes();

        expirada = todas.some(p => ehConta(p.cidadao) && !p.erro && !identidades.includes(p.cidadao));
    }

    if (expirada) {

        resumo.tipo = 'sessao-expirada';

        // Lembra-se de que a sessão acabou, para a página mostrar «Entrar de novo»
        if (sessao && sessao.autenticado) {
            await guardarMeta('sessao', { ...sessao, autenticado: false, expirada: true });
        }
    }

    resumo.porEnviar = await contarPorEnviarTotal();

    console.log('[sync]', new Date().toISOString(), 'fim', JSON.stringify(resumo));

    return resumo;
}

// ---------------------------------------------------------------
// Nunca duas sincronizações ao mesmo tempo
// ---------------------------------------------------------------

let aSincronizar = null;
let pedidoDuranteSync = false;

// Se alguém pedir uma sincronização enquanto outra corre, devolve-se a que está a correr
// e marca-se para repetir no fim: uma pendente gravada entretanto não fica à espera do próximo gatilho.
function sincronizar() {

    if (aSincronizar) {
        pedidoDuranteSync = true;
        return aSincronizar;
    }

    aSincronizar = (async () => {

        try {
            let resumo;

            do {
                pedidoDuranteSync = false;
                resumo = await executarSincronizacao();
            } while (pedidoDuranteSync);

            return resumo;

        } finally {
            aSincronizar = null;
        }
    })();

    return aSincronizar;
}