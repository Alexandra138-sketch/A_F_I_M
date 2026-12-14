'use strict';

const crypto = require('crypto');
const ChaveIdempotencia = require('../modelos/ChaveIdempotencia');

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function uuidValido(chave) {
    return typeof chave === 'string' && FORMATO_UUID.test(chave);
}

// Identifica o pedido (recurso + corpo). Mesmo corpo => mesma impressão
function impressaoDoPedido(recurso, corpo) {
    return crypto
        .createHash('sha256')
        .update(recurso + '\n' + JSON.stringify(corpo))
        .digest('hex');
}

// Devolve a chave guardada (ou null)
function procurarChave(cidadao, chave) {
    return ChaveIdempotencia.findOne({ cidadao, chave }).lean();
}

// Devolve true se gravou; false se a chave já existia (código 11000)
async function guardarChave(cidadao, chave, pedido, status, resposta) {
    try {
        await ChaveIdempotencia.create({ cidadao, chave, pedido, status, resposta });
        return true;
    } catch (erro) {
        if (erro.code === 11000) {
            return false;
        }
        throw erro;
    }
}

module.exports = {
    uuidValido,
    impressaoDoPedido,
    procurarChave,
    guardarChave
};