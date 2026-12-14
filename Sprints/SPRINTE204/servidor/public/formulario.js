// formulario.js — formulário de comunicação: fotografia, localização, mapa e candidatas.
// A página só GRAVA pendentes (bd.js). Quem envia os pedidos POST é o service worker.

const LIMITE_FOTOGRAFIA = 300 * 1024;       // bytes: o servidor recusa fotografias maiores
const TEMPO_SEMELHANTES = 3000;             // ms: se o servidor não responder, grava-se sem perguntar
const CENTRO_PADRAO = [40.6566, -7.9125];   // Viseu: só para abrir o mapa quando não há localização

// Só serve se este dispositivo nunca chegou a descarregar as categorias (primeira vez, sem rede)
const CATEGORIAS_PADRAO = [
    { id: 'buraco', nome: 'Buraco', raio: 15 },
    { id: 'semaforo', nome: 'Semáforo', raio: 40 },
    { id: 'iluminacao', nome: 'Iluminação', raio: 20 },
    { id: 'sinalizacao', nome: 'Sinalização', raio: 20 },
    { id: 'outro', nome: 'Outro', raio: 10 }
];

const ESTADOS = {
    'aberta': '○ Aberta',
    'em-resolucao': '◐ Em resolução',
    'resolvida': '● Resolvida'
};

let categorias = [];
let localizacaoAtual = null;     // { lat, lng, precisao } (precisao = null se o ponto foi escolhido no mapa)
let fotografiaAtual = null;      // Blob JPEG ou null
let decisao = null;              // { dados, recusadas } enquanto o cidadão responde às candidatas

let mapa = null;
let marcador = null;
let circulo = null;
let leafletAPromessa = null;
let enderecoPrevia = null;

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------
// Fotografia: reduzir num canvas até caber em 300 KB
// ---------------------------------------------------------------

async function comprimirFotografia(ficheiro) {

    // Respeita a orientação da câmara (EXIF) nos browsers modernos
    const imagem = await createImageBitmap(ficheiro);

    let ladoMaior = 1280;
    let qualidade = 0.8;

    try {
        for (let tentativa = 0; tentativa < 12; tentativa++) {

            const escala = Math.min(1, ladoMaior / Math.max(imagem.width, imagem.height));

            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(imagem.width * escala));
            canvas.height = Math.max(1, Math.round(imagem.height * escala));

            const contexto = canvas.getContext('2d');

            // O JPEG não tem transparência: fundo branco em vez de preto
            contexto.fillStyle = '#fff';
            contexto.fillRect(0, 0, canvas.width, canvas.height);
            contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);

            const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', qualidade));

            if (blob && blob.size <= LIMITE_FOTOGRAFIA) {
                return blob;
            }

            // Primeiro baixa a qualidade; depois, as dimensões
            if (qualidade > 0.45) {
                qualidade -= 0.1;
            } else {
                ladoMaior = Math.round(ladoMaior * 0.8);
            }
        }
    } finally {
        if (imagem.close) {
            imagem.close();
        }
    }

    throw new Error('não foi possível reduzir a fotografia para 300 KB');
}

// ---------------------------------------------------------------
// Localização
// ---------------------------------------------------------------

function obterLocalizacao() {

    return new Promise((resolve, reject) => {

        if (!('geolocation' in navigator)) {
            reject(new Error('este dispositivo não tem localização.'));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            (posicao) => resolve({
                lat: posicao.coords.latitude,
                lng: posicao.coords.longitude,
                precisao: Math.round(posicao.coords.accuracy)
            }),
            (erro) => {
                const mensagens = {
                    1: 'a permissão de localização foi recusada.',
                    2: 'a localização não está disponível.',
                    3: 'a localização demorou demasiado.'
                };

                reject(new Error(mensagens[erro.code] || 'não foi possível obter a localização.'));
            },
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
        );
    });
}

function raioDaCategoria(id) {

    const categoria = categorias.find(c => c.id === id);

    return categoria ? categoria.raio : null;
}

