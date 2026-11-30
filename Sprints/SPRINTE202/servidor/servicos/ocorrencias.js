'use strict';

const crypto = require('crypto');

const {
    ocorrencias,
    fotografias,
    guardarOcorrencias
} = require('../dados');

const { categorias } = require('../config/categorias');
const { distanciaEmMetros } = require('../geo');

// Procurar ocorrências semelhantes
function procurarSemelhantes(categoria, localizacao, excluir = []) {

    // Obter o raio da categoria
    const categoriaSelecionada = categorias.find(
        c => c.id === categoria
    );

    if (!categoriaSelecionada) {
        return [];
    }

    // Procurar ocorrências da mesma categoria
    const semelhantes = Array.from(ocorrencias.values())
        .filter(ocorrencia =>
            ocorrencia.categoria === categoria &&
            ocorrencia.estado !== 'resolvida' &&
            !excluir.includes(ocorrencia.id)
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

    return semelhantes;
}

// Validar os dados de uma nova ocorrência
function validarNovaOcorrencia(dados) {

    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
        return false;
    }

    // Verificar categoria
    const categoriaValida = categorias.some(
        c => c.id === dados.categoria
    );

    if (!categoriaValida) {
        return false;
    }

    // Verificar descrição
    if (
        typeof dados.descricao !== 'string' ||
        dados.descricao.length < 10 ||
        dados.descricao.length > 500
    ) {
        return false;
    }

    // Verificar localização
    if (
        !dados.localizacao ||
        typeof dados.localizacao !== 'object' ||
        typeof dados.localizacao.lat !== 'number' ||
        typeof dados.localizacao.lng !== 'number' ||
        !Number.isFinite(dados.localizacao.lat) ||
        !Number.isFinite(dados.localizacao.lng) ||
        dados.localizacao.lat < -90 ||
        dados.localizacao.lat > 90 ||
        dados.localizacao.lng < -180 ||
        dados.localizacao.lng > 180
    ) {
        return false;
    }

    // Verificar precisão, caso exista
    if (
        dados.localizacao.precisao !== undefined &&
        dados.localizacao.precisao !== null &&
        (
            typeof dados.localizacao.precisao !== 'number' ||
            !Number.isFinite(dados.localizacao.precisao) ||
            dados.localizacao.precisao < 0
        )
    ) {
        return false;
    }

    // Verificar recusadas, caso exista
    if (
        dados.recusadas !== undefined &&
        (
            !Array.isArray(dados.recusadas) ||
            !dados.recusadas.every(id =>
                typeof id === 'string' &&
                /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
            )
        )
    ) {
        return false;
    }

    // Verificar fotografia, caso exista
    if (
        dados.fotografia !== undefined &&
        !validarFotografia(dados.fotografia)
    ) {
        return false;
    }

    return true;
}

// Obter a próxima versão
function obterNovaVersao() {

    let maiorVersao = 0;

    for (const ocorrencia of ocorrencias.values()) {
        if (ocorrencia.versao > maiorVersao) {
            maiorVersao = ocorrencia.versao;
        }
    }

    return maiorVersao + 1;
}

// Remover os dados internos da ocorrência
function ocorrenciaPublica(ocorrencia) {

    const { _cidadaos, _alteracoes, ...dadosPublicos } = ocorrencia;

    return dadosPublicos;
}

// Criar uma ocorrência ou reforçar uma existente
function criarOuReforcarOcorrencia(dados, cidadao) {

    const recusadas = dados.recusadas || [];

    // Procurar ocorrências semelhantes
    const semelhantes = procurarSemelhantes(
        dados.categoria,
        dados.localizacao,
        recusadas
    );

    const agora = new Date().toISOString();

    // Se existir uma ocorrência semelhante
    if (semelhantes.length > 0) {

        const ocorrencia = semelhantes[0].ocorrencia;

        // Verificar se este cidadão já comunicou a ocorrência
        if (!ocorrencia._cidadaos) {
            ocorrencia._cidadaos = [];
        }

        if (ocorrencia._cidadaos.includes(cidadao)) {
            return {
                status: 200,
                resultado: 'ja-comunicada',
                ocorrencia: ocorrenciaPublica(ocorrencia)
            };
        }

        // Registar a comunicação deste cidadão
        ocorrencia._cidadaos.push(cidadao);

        // Atualizar os dados da ocorrência
        ocorrencia.comunicacoes++;
        ocorrencia.atualizadaEm = agora;
        ocorrencia.versao = obterNovaVersao();

        // Registar a alteração
        if (!ocorrencia._alteracoes) {
            ocorrencia._alteracoes = [];
        }
        
        ocorrencia._alteracoes.push({
            cidadao: cidadao,
            versao: ocorrencia.versao
        });

        // Guardar fotografia, caso exista
        if (dados.fotografia) {
            guardarFotografia(ocorrencia.id, dados.fotografia);
            ocorrencia.temFotografia = true;
        }

        guardarOcorrencias();

        return {
            status: 200,
            resultado: 'reforcada',
            ocorrencia: ocorrenciaPublica(ocorrencia)
        };
    }

    // Não existe nenhuma ocorrência semelhante: criar uma nova
    const novaOcorrencia = {
        id: crypto.randomUUID(),
        categoria: dados.categoria,
        descricao: dados.descricao,
        localizacao: dados.localizacao,
        temFotografia: !!dados.fotografia,
        estado: 'aberta',
        comunicacoes: 1,
        criadaEm: agora,
        atualizadaEm: agora,
        versao: obterNovaVersao(),
        _cidadaos: [cidadao],
        _alteracoes: [
            {
                cidadao: cidadao,
                versao: obterNovaVersao()
            }
        ]
    };

    ocorrencias.set(novaOcorrencia.id, novaOcorrencia);
    
    // Guardar fotografia, caso exista
    if (dados.fotografia) {
        guardarFotografia(novaOcorrencia.id, dados.fotografia);
    }
    
    guardarOcorrencias();

    return {
        status: 201,
        resultado: 'criada',
        ocorrencia: ocorrenciaPublica(novaOcorrencia)
    };
}

