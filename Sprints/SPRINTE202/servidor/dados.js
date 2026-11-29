'use strict';

const fs = require('fs');
const path = require('path');

// Caminho do ficheiro JSON
const ficheiro = path.join(__dirname, 'dados', 'ocorrencias.json');

// Estrutura em memória
const ocorrencias = new Map();

// Estrutura em memória para guardar fotografias
const fotografias = new Map();

// Carregar ocorrências do ficheiro JSON
function carregarOcorrencias() {

    const dados = JSON.parse(fs.readFileSync(ficheiro, 'utf8'));

    ocorrencias.clear();

    for (const ocorrencia of dados) {
        ocorrencias.set(ocorrencia.id, ocorrencia);
    }
}

// Guardar ocorrências no ficheiro JSON
function guardarOcorrencias() {

    const dados = Array.from(ocorrencias.values());

    fs.writeFileSync(
        ficheiro,
        JSON.stringify(dados, null, 2),
        'utf8'
    );
}

module.exports = {
    ocorrencias,
    fotografias,
    carregarOcorrencias,
    guardarOcorrencias
};
