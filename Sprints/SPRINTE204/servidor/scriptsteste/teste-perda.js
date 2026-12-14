// Uso (com o servidor a correr):  node teste-perda.js [http://localhost:3000]
// Sem o browser pelo meio: mostra se o servidor está mesmo a simular a perda da resposta.
const base = process.argv[2] || 'http://localhost:3000';

const cidadao = crypto.randomUUID();
const chave = crypto.randomUUID();
const corpo = {
    categoria: 'buraco',
    descricao: 'Teste de perda de resposta (script)',
    localizacao: { lat: 39 + Math.random() / 10, lng: -8 - Math.random() / 10 }   // sítio novo em cada execução
};

async function tentar(numero) {

    try {
        const r = await fetch(base + '/v1/ocorrencias', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Cidadao': cidadao, 'Idempotency-Key': chave },
            body: JSON.stringify(corpo)
        });

        const dados = await r.json();

        console.log(`${numero}.ª tentativa: ${r.status} ${dados.resultado}`
            + ` | Idempotent-Replayed: ${r.headers.get('idempotent-replayed')}`
            + ` | comunicacoes: ${dados.ocorrencia.comunicacoes}`);

    } catch (erro) {
        console.log(`${numero}.ª tentativa: FALHOU (a resposta perdeu-se): ${erro.cause ? erro.cause.code : erro.message}`);
    }
}

(async () => {
    await tentar(1);
    await tentar(2);
})();