// sw.js — service worker do Reporta: cache da interface e sincronização.

// bd.js (IndexedDB) e sincronizacao.js (push e pull) correm aqui dentro
importScripts('/bd.js', '/sincronizacao.js');

// Se mudares QUALQUER ficheiro da interface, sobe o número (v1 -> v2):
// com cache-first, o browser só descarrega os ficheiros novos quando o nome da cache muda.
const CACHE = 'interface-v3';

// A interface inteira, pré-carregada no "install"
const INTERFACE = [
    '/',
    '/index.html',
    '/estilos.css',
    '/app.js',
    '/formulario.js',
    '/bd.js',
    '/manifest.webmanifest',
    '/icones/icone-192.png',
    '/icones/icone-512.png'
];

// install: guarda a interface na cache. Se um só ficheiro falhar, o install falha
// e o service worker antigo (se houver) continua em funcionamento.
self.addEventListener('install', (event) => {

    event.waitUntil(
        caches.open(CACHE)
            // cache: 'reload' obriga a ir à rede, em vez de copiar uma versão antiga da cache HTTP
            .then((cache) => cache.addAll(INTERFACE.map((url) => new Request(url, { cache: 'reload' }))))
            .then(() => self.skipWaiting())
    );
});

// activate: apaga as caches de versões anteriores
self.addEventListener('activate', (event) => {

    event.waitUntil(
        caches.keys()
            .then((nomes) => Promise.all(
                nomes
                    .filter((nome) => nome !== CACHE)
                    .map((nome) => caches.delete(nome))
            ))
            .then(() => self.clients.claim())
    );
});

// fetch: só mexe nos GET da própria interface
self.addEventListener('fetch', (event) => {

    const pedido = event.request;

    // POST, PATCH...: nunca passam pela cache
    if (pedido.method !== 'GET') {
        return;
    }

    const url = new URL(pedido.url);

    // Outra origem (mosaicos do OpenStreetMap, Leaflet): network-only.
    // Sem respondWith, o browser trata do pedido como se não houvesse service worker.
    if (url.origin !== self.location.origin) {
        return;
    }

    // A API nunca passa pela Cache API: os dados vêm sempre do servidor (ou do IndexedDB)
    if (url.pathname.startsWith('/v1/')) {
        return;
    }

    // Interface: cache-first
    event.respondWith(
        caches.open(CACHE)
            .then((cache) => cache.match(pedido, { ignoreSearch: true }))
            .then((guardada) => {

                if (guardada) {
                    return guardada;
                }

                return fetch(pedido).catch(() =>
                    // Sem rede e fora da cache: numa navegação, devolve a página principal
                    pedido.mode === 'navigate'
                        ? caches.match('/')
                        : Response.error()
                );
            })
    );
});

// ---------------------------------------------------------------
// Sincronização
// ---------------------------------------------------------------

const ETIQUETA_SYNC = 'sincronizar-reporta';

// Avisa todas as páginas abertas (incluindo as que este SW ainda não controla)
async function avisarPaginas(mensagem) {

    const paginas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

    for (const pagina of paginas) {
        pagina.postMessage(mensagem);
    }
}

// "relancar" é true no evento sync: ao rejeitar, o browser agenda nova tentativa.
// Na mensagem da página (plano B) quem repete é a própria página, com backoff.
async function sincronizarEAvisar(relancar) {

    try {
        const resumo = await sincronizar();

        await avisarPaginas(resumo);

    } catch (erro) {

        let porEnviar = null;

        try {
            porEnviar = await contarPorEnviar(await obterCidadao());
        } catch (e) {
            // sem acesso à base: a página mostra o que souber
        }

        console.log('[sync]', new Date().toISOString(), 'falhou:', erro.message);

        await avisarPaginas({
            tipo: 'falha',
            mensagem: String(erro && erro.message ? erro.message : erro),
            porEnviar
        });

        if (relancar) {
            throw erro;
        }
    }
}

// Background Sync (Chrome, Edge): o browser dispara quando há rede, mesmo com a página fechada
self.addEventListener('sync', (event) => {

    if (event.tag === ETIQUETA_SYNC) {
        event.waitUntil(sincronizarEAvisar(true));
    }
});

// Plano B (Firefox, Safari): a página pede por mensagem
self.addEventListener('message', (event) => {

    if (event.data && event.data.tipo === 'sincronizar') {
        event.waitUntil(sincronizarEAvisar(false));
    }
});