function textoDaLocalizacao(local) {

    const coordenadas = local.lat.toFixed(5) + ', ' + local.lng.toFixed(5);

    return local.precisao === null
        ? 'Ponto escolhido no mapa (' + coordenadas + ')'
        : coordenadas + ' (precisão ±' + local.precisao + ' m)';
}

// Avisa quando a precisão do GPS é pior do que o raio da categoria escolhida
function atualizarAvisoPrecisao() {

    const aviso = $('aviso-precisao');
    const raio = raioDaCategoria($('categoria').value);

    if (localizacaoAtual && localizacaoAtual.precisao !== null && raio !== null && localizacaoAtual.precisao > raio) {

        aviso.textContent = 'A precisão do GPS (±' + localizacaoAtual.precisao + ' m) é pior do que o raio de deteção '
            + 'desta categoria (' + raio + ' m): o mesmo problema pode ser comunicado duas vezes. '
            + 'Com ligação, ajusta o ponto no mapa.';
        aviso.hidden = false;

    } else {
        aviso.textContent = '';
        aviso.hidden = true;
    }
}

function definirLocalizacao(local) {

    localizacaoAtual = local;

    $('estado-localizacao').textContent = textoDaLocalizacao(local);
    $('erro-localizacao').textContent = '';

    atualizarAvisoPrecisao();
    atualizarPontoNoMapa();
}

async function atualizarLocalizacao() {

    $('estado-localizacao').textContent = 'A obter a localização…';

    try {
        definirLocalizacao(await obterLocalizacao());

    } catch (erro) {
        localizacaoAtual = null;
        $('estado-localizacao').textContent = 'Sem localização: ' + erro.message;
        atualizarAvisoPrecisao();
    }
}

// ---------------------------------------------------------------
// Mapa (Leaflet + OpenStreetMap). Só com ligação; o formulário não depende dele.
// ---------------------------------------------------------------

function carregarLeaflet() {

    if (window.L) {
        return Promise.resolve();
    }

    if (leafletAPromessa) {
        return leafletAPromessa;
    }

    leafletAPromessa = new Promise((resolve, reject) => {

        const estilo = document.createElement('link');
        estilo.rel = 'stylesheet';
        estilo.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(estilo);

        const script = document.createElement('script');
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.onload = () => resolve();
        script.onerror = () => {
            leafletAPromessa = null;
            reject(new Error('sem ligação'));
        };
        document.head.appendChild(script);
    });

    return leafletAPromessa;
}

function atualizarPontoNoMapa() {

    if (!mapa || !localizacaoAtual) {
        return;
    }

    const ponto = [localizacaoAtual.lat, localizacaoAtual.lng];

    marcador.setLatLng(ponto);
    circulo.setLatLng(ponto);
    circulo.setRadius(localizacaoAtual.precisao === null ? 1 : localizacaoAtual.precisao);

    mapa.panTo(ponto);
}

// O cidadão arrastou o marcador ou tocou no mapa: o ponto passa a ser o escolhido
function aoEscolherPontoNoMapa(ponto) {

    definirLocalizacao({ lat: ponto.lat, lng: ponto.lng, precisao: null });
}

async function abrirMapa() {

    $('estado-mapa').textContent = 'A carregar o mapa…';

    try {
        await carregarLeaflet();
    } catch (erro) {
        $('estado-mapa').textContent = 'Sem ligação: o mapa não está disponível. '
            + 'Podes comunicar na mesma com a localização indicada.';
        return;
    }

    $('estado-mapa').textContent = 'Arrasta o marcador ou toca no mapa para escolher o ponto.';
    $('mapa').hidden = false;

    const centro = localizacaoAtual ? [localizacaoAtual.lat, localizacaoAtual.lng] : CENTRO_PADRAO;

    if (!mapa) {

        mapa = L.map('mapa').setView(centro, localizacaoAtual ? 18 : 13);

        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '© OpenStreetMap'
        }).addTo(mapa);

        marcador = L.marker(centro, { draggable: true }).addTo(mapa);
        circulo = L.circle(centro, { radius: 1 }).addTo(mapa);

        marcador.on('dragend', () => aoEscolherPontoNoMapa(marcador.getLatLng()));
        mapa.on('click', (evento) => aoEscolherPontoNoMapa(evento.latlng));
    }

    // O mapa estava escondido quando foi criado: obriga-o a medir o espaço outra vez
    mapa.invalidateSize();

    atualizarPontoNoMapa();
}

