'use strict';

const express = require('express');
const mongoose = require('mongoose');
const path = require('path');

const { categorias } = require('./config/categorias');
const { identificarCidadao, validarAdmin } = require('./middlewares/autenticacao');
const oauth = require('./servicos/oauth');

const Ocorrencia = require('./modelos/Ocorrencia');
const Fotografia = require('./modelos/Fotografia');
const ChaveIdempotencia = require('./modelos/ChaveIdempotencia');
const Contador = require('./modelos/Contador');

const {
    buscarSemelhantes,
    validarNovaOcorrencia,
    criarOuReforcarOcorrencia,
    reforcarOcorrencia,
    ocorrenciaPublica,
    obterFotografia,
    obterOcorrenciasNaArea,
    obterAlteracoes,
    alterarEstadoOcorrencia
} = require('./servicos/ocorrencias');

const {
    uuidValido,
    impressaoDoPedido,
    procurarChave,
    guardarChave
} = require('./servicos/idempotencia');

const PORT = process.env.PORT || 3000;

const app = express();

let pedidos503Simulados = 0;

// No Express 4, um erro dentro de um handler async não chega ao middleware
// de erros sozinho: este invólucro encaminha-o com next(erro).
const assincrono = (handler) => (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

// Por defeito, as respostas da API não são guardadas em cache
app.use('/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

// Simular respostas 503 nos próximos pedidos POST
app.use((req, res, next) => {

    const limite503 = Number(process.env.SIMULAR_503 || 0);

    if (req.method === 'POST' && pedidos503Simulados < limite503) {

        pedidos503Simulados++;

        return res
            .set('Retry-After', '2')
            .status(503)
            .json({ erro: 'Servidor temporariamente indisponível' });
    }

    next();
});

app.use(express.json({ limit: '450kb' }));

// ---------------------------------------------------------------
// Idempotência (partilhada pelos dois POST)
// ---------------------------------------------------------------

function responderRepeticao(res, guardada) {

    res.set('Idempotent-Replayed', 'true');
    res.set('Location', '/v1/ocorrencias/' + guardada.resposta.ocorrencia.id);

    return res.status(200).json(guardada.resposta);
}

// "executar" devolve { status, resultado, ocorrencia } ou { status, erro }
async function executarIdempotente(req, res, corpo, executar) {

    const chave = req.get('Idempotency-Key');

    if (chave !== undefined && !uuidValido(chave)) {
        return res.status(400).json({ erro: 'Idempotency-Key inválida' });
    }

    const pedido = impressaoDoPedido(req.originalUrl, corpo);

    // 1. Já houve um pedido com esta chave?
    if (chave !== undefined) {

        const anterior = await procurarChave(req.cidadao, chave);

        if (anterior) {
            if (anterior.pedido !== pedido) {
                return res.status(409).json({
                    erro: 'A mesma chave foi utilizada com um corpo diferente'
                });
            }

            return responderRepeticao(res, anterior);
        }
    }

    // 2. Executar a operação
    const resultado = await executar();

    // Erros (400, 404, 410...) não guardam a chave: só se guarda após sucesso
    if (resultado.erro) {
        return res.status(resultado.status).json({ erro: resultado.erro });
    }

    const resposta = {
        resultado: resultado.resultado,
        ocorrencia: resultado.ocorrencia
    };

    // 3. Guardar a chave e, se pedido, simular a perda da resposta
    if (chave !== undefined) {

        const gravada = await guardarChave(
            req.cidadao, chave, pedido, resultado.status, resposta
        );

        // Já existia (código 11000): um pedido igual correu ao mesmo tempo.
        // Este pedido é uma repetição: devolve-se o que ficou guardado.
        if (!gravada) {

            const existente = await procurarChave(req.cidadao, chave);

            if (existente.pedido !== pedido) {
                return res.status(409).json({
                    erro: 'A mesma chave foi utilizada com um corpo diferente'
                });
            }

            return responderRepeticao(res, existente);
        }

        // A operação foi feita e a chave guardada; a resposta "perde-se"
        if (process.env.SIMULAR_PERDA_RESPOSTA === '1') {
            return req.socket.destroy();
        }
    }

    res.set('Location', '/v1/ocorrencias/' + resultado.ocorrencia.id);

    return res.status(resultado.status).json(resposta);
}

// ---------------------------------------------------------------
// As 8 operações do contrato (reporta.openapi.yaml)
// ---------------------------------------------------------------

app.get('/v1/categorias', (req, res) => {

    res.set('Cache-Control', 'public, max-age=86400');

    res.json(categorias);
});

app.get('/v1/ocorrencias/semelhantes', assincrono(async (req, res) => {

    const { categoria, lat, lng } = req.query;

    if (!categorias.some(c => c.id === categoria)) {
        return res.status(400).json({ erro: 'Categoria inválida' });
    }

    if (
        typeof lat !== 'string' ||
        typeof lng !== 'string' ||
        lat.trim() === '' ||
        lng.trim() === ''
    ) {
        return res.status(400).json({ erro: 'Localização inválida' });
    }

    const latitude = Number(lat);
    const longitude = Number(lng);

    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 ||
        longitude < -180 || longitude > 180
    ) {
        return res.status(400).json({ erro: 'Coordenadas inválidas' });
    }

    const semelhantes = await buscarSemelhantes(
        categoria,
        { lat: latitude, lng: longitude }
    );

    const candidatas = semelhantes
        .slice(0, 5)
        .map(resultado => ({
            ocorrencia: ocorrenciaPublica(resultado.ocorrencia),
            distancia: resultado.distancia
        }));

    return res.json({ candidatas });
}));

app.get('/v1/ocorrencias', assincrono(async (req, res) => {

    const valores = req.query.bbox;

    if (typeof valores !== 'string') {
        return res.status(400).json({ erro: 'Parâmetro bbox inválido' });
    }

    const partes = valores.split(',');

    if (partes.length !== 4 || partes.some(p => p.trim() === '')) {
        return res.status(400).json({ erro: 'Parâmetro bbox inválido' });
    }

    const bbox = partes.map(Number);

    const [minLng, minLat, maxLng, maxLat] = bbox;

    if (
        !bbox.every(Number.isFinite) ||
        minLng < -180 || maxLng > 180 ||
        minLat < -90 || maxLat > 90 ||
        minLng > maxLng ||
        minLat > maxLat
    ) {
        return res.status(400).json({ erro: 'Coordenadas bbox inválidas' });
    }

    return res.json(await obterOcorrenciasNaArea(bbox));
}));

app.post('/v1/ocorrencias', identificarCidadao, assincrono(async (req, res) => {

    return executarIdempotente(req, res, req.body, async () => {

        if (!validarNovaOcorrencia(req.body)) {
            return { status: 400, erro: 'Dados da ocorrência inválidos' };
        }

        return criarOuReforcarOcorrencia(req.body, req.cidadao);
    });
}));

app.post('/v1/ocorrencias/:id/reforcos', identificarCidadao, assincrono(async (req, res) => {

    const corpo = req.body || {};

    return executarIdempotente(req, res, corpo, () =>
        reforcarOcorrencia(req.params.id, req.cidadao)
    );
}));

app.get('/v1/ocorrencias/:id/fotografia', assincrono(async (req, res) => {

    const resultado = await obterFotografia(req.params.id);

    if (resultado.erro) {
        return res.status(resultado.status).json({ erro: resultado.erro });
    }

    return res.type('image/jpeg').send(resultado.imagem);
}));

app.get('/v1/ocorrencias/alteracoes', identificarCidadao, assincrono(async (req, res) => {

    if (req.query.desde === undefined) {
        return res.status(400).json({ erro: 'Parâmetro desde obrigatório' });
    }

    const desde = Number(req.query.desde);

    if (!Number.isInteger(desde) || desde < 0) {
        return res.status(400).json({ erro: 'Parâmetro desde inválido' });
    }

    return res.json(await obterAlteracoes(req.cidadao, desde));
}));

app.patch('/v1/admin/ocorrencias/:id', validarAdmin, assincrono(async (req, res) => {

    const { estado } = req.body || {};

    if (!['aberta', 'em-resolucao', 'resolvida'].includes(estado)) {
        return res.status(400).json({ erro: 'Estado inválido' });
    }

    const ocorrencia = await alterarEstadoOcorrencia(req.params.id, estado);

    if (!ocorrencia) {
        return res.status(404).json({ erro: 'Ocorrência não encontrada' });
    }

    return res.status(200).json(ocorrencia);
}));

// ---------------------------------------------------------------
// Autenticação opcional (OAuth 2.0 com PKCE, GitHub) e sessão
// ---------------------------------------------------------------

app.get('/v1/auth/github/inicio', oauth.inicio);

app.get('/v1/auth/github/retorno', assincrono(oauth.retorno));

app.get('/v1/sessao', oauth.sessaoAtual);

app.delete('/v1/sessao', oauth.terminarSessao);

// ---------------------------------------------------------------
// Erros, interface (PWA) e rotas desconhecidas
// ---------------------------------------------------------------

app.use((err, req, res, next) => {

    if (req.path.startsWith('/v1')) {

        if (err.type === 'entity.parse.failed') {
            return res.status(400).json({ erro: 'JSON inválido' });
        }

        if (err.type === 'entity.too.large') {
            return res.status(400).json({ erro: 'Corpo do pedido demasiado grande' });
        }

        console.error(err);

        return res.status(500).json({ erro: 'Erro interno do servidor' });
    }

    next(err);
});

app.use(express.static(path.join(__dirname, 'public')));

app.use((req, res) => res.status(404).json({ erro: 'Rota inexistente' }));

// ---------------------------------------------------------------
// Arranque: só ouve pedidos depois de ligar ao MongoDB
// ---------------------------------------------------------------

async function arrancar() {

    const uri = process.env.MONGODB_URI;

    if (!uri) {
        console.error('Falta MONGODB_URI. Copia .env.exemplo para .env e preenche-a.');
        process.exit(1);
    }

    try {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });

        // Espera pela criação dos índices (únicos e TTL) antes de aceitar pedidos
        await Promise.all([
            Ocorrencia.init(),
            Fotografia.init(),
            ChaveIdempotencia.init(),
            Contador.init()
        ]);
    } catch (erro) {
        console.error('Não foi possível ligar ao MongoDB: ' + erro.message);
        process.exit(1);
    }

    console.log(oauth.configurado()
        ? 'Início de sessão com GitHub: ativo'
        : 'Início de sessão com GitHub: desligado (faltam OAUTH_* / SESSAO_SEGREDO no .env); só cidadãos anónimos');

    app.listen(PORT, () => console.log(`Reporta em http://localhost:${PORT}`));
}

arrancar();