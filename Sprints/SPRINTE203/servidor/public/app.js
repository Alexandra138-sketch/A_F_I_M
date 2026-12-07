// app.js — página: service worker, sincronização e vista «As minhas comunicações».
// Usa funções de bd.js e de formulario.js (carregados antes).

// Tempo de espera, em milissegundos, depois de `falhas` falhas seguidas (1, 2, 3…)
function tempoDeEspera(falhas) {
    const segundos = [1, 2, 4, 8, 16, 32, 60];
    const base = segundos[Math.min(falhas, segundos.length) - 1];
    const variacao = 0.7 + Math.random() * 0.6;   // entre 70 % e 130 % do valor base
    return Math.round(base * variacao * 1000);
}

// Chrome e Edge têm Background Sync; Firefox e Safari não (plano B)
const temBackgroundSync = 'serviceWorker' in navigator && 'SyncManager' in window;

let falhasSeguidas = 0;
let temporizadorRepeticao = null;
let numeroDoRender = 0;

// ---------------------------------------------------------------
// Service worker
// ---------------------------------------------------------------

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
            .then((reg) => console.log('Service worker registado, âmbito:', reg.scope))
            .catch((err) => console.error('Falha ao registar o service worker:', err));
    });
}

// ---------------------------------------------------------------
// Pedir a sincronização. A página nunca envia ela própria os POST.
// ---------------------------------------------------------------

async function pedirSync() {

    if (!('serviceWorker' in navigator)) {
        return;
    }

    const registo = await navigator.serviceWorker.ready;

    // Chrome e Edge: o browser dispara o evento "sync" quando houver rede,
    // mesmo com a página fechada, e é ele que decide quando repetir.
    if ('sync' in registo) {
        try {
            await registo.sync.register('sincronizar-reporta');
            return;
        } catch (erro) {
            // se falhar, cai no plano B
        }
    }

    // Plano B (Firefox, Safari): mensagem ao service worker
    if (registo.active) {
        console.log('[página]', new Date().toISOString(), 'pede a sincronização ao service worker (plano B)');
        registo.active.postMessage({ tipo: 'sincronizar' });
    }
}

// Plano B: depois de uma falha, repete com backoff exponencial e aleatoriedade
function agendarRepeticao() {

    clearTimeout(temporizadorRepeticao);

    falhasSeguidas++;

    const espera = tempoDeEspera(falhasSeguidas);

    console.log('[página]', new Date().toISOString(),
        'falha n.º ' + falhasSeguidas + ': nova tentativa daqui a ' + espera + ' ms');

    temporizadorRepeticao = setTimeout(() => pedirSync().catch(() => {}), espera);

    return espera;
}

function textoDoResumo(resumo) {

    const hora = new Date().toLocaleTimeString('pt-PT');

    let texto = 'Sincronizado às ' + hora + '. Criadas: ' + resumo.criadas
        + ' · Juntadas: ' + resumo.reforcadas
        + ' · Recusadas: ' + resumo.recusadas
        + ' · Recebidas: ' + resumo.recebidas;

    if (resumo.porEnviar > 0) {
        texto += ' · Por enviar: ' + resumo.porEnviar;
    }

    return texto;
}

// Mensagens do service worker: {tipo:'sincronizado', …} ou {tipo:'falha', …}
function aoReceberMensagem(evento) {

    const mensagem = evento.data;

    if (!mensagem) {
        return;
    }

    if (mensagem.tipo === 'sincronizado') {

        falhasSeguidas = 0;
        clearTimeout(temporizadorRepeticao);

        $('estado-sync').textContent = textoDoResumo(mensagem);
        renderVista();

    } else if (mensagem.tipo === 'falha') {

        let texto = 'Não foi possível sincronizar (' + mensagem.mensagem + ').';

        if (mensagem.porEnviar) {
            texto += ' Por enviar: ' + mensagem.porEnviar + '.';
        }

        if (temBackgroundSync) {
            // No Chrome é o browser que volta a tentar (o evento sync foi rejeitado)
            texto += ' O browser volta a tentar quando houver ligação.';
        } else {
            const espera = agendarRepeticao();
            texto += ' Nova tentativa daqui a ' + Math.round(espera / 1000) + ' s.';
        }

        $('estado-sync').textContent = texto;
        renderVista();
    }
}

// ---------------------------------------------------------------
// Vista «As minhas comunicações»
// ---------------------------------------------------------------

function numeroCurto(id) {
    return id.slice(0, 8);
}

function textoComunicacoes(n) {
    return n === 1 ? '1 comunicação' : n + ' comunicações';
}

function tituloDaComunicacao(dados, nomes) {

    const categoria = nomes.find(c => c.id === dados.categoria);
    const nome = categoria ? categoria.nome : dados.categoria;
    const tipo = dados.tipo === 'reforco' ? 'Reforço' : 'Nova comunicação';

    // textContent: a descrição é texto livre, nunca HTML
    return criar('p', tipo + ' · ' + nome + ' · ' + dados.descricao, 'titulo');
}