// Reforçar diretamente uma ocorrência
function reforcarOcorrencia(id, cidadao) {

    // Procurar a ocorrência pelo ID
    const ocorrencia = ocorrencias.get(id);

    // Verificar se existe
    if (!ocorrencia) {
        return {
            status: 404,
            erro: 'Ocorrência não encontrada'
        };
    }

    // Verificar se está resolvida
    if (ocorrencia.estado === 'resolvida') {
        return {
            status: 410,
            erro: 'A ocorrência já está resolvida'
        };
    }

    // Verificar se o cidadão já comunicou esta ocorrência
    if (!ocorrencia._cidadaos) {
        ocorrencia._cidadaos = [];
    }

    if (ocorrencia._cidadaos.includes(cidadao)) {
        return {
            status: 200,
            resultado: 'ja-comunicada',
            ocorrencia: ocorrenciaPublica(ocorrencia)
        };
    }

    // Registar o reforço
    ocorrencia._cidadaos.push(cidadao);
    ocorrencia.comunicacoes++;
    ocorrencia.atualizadaEm = new Date().toISOString();
    ocorrencia.versao = obterNovaVersao();

    // Registar a alteração
    if (!ocorrencia._alteracoes) {
        ocorrencia._alteracoes = [];
    }
    
    ocorrencia._alteracoes.push({
        cidadao: cidadao,
        versao: ocorrencia.versao
    });

    guardarOcorrencias();

    return {
        status: 201,
        resultado: 'reforcada',
        ocorrencia: ocorrenciaPublica(ocorrencia)
    };
}

// Validar uma fotografia JPEG
function validarFotografia(fotografia) {

    if (typeof fotografia !== 'string') {
        return false;
    }

    const formatoValido = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

    if (!formatoValido.test(fotografia)) {
        return false;
    }

    const dadosBase64 = fotografia.split(',')[1];

    const tamanho = Buffer.from(dadosBase64, 'base64').length;

    return tamanho <= 300 * 1024;
}

// Guardar a fotografia de uma ocorrência
function guardarFotografia(id, fotografia) {

    // Verificar se é uma Data URL JPEG
    if (
        typeof fotografia !== 'string' ||
        !fotografia.startsWith('data:image/jpeg;base64,')
    ) {
        return false;
    }

    const dadosBase64 = fotografia.split(',')[1];

    const tamanho = Buffer.from(dadosBase64, 'base64').length;

    // Verificar se ultrapassa 300 KB
    if (tamanho > 300 * 1024) {
        return false;
    }

    // Guardar a fotografia associada ao ID da ocorrência
    fotografias.set(id, fotografia);

    return true;
}

function obterOcorrenciasNaArea(bbox) {

    const [minLng, minLat, maxLng, maxLat] = bbox;

    const resultado = Array.from(ocorrencias.values())
        .filter(ocorrencia =>
            ocorrencia.estado !== 'resolvida' &&
            ocorrencia.localizacao.lng >= minLng &&
            ocorrencia.localizacao.lng <= maxLng &&
            ocorrencia.localizacao.lat >= minLat &&
            ocorrencia.localizacao.lat <= maxLat
        )
        .map(ocorrencia => ocorrenciaPublica(ocorrencia));

    return resultado;
}

// Obter alterações de um cidadão desde determinada versão
function obterAlteracoes(cidadao, desde) {

    const resultado = [];
    let cursor = desde;

    for (const ocorrencia of ocorrencias.values()) {

        if (!ocorrencia._alteracoes) {
            continue;
        }

        const alteracoes = ocorrencia._alteracoes.filter(alteracao =>
            alteracao.cidadao === cidadao &&
            alteracao.versao > desde
        );

        if (alteracoes.length > 0) {
            resultado.push(ocorrenciaPublica(ocorrencia));

            for (const alteracao of alteracoes) {
                if (alteracao.versao > cursor) {
                    cursor = alteracao.versao;
                }
            }
        }
    }

    return {
        ocorrencias: resultado,
        cursor: cursor
    };
}

// Alterar o estado de uma ocorrência
function alterarEstadoOcorrencia(id, estado) {

    const ocorrencia = ocorrencias.get(id);

    if (!ocorrencia) {
        return null;
    }

    ocorrencia.estado = estado;
    ocorrencia.atualizadaEm = new Date().toISOString();
    ocorrencia.versao = obterNovaVersao();

    if (!ocorrencia._alteracoes) {
        ocorrencia._alteracoes = [];
    }

    for (const cidadao of (ocorrencia._cidadaos || [])) {
        ocorrencia._alteracoes.push({
            cidadao: cidadao,
            versao: ocorrencia.versao
        });
    }

    guardarOcorrencias();

    return ocorrenciaPublica(ocorrencia);
}

module.exports = {
    procurarSemelhantes,
    validarNovaOcorrencia,
    criarOuReforcarOcorrencia,
    reforcarOcorrencia,
    guardarFotografia,
    validarFotografia,
    obterNovaVersao,
    ocorrenciaPublica,
    obterOcorrenciasNaArea,
    obterAlteracoes,
    alterarEstadoOcorrencia
};