// ---------------------------------------------------------------
// Validação
// ---------------------------------------------------------------

// Devolve { categoria?, descricao?, localizacao? }; vazio = tudo certo
function validarFormulario(dados) {

    const erros = {};

    if (!categorias.some(c => c.id === dados.categoria)) {
        erros.categoria = 'Escolhe uma categoria.';
    }

    if (dados.descricao.length < 10) {
        erros.descricao = 'A descrição precisa de pelo menos 10 caracteres.';
    } else if (dados.descricao.length > 500) {
        erros.descricao = 'A descrição pode ter no máximo 500 caracteres.';
    }

    if (!dados.localizacao) {
        erros.localizacao = 'Falta a localização. Toca em «Obter localização outra vez»'
            + ' ou, com ligação, escolhe o ponto no mapa.';
    }

    return erros;
}

function mostrarErros(erros) {

    $('erro-categoria').textContent = erros.categoria || '';
    $('erro-descricao').textContent = erros.descricao || '';
    $('erro-localizacao').textContent = erros.localizacao || '';

    const primeiro = ['categoria', 'descricao'].find(campo => erros[campo]);

    if (primeiro) {
        $(primeiro).focus();
    }

    return Object.keys(erros).length > 0;
}

// ---------------------------------------------------------------
// Gravar pendentes
// ---------------------------------------------------------------

function limparFormulario() {

    $('formulario').reset();
    $('contador').textContent = '0';
    $('aviso-precisao').hidden = true;

    mostrarErros({});

    removerFotografia();
}

// Depois de gravar: limpa, avisa, pede a sincronização e avisa a página (vista das comunicações)
async function aposGuardar(idLocal, texto) {

    decisao = null;
    $('candidatas').hidden = true;
    $('formulario').inert = false;
    $('guardar').disabled = false;

    limparFormulario();
    $('mensagem').textContent = texto;

    document.dispatchEvent(new CustomEvent('pendente-guardada', { detail: { idLocal } }));

    // Pede ao browser para não apagar os dados guardados (sem efeito se não existir)
    if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(() => {});
    }

    if (typeof pedirSync === 'function') {
        pedirSync().catch(() => {});
    }

    // O cidadão pode já estar noutro sítio da próxima vez
    atualizarLocalizacao();
}

async function guardarOcorrenciaNova(dados, recusadas) {

    const cidadao = await obterIdentidadeAtual();

    const idLocal = await acrescentarPendente({
        tipo: 'ocorrencia',
        categoria: dados.categoria,
        descricao: dados.descricao,
        localizacao: dados.localizacao,
        fotografia: fotografiaAtual,
        recusadas
    }, cidadao);

    await aposGuardar(idLocal, 'Comunicação guardada no dispositivo. Vai ser enviada assim que possível.');
}

// Os dados da ocorrência vão também no reforço: se o servidor recusar (410),
// o cidadão pode "comunicar como nova" sem escrever tudo outra vez.
async function guardarReforco(dados, ocorrenciaId) {

    const cidadao = await obterIdentidadeAtual();

    const idLocal = await acrescentarPendente({
        tipo: 'reforco',
        ocorrenciaId,
        categoria: dados.categoria,
        descricao: dados.descricao,
        localizacao: dados.localizacao,
        fotografia: fotografiaAtual
    }, cidadao);

    await aposGuardar(idLocal, 'Reforço guardado no dispositivo. Vai ser enviado assim que possível.');
}

// ---------------------------------------------------------------
// Candidatas (ocorrências parecidas)
// ---------------------------------------------------------------

// Devolve [] sem ligação, se o servidor não responder em 3 s ou se falhar
async function procurarCandidatas(dados) {

    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), TEMPO_SEMELHANTES);

    try {
        const url = '/v1/ocorrencias/semelhantes?categoria=' + encodeURIComponent(dados.categoria)
            + '&lat=' + dados.localizacao.lat + '&lng=' + dados.localizacao.lng;

        const resposta = await fetch(url, { signal: controlador.signal });

        if (!resposta.ok) {
            return [];
        }

        const corpo = await resposta.json();

        return corpo.candidatas || [];

    } catch (erro) {
        return [];

    } finally {
        clearTimeout(temporizador);
    }
}

