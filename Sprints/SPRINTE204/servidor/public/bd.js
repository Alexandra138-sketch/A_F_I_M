// bd.js — IndexedDB "reporta-bd". Partilhado pela página e pelo service worker.
// Não usa window, document nem localStorage (só indexedDB e crypto, que existem nos dois).
//
// Cada função devolve uma Promise que só resolve no "complete" da transação,
// quando os dados já estão mesmo gravados (e não no "success" do pedido).
//
// Formato de uma pendente (loja "pendentes"):
//   idLocal (automático), tipo ('ocorrencia' | 'reforco'),
//   cidadao (a identidade com que foi criada: o UUID do dispositivo ou "github:<id>"),
//   chave (Idempotency-Key),
//   criadaEm, tentativas, ultimaTentativa, erro,
//   categoria, descricao, localizacao, fotografia (Blob ou null),
//   recusadas (tipo 'ocorrencia')  |  ocorrenciaId (tipo 'reforco')

const BD_NOME = 'reporta-bd';
const BD_VERSAO = 1;

// Guardamos a PROMESSA da ligação (e não a ligação): se várias funções pedirem a base
// ao mesmo tempo, todas esperam pela mesma ligação em vez de abrirem uma cada.
let bdAberta = null;

function abrirBd() {

    if (bdAberta) {
        return bdAberta;
    }

    bdAberta = new Promise((resolve, reject) => {

        const pedido = indexedDB.open(BD_NOME, BD_VERSAO);

        // Só corre na primeira vez (ou quando BD_VERSAO sobe): cria as lojas
        pedido.onupgradeneeded = () => {

            const bd = pedido.result;

            const ocorrencias = bd.createObjectStore('ocorrencias', { keyPath: 'id' });
            ocorrencias.createIndex('porEstado', 'estado');

            const pendentes = bd.createObjectStore('pendentes', { keyPath: 'idLocal', autoIncrement: true });
            pendentes.createIndex('porCidadao', 'cidadao');

            const minhas = bd.createObjectStore('minhas', { keyPath: 'idLocal' });
            minhas.createIndex('porOcorrencia', 'ocorrenciaId');

            bd.createObjectStore('meta', { keyPath: 'chave' });
        };

        pedido.onsuccess = () => {

            const bd = pedido.result;

            // Outra versão da base quer atualizar-se (ou apagá-la): fechamos esta ligação
            // para não a bloquear, e o próximo pedido abre uma nova.
            bd.onversionchange = () => {
                bd.close();
                bdAberta = null;
            };

            // O browser fechou a ligação por sua iniciativa
            bd.onclose = () => {
                bdAberta = null;
            };

            resolve(bd);
        };

        pedido.onerror = () => {
            bdAberta = null;
            reject(pedido.error);
        };

        pedido.onblocked = () => {
            bdAberta = null;
            reject(new Error('Base de dados bloqueada por outro separador'));
        };
    });

    return bdAberta;
}
// Corre "trabalho" dentro de uma transação e resolve no "complete".
// O trabalho recebe (tx, definir): chama definir(valor) para escolher o que a Promise devolve.
function transacao(lojas, modo, trabalho) {

    return abrirBd().then((bd) => new Promise((resolve, reject) => {

        const tx = bd.transaction(lojas, modo);

        let resultado;

        tx.oncomplete = () => resolve(resultado);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transação abortada'));

        try {
            trabalho(tx, (valor) => { resultado = valor; });
        } catch (erro) {
            tx.abort();
            reject(erro);
        }
    }));
}

// Grava a ocorrência só se for mais recente do que a que já existe
// (evita que uma resposta atrasada apague um estado mais novo)
function guardarSeMaisRecente(loja, ocorrencia) {

    const pedido = loja.get(ocorrencia.id);

    pedido.onsuccess = () => {
        if (!pedido.result || pedido.result.versao <= ocorrencia.versao) {
            loja.put(ocorrencia);
        }
    };
}

// ---------------------------------------------------------------
// meta
// ---------------------------------------------------------------

function lerMeta(chave) {

    return transacao('meta', 'readonly', (tx, definir) => {
        const pedido = tx.objectStore('meta').get(chave);
        pedido.onsuccess = () => definir(pedido.result ? pedido.result.valor : undefined);
    });
}

function guardarMeta(chave, valor) {

    return transacao('meta', 'readwrite', (tx) => {
        tx.objectStore('meta').put({ chave, valor });
    });
}

