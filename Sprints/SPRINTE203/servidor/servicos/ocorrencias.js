'use strict';

const crypto = require('crypto');
const Ocorrencia = require('../modelos/Ocorrencia');
const Fotografia = require('../modelos/Fotografia');
const Contador = require('../modelos/Contador');
const { categorias } = require('../config/categorias');
const { distanciaEmMetros } = require('../geo');

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LIMITE_FOTOGRAFIA = 300 * 1024;

// ---------------------------------------------------------------
// Versão (cursor de sincronização)
// ---------------------------------------------------------------

// Atómico no MongoDB: $inc + upsert num só findOneAndUpdate.
// Nunca "ler -> somar -> gravar". Pode haver "buracos" na sequência
// (uma versão pedida e não usada), o que não faz mal ao cursor.
async function proximaVersao() {

    const contador = await Contador.findOneAndUpdate(
        { _id: 'versao' },
        { $inc: { valor: 1 } },
        { upsert: true, returnDocument: 'after' }
    );

    return contador.valor;
}

// ---------------------------------------------------------------
// Serialização de POST /v1/ocorrencias (fila de promessas por categoria)
// ---------------------------------------------------------------

// Com await entre "procurar" e "escrever", dois pedidos podiam procurar
// ao mesmo tempo, não ver nada e criar duas ocorrências. Cada categoria
// tem uma "fila": uma tarefa só começa quando a anterior terminou.
// Só vale com UM processo Node (ver registo.md).
const filas = new Map();

function emSerie(chave, tarefa) {

    const anterior = filas.get(chave) || Promise.resolve();

    // "cauda" nunca rejeita, para uma falha não bloquear a fila
    const atual = anterior.then(tarefa);
    const cauda = atual.catch(() => {});

    filas.set(chave, cauda);

    cauda.then(() => {
        if (filas.get(chave) === cauda) {
            filas.delete(chave);
        }
    });

    return atual;
}

// ---------------------------------------------------------------
// Deteção de duplicados
// ---------------------------------------------------------------

// Função PURA: não toca na base de dados. Recebe as candidatas já lidas
// e decide com distanciaEmMetros e o raio da categoria.
function procurarSemelhantes(categoria, localizacao, excluir = [], candidatas = []) {

    const categoriaSelecionada = categorias.find(
        c => c.id === categoria
    );

    if (!categoriaSelecionada) {
        return [];
    }

    return candidatas
        .filter(ocorrencia =>
            ocorrencia.categoria === categoria &&
            ocorrencia.estado !== 'resolvida' &&
            !excluir.includes(ocorrencia._id)
        )
        .map(ocorrencia => ({
            ocorrencia,
            distancia: distanciaEmMetros(
                localizacao,
                ocorrencia.localizacao
            )
        }))
        .filter(resultado =>
            resultado.distancia <= categoriaSelecionada.raio
        )
        .sort((a, b) => a.distancia - b.distancia);
}

// Lê da base as candidatas: mesma categoria, não resolvidas, sem as recusadas
function lerCandidatas(categoria, excluir = []) {
    return Ocorrencia.find({
        categoria,
        estado: { $ne: 'resolvida' },
        _id: { $nin: excluir }
    }).lean();
}

// Lê as candidatas e deixa a função pura decidir
async function buscarSemelhantes(categoria, localizacao, excluir = []) {

    const candidatas = await lerCandidatas(categoria, excluir);

    return procurarSemelhantes(categoria, localizacao, excluir, candidatas);
}

// ---------------------------------------------------------------
// Validações (síncronas, não precisam da base de dados)
// ---------------------------------------------------------------

function validarFotografia(fotografia) {

    if (typeof fotografia !== 'string') {
        return false;
    }

    const formatoValido = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

    if (!formatoValido.test(fotografia)) {
        return false;
    }

    const dadosBase64 = fotografia.split(',')[1];

    return Buffer.from(dadosBase64, 'base64').length <= LIMITE_FOTOGRAFIA;
}