function botaoDaAcao(texto, classe, acao) {

    const botao = criar('button', texto, classe);

    botao.type = 'button';
    botao.addEventListener('click', acao);

    return botao;
}

function cartaoDaPendente(pendente, nomes) {

    const cartao = criar('li', undefined, 'comunicacao');

    cartao.appendChild(tituloDaComunicacao(pendente, nomes));

    if (!pendente.erro) {

        cartao.classList.add('por-enviar');

        const n = pendente.tentativas;

        cartao.appendChild(criar('p',
            '⏳ Por enviar (' + n + (n === 1 ? ' tentativa)' : ' tentativas)'), 'situacao'));

        return cartao;
    }

    cartao.classList.add('com-erro');
    cartao.appendChild(criar('p', '✖ Erro: ' + pendente.erro, 'situacao'));

    const acoes = criar('div', undefined, 'botoes');

    // O reforço recusado porque a ocorrência já está resolvida (ou não existe)
    // pode ser comunicado como ocorrência nova, sem escrever tudo outra vez
    if (pendente.tipo === 'reforco' && /^(404|410)/.test(pendente.erro)) {

        acoes.appendChild(botaoDaAcao('Comunicar como nova', 'primario', async () => {
            await converterEmNova(pendente.idLocal);
            await renderVista();
            pedirSync().catch(() => {});
        }));
    }

    acoes.appendChild(botaoDaAcao('Descartar', 'secundario', async () => {
        await descartarPendente(pendente.idLocal);
        await renderVista();
    }));

    cartao.appendChild(acoes);

    return cartao;
}

function cartaoDaComunicacaoEnviada(minha, ocorrenciasPorId, nomes) {

    const cartao = criar('li', undefined, 'comunicacao');
    const ocorrencia = ocorrenciasPorId.get(minha.ocorrenciaId);
    const numero = numeroCurto(minha.ocorrenciaId);

    cartao.appendChild(tituloDaComunicacao(minha, nomes));

    let situacao;

    if (minha.resultado === 'criada') {
        situacao = '✔ Criada — n.º ' + numero;
    } else if (minha.resultado === 'reforcada') {
        situacao = '✔ Juntada à n.º ' + numero + (ocorrencia ? ' (' + textoComunicacoes(ocorrencia.comunicacoes) + ')' : '');
    } else {
        situacao = '✔ Já tinha comunicado — n.º ' + numero + (ocorrencia ? ' (' + textoComunicacoes(ocorrencia.comunicacoes) + ')' : '');
    }

    cartao.appendChild(criar('p', situacao, 'situacao'));

    // Estado atual da ocorrência, tal como o último pull o trouxe
    if (ocorrencia) {
        cartao.appendChild(criar('p', 'Estado: ' + (ESTADOS[ocorrencia.estado] || ocorrencia.estado)));
    }

    return cartao;
}

// Junta pendentes (ainda não enviadas), minhas (já enviadas) e ocorrencias (estado atual)
async function renderVista() {

    const pedido = ++numeroDoRender;

    const cidadao = await obterCidadao();
    const vista = await lerVistaMinhas(cidadao);
    const nomes = (await lerMeta('categorias')) || CATEGORIAS_PADRAO;

    // Se entretanto chegou um pedido mais recente, este já está desatualizado
    if (pedido !== numeroDoRender) {
        return;
    }

    const ocorrenciasPorId = new Map(vista.ocorrencias.map(o => [o.id, o]));

    const itens = [
        ...vista.pendentes.map(dados => ({ pendente: true, dados })),
        ...vista.minhas.map(dados => ({ pendente: false, dados }))
    ].sort((a, b) => b.dados.criadaEm.localeCompare(a.dados.criadaEm));

    $('lista-minhas').replaceChildren(...itens.map(item => item.pendente
        ? cartaoDaPendente(item.dados, nomes)
        : cartaoDaComunicacaoEnviada(item.dados, ocorrenciasPorId, nomes)));

    $('sem-comunicacoes').hidden = itens.length > 0;
}

// ---------------------------------------------------------------
// Gatilhos
// ---------------------------------------------------------------

function iniciarPagina() {

    if (!$('lista-minhas')) {
        return;
    }

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', aoReceberMensagem);
    }

    $('sincronizar-agora').addEventListener('click', () => {
        $('estado-sync').textContent = 'A sincronizar…';
        pedirSync().catch(() => {});
    });

    // Depois de cada nova pendente a vista atualiza-se (o formulário já pede a sincronização)
    document.addEventListener('pendente-guardada', renderVista);

    // A rede voltou
    window.addEventListener('online', () => pedirSync().catch(() => {}));

    // O separador voltou a ficar visível
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            pedirSync().catch(() => {});
        }
    });

    // Ao arrancar
    renderVista();
    pedirSync().catch(() => {});
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarPagina);
} else {
    iniciarPagina();
}