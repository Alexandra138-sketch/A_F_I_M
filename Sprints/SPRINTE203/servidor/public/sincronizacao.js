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

async function enviarPendente(pendente, cidadao) {

    const { url, corpo } = await construirPedido(pendente);

    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Cidadao': cidadao,
            'Idempotency-Key': pendente.chave
        },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(TEMPO_LIMITE_PEDIDO)
    });
}

// Pendentes que ainda vão ser enviadas (as que têm erro ficam na fila, mas não se reenviam)
async function contarPorEnviar(cidadao) {

    const pendentes = await lerPendentesDe(cidadao);

    return pendentes.filter(p => !p.erro).length;
}

// Uma sincronização completa: push (enviar a fila) e, com a fila vazia, pull (receber alterações).
// Devolve { tipo: 'sincronizado', criadas, reforcadas, recusadas, recebidas, porEnviar }.
// Lança um erro em falhas de rede e 5xx (nada é apagado), para quem chamou decidir repetir.
async function executarSincronizacao() {

    console.log('[sync]', new Date().toISOString(), 'início');

    const cidadao = await obterCidadao();

    const resumo = {
        tipo: 'sincronizado',
        criadas: 0,
        reforcadas: 0,
        recusadas: 0,
        recebidas: 0,
        porEnviar: 0
    };

    // ---------- PUSH: uma pendente de cada vez, por ordem de idLocal ----------
    const pendentes = (await lerPendentesDe(cidadao)).filter(p => !p.erro);

    for (const pendente of pendentes) {

        // Antes do envio: se a resposta se perder, a tentativa fica contada
        await registarTentativa(pendente.idLocal);

        // Uma falha de rede lança aqui: paramos, sem apagar nada
        const resposta = await enviarPendente(pendente, cidadao);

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

        // 401: sem identificação válida. Parar sem erro; ficam todas na fila
        if (resposta.status === 401) {
            resumo.porEnviar = await contarPorEnviar(cidadao);
            return resumo;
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

    resumo.porEnviar = await contarPorEnviar(cidadao);

    // Com pendentes por enviar, o pull ficava à frente do push: fica para a próxima
    if (resumo.porEnviar > 0) {
        return resumo;
    }

    // ---------- PULL: alterações desde o cursor ----------
    const cursor = (await lerMeta('cursor:' + cidadao)) || 0;

    const resposta = await fetch('/v1/ocorrencias/alteracoes?desde=' + cursor, {
        headers: { 'X-Cidadao': cidadao },
        signal: AbortSignal.timeout(TEMPO_LIMITE_PEDIDO)
    });

    if (resposta.status === 401) {
        return resumo;
    }

    if (!resposta.ok) {
        throw new Error('O servidor respondeu ' + resposta.status);
    }

    const dados = await resposta.json();

    // O contrato desta API chama "ocorrencias" à lista; aceita-se também "alteracoes"
    const lista = dados.alteracoes || dados.ocorrencias || [];

    resumo.recebidas = await aplicarAlteracoes(cidadao, lista, dados.cursor);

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