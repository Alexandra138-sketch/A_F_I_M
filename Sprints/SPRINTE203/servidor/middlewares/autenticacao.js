'use strict';

function validarCidadao(req, res, next) {

    const cidadao = req.get('X-Cidadao');

    // Verificar se existe um UUID válido
    const uuidValido = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!cidadao || !uuidValido.test(cidadao)) {
        return res.status(401).json({
            erro: 'Cabeçalho X-Cidadao em falta ou inválido'
        });
    }

    // Guardar o identificador para utilização posterior
    req.cidadao = cidadao;

    next();
}

function validarAdmin(req, res, next) {

    const token = req.get('X-Admin-Token');

    if (!token || token !== process.env.ADMIN_TOKEN) {
        return res.status(403).json({
            erro: 'Cabeçalho X-Admin-Token em falta ou inválido'
        });
    }

    next();
}

module.exports = { validarCidadao, validarAdmin };