// Identificador do cidadão: gerado na primeira utilização e guardado em "meta".
// Ler e gravar na mesma transação evita dois UUIDs se a página e o service worker
// o pedirem ao mesmo tempo.
function obterCidadao() {

    return transacao('meta', 'readwrite', (tx, definir) => {

        const meta = tx.objectStore('meta');
        const pedido = meta.get('cidadao');

        pedido.onsuccess = () => {
            if (pedido.result) {
                definir(pedido.result.valor);
            } else {
                const novo = crypto.randomUUID();
                meta.put({ chave: 'cidadao', valor: novo });
                definir(novo);
            }
        };
    });
}

// ---------------------------------------------------------------
// Identidade: anónima (UUID do dispositivo) ou conta ("github:<id>")
// ---------------------------------------------------------------

// O UUID nunca tem ":"; a identidade de uma conta é sempre "<fornecedor>:<id>"
function ehConta(identidade) {
    return typeof identidade === 'string' && identidade.includes(':');
}

// "sessao" em meta é o último resultado conhecido de GET /v1/sessao:
// { autenticado, fornecedor, nome, cidadao, expiraEm, expirada }
function sessaoValida(sessao) {

    return Boolean(
        sessao && sessao.autenticado && sessao.cidadao &&
        (!sessao.expiraEm || new Date(sessao.expiraEm) > new Date())
    );
}

// Identidade com que se cria uma pendente agora, mesmo sem rede: a da conta, se a última
// sessão conhecida ainda não expirou; senão a anónima. A pendente guarda-a para sempre,
// por isso uma entrada ou saída posterior não muda a quem pertence.
async function obterIdentidadeAtual() {

    const anonima = await obterCidadao();
    const sessao = await lerMeta('sessao');

    return sessaoValida(sessao) ? sessao.cidadao : anonima;
}

// ---------------------------------------------------------------
// pendentes (fila de saída)
// ---------------------------------------------------------------

// Gera a Idempotency-Key AGORA e guarda-a com a pendente: todas as tentativas
// de envio usam a mesma chave. Devolve o idLocal.
function acrescentarPendente(dados, cidadao) {

    const pendente = {
        ...dados,
        cidadao,
        chave: crypto.randomUUID(),
        criadaEm: new Date().toISOString(),
        tentativas: 0,
        ultimaTentativa: null,
        erro: null
    };

    return transacao('pendentes', 'readwrite', (tx, definir) => {
        const pedido = tx.objectStore('pendentes').add(pendente);
        pedido.onsuccess = () => definir(pedido.result);
    });
}

// Todas as pendentes do dispositivo (de qualquer identidade), por ordem de idLocal
function lerTodasPendentes() {

    return transacao('pendentes', 'readonly', (tx, definir) => {
        const pedido = tx.objectStore('pendentes').getAll();
        pedido.onsuccess = () => definir(pedido.result.sort((a, b) => a.idLocal - b.idLocal));
    });
}

// Pendentes de uma identidade, por ordem de idLocal
function lerPendentesDe(cidadao) {

    return transacao('pendentes', 'readonly', (tx, definir) => {
        const pedido = tx.objectStore('pendentes').index('porCidadao').getAll(cidadao);
        pedido.onsuccess = () => definir(pedido.result.sort((a, b) => a.idLocal - b.idLocal));
    });
}

// Lê uma pendente, deixa "alterar" mexer-lhe e grava-a, tudo na mesma transação
function atualizarPendente(idLocal, alterar) {

    return transacao('pendentes', 'readwrite', (tx, definir) => {

        const loja = tx.objectStore('pendentes');
        const pedido = loja.get(idLocal);

        pedido.onsuccess = () => {
            const pendente = pedido.result;

            if (!pendente) {
                definir(false);
                return;
            }

            definir(alterar(pendente) !== false);
            loja.put(pendente);
        };
    });
}

function registarTentativa(idLocal) {

    return atualizarPendente(idLocal, (p) => {
        p.tentativas++;
        p.ultimaTentativa = new Date().toISOString();
    });
}

function marcarErro(idLocal, mensagem) {

    return atualizarPendente(idLocal, (p) => {
        p.erro = mensagem;
    });
}

// Apaga uma pendente (o cidadão desiste de a enviar)
function descartarPendente(idLocal) {

    return transacao('pendentes', 'readwrite', (tx) => {
        tx.objectStore('pendentes').delete(idLocal);
    });
}

