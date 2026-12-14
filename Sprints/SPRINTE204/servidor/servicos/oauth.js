'use strict';

// OAuth 2.0 Authorization Code com PKCE, com o GitHub como fornecedor.
// O servidor faz de intermediário (backend for frontend): o código é trocado
// pelo token aqui, o token só é usado para ler a identidade e é logo esquecido.
// A página só vê o cookie de sessão (HttpOnly), nunca o token do GitHub.

const crypto = require('crypto');
const sessao = require('./sessao');

const COOKIE_OAUTH = 'reporta_oauth';
const CAMINHO_OAUTH = '/v1/auth';        // o cookie temporário só viaja nos pedidos de /v1/auth
const DURACAO_OAUTH = 10 * 60;           // segundos

const GITHUB = {
    autorizar: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    utilizador: 'https://api.github.com/user',
    // Âmbito mínimo: nenhum. Sem âmbitos, o GitHub só dá acesso à informação pública
    // do perfil (id e nome), que é tudo o que o Reporta precisa.
    escopo: ''
};

function configurado() {
    return Boolean(
        process.env.OAUTH_CLIENT_ID &&
        process.env.OAUTH_CLIENT_SECRET &&
        process.env.OAUTH_URL_RETORNO &&
        process.env.SESSAO_SEGREDO
    );
}

// ---------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------

function base64url(buffer) {
    return buffer.toString('base64url');
}

// state: impede que alguém nos faça terminar uma entrada que não começámos (CSRF no retorno).
// code_verifier: segredo que só este servidor conhece; o fornecedor só entrega o token a quem o provar.
// code_challenge = BASE64URL(SHA-256(code_verifier)): o que vai no pedido (S256).
function gerarPkce() {

    const state = base64url(crypto.randomBytes(24));
    const verifier = base64url(crypto.randomBytes(48));   // 64 caracteres (o RFC 7636 pede 43 a 128)
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());

    return { state, verifier, challenge };
}

function iguais(a, b) {

    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));

    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function codificar(objeto) {
    return base64url(Buffer.from(JSON.stringify(objeto)));
}

function descodificar(texto) {

    try {
        const objeto = JSON.parse(Buffer.from(texto, 'base64url').toString('utf8'));

        return objeto && typeof objeto.state === 'string' && typeof objeto.verifier === 'string'
            ? objeto
            : null;

    } catch {
        return null;
    }
}

// ---------------------------------------------------------------
// GET /v1/auth/github/inicio
// ---------------------------------------------------------------

function inicio(req, res) {

    if (!configurado()) {
        return res.status(503).json({ erro: 'Início de sessão não configurado no servidor' });
    }

    const { state, verifier, challenge } = gerarPkce();

    res.append('Set-Cookie', sessao.criarCookie(
        COOKIE_OAUTH,
        codificar({ state, verifier }),
        { path: CAMINHO_OAUTH, maxAge: DURACAO_OAUTH }
    ));

    const parametros = new URLSearchParams({
        response_type: 'code',
        client_id: process.env.OAUTH_CLIENT_ID,
        redirect_uri: process.env.OAUTH_URL_RETORNO,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256'
    });

    if (GITHUB.escopo) {
        parametros.set('scope', GITHUB.escopo);
    }

    return res.redirect(302, GITHUB.autorizar + '?' + parametros.toString());
}

// ---------------------------------------------------------------
// Troca do código e leitura da conta (só no servidor)
// ---------------------------------------------------------------

async function trocarCodigo(code, verifier) {

    const resposta = await fetch(GITHUB.token, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json'
        },
        body: new URLSearchParams({
            client_id: process.env.OAUTH_CLIENT_ID,
            client_secret: process.env.OAUTH_CLIENT_SECRET,
            code,
            redirect_uri: process.env.OAUTH_URL_RETORNO,
            code_verifier: verifier
        }).toString(),
        signal: AbortSignal.timeout(10000)
    });

    const dados = await resposta.json().catch(() => ({}));

    if (!resposta.ok || dados.error || !dados.access_token) {
        throw new Error('troca do código recusada: ' + (dados.error || resposta.status));
    }

    return dados.access_token;
}

async function lerConta(token) {

    const resposta = await fetch(GITHUB.utilizador, {
        headers: {
            'Authorization': 'Bearer ' + token,
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'reporta'
        },
        signal: AbortSignal.timeout(10000)
    });

    if (!resposta.ok) {
        throw new Error('leitura da conta recusada: ' + resposta.status);
    }

    const conta = await resposta.json();

    if (!Number.isInteger(conta.id)) {
        throw new Error('resposta do GitHub sem identificador');
    }

    return {
        cidadao: 'github:' + conta.id,
        nome: String(conta.name || conta.login || 'Conta GitHub').slice(0, 80)
    };
}

// ---------------------------------------------------------------
// GET /v1/auth/github/retorno
// ---------------------------------------------------------------

async function retorno(req, res) {

    const guardado = descodificar(sessao.lerCookies(req)[COOKIE_OAUTH]);

    // O cookie temporário apaga-se sempre, aconteça o que acontecer a seguir
    res.append('Set-Cookie', sessao.apagarCookie(COOKIE_OAUTH, CAMINHO_OAUTH));

    const { state, code, error } = req.query;

    // 400 sem criar sessão: state em falta ou diferente do que foi guardado no início
    if (!guardado || typeof state !== 'string' || !iguais(state, guardado.state)) {
        return res.status(400).json({ erro: 'state inválido ou em falta' });
    }

    // A pessoa recusou no GitHub (?error=access_denied): volta à aplicação com um aviso
    if (typeof error === 'string') {
        return res.redirect(302, '/?login=recusado');
    }

    if (typeof code !== 'string' || code === '') {
        return res.status(400).json({ erro: 'Código em falta' });
    }

    let conta;

    try {
        const token = await trocarCodigo(code, guardado.verifier);

        conta = await lerConta(token);   // o token não é guardado em lado nenhum

    } catch (erro) {
        console.error('[oauth] falhou:', erro.message);
        return res.redirect(302, '/?login=falhou');
    }

    sessao.criarSessao(res, { cidadao: conta.cidadao, fornecedor: 'github', nome: conta.nome });

    return res.redirect(302, '/?login=ok');
}

// ---------------------------------------------------------------
// GET /v1/sessao  e  DELETE /v1/sessao
// ---------------------------------------------------------------

function sessaoAtual(req, res) {

    const lida = sessao.lerSessao(req);

    if (lida.estado === 'valida') {
        return res.json({ autenticado: true, ...lida.sessao });
    }

    // Cookie estragado ou expirado: apaga-se e responde-se que não há sessão
    if (lida.estado === 'invalida') {
        sessao.terminarSessao(res);
    }

    return res.json({ autenticado: false });
}

function terminarSessao(req, res) {

    sessao.terminarSessao(res);

    return res.status(204).end();
}

module.exports = {
    configurado,
    gerarPkce,
    inicio,
    retorno,
    sessaoAtual,
    terminarSessao
};