function criar(etiqueta, texto, classe) {

    const elemento = document.createElement(etiqueta);

    if (texto !== undefined) {
        // textContent, nunca innerHTML: a descrição foi escrita por outra pessoa
        elemento.textContent = texto;
    }

    if (classe) {
        elemento.className = classe;
    }

    return elemento;
}

function cartaoDaCandidata(candidata) {

    const ocorrencia = candidata.ocorrencia;
    const categoria = categorias.find(c => c.id === ocorrencia.categoria);

    const cartao = criar('li', undefined, 'candidata');

    if (ocorrencia.temFotografia) {
        const imagem = criar('img');
        imagem.src = '/v1/ocorrencias/' + encodeURIComponent(ocorrencia.id) + '/fotografia';
        imagem.alt = 'Fotografia da ocorrência';
        imagem.loading = 'lazy';
        cartao.appendChild(imagem);
    }

    const texto = criar('div', undefined, 'texto');

    texto.appendChild(criar('p', categoria ? categoria.nome : ocorrencia.categoria)).style.fontWeight = '700';
    texto.appendChild(criar('p', ocorrencia.descricao));
    texto.appendChild(criar('p',
        'A ' + Math.round(candidata.distancia) + ' m do ponto escolhido · '
        + (ocorrencia.comunicacoes === 1 ? '1 comunicação' : ocorrencia.comunicacoes + ' comunicações')));
    texto.appendChild(criar('p', ESTADOS[ocorrencia.estado] || ocorrencia.estado, 'estado'));

    const botoes = criar('div', undefined, 'botoes');
    const esta = criar('button', 'É esta', 'primario');
    const outra = criar('button', 'É outra', 'secundario');

    esta.type = 'button';
    outra.type = 'button';

    esta.addEventListener('click', () => aoEscolherEsta(ocorrencia.id));
    outra.addEventListener('click', () => aoEscolherOutra(ocorrencia.id, cartao, esta, outra));

    botoes.append(esta, outra);
    texto.appendChild(botoes);
    cartao.appendChild(texto);

    return cartao;
}

function mostrarCandidatas(dados, candidatas) {

    decisao = { dados, recusadas: [], total: candidatas.length };

    const lista = $('lista-candidatas');
    lista.replaceChildren(...candidatas.map(cartaoDaCandidata));

    $('candidatas').hidden = false;
    $('formulario').inert = true;
    $('guardar').disabled = true;

    $('titulo-candidatas').focus();
    $('candidatas').scrollIntoView();
}

async function aoEscolherEsta(ocorrenciaId) {

    if (!decisao) {
        return;
    }

    const dados = decisao.dados;

    await guardarReforco(dados, ocorrenciaId);
}

async function aoEscolherOutra(ocorrenciaId, cartao, esta, outra) {

    if (!decisao) {
        return;
    }

    decisao.recusadas.push(ocorrenciaId);

    cartao.classList.add('recusada');
    esta.disabled = true;
    outra.disabled = true;
    outra.textContent = 'Não é esta';

    // Só quando o cidadão recusou TODAS as candidatas é que é mesmo uma ocorrência nova
    if (decisao.recusadas.length === decisao.total) {
        await guardarOcorrenciaNova(decisao.dados, decisao.recusadas);
    }
}

function voltarAoFormulario() {

    decisao = null;

    $('candidatas').hidden = true;
    $('formulario').inert = false;
    $('guardar').disabled = false;
}

// ---------------------------------------------------------------
// Eventos do formulário
// ---------------------------------------------------------------

