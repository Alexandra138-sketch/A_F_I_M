// Testes T1 a T7 da 4.7 do enunciado, com o resultado formatado para captura.
// Uso (servidor a correr):   node --env-file=.env teste-t1-t7.js
//   Numa base de dados que já tem ocorrências nesse sítio:   node --env-file=.env teste-t1-t7.js --novo-sitio
const base = process.env.BASE || 'http://localhost:' + (process.env.PORT || 3000);
const adminToken = process.env.ADMIN_TOKEN;

if (!adminToken) {
    console.error('Falta ADMIN_TOKEN. Corre com:  node --env-file=.env teste-t1-t7.js');
    process.exit(1);
}

// --novo-sitio desloca o ponto uns km, para não encontrar ocorrências de execuções anteriores
const desvio = process.argv.includes('--novo-sitio') ? (Math.random() - 0.5) * 0.1 : 0;
const LAT = 40.2810 + desvio;
const LNG = -7.5040 + desvio;

const ANA = crypto.randomUUID();
const BRUNO = crypto.randomUUID();
const CARLA = crypto.randomUUID();

const buraco = (lat, descricao) => ({ categoria: 'buraco', descricao, localizacao: { lat, lng: LNG, precisao: 10 } });

async function pedir(metodo, caminho, cidadao, corpo, extra = {}) {

    const cabecalhos = { 'Content-Type': 'application/json', ...extra };

    if (cidadao) {
        cabecalhos['X-Cidadao'] = cidadao;
    }

    const r = await fetch(base + caminho, {
        method: metodo,
        headers: cabecalhos,
        body: corpo ? JSON.stringify(corpo) : undefined
    });

    return { status: r.status, location: r.headers.get('location'), replayed: r.headers.get('idempotent-replayed'), json: await r.json() };
}

const resultados = [];

function mostrar(codigo, titulo, pedido, r, esperado, passou) {

    resultados.push({ codigo, passou });

    console.log(`\n${codigo} · ${titulo}`);
    console.log(`  ${pedido}`);
    console.log(`  → ${r.status}` + (r.location ? `  Location: ${r.location}` : '') + (r.replayed ? `  Idempotent-Replayed: ${r.replayed}` : ''));

    const o = r.json.ocorrencia;
    const corpo = r.json.resultado
        ? `resultado: ${r.json.resultado}, comunicacoes: ${o.comunicacoes}, versao: ${o.versao}, estado: ${o.estado}`
        : JSON.stringify(r.json);

    console.log(`  → ${corpo}`);
    console.log(`  esperado: ${esperado}  ${passou ? '✔ PASSOU' : '✘ FALHOU'}`);
}

