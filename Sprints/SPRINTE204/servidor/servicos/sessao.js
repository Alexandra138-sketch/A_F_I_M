'use strict';

// Sessão do cidadão autenticado: um JWT assinado com SESSAO_SEGREDO, num cookie
// HttpOnly. O cookie nunca contém o token do fornecedor (GitHub), só a identidade
// da conta ("github:<id>"), o nome para mostrar e a expiração.

const jwt = require('jsonwebtoken');

const COOKIE_SESSAO = 'reporta_sessao';

// 8 horas por omissão; SESSAO_DURACAO_SEGUNDOS permite um valor curto para ensaiar a expiração
function duracaoDaSessao() {

    const n = Number(process.env.SESSAO_DURACAO_SEGUNDOS);

    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 8 * 60 * 60;
}

// Lê o cabeçalho Cookie sem bibliotecas: "a=1; b=2" -> { a: '1', b: '2' }
function lerCookies(req) {

    const cabecalho = req.get('Cookie');
    const cookies = {};

    if (!cabecalho) {
        return cookies;
    }

    for (const parte of cabecalho.split(';')) {

        const i = parte.indexOf('=');

        if (i < 0) {
            continue;
        }

        const nome = parte.slice(0, i).trim();
        const valor = parte.slice(i + 1).trim();

        if (nome && !(nome in cookies)) {
            try {
                cookies[nome] = decodeURIComponent(valor);
            } catch {
                cookies[nome] = valor;
            }
        }
    }

    return cookies;
}

// Todos os cookies do Reporta: HttpOnly (o JavaScript da página não os lê),
// Secure (o localhost conta como contexto seguro) e SameSite=Lax.
function criarCookie(nome, valor, { path = '/', maxAge }) {

    return nome + '=' + encodeURIComponent(valor)
        + '; Path=' + path
        + '; Max-Age=' + maxAge
        + '; HttpOnly; Secure; SameSite=Lax';
}

function apagarCookie(nome, path = '/') {

    return nome + '=; Path=' + path
        + '; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax';
}

function criarSessao(res, { cidadao, fornecedor, nome }) {

    const duracao = duracaoDaSessao();

    const token = jwt.sign(
        { sub: cidadao, fornecedor, nome },
        process.env.SESSAO_SEGREDO,
        { algorithm: 'HS256', expiresIn: duracao }
    );

    res.append('Set-Cookie', criarCookie(COOKIE_SESSAO, token, { maxAge: duracao }));
}

function terminarSessao(res) {
    res.append('Set-Cookie', apagarCookie(COOKIE_SESSAO));
}

// Devolve { estado: 'sem-cookie' }
//      ou { estado: 'invalida' }       (assinatura errada, expirada, malformada)
//      ou { estado: 'valida', sessao: { cidadao, fornecedor, nome, expiraEm } }
function lerSessao(req) {

    const token = lerCookies(req)[COOKIE_SESSAO];

    if (!token) {
        return { estado: 'sem-cookie' };
    }

    if (!process.env.SESSAO_SEGREDO) {
        return { estado: 'invalida' };
    }

    try {
        const dados = jwt.verify(token, process.env.SESSAO_SEGREDO, { algorithms: ['HS256'] });

        if (typeof dados.sub !== 'string' || !dados.sub.includes(':')) {
            return { estado: 'invalida' };
        }

        return {
            estado: 'valida',
            sessao: {
                cidadao: dados.sub,
                fornecedor: dados.fornecedor,
                nome: dados.nome,
                expiraEm: new Date(dados.exp * 1000).toISOString()
            }
        };

    } catch {
        return { estado: 'invalida' };
    }
}

module.exports = {
    COOKIE_SESSAO,
    duracaoDaSessao,
    lerCookies,
    criarCookie,
    apagarCookie,
    criarSessao,
    terminarSessao,
    lerSessao
};
