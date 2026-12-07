// Uso (com o servidor a correr):  node teste-concorrencia.js [http://localhost:3000]
const base = process.argv[2] || 'http://localhost:3000';

// Sítio diferente em cada execução, para não apanhar ocorrências de testes anteriores
const lat = 40 + Math.random() / 10;
const lng = -7 - Math.random() / 10;

async function pedir(caminho, cidadao, corpo) {
    const r = await fetch(base + caminho, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Cidadao': cidadao },
        body: JSON.stringify(corpo || {})
    });
    return { status: r.status, ...(await r.json()) };
}

const comunicar = (cidadao) => pedir('/v1/ocorrencias', cidadao, {
    categoria: 'buraco',
    descricao: 'Buraco de teste de concorrência',
    localizacao: { lat, lng }
});

(async () => {

    // 1. Dois cidadãos diferentes, ao mesmo tempo, o mesmo buraco
    const [a, b] = await Promise.all([
        comunicar(crypto.randomUUID()),
        comunicar(crypto.randomUUID())
    ]);

    console.log('Pedido A:', a.status, a.resultado, a.ocorrencia.id);
    console.log('Pedido B:', b.status, b.resultado, b.ocorrencia.id);
    console.log(a.ocorrencia.id === b.ocorrencia.id
        ? 'OK: uma só ocorrência'
        : 'ERRO: duas ocorrências!');

    // 2. O mesmo cidadão reforça 10 vezes ao mesmo tempo
    const cidadao = crypto.randomUUID();
    const reforcos = await Promise.all(
        Array.from({ length: 10 }, () =>
            pedir(`/v1/ocorrencias/${a.ocorrencia.id}/reforcos`, cidadao))
    );

    const comunicacoes = Math.max(...reforcos.map(r => r.ocorrencia.comunicacoes));
    const resultados = reforcos.map(r => r.resultado);

    console.log('Reforços:', resultados.filter(r => r === 'reforcada').length,
        'reforcada,', resultados.filter(r => r === 'ja-comunicada').length, 'ja-comunicada');
    console.log('comunicacoes =', comunicacoes, comunicacoes === 3 ? '(OK: 2 + 1)' : '(ERRO: devia ser 3)');
})();