// Um reforço recusado (por exemplo 410) passa a ser uma comunicação nova.
// Precisa de uma Idempotency-Key nova: o pedido e o recurso são outros.
function converterEmNova(idLocal) {

    return atualizarPendente(idLocal, (p) => {

        if (p.tipo !== 'reforco' || !p.categoria || !p.descricao || !p.localizacao) {
            return false;
        }

        p.ocorrenciaOrigem = p.ocorrenciaId;
        delete p.ocorrenciaId;

        p.tipo = 'ocorrencia';
        p.recusadas = [];
        p.chave = crypto.randomUUID();
        p.tentativas = 0;
        p.ultimaTentativa = null;
        p.erro = null;
    });
}

// ---------------------------------------------------------------
// Transações que mexem em várias lojas
// ---------------------------------------------------------------

// O servidor respondeu 2xx. NUMA SÓ TRANSAÇÃO:
//   1. apaga a pendente
//   2. grava o resultado em "minhas" (aponta para a ocorrência, nova ou já existente)
//   3. grava/atualiza a ocorrência em "ocorrencias"
// Ou acontece tudo ou nada: se falhar a meio, a pendente continua na fila e o
// reenvio devolve a mesma resposta (Idempotency-Key).
function confirmarPendente(idLocal, resultado, ocorrencia) {

    return transacao(['pendentes', 'minhas', 'ocorrencias'], 'readwrite', (tx) => {

        const pendentes = tx.objectStore('pendentes');
        const minhas = tx.objectStore('minhas');
        const ocorrencias = tx.objectStore('ocorrencias');

        const pedido = pendentes.get(idLocal);

        pedido.onsuccess = () => {

            const pendente = pedido.result;

            // Já confirmada (por exemplo por uma sincronização anterior): só atualiza a ocorrência
            if (!pendente) {
                guardarSeMaisRecente(ocorrencias, ocorrencia);
                return;
            }

            pendentes.delete(idLocal);

            minhas.put({
                idLocal,
                cidadao: pendente.cidadao,
                tipo: pendente.tipo,
                resultado,                       // 'criada' | 'reforcada' | 'ja-comunicada'
                ocorrenciaId: ocorrencia.id,
                categoria: pendente.categoria,
                descricao: pendente.descricao,
                criadaEm: pendente.criadaEm,
                enviadaEm: new Date().toISOString()
            });

            guardarSeMaisRecente(ocorrencias, ocorrencia);
        };
    });
}

// Pull: grava as ocorrências recebidas E avança o cursor na mesma transação.
// Se falhasse a meio, o cursor não avançava sem as ocorrências (nem ao contrário).
function aplicarAlteracoes(cidadao, alteracoes, cursor) {

    return transacao(['ocorrencias', 'meta'], 'readwrite', (tx, definir) => {

        const ocorrencias = tx.objectStore('ocorrencias');
        const meta = tx.objectStore('meta');

        for (const ocorrencia of alteracoes) {
            guardarSeMaisRecente(ocorrencias, ocorrencia);
        }

        const chave = 'cursor:' + cidadao;
        const pedido = meta.get(chave);

        pedido.onsuccess = () => {
            const atual = pedido.result ? pedido.result.valor : 0;

            // O cursor nunca recua
            if (cursor > atual) {
                meta.put({ chave, valor: cursor });
            }
        };

        definir(alteracoes.length);
    });
}

// Tudo o que a vista «As minhas comunicações» precisa, num instantâneo coerente.
// Sem argumento devolve tudo o que está no dispositivo (anónimo e contas); com uma
// identidade, só o dessa identidade.
function lerVistaMinhas(cidadao) {

    return transacao(['pendentes', 'minhas', 'ocorrencias'], 'readonly', (tx, definir) => {

        const vista = { pendentes: [], minhas: [], ocorrencias: [] };
        definir(vista);

        const pendentes = cidadao === undefined
            ? tx.objectStore('pendentes').getAll()
            : tx.objectStore('pendentes').index('porCidadao').getAll(cidadao);
        pendentes.onsuccess = () => { vista.pendentes = pendentes.result; };

        const minhas = tx.objectStore('minhas').getAll();
        minhas.onsuccess = () => {
            vista.minhas = cidadao === undefined
                ? minhas.result
                : minhas.result.filter(m => m.cidadao === cidadao);
        };

        const ocorrencias = tx.objectStore('ocorrencias').getAll();
        ocorrencias.onsuccess = () => { vista.ocorrencias = ocorrencias.result; };
    });
}