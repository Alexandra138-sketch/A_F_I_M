'use strict';

const mongoose = require('mongoose');

const esquema = new mongoose.Schema({
    cidadao: { type: String, required: true },
    chave: { type: String, required: true },

    // SHA-256 do recurso + corpo recebido (para detetar "mesma chave, outro corpo")
    pedido: { type: String, required: true },

    // O que foi respondido na primeira vez
    status: { type: Number, required: true },
    resposta: { type: mongoose.Schema.Types.Mixed, required: true },

    criadaEm: { type: Date, default: Date.now }
}, { versionKey: false });

// Uma chave por cidadão: a segunda gravação falha com o código 11000
esquema.index({ cidadao: 1, chave: 1 }, { unique: true });

// O MongoDB apaga a chave 24 h depois de criadaEm
esquema.index({ criadaEm: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

module.exports = mongoose.model('ChaveIdempotencia', esquema);