function validarNovaOcorrencia(dados) {

    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
        return false;
    }

    if (!categorias.some(c => c.id === dados.categoria)) {
        return false;
    }

    if (
        typeof dados.descricao !== 'string' ||
        dados.descricao.length < 10 ||
        dados.descricao.length > 500
    ) {
        return false;
    }

    const l = dados.localizacao;

    if (
        !l ||
        typeof l !== 'object' ||
        typeof l.lat !== 'number' ||
        typeof l.lng !== 'number' ||
        !Number.isFinite(l.lat) ||
        !Number.isFinite(l.lng) ||
        l.lat < -90 || l.lat > 90 ||
        l.lng < -180 || l.lng > 180
    ) {
        return false;
    }

    if (
        l.precisao !== undefined &&
        l.precisao !== null &&
        (
            typeof l.precisao !== 'number' ||
            !Number.isFinite(l.precisao) ||
            l.precisao < 0
        )
    ) {
        return false;
    }

    if (
        dados.recusadas !== undefined &&
        (
            !Array.isArray(dados.recusadas) ||
            !dados.recusadas.every(id =>
                typeof id === 'string' && FORMATO_UUID.test(id)
            )
        )
    ) {
        return false;
    }

    if (
        dados.fotografia !== undefined &&
        !validarFotografia(dados.fotografia)
    ) {
        return false;
    }

    return true;
}

// ---------------------------------------------------------------
// Conversão para o esquema "Ocorrencia" do contrato
// ---------------------------------------------------------------

// Aceita um documento lean ou toObject(). Lista os campos um a um,
// por isso "cidadaos" nunca sai na API.
function ocorrenciaPublica(o) {

    const localizacao = {
        lat: o.localizacao.lat,
        lng: o.localizacao.lng
    };

    if (o.localizacao.precisao !== undefined) {
        localizacao.precisao = o.localizacao.precisao;
    }

    return {
        id: o._id,
        categoria: o.categoria,
        descricao: o.descricao,
        localizacao,
        temFotografia: o.temFotografia,
        estado: o.estado,
        comunicacoes: o.comunicacoes,
        criadaEm: new Date(o.criadaEm).toISOString(),
        atualizadaEm: new Date(o.atualizadaEm).toISOString(),
        versao: o.versao
    };
}

// ---------------------------------------------------------------
// Fotografias
// ---------------------------------------------------------------

function guardarFotografia(id, dataUrl) {

    const imagem = Buffer.from(dataUrl.split(',')[1], 'base64');

    return Fotografia.updateOne(
        { _id: id },
        { $set: { dados: imagem } },
        { upsert: true }
    );
}

async function obterFotografia(id) {

    if (!(await Ocorrencia.exists({ _id: id }))) {
        return { status: 404, erro: 'Ocorrência não encontrada' };
    }

    const fotografia = await Fotografia.findById(id);

    if (!fotografia) {
        return { status: 404, erro: 'Fotografia não encontrada' };
    }

    return { imagem: Buffer.from(fotografia.dados) };
}

// ---------------------------------------------------------------
// Reforço (uma única operação atómica)
// ---------------------------------------------------------------

// Só altera se o cidadão ainda NÃO consta e a ocorrência NÃO está resolvida.
// O resultado da operação decide entre reforçada, já comunicada e 410.
async function tentarReforcar(id, cidadao, fotografia) {

    const versao = await proximaVersao();

    const alteracoes = {
        atualizadaEm: new Date(),
        versao
    };

    if (fotografia) {
        alteracoes.temFotografia = true;
    }

    const reforcada = await Ocorrencia.findOneAndUpdate(
        {
            _id: id,
            estado: { $ne: 'resolvida' },
            cidadaos: { $ne: cidadao }
        },
        {
            $inc: { comunicacoes: 1 },
            $addToSet: { cidadaos: cidadao },
            $set: alteracoes
        },
        { returnDocument: 'after', lean: true }
    );

    if (reforcada) {

        if (fotografia) {
            await guardarFotografia(id, fotografia);
        }

        return { resultado: 'reforcada', ocorrencia: reforcada };
    }

    // Nada foi alterado: perceber porquê
    const atual = await Ocorrencia.findById(id).lean();

    if (!atual) {
        return { motivo: 'inexistente' };
    }

    if (atual.estado === 'resolvida') {
        return { motivo: 'resolvida' };
    }

    return { resultado: 'ja-comunicada', ocorrencia: atual };
}

