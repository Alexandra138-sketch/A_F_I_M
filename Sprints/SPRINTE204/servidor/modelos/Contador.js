'use strict';

const mongoose = require('mongoose');

// Contador do servidor: o documento { _id: 'versao' } guarda a última versao atribuída
const esquema = new mongoose.Schema({
    _id: { type: String },
    valor: { type: Number, default: 0 }
}, { versionKey: false });

module.exports = mongoose.model('Contador', esquema);