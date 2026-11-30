'use strict';
require('dotenv').config();
const express = require('express');
const pedidosIdempotentes = new Map();
const path = require('path');
const crypto = require('crypto');
const { categorias } = require('./config/categorias');
const { validarCidadao, validarAdmin } = require('./middlewares/autenticacao');
const {
    procurarSemelhantes,
    validarNovaOcorrencia,
    criarOuReforcarOcorrencia,
    obterOcorrenciasNaArea,
    reforcarOcorrencia,
    ocorrenciaPublica,
    obterAlteracoes,
    alterarEstadoOcorrencia
} = require('./servicos/ocorrencias');

const {
    carregarOcorrencias,
    ocorrencias,
    fotografias
} = require('./dados');

// Carregar ocorrências ao iniciar o servidor
carregarOcorrencias();

const PORT = process.env.PORT || 3000;

const app = express();

// Controlar se a perda de resposta já foi simulada
const chavesComPerdaResposta = new Set();

let pedidos503Simulados = 0;

// Por defeito, as respostas da API não são guardadas em cache
app.use('/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

// Simular respostas 503 nos próximos pedidos POST
app.use((req, res, next) => {

    const limite503 = Number(process.env.SIMULAR_503 || 0);

    if (
        req.method === 'POST' &&
        pedidos503Simulados < limite503
    ) {
        pedidos503Simulados++;

        return res
            .set('Retry-After', '2')
            .status(503)
            .json({ erro: 'Servidor temporariamente indisponível' });
    }

    next();
});

app.use(express.json({ limit: '450kb' }));

// Validar uma chave UUID
function uuidValido(chave) {

    const formatoUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    return typeof chave === 'string' && formatoUUID.test(chave);
}

function verificarPedidoIdempotente(cidadao, chave, corpo, recurso) {

    const agora = Date.now();

    // Remover pedidos expirados
    for (const [identificador, pedido] of pedidosIdempotentes) {
        if (pedido.expiraEm <= agora) {
            pedidosIdempotentes.delete(identificador);
        }
    }

    const identificador = cidadao + ':' + chave;

    const pedidoAnterior = pedidosIdempotentes.get(identificador);

    if (!pedidoAnterior) {
        return { existe: false };
    }

    // Verificar se o corpo é igual
    if (
        pedidoAnterior.recurso !== recurso ||
        JSON.stringify(pedidoAnterior.corpo) !== JSON.stringify(corpo)
    ) {
        return { conflito: true };
    }
    return {
        existe: true,
        status: pedidoAnterior.status,
        resposta: pedidoAnterior.resposta
    };
}

function guardarPedidoIdempotente(cidadao, chave, corpo, status, resposta, recurso) {

    const identificador = cidadao + ':' + chave;

    pedidosIdempotentes.set(identificador, {
        recurso: recurso,
        corpo: JSON.parse(JSON.stringify(corpo)),
        status: status,
        resposta: JSON.parse(JSON.stringify(resposta)),
        expiraEm: Date.now() + 24 * 60 * 60 * 1000
    });
}

// As 8 operações do contrato (reporta.openapi.yaml)
app.get('/v1/categorias', (req, res) => {

    res.set('Cache-Control', 'public, max-age=86400');

    res.json(categorias);
});

app.get('/v1/ocorrencias/semelhantes', (req, res) => {

    // Obter os parâmetros recebidos
    const { categoria, lat, lng } = req.query;

    // Validar a categoria
    const categoriaValida = categorias.some(
        c => c.id === categoria
    );

    if (!categoriaValida) {
        return res.status(400).json({
            erro: 'Categoria inválida'
        });
    }

    // Validar a latitude e longitude
    if (
        typeof lat !== 'string' ||
        typeof lng !== 'string' ||
        lat.trim() === '' ||
        lng.trim() === ''
    ) {
        return res.status(400).json({
            erro: 'Localização inválida'
        });
    }

    const latitude = Number(lat);
    const longitude = Number(lng);

    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
    ) {
        return res.status(400).json({
            erro: 'Coordenadas inválidas'
        });
    }

    // Procurar ocorrências semelhantes
    const semelhantes = procurarSemelhantes(
        categoria,
        {
            lat: latitude,
            lng: longitude
        }
    );

    // Preparar até 5 candidatas
    const candidatas = semelhantes
        .slice(0, 5)
        .map(resultado => ({
            ocorrencia: ocorrenciaPublica(resultado.ocorrencia),
            distancia: resultado.distancia
        }));

    return res.json({
        candidatas
    });
});

app.get('/v1/ocorrencias', (req, res) => {

    // Obter os limites da área
    const valores = req.query.bbox;

    if (typeof valores !== 'string') {
        return res.status(400).json({
            erro: 'Parâmetro bbox inválido'
        });
    }

    const partes = valores.split(',');

    if (partes.length !== 4 || partes.some(p => p.trim() === '')) {
        return res.status(400).json({
            erro: 'Parâmetro bbox inválido'
        });
    }

    const bbox = partes.map(Number);

    const [minLng, minLat, maxLng, maxLat] = bbox;

    // Validar coordenadas e limites
    if (
        !bbox.every(Number.isFinite) ||
        minLng < -180 || maxLng > 180 ||
        minLat < -90 || maxLat > 90 ||
        minLng > maxLng ||
        minLat > maxLat
    ) {
        return res.status(400).json({
            erro: 'Coordenadas bbox inválidas'
        });
    }

    // Obter ocorrências dentro da área
    const resultado = obterOcorrenciasNaArea(bbox);

    return res.json(resultado);
});

app.post('/v1/ocorrencias', validarCidadao, (req, res) => {

    const chave = req.get('Idempotency-Key');

    // Validar a chave, caso tenha sido enviada
    if (chave !== undefined && !uuidValido(chave)) {
        return res.status(400).json({
            erro: 'Idempotency-Key inválida'
        });
    }
    
    // Verificar se o pedido já foi executado, caso tenha chave
    const pedidoAnterior = chave !== undefined
        ? verificarPedidoIdempotente(
            req.cidadao,
            chave,
            req.body,
            req.originalUrl
        )
        : { conflito: false, existe: false };
    
    if (pedidoAnterior.conflito) {
        return res.status(409).json({
            erro: 'A mesma chave foi utilizada com um corpo diferente'
        });
    }

    if (pedidoAnterior.existe) {
        res.set('Idempotent-Replayed', 'true');
        res.set(
            'Location',
            '/v1/ocorrencias/' + pedidoAnterior.resposta.ocorrencia.id
        );
    
        return res.status(200).json(
            pedidoAnterior.resposta
        );
    }

    // Validar os dados recebidos
    if (!validarNovaOcorrencia(req.body)) {
        return res.status(400).json({
            erro: 'Dados da ocorrência inválidos'
        });
    }

    // Criar uma ocorrência ou reforçar uma existente
    const resultado = criarOuReforcarOcorrencia(
        req.body,
        req.cidadao
    );

    const resposta = {
        resultado: resultado.resultado,
        ocorrencia: resultado.ocorrencia
    };

    // Guardar o pedido e simular perda apenas quando existe chave
    if (chave !== undefined) {
        guardarPedidoIdempotente(
            req.cidadao,
            chave,
            req.body,
            resultado.status,
            resposta,
            req.originalUrl
        );
    
        const identificadorPerda = req.cidadao + ':' + chave;
    
        if (
            process.env.SIMULAR_PERDA_RESPOSTA === '1' &&
            !chavesComPerdaResposta.has(identificadorPerda)
        ) {
            chavesComPerdaResposta.add(identificadorPerda);
            return req.socket.destroy();
        }
    }
    
    res.set(
        'Location',
        '/v1/ocorrencias/' + resultado.ocorrencia.id
    );
    
    return res.status(resultado.status).json(resposta);
});

app.post('/v1/ocorrencias/:id/reforcos', validarCidadao, (req, res) => {

    const chave = req.get('Idempotency-Key');
    const corpo = req.body || {};

    // Validar a chave, caso tenha sido enviada
    if (chave !== undefined && !uuidValido(chave)) {
        return res.status(400).json({
            erro: 'Idempotency-Key inválida'
        });
    }
    
    // Verificar se o pedido já foi executado, caso tenha chave
    const pedidoAnterior = chave !== undefined
        ? verificarPedidoIdempotente(
            req.cidadao,
            chave,
            corpo,
            req.originalUrl
        )
        : { conflito: false, existe: false };

    if (pedidoAnterior.conflito) {
        return res.status(409).json({
            erro: 'A mesma chave foi utilizada com um corpo diferente'
        });
    }

    if (pedidoAnterior.existe) {
        res.set('Idempotent-Replayed', 'true');
        res.set(
            'Location',
            '/v1/ocorrencias/' + pedidoAnterior.resposta.ocorrencia.id
        );
    
        return res.status(200).json(
            pedidoAnterior.resposta
        );
    }

    const resultado = reforcarOcorrencia(
        req.params.id,
        req.cidadao
    );

    if (resultado.erro) {
        return res.status(resultado.status).json({
            erro: resultado.erro
        });
    }

    const resposta = {
        resultado: resultado.resultado,
        ocorrencia: resultado.ocorrencia
    };

    // Guardar o pedido e simular perda apenas quando existe chave
    if (chave !== undefined) {
        guardarPedidoIdempotente(
            req.cidadao,
            chave,
            corpo,
            resultado.status,
            resposta,
            req.originalUrl
        );
    
        const identificadorPerda = req.cidadao + ':' + chave;
    
        if (
            process.env.SIMULAR_PERDA_RESPOSTA === '1' &&
            !chavesComPerdaResposta.has(identificadorPerda)
        ) {
            chavesComPerdaResposta.add(identificadorPerda);
            return req.socket.destroy();
        }
    }
    
    res.set(
        'Location',
        '/v1/ocorrencias/' + resultado.ocorrencia.id
    );
    
    return res.status(resultado.status).json(resposta);
});

app.get('/v1/ocorrencias/:id/fotografia', (req, res) => {

    const id = req.params.id;

    // Verificar se a ocorrência existe
    if (!ocorrencias.has(id)) {
        return res.status(404).json({
            erro: 'Ocorrência não encontrada'
        });
    }

    // Procurar a fotografia
    const fotografia = fotografias.get(id);

    if (!fotografia) {
        return res.status(404).json({
            erro: 'Fotografia não encontrada'
        });
    }

    const dadosBase64 = fotografia.split(',')[1];

    const imagem = Buffer.from(dadosBase64, 'base64');

    return res.type('image/jpeg').send(imagem);
});

app.get('/v1/ocorrencias/alteracoes', validarCidadao, (req, res) => {

    if (req.query.desde === undefined) {
        return res.status(400).json({
            erro: 'Parâmetro desde obrigatório'
        });
    }
    
    const desde = Number(req.query.desde);
    
    if (!Number.isInteger(desde) || desde < 0) {
        return res.status(400).json({
            erro: 'Parâmetro desde inválido'
        });
    }

    const resultado = obterAlteracoes(req.cidadao, desde);

    res.json(resultado);
});

app.patch('/v1/admin/ocorrencias/:id', validarAdmin, (req, res) => {

    const { estado } = req.body || {};

    const estadosValidos = ['aberta', 'em-resolucao', 'resolvida'];

    if (!estadosValidos.includes(estado)) {
        return res.status(400).json({
            erro: 'Estado inválido'
        });
    }

    const ocorrencia = alterarEstadoOcorrencia(req.params.id, estado);

    if (!ocorrencia) {
        return res.status(404).json({
            erro: 'Ocorrência não encontrada'
        });
    }

    res.status(200).json(ocorrencia);
});

// Tratamento de erros da API
app.use((err, req, res, next) => {
    if (req.path.startsWith('/v1')) {
        if (err.type === 'entity.parse.failed') {
            return res.status(400).json({
                erro: 'JSON inválido'
            });
        }

        if (err.type === 'entity.too.large') {
            return res.status(400).json({
                erro: 'Corpo do pedido demasiado grande'
            });
        }

        return res.status(500).json({
            erro: 'Erro interno do servidor'
        });
    }

    next(err);
});

// A PWA
app.use(express.static(path.join(__dirname, 'public')));

// Qualquer outra rota: 404
app.use((req, res) => res.status(404).json({ erro: 'Rota inexistente' }));

app.listen(PORT, () => console.log(`Reporta em http://localhost:${PORT}`));