(async () => {

    console.log(`Testes T1–T7 em ${base}  (ponto: ${LAT.toFixed(5)}, ${LNG.toFixed(5)})`);

    // T1
    const t1 = await pedir('POST', '/v1/ocorrencias', ANA, buraco(LAT, 'Buraco grande na avenida'));
    const id1 = t1.json.ocorrencia.id;
    mostrar('T1', 'Ana comunica um buraco', 'POST /v1/ocorrencias · Ana', t1,
        '201, comunicacoes = 1', t1.status === 201 && t1.json.ocorrencia.comunicacoes === 1);

    // T2: 8 m ao lado (0.00007 graus de latitude)
    const chaveT2 = crypto.randomUUID();
    const corpoT2 = buraco(LAT + 0.00007, 'Buraco na avenida, perto do passeio');
    const t2 = await pedir('POST', '/v1/ocorrencias', BRUNO, corpoT2, { 'Idempotency-Key': chaveT2 });
    mostrar('T2', 'Bruno comunica o mesmo buraco, 8 m ao lado', 'POST /v1/ocorrencias · Bruno · com Idempotency-Key', t2,
        '200, reforcada, mesmo Location, comunicacoes = 2',
        t2.status === 200 && t2.json.resultado === 'reforcada' && t2.location === t1.location && t2.json.ocorrencia.comunicacoes === 2);

    // T3
    const t3 = await pedir('POST', '/v1/ocorrencias', BRUNO, corpoT2, { 'Idempotency-Key': crypto.randomUUID() });
    mostrar('T3', 'Bruno comunica outra vez, com outra chave', 'POST /v1/ocorrencias · Bruno · outra Idempotency-Key', t3,
        '200, ja-comunicada, comunicacoes = 2',
        t3.status === 200 && t3.json.resultado === 'ja-comunicada' && t3.json.ocorrencia.comunicacoes === 2);

    // T4
    const t4 = await pedir('POST', '/v1/ocorrencias', CARLA,
        { categoria: 'semaforo', descricao: 'Semáforo apagado no cruzamento', localizacao: { lat: LAT + 0.00007, lng: LNG, precisao: 10 } });
    mostrar('T4', 'Carla comunica um semáforo, 8 m ao lado', 'POST /v1/ocorrencias · Carla · categoria semaforo', t4,
        '201, nova ocorrência', t4.status === 201 && t4.location !== t1.location && t4.json.ocorrencia.comunicacoes === 1);

    // T5a / T5b
    const t5a = await pedir('POST', '/v1/ocorrencias', BRUNO, corpoT2, { 'Idempotency-Key': chaveT2 });
    mostrar('T5a', 'T2 repetido com a mesma Idempotency-Key', 'POST /v1/ocorrencias · Bruno · mesma chave e mesmo corpo', t5a,
        '200 com Idempotent-Replayed: true', t5a.status === 200 && t5a.replayed === 'true');

    const t5b = await pedir('POST', '/v1/ocorrencias', BRUNO, { ...corpoT2, descricao: 'Outra descrição diferente' }, { 'Idempotency-Key': chaveT2 });
    mostrar('T5b', 'Mesma chave, outra descrição', 'POST /v1/ocorrencias · Bruno · mesma chave e corpo diferente', t5b,
        '409', t5b.status === 409);

    // T6
    const t6a = await pedir('PATCH', '/v1/admin/ocorrencias/' + id1, null, { estado: 'resolvida' }, { 'X-Admin-Token': adminToken });
    mostrar('T6a', 'PATCH da ocorrência de T1 para resolvida', 'PATCH /v1/admin/ocorrencias/{id de T1}', { ...t6a, json: { ...t6a.json, resultado: undefined } },
        '200', t6a.status === 200);
    resultados[resultados.length - 1].passou = t6a.status === 200;

    const t6b = await pedir('POST', `/v1/ocorrencias/${id1}/reforcos`, CARLA);
    mostrar('T6b', 'Carla tenta reforçar a ocorrência resolvida', 'POST /v1/ocorrencias/{id de T1}/reforcos · Carla', t6b,
        '410', t6b.status === 410);

    // T7
    const t7a = await pedir('GET', '/v1/ocorrencias/alteracoes?desde=0', BRUNO);
    const lista = t7a.json.ocorrencias || t7a.json.alteracoes || [];
    const passouA = t7a.status === 200 && lista.length === 1 && lista[0].id === id1;
    resultados.push({ codigo: 'T7a', passou: passouA });
    console.log('\nT7a · Bruno pede as alterações desde o cursor 0');
    console.log('  GET /v1/ocorrencias/alteracoes?desde=0 · Bruno');
    console.log(`  → ${t7a.status}  ocorrências: ${lista.length} (id ${lista[0] ? lista[0].id.slice(0, 8) : '—'}, estado ${lista[0] ? lista[0].estado : '—'})  cursor: ${t7a.json.cursor}`);
    console.log(`  esperado: 200 com a ocorrência de T1  ${passouA ? '✔ PASSOU' : '✘ FALHOU'}`);

    const t7b = await pedir('GET', `/v1/ocorrencias/alteracoes?desde=${t7a.json.cursor}`, BRUNO);
    const lista2 = t7b.json.ocorrencias || t7b.json.alteracoes || [];
    const passouB = t7b.status === 200 && lista2.length === 0 && t7b.json.cursor === t7a.json.cursor;
    resultados.push({ codigo: 'T7b', passou: passouB });
    console.log(`\nT7b · Bruno pede as alterações desde o cursor ${t7a.json.cursor}`);
    console.log(`  GET /v1/ocorrencias/alteracoes?desde=${t7a.json.cursor} · Bruno`);
    console.log(`  → ${t7b.status}  ocorrências: ${lista2.length}  cursor: ${t7b.json.cursor}`);
    console.log(`  esperado: 200 com lista vazia  ${passouB ? '✔ PASSOU' : '✘ FALHOU'}`);

    console.log('\n' + '─'.repeat(60));
    console.log(resultados.map(r => `${r.codigo} ${r.passou ? '✔' : '✘'}`).join('   '));
    console.log(resultados.every(r => r.passou) ? 'TODOS OS TESTES PASSARAM' : 'HÁ TESTES A FALHAR');

})().catch((erro) => {
    console.error('Não foi possível falar com o servidor em ' + base + ': ' + (erro.cause ? erro.cause.code : erro.message));
    process.exit(1);
});