'use strict';

const mongoose = require('mongoose');

// Fotografia JPEG guardada à parte. O _id é o id da ocorrência
const esquema = new mongoose.Schema({
    _id: { type: String },
    dados: { type: Buffer, required: true }
}, { versionKey: false });

module.exports = mongoose.model('Fotografia', esquema);