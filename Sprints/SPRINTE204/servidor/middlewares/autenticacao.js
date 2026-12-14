'use strict';

const { lerSessao, terminarSessao } = require('../servicos/sessao');

const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Só X-Cidadao (o cidadão anónimo, identificado pelo UUID do dispositivo)
function validarCidadao(req, res, next) {

    const cidadao = req.get('X-Cidadao');

    if (!cidadao || !UUID_VALIDO.test(cidadao)) {
        return res.status(401).json({
            erro: 'Cabeçalho X-Cidadao em falta ou inválido'
        });
    }

    // Guardar o identificador para utilização posterior
    req.cidadao = cidadao;

    next();
}

// Quem faz o pedido, por esta ordem:
//   1. cookie de sessão válido   -> a conta ("github:<id>")
//   2. sem cookie de sessão      -> X-Cidadao (anónimo)
//   3. cookie inválido/expirado  -> 401, mesmo que venha X-Cidadao: assim a sessão que
//                                   caducou nunca passa, sem aviso, a contar como anónima
// O UUID de X-Cidadao nunca contém ":", logo um anónimo não consegue passar-se por uma conta.
function identificarCidadao(req, res, next) {

    const lida = lerSessao(req);

    if (lida.estado === 'valida') {
        req.cidadao = lida.sessao.cidadao;
        req.autenticado = true;
        return next();
    }

    if (lida.estado === 'invalida') {
        terminarSessao(res);
        return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
    }

    return validarCidadao(req, res, next);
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

module.exports = { validarCidadao, identificarCidadao, validarAdmin };