async function aoSubmeter(evento) {

    evento.preventDefault();

    $('mensagem').textContent = '';

    const dados = {
        categoria: $('categoria').value,
        descricao: $('descricao').value.trim(),
        localizacao: localizacaoAtual
    };

    if (mostrarErros(validarFormulario(dados))) {
        return;
    }

    $('guardar').disabled = true;

    try {
        const candidatas = await procurarCandidatas(dados);

        if (candidatas.length > 0) {
            mostrarCandidatas(dados, candidatas);
            return;
        }

        await guardarOcorrenciaNova(dados, []);

    } catch (erro) {
        $('mensagem').textContent = 'Não foi possível guardar a comunicação: ' + erro.message;
        $('guardar').disabled = false;
    }
}

async function aoEscolherFotografia(evento) {

    const ficheiro = evento.target.files[0];

    if (!ficheiro) {
        return;
    }

    $('estado-fotografia').textContent = 'A preparar a fotografia…';

    try {
        fotografiaAtual = await comprimirFotografia(ficheiro);

        if (enderecoPrevia) {
            URL.revokeObjectURL(enderecoPrevia);
        }

        enderecoPrevia = URL.createObjectURL(fotografiaAtual);

        $('previa').src = enderecoPrevia;
        $('previa').hidden = false;
        $('remover-fotografia').hidden = false;
        $('estado-fotografia').textContent = 'Fotografia pronta (' + Math.round(fotografiaAtual.size / 1024) + ' KB).';

    } catch (erro) {
        removerFotografia();
        $('estado-fotografia').textContent = 'Não foi possível usar esta fotografia: ' + erro.message;
    }
}

function removerFotografia() {

    fotografiaAtual = null;

    if (enderecoPrevia) {
        URL.revokeObjectURL(enderecoPrevia);
        enderecoPrevia = null;
    }

    $('fotografia').value = '';
    $('previa').hidden = true;
    $('previa').removeAttribute('src');
    $('remover-fotografia').hidden = true;
    $('estado-fotografia').textContent = '';
}

function preencherCategorias() {

    const escolhida = $('categoria').value;
    const opcoes = categorias.map((categoria) => {
        const opcao = criar('option', categoria.nome);
        opcao.value = categoria.id;
        return opcao;
    });

    const primeira = $('categoria').options[0];

    $('categoria').replaceChildren(primeira, ...opcoes);
    $('categoria').value = escolhida;
}

// Mostra já as categorias que o dispositivo conhece (funciona sem rede)
// e atualiza-as se o servidor responder.
async function carregarCategorias() {

    categorias = (await lerMeta('categorias')) || CATEGORIAS_PADRAO;
    preencherCategorias();

    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), TEMPO_SEMELHANTES);

    try {
        const resposta = await fetch('/v1/categorias', { signal: controlador.signal });

        if (resposta.ok) {
            categorias = await resposta.json();
            await guardarMeta('categorias', categorias);
            preencherCategorias();
            atualizarAvisoPrecisao();
        }

    } catch (erro) {
        // sem rede: ficam as que já tínhamos

    } finally {
        clearTimeout(temporizador);
    }
}

// É só uma pista: a prova de que há rede é um pedido que funcionou
function atualizarEstadoRede() {

    $('estado-rede').textContent = navigator.onLine
        ? ''
        : '⚠ Sem ligação: as comunicações ficam guardadas no dispositivo.';
}

function iniciarFormulario() {

    if (!$('formulario')) {
        return;
    }

    $('formulario').addEventListener('submit', aoSubmeter);
    $('fotografia').addEventListener('change', aoEscolherFotografia);
    $('remover-fotografia').addEventListener('click', removerFotografia);
    $('obter-localizacao').addEventListener('click', atualizarLocalizacao);
    $('ajustar-mapa').addEventListener('click', abrirMapa);
    $('voltar-formulario').addEventListener('click', voltarAoFormulario);
    $('categoria').addEventListener('change', atualizarAvisoPrecisao);

    $('descricao').addEventListener('input', () => {
        $('contador').textContent = $('descricao').value.length;
    });

    window.addEventListener('online', atualizarEstadoRede);
    window.addEventListener('offline', atualizarEstadoRede);

    $('titulo-candidatas').tabIndex = -1;

    atualizarEstadoRede();
    carregarCategorias();
    atualizarLocalizacao();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarFormulario);
} else {
    iniciarFormulario();
}