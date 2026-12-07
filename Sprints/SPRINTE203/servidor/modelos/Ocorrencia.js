'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');

// O _id é o UUID público da ocorrência (campo "id" na API)
const esquema = new mongoose.Schema({
    _id: { type: String, default: () => crypto.randomUUID() },
    categoria: { type: String, required: true },
    descricao: { type: String, required: true },
    localizacao: {
        lat: { type: Number, required: true },
        lng: { type: Number, required: true },
        precisao: { type: Number }
    },
    temFotografia: { type: Boolean, default: false },
    estado: {
        type: String,
        enum: ['aberta', 'em-resolucao', 'resolvida'],
        default: 'aberta'
    },
    comunicacoes: { type: Number, default: 1 },
    criadaEm: { type: Date, default: Date.now },
    atualizadaEm: { type: Date, default: Date.now },
    versao: { type: Number, required: true },

    // Cidadãos que comunicaram ou reforçaram. Nunca sai na API
    // (ver ocorrenciaPublica em servicos/ocorrencias.js)
    cidadaos: { type: [String], default: [] }
}, { versionKey: false });

// Procura de semelhantes e mapa
esquema.index({ categoria: 1, estado: 1 });

// Pull de alterações: ocorrências de um cidadão com versao acima do cursor
esquema.index({ cidadaos: 1, versao: 1 });

module.exports = mongoose.model('Ocorrencia', esquema);