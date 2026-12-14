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
        precisaDeNovaEntrada = false;

        $('estado-sync').textContent = textoDoResumo(mensagem);
        renderVista();

    } else if (mensagem.tipo === 'sessao-expirada') {

        // Repetir não adianta: o servidor responderia 401 até a pessoa entrar de novo.
        // Nada foi apagado; as comunicações da conta ficam na fila.
        falhasSeguidas = 0;
        clearTimeout(temporizadorRepeticao);
        precisaDeNovaEntrada = true;

        $('estado-sync').textContent = 'A sessão terminou. '
            + (mensagem.porEnviar ? 'Por enviar: ' + mensagem.porEnviar + '. ' : '')
            + 'Entra de novo para as comunicações da conta seguirem; nada foi apagado.';

        mostrarSessao();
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

function cartaoDeOutroDispositivo(ocorrencia, nomes) {

    const cartao = criar('li', undefined, 'comunicacao');
    const categoria = nomes.find(c => c.id === ocorrencia.categoria);
    const nome = categoria ? categoria.nome : ocorrencia.categoria;

    cartao.appendChild(criar('p', 'Comunicação · ' + nome + ' · ' + ocorrencia.descricao, 'titulo'));
    cartao.appendChild(criar('p',
        '✔ Comunicada pela tua conta noutro dispositivo — n.º ' + numeroCurto(ocorrencia.id)
        + ' (' + textoComunicacoes(ocorrencia.comunicacoes) + ')', 'situacao'));
    cartao.appendChild(criar('p', 'Estado: ' + (ESTADOS[ocorrencia.estado] || ocorrencia.estado)));

    return cartao;
}

// Junta pendentes (ainda não enviadas), minhas (já enviadas) e ocorrencias (estado atual)
async function renderVista() {

    const pedido = ++numeroDoRender;

    // Tudo o que está neste dispositivo: pendentes e enviadas, anónimas e de conta
    const vista = await lerVistaMinhas();
    const nomes = (await lerMeta('categorias')) || CATEGORIAS_PADRAO;

    // Se entretanto chegou um pedido mais recente, este já está desatualizado
    if (pedido !== numeroDoRender) {
        return;
    }

    const ocorrenciasPorId = new Map(vista.ocorrencias.map(o => [o.id, o]));

    // Ocorrências que o pull trouxe e que nenhuma comunicação deste dispositivo explica:
    // foram comunicadas pela mesma conta noutro dispositivo
    const conhecidas = new Set(vista.minhas.map(m => m.ocorrenciaId));

    const itens = [
        ...vista.pendentes.map(dados => ({ tipo: 'pendente', dados })),
        ...vista.minhas.map(dados => ({ tipo: 'enviada', dados })),
        ...vista.ocorrencias
            .filter(o => !conhecidas.has(o.id))
            .map(dados => ({ tipo: 'outro-dispositivo', dados }))
    ].sort((a, b) => b.dados.criadaEm.localeCompare(a.dados.criadaEm));

    $('lista-minhas').replaceChildren(...itens.map((item) => {

        if (item.tipo === 'pendente') {
            return cartaoDaPendente(item.dados, nomes);
        }

        return item.tipo === 'enviada'
            ? cartaoDaComunicacaoEnviada(item.dados, ocorrenciasPorId, nomes)
            : cartaoDeOutroDispositivo(item.dados, nomes);
    }));

    $('sem-comunicacoes').hidden = itens.length > 0;
}

// ---------------------------------------------------------------
// Sessão (entrar com GitHub)
// ---------------------------------------------------------------

// O service worker avisou que há comunicações de uma conta sem sessão válida
let precisaDeNovaEntrada = false;

// Pergunta ao servidor quem somos e guarda a resposta em meta, para que, sem rede, as novas
// pendentes de uma pessoa autenticada sejam criadas com a identidade da conta.
// O cookie é HttpOnly: a página não o lê, só o pode perguntar ao servidor.
async function atualizarSessao() {

    let resposta;

    try {
        resposta = await fetch('/v1/sessao', { credentials: 'same-origin', signal: AbortSignal.timeout(5000) });

        if (!resposta.ok) {
            return;
        }
    } catch (erro) {
        return;   // sem rede: fica a última sessão conhecida
    }

    const atual = await resposta.json();
    const anterior = await lerMeta('sessao');

    if (atual.autenticado) {
        await guardarMeta('sessao', {
            autenticado: true,
            fornecedor: atual.fornecedor,
            nome: atual.nome,
            cidadao: atual.cidadao,
            expiraEm: atual.expiraEm,
            expirada: false
        });
    } else {
        // Estava autenticada e já não está: a sessão expirou (ou o cookie desapareceu)
        const expirou = Boolean(anterior && (anterior.autenticado || anterior.expirada));

        await guardarMeta('sessao', { autenticado: false, expirada: expirou });
    }
}

async function mostrarSessao() {

    const sessao = (await lerMeta('sessao')) || { autenticado: false };

    const texto = $('estado-sessao');
    const entrar = $('entrar');
    const sair = $('sair');

    if (sessaoValida(sessao)) {
        texto.textContent = 'Sessão iniciada: ' + sessao.nome + ' (' + sessao.fornecedor + ').';
        entrar.hidden = true;
        sair.hidden = false;
        return;
    }

    sair.hidden = true;
    entrar.hidden = false;

    if (sessao.expirada || precisaDeNovaEntrada) {
        texto.textContent = 'A sessão terminou. As comunicações da conta que estavam por enviar não se perderam.';
        entrar.textContent = 'Entrar de novo';
    } else {
        texto.textContent = 'Estás a usar a aplicação sem conta. Podes comunicar na mesma; com conta, as comunicações seguem-te para outros dispositivos.';
        entrar.textContent = 'Entrar com GitHub';
    }
}

async function terminarSessaoNaPagina() {

    try {
        const resposta = await fetch('/v1/sessao', { method: 'DELETE', credentials: 'same-origin', signal: AbortSignal.timeout(5000) });

        if (!resposta.ok) {
            throw new Error('resposta ' + resposta.status);
        }
    } catch (erro) {
        $('mensagem-sessao').textContent = 'Não foi possível sair sem ligação ao servidor. Tenta outra vez quando houver rede.';
        return;
    }

    // Sair não apaga pendentes nem histórico: só a sessão
    await guardarMeta('sessao', { autenticado: false, expirada: false });
    precisaDeNovaEntrada = false;

    $('mensagem-sessao').textContent = 'Sessão terminada. As comunicações guardadas neste dispositivo continuam aqui.';

    await mostrarSessao();
    await renderVista();
}

async function iniciarSessao() {

    if (!$('estado-sessao')) {
        return;
    }

    $('sair').addEventListener('click', terminarSessaoNaPagina);

    // Sem rede o GitHub não é alcançável: em vez de uma página de erro do browser, um aviso
    $('entrar').addEventListener('click', (evento) => {
        if (!navigator.onLine) {
            evento.preventDefault();
            $('mensagem-sessao').textContent = 'Sem ligação: entra quando houver rede.';
        }
    });

    // O servidor devolve-nos a /?login=ok, /?login=recusado ou /?login=falhou
    const resultado = new URLSearchParams(location.search).get('login');

    if (resultado) {
        history.replaceState(null, '', location.pathname);
    }

    await atualizarSessao();
    await mostrarSessao();

    if (resultado === 'recusado') {
        $('mensagem-sessao').textContent = 'Cancelaste a entrada no GitHub. Continuas sem conta.';
    } else if (resultado === 'falhou') {
        $('mensagem-sessao').textContent = 'Não foi possível entrar com o GitHub. Tenta outra vez.';
    } else if (resultado === 'ok') {
        $('mensagem-sessao').textContent = 'Sessão iniciada.';
        precisaDeNovaEntrada = false;
        // Depois de entrar, as comunicações da conta que estavam à espera podem seguir
        pedirSync().catch(() => {});
    }
}

// Renova o estado da sessão antes de pedir a sincronização (o service worker usa-o)
function atualizarSessaoEPedirSync() {

    return atualizarSessao()
        .catch(() => {})
        .then(() => mostrarSessao())
        .then(() => pedirSync())
        .catch(() => {});
}

// ---------------------------------------------------------------
// Persistência do armazenamento (pedida no arranque)
// ---------------------------------------------------------------

// Por omissão o armazenamento é "best-effort": com pouco espaço o browser pode apagar
// a origem inteira, pendentes incluídas. persist() pede que não o faça. O Chrome decide
// sozinho (por heurísticas) e o Firefox pergunta à pessoa. O resultado só se regista na consola.
async function pedirPersistencia() {

    if (!navigator.storage || !navigator.storage.persist) {
        console.log('[storage] persist() não existe neste browser');
        return;
    }

    try {
        const jaPersistente = navigator.storage.persisted ? await navigator.storage.persisted() : false;
        const concedido = jaPersistente || await navigator.storage.persist();
        const estimativa = navigator.storage.estimate ? await navigator.storage.estimate() : {};

        console.log('[storage] persistente:', concedido,
            '| usado:', estimativa.usage, 'bytes | quota:', estimativa.quota, 'bytes');

    } catch (erro) {
        console.log('[storage] não foi possível pedir persistência:', erro.message);
    }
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
    window.addEventListener('online', atualizarSessaoEPedirSync);

    // O separador voltou a ficar visível
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            atualizarSessaoEPedirSync();
        }
    });

    // Ao arrancar: primeiro a sessão (se vimos de /?login=ok, também pede a sincronização)
    pedirPersistencia();
    renderVista();
    iniciarSessao().then(() => pedirSync()).catch(() => {});
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarPagina);
} else {
    iniciarPagina();
}