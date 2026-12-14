// Prova que as chaves de idempotência sobrevivem a um reinício do servidor.
//   1) node --env-file=.env teste-reinicio.js criar      (com o servidor a correr)
//   2) pára o servidor (Ctrl+C) e arranca-o outra vez (npm start)
//   3) node --env-file=.env teste-reinicio.js repetir
const fs = require('fs');
const os = require('os');
const path = require('path');

const base = process.env.BASE || 'http://localhost:' + (process.env.PORT || 3000);
const ficheiro = path.join(os.tmpdir(), 'reporta-teste-reinicio.json');
const modo = process.argv[2];

async function enviar(pedido) {

    const r = await fetch(base + '/v1/ocorrencias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Cidadao': pedido.cidadao, 'Idempotency-Key': pedido.chave },
        body: JSON.stringify(pedido.corpo)
    });

    const json = await r.json();

    console.log(`→ ${r.status}  Idempotent-Replayed: ${r.headers.get('idempotent-replayed')}`
        + `  resultado: ${json.resultado}  comunicacoes: ${json.ocorrencia.comunicacoes}  id: ${json.ocorrencia.id.slice(0, 8)}`);

    return { r, json };
}

(async () => {

    if (modo === 'criar') {

        const pedido = {
            cidadao: crypto.randomUUID(),
            chave: crypto.randomUUID(),
            corpo: {
                categoria: 'buraco',
                descricao: 'Teste de reinício do servidor',
                localizacao: { lat: 38 + Math.random() / 10, lng: -9 - Math.random() / 10 }
            }
        };

        console.log('1.º pedido, antes de reiniciar o servidor (Idempotency-Key ' + pedido.chave.slice(0, 8) + '…):');
        await enviar(pedido);
        fs.writeFileSync(ficheiro, JSON.stringify(pedido));
        console.log('\nAgora pára o servidor (Ctrl+C), arranca-o outra vez e corre:  node --env-file=.env teste-reinicio.js repetir');

    } else if (modo === 'repetir') {

        if (!fs.existsSync(ficheiro)) {
            console.error('Corre primeiro:  node --env-file=.env teste-reinicio.js criar');
            process.exit(1);
        }

        const pedido = JSON.parse(fs.readFileSync(ficheiro, 'utf8'));

        console.log('Mesmo pedido, depois de reiniciar o servidor (Idempotency-Key ' + pedido.chave.slice(0, 8) + '…):');
        const { r } = await enviar(pedido);

        const passou = r.status === 200 && r.headers.get('idempotent-replayed') === 'true';
        console.log(passou ? '✔ PASSOU: a chave sobreviveu ao reinício' : '✘ FALHOU: o servidor não reconheceu a chave');

    } else {
        console.error('Uso:  node --env-file=.env teste-reinicio.js criar   |   repetir');
        process.exit(1);
    }

})().catch((erro) => {
    console.error('Não foi possível falar com o servidor em ' + base + ': ' + (erro.cause ? erro.cause.code : erro.message));
    process.exit(1);
});