// POST /v1/ocorrencias/:id/reforcos
async function reforcarOcorrencia(id, cidadao) {

    const r = await tentarReforcar(id, cidadao);

    if (r.motivo === 'inexistente') {
        return { status: 404, erro: 'Ocorrência não encontrada' };
    }

    if (r.motivo === 'resolvida') {
        return { status: 410, erro: 'A ocorrência já está resolvida' };
    }

    return {
        status: r.resultado === 'reforcada' ? 201 : 200,
        resultado: r.resultado,
        ocorrencia: ocorrenciaPublica(r.ocorrencia)
    };
}

// ---------------------------------------------------------------
// POST /v1/ocorrencias: criar ou reforçar
// ---------------------------------------------------------------

function criarOuReforcarOcorrencia(dados, cidadao) {

    // Toda a secção procurar -> decidir -> escrever corre em série por categoria
    return emSerie(dados.categoria, async () => {

        const semelhantes = await buscarSemelhantes(
            dados.categoria,
            dados.localizacao,
            dados.recusadas || []
        );

        // A mais próxima primeiro. Só passa à seguinte se a primeira
        // tiver sido resolvida entretanto.
        for (const { ocorrencia } of semelhantes) {

            const r = await tentarReforcar(
                ocorrencia._id,
                cidadao,
                dados.fotografia
            );

            if (r.motivo) {
                continue;
            }

            return {
                status: 200,
                resultado: r.resultado,
                ocorrencia: ocorrenciaPublica(r.ocorrencia)
            };
        }

        // Nenhuma semelhante: criar
        const id = crypto.randomUUID();

        if (dados.fotografia) {
            await guardarFotografia(id, dados.fotografia);
        }

        const agora = new Date();

        const criada = await Ocorrencia.create({
            _id: id,
            categoria: dados.categoria,
            descricao: dados.descricao,
            localizacao: dados.localizacao,
            temFotografia: !!dados.fotografia,
            estado: 'aberta',
            comunicacoes: 1,
            criadaEm: agora,
            atualizadaEm: agora,
            versao: await proximaVersao(),
            cidadaos: [cidadao]
        });

        return {
            status: 201,
            resultado: 'criada',
            ocorrencia: ocorrenciaPublica(criada.toObject())
        };
    });
}

// ---------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------

async function obterOcorrenciasNaArea(bbox) {

    const [minLng, minLat, maxLng, maxLat] = bbox;

    const resultado = await Ocorrencia.find({
        estado: { $ne: 'resolvida' },
        'localizacao.lng': { $gte: minLng, $lte: maxLng },
        'localizacao.lat': { $gte: minLat, $lte: maxLat }
    }).sort({ criadaEm: 1 }).lean();

    return resultado.map(ocorrenciaPublica);
}

// Ocorrências que o cidadão comunicou ou reforçou, com versao acima do cursor
async function obterAlteracoes(cidadao, desde) {

    const resultado = await Ocorrencia.find({
        cidadaos: cidadao,
        versao: { $gt: desde }
    }).sort({ versao: 1 }).lean();

    const cursor = resultado.length > 0
        ? resultado[resultado.length - 1].versao
        : desde;

    return {
        ocorrencias: resultado.map(ocorrenciaPublica),
        cursor
    };
}

// PATCH de administração
async function alterarEstadoOcorrencia(id, estado) {

    if (!(await Ocorrencia.exists({ _id: id }))) {
        return null;
    }

    const alterada = await Ocorrencia.findOneAndUpdate(
        { _id: id },
        {
            $set: {
                estado,
                atualizadaEm: new Date(),
                versao: await proximaVersao()
            }
        },
        { returnDocument: 'after', lean: true }
    );

    return alterada ? ocorrenciaPublica(alterada) : null;
}

module.exports = {
    procurarSemelhantes,
    buscarSemelhantes,
    validarNovaOcorrencia,
    criarOuReforcarOcorrencia,
    reforcarOcorrencia,
    ocorrenciaPublica,
    obterFotografia,
    obterOcorrenciasNaArea,
    obterAlteracoes,
    alterarEstadoOcorrencia
};