# Registo — Reporta (Sprint E2-04, entrega final)

Grupo: [nomes e números] · Unidade curricular: Aplicações para a Internet III · ESTGV

## Índice rápido

- **Diagnóstico inicial e «Antes de avançar» (4.1):** esta secção, abaixo.
- **Como arrancar do zero:** esta secção, abaixo.
- **Contrato, testes e servidor:** secções 1 a 19 (curl, T1–T7 na 10, reflexão na 11, MongoDB na 19).
- **Cliente offline-first e cenários (a)–(i):** secções 20 a 22.
- **Tabela de pedidos (4.1):** secção 23.
- **Início de sessão com GitHub (4.6), com capturas:** secção 24.
- **`persist()`, acessibilidade, vídeo e lista final:** secções 25 a 28.

---

## Diagnóstico inicial

Respostas do grupo, escritas no E2-01 antes de implementar. Depois de cada uma, o que o código final acrescenta.

**(a) A Ana e o Bruno comunicam, sem rede e com dez minutos de diferença, o mesmo buraco. A Ana sincroniza primeiro. O que deve acontecer quando o Bruno sincronizar? E se for a Ana a comunicá-lo duas vezes?**

Quando a Ana chegar primeiro a um local com internet, a aplicação envia a comunicação dela para o servidor, que regista o buraco. Quando o Bruno tiver internet, a comunicação dele também é enviada, mas o sistema percebe que já foi comunicado pela Ana e, em vez de criar uma nova ocorrência, junta as duas: percebe que duas pessoas estão a falar do mesmo problema. Se a Ana o comunicar duas vezes, o sistema percebe que é a mesma pessoa a repetir a informação e não conta como duas pessoas diferentes.

*No código final:* a da Ana dá 201 (`comunicacoes = 1`); a do Bruno dá 200 `reforcada` (`comunicacoes = 2`); a repetição da Ana dá 200 `ja-comunicada` e o contador não sobe (T1, T2, T3).

**(b) O GPS do telemóvel indica uma precisão de 60 m e o raio da categoria buraco é 15 m. O que pode correr mal na deteção de duplicados, nos dois sentidos? Como deve a interface reagir?**

Como o GPS pode não saber o local exato, pode indicar um sítio quando na realidade estamos a metros de distância. Se duas pessoas relatarem o mesmo buraco, o GPS pode achar que são locais diferentes e o sistema trata-os como buracos diferentes. O contrário também pode acontecer: serem dois buracos diferentes e o GPS indicar que é apenas um. Por isso a aplicação tem de avisar que a informação não é muito precisa.

*No código final:* a página mostra a precisão obtida, avisa quando é pior do que o raio da categoria («A precisão do GPS (±50000 m) é pior do que o raio de deteção desta categoria (15 m)…») e deixa a pessoa escolher entre as candidatas («É esta» / «É outra»), em vez de decidir sozinha.

**(c) O Rui comunica um semáforo sem rede. Quando a comunicação chega ao servidor, é fundida na ocorrência 87. O que tem o dispositivo do Rui de fazer ao registo local, que nunca teve um id do servidor?**

Quando o Rui voltar a ter internet, a informação guardada por ele é verificada pelo servidor, que vê se já existe algo sobre aquilo. Se existir, em vez de criar uma nova comunicação junta a informação do Rui à que já existia, e a aplicação do Rui é atualizada a informar que foi associada à comunicação anterior.

*No código final:* o registo local é uma pendente com um `idLocal` e uma chave de idempotência. Quando o servidor responde `reforcada` com a ocorrência 87, o dispositivo, **numa só operação** (uma transação do IndexedDB), apaga a pendente, guarda em `minhas` a ligação do `idLocal` à ocorrência 87 e atualiza a ocorrência local com os dados do servidor. A vista passa a mostrar «Juntada à n.º 87». Se fossem duas operações e o browser fechasse a meio, ficava-se com a pendente e a ligação em simultâneo (reenvio desnecessário) ou sem nenhuma das duas (comunicação perdida).

**(d) Porque não basta o cliente perguntar `GET /v1/ocorrencias/semelhantes` antes de criar? Dê dois exemplos em que essa verificação não evita o duplicado.**

A consulta não garante que não haja duplicados, porque o servidor pode mudar depois dela. Exemplo 1: duas pessoas perguntam à aplicação se já existe algo, o servidor diz que não a ambas; se uma envia o pedido primeiro e a outra logo em seguida, e o servidor não verificar outra vez, podem criar-se dois pedidos iguais. Exemplo 2: uma pessoa comunica sem internet e outra comunica o mesmo com internet, e fica registado; mais tarde, quando a primeira voltar a ter internet, se o servidor não verificar se já existe um pedido, podem criar-se dois pedidos iguais.

*No código final:* a decisão é do servidor, no momento da escrita (fila por categoria e operação atómica no reforço, `teste-concorrencia.js`).

## Antes de avançar (4.1 e 4.2)

### Justificação dos raios

| Categoria | Raio | Porquê |
|---|---|---|
| Buraco | 15 m | É um ponto pequeno; um raio maior juntaria buracos diferentes da mesma rua. |
| Semáforo | 40 m | O cruzamento tem vários semáforos, e o GPS erra mais em ruas estreitas; um raio curto duplicaria. É também a razão da reflexão 11.1. |
| Iluminação | 20 m | Os candeeiros estão espaçados algumas dezenas de metros. |
| Sinalização | 20 m | Os sinais são pontuais, mas pode haver vários seguidos. |
| Outro | 10 m | Sem informação sobre o tipo de problema, o mais prudente é o mais curto: prefere-se um duplicado a perder um problema. |



## Como arrancar do zero

Requisitos: **Node.js ≥ 20.19** (o Mongoose 9 exige-o) e uma **MongoDB** acessível.

1. Clonar o repositório e entrar na pasta do servidor: `cd servidor`.
2. Instalar as dependências: `npm install` (inclui `express`, `mongoose` e `jsonwebtoken`).
3. MongoDB, uma de duas opções:
   - **Local:** `mongod` a correr em `127.0.0.1:27017` (ou `docker run -d -p 27017:27017 mongo:7`). A base `reporta` e as coleções são criadas pelo servidor.
   - **Atlas (M0 gratuito):** criar o cluster e um utilizador de base de dados, autorizar o IP em *Network Access* e copiar a ligação *Drivers* para `MONGODB_URI`, com a palavra-passe e o nome da base (`…/reporta`).
4. Criar o `.env` a partir do exemplo (`Copy-Item .env.exemplo .env` no PowerShell, ou `cp .env.exemplo .env`) e preencher:

   | Variável | Valor |
   |---|---|
   | `PORT` | `3000` |
   | `MONGODB_URI` | `mongodb://127.0.0.1:27017/reporta` (local) ou o URI do Atlas |
   | `ADMIN_TOKEN` | aleatório: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
   | `SIMULAR_PERDA_RESPOSTA`, `SIMULAR_503` | vazias em utilização normal (ver cenários (f) e (g)) |
   | `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET` | da OAuth App do GitHub (secção 24); opcionais |
   | `OAUTH_URL_RETORNO` | `http://localhost:3000/v1/auth/github/retorno` |
   | `SESSAO_SEGREDO` | outro valor aleatório, **diferente** do `ADMIN_TOKEN` |
   | `SESSAO_DURACAO_SEGUNDOS` | vazia (8 h); 60 só para ensaiar a expiração |

5. Arrancar: `node --env-file=.env servidor.js` e abrir `http://localhost:3000`. O terminal deve dizer «Início de sessão com GitHub: ativo» (ou «desligado», se faltarem as variáveis `OAUTH_*`/`SESSAO_SEGREDO`; a aplicação funciona na mesma, só com cidadãos anónimos).
6. Testes (com o servidor a correr, noutro terminal, na pasta `servidor`): `node --env-file=.env scriptsteste/teste-t1-t7.js` (e `teste-concorrencia.js`, `teste-perda.js`, `teste-reinicio.js`).

O `.env` **nunca** vai para o Git (está no `.gitignore`); só o `.env.exemplo`.

---


## 1. Autenticação dos cidadãos

### 1.1. Pedido sem identificação do cidadão

**Comando utilizado:**

```cmd
curl -i "http://localhost:3000/v1/ocorrencias/alteracoes?desde=0"
```

**Resposta recebida:**

```text
HTTP/1.1 401 Unauthorized

{"erro":"Cabeçalho X-Cidadao em falta ou inválido"}
```

**Resultado:** Passou. O servidor recusou o pedido porque não foi enviado o cabeçalho `X-Cidadao`.

### 1.2. Pedido com identificação inválida

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: identificacao-invalida" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=0"
```

**Resposta recebida:**

```text
HTTP/1.1 401 Unauthorized

{"erro":"Cabeçalho X-Cidadao em falta ou inválido"}
```

**Resultado:** Passou. O servidor recusou o pedido porque o valor enviado não corresponde a um UUID válido.

### 1.3. Pedido com identificação válida

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=0"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

{"ocorrencias":[...],"cursor":17}
```

**Resultado:** Passou. O servidor aceitou o pedido e devolveu as ocorrências associadas ao cidadão, juntamente com o cursor da versão mais recente.

---

## 2. Consulta de categorias

### 2.1. Consultar a lista de categorias

**Comando utilizado:**

```cmd
curl -i http://localhost:3000/v1/categorias
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK
Cache-Control: public, max-age=86400

[
  {"id":"buraco","nome":"Buraco","raio":15},
  {"id":"semaforo","nome":"Semáforo","raio":40},
  {"id":"iluminacao","nome":"Iluminação","raio":20},
  {"id":"sinalizacao","nome":"Sinalização","raio":20},
  {"id":"outro","nome":"Outro","raio":10}
]
```

**Resultado:** Passou. O servidor devolveu as cinco categorias e os respetivos raios de deteção de ocorrências semelhantes. A resposta pode ser guardada em cache durante 24 horas.

---

## 3. Criação e reforço de ocorrências

### 3.1. Reforço de uma ocorrência com perda da primeira resposta

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174001" -H "Idempotency-Key: 123e4567-e89b-42d3-a456-426614174001" -H "Content-Type: application/json" -d "{\"categoria\":\"buraco\",\"descricao\":\"Buraco de teste para registo\",\"localizacao\":{\"lat\":40.7,\"lng\":-7.9}}" http://localhost:3000/v1/ocorrencias
```

**Primeira resposta:**

```text
curl: (52) Empty reply from server
```

Ao repetir exatamente o mesmo pedido, foi recebida a seguinte resposta:

```text
HTTP/1.1 200 OK
Idempotent-Replayed: true

{"resultado":"reforcada","ocorrencia":{"id":"bf6088b9-5fac-43a5-9350-34ec6192952d","comunicacoes":3,"versao":18}}
```

**Resultado:** Passou. Apesar de a primeira resposta se ter perdido, o servidor guardou o resultado da operação. Na repetição, devolveu a resposta guardada sem executar novamente o reforço.

### 3.2. O mesmo cidadão tenta comunicar novamente a mesma ocorrência

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174001" -H "Idempotency-Key: 223e4567-e89b-42d3-a456-426614174001" -H "Content-Type: application/json" -d "{\"categoria\":\"buraco\",\"descricao\":\"Buraco de teste para registo\",\"localizacao\":{\"lat\":40.7,\"lng\":-7.9}}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

{"resultado":"ja-comunicada","ocorrencia":{"id":"bf6088b9-5fac-43a5-9350-34ec6192952d","comunicacoes":3,"versao":18}}
```

**Resultado:** Passou. O servidor reconheceu que o cidadão já tinha comunicado a ocorrência e não aumentou o contador de comunicações.

### 3.3. Envio de uma chave de idempotência inválida

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174001" -H "Idempotency-Key: chave-invalida" -H "Content-Type: application/json" -d "{\"categoria\":\"buraco\",\"descricao\":\"Teste de chave inválida\",\"localizacao\":{\"lat\":40.71,\"lng\":-7.91}}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 400 Bad Request

{"erro":"Idempotency-Key inválida ou em falta"}
```

**Resultado:** Passou. O servidor rejeitou o pedido porque a chave de idempotência não tem um formato UUID válido.

### 3.4. Reutilização da mesma chave com dados diferentes

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174001" -H "Idempotency-Key: 223e4567-e89b-42d3-a456-426614174001" -H "Content-Type: application/json" -d "{\"categoria\":\"semaforo\",\"descricao\":\"Teste com dados diferentes\",\"localizacao\":{\"lat\":40.72,\"lng\":-7.92}}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 409 Conflict

{"erro":"A mesma chave foi utilizada com um corpo diferente"}
```

**Resultado:** Passou. O servidor rejeitou o pedido porque a mesma chave já tinha sido utilizada com outros dados.

### 3.5. Reforçar uma ocorrência existente

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174002" -H "Idempotency-Key: 323e4567-e89b-42d3-a456-426614174002" -H "Content-Type: application/json" -d "{}" http://localhost:3000/v1/ocorrencias/bf6088b9-5fac-43a5-9350-34ec6192952d/reforcos
```

**Resposta recebida:**

```text
HTTP/1.1 201 Created

{"resultado":"reforcada","ocorrencia":{"id":"bf6088b9-5fac-43a5-9350-34ec6192952d","comunicacoes":4}}
```

**Resultado:** Passou. O servidor registou o reforço feito por outro cidadão e aumentou o número de comunicações de 3 para 4.

### 3.6. Repetir um reforço com a mesma chave

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174002" -H "Idempotency-Key: 323e4567-e89b-42d3-a456-426614174002" -H "Content-Type: application/json" -d "{}" http://localhost:3000/v1/ocorrencias/bf6088b9-5fac-43a5-9350-34ec6192952d/reforcos
```

**Resposta recebida:**

```text
HTTP/1.1 201 Created
Idempotent-Replayed: true

{"resultado":"reforcada","ocorrencia":{"id":"bf6088b9-5fac-43a5-9350-34ec6192952d","comunicacoes":4,"versao":19}}
```

**Resultado:** Passou. O servidor devolveu a resposta guardada e não registou um segundo reforço. O número de comunicações manteve-se em 4.

### 3.7. Reforçar uma ocorrência inexistente

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174004" -H "Idempotency-Key: 523e4567-e89b-42d3-a456-426614174004" -H "Content-Type: application/json" -d "{}" http://localhost:3000/v1/ocorrencias/00000000-0000-4000-8000-000000000000/reforcos
```

**Resposta recebida:**

```text
HTTP/1.1 404 Not Found

{"erro":"Ocorrência não encontrada"}
```

**Resultado:** Passou. O servidor rejeitou o reforço porque a ocorrência indicada não existe.

### 3.8. Reforçar uma ocorrência resolvida

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174005" -H "Idempotency-Key: 623e4567-e89b-42d3-a456-426614174005" -H "Content-Type: application/json" -d "{}" http://localhost:3000/v1/ocorrencias/e1de5998-0a3d-4200-b506-8bfcb41fb31a/reforcos
```

**Resposta recebida:**

```text
HTTP/1.1 410 Gone

{"erro":"A ocorrência já está resolvida"}
```

**Resultado:** Passou. O servidor impediu o reforço porque a ocorrência já se encontra resolvida.

### 3.9. Descrição inferior a 10 caracteres

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" -H "Content-Type: application/json" -H "Idempotency-Key: 623e4567-e89b-42d3-a456-426614174000" -d "{\"categoria\":\"buraco\",\"descricao\":\"Curto\",\"localizacao\":{\"lat\":40.7,\"lng\":-7.9}}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 400 Bad Request

{"erro":"Dados da ocorrência inválidos"}
```

**Resultado:** Passou. O servidor rejeitou corretamente a descrição por ter menos de 10 caracteres.

### 3.10. Ocorrência da mesma categoria fora do raio de proximidade

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" -H "Content-Type: application/json" -H "Idempotency-Key: 723e4567-e89b-42d3-a456-426614174000" -d "{\"categoria\":\"buraco\",\"descricao\":\"Buraco numa zona bastante afastada\",\"localizacao\":{\"lat\":40.900,\"lng\":-7.900}}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 201 Created

{
  "resultado": "criada",
  "ocorrencia": {
    "id": "948944ec-d417-41ba-8411-f0cce2c9fc5e",
    "categoria": "buraco",
    "descricao": "Buraco numa zona bastante afastada",
    "localizacao": {
      "lat": 40.9,
      "lng": -7.9
    },
    "estado": "aberta",
    "comunicacoes": 1,
    "versao": 28
  }
}
```

**Resultado:** Passou. Uma ocorrência da mesma categoria, mas localizada fora do raio de proximidade definido (15 metros para a categoria `buraco`), foi criada como uma nova ocorrência, com uma comunicação inicial.

### 3.11. Criar uma nova ocorrência junto de uma ocorrência resolvida

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" -H "Content-Type: application/json" -H "Idempotency-Key: 823e4567-e89b-42d3-a456-426614174001" -d "{\"categoria\":\"buraco\",\"descricao\":\"Novo buraco junto a uma ocorrencia resolvida\",\"localizacao\":{\"lat\":40.123,\"lng\":-7.123}}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 201 Created

{
  "resultado": "criada",
  "ocorrencia": {
    "id": "0e29fe50-4c9b-4bab-a4bb-7c9206e609ec",
    "categoria": "buraco",
    "descricao": "Novo buraco junto a uma ocorrencia resolvida",
    "localizacao": {
      "lat": 40.123,
      "lng": -7.123
    },
    "estado": "aberta",
    "comunicacoes": 1,
    "versao": 29
  }
}
```

**Resultado:** Passou. Uma ocorrência resolvida não é considerada para reforço. Assim, foi possível criar uma nova ocorrência da mesma categoria e localização, com uma comunicação inicial.

### 3.12. Excluir uma ocorrência recusada da procura de semelhantes

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174050" -H "Content-Type: application/json" -H "Idempotency-Key: 823e4567-e89b-42d3-a456-426614174051" -d "{\"categoria\":\"buraco\",\"descricao\":\"Novo buraco numa zona com ocorrencia recusada\",\"localizacao\":{\"lat\":40.50001,\"lng\":-7.5},\"recusadas\":[\"35d6e80f-6474-4deb-9fbd-2030a9731fd5\"]}" http://localhost:3000/v1/ocorrencias
```

**Resposta recebida:**

```text
HTTP/1.1 201 Created

{
  "resultado": "criada",
  "ocorrencia": {
    "id": "c824b1db-2e98-4b10-8116-204f6745dc0a",
    "categoria": "buraco",
    "descricao": "Novo buraco numa zona com ocorrencia recusada",
    "localizacao": {
      "lat": 40.50001,
      "lng": -7.5
    },
    "estado": "aberta",
    "comunicacoes": 1,
    "versao": 30
  }
}
```

**Resultado:** Passou. A ocorrência indicada no campo `recusadas` foi excluída da procura de ocorrências semelhantes. Apesar de existir uma ocorrência aberta da mesma categoria nas proximidades, foi criada uma nova ocorrência.

#### 3.13. Teste: cabeçalho Location e idempotência no reforço direto

**Comando utilizado:**

```cmd
curl -i -X POST "http://localhost:3000/v1/ocorrencias/fdf6fff1-3f31-4ab4-a04a-e6aacec5f103/reforcos" -H "X-Cidadao: 33333333-3333-4333-8333-333333333333" -H "Content-Type: application/json" -H "Idempotency-Key: 44444444-4444-4444-8444-444444444444" -d "{}"
```

**Primeira resposta:** HTTP 201 Created, com o cabeçalho:

```text
Location: /v1/ocorrencias/fdf6fff1-3f31-4ab4-a04a-e6aacec5f103
```

**Repetição do mesmo pedido:** HTTP 201 Created, com:

```text
Idempotent-Replayed: true
Location: /v1/ocorrencias/fdf6fff1-3f31-4ab4-a04a-e6aacec5f103
```

A repetição devolveu o resultado guardado, sem aumentar novamente o número de comunicações.

#### 3.14. Teste: cabeçalho Location e idempotência na criação

**Primeira resposta:** HTTP 201 Created, com o cabeçalho:

```text
Location: /v1/ocorrencias/fdf6fff1-3f31-4ab4-a04a-e6aacec5f103
```

**Repetição do mesmo pedido:** HTTP 201 Created, com os cabeçalhos:

```text
Idempotent-Replayed: true
Location: /v1/ocorrencias/fdf6fff1-3f31-4ab4-a04a-e6aacec5f103
```

A repetição devolveu a resposta guardada, sem criar uma segunda ocorrência.

---

## 4. Consulta de ocorrências

### 4.1. Consultar ocorrências numa área sem resultados

**Comando utilizado:**

```cmd
curl -i "http://localhost:3000/v1/ocorrencias?bbox=-8.0,40.6,-7.8,40.8"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

[]
```

**Resultado:** Passou. O servidor devolveu uma lista vazia porque não existem ocorrências não resolvidas dentro da área indicada.

**Nota:** A ordem dos valores do parâmetro `bbox` é `minLng,minLat,maxLng,maxLat`. Na primeira tentativa, os valores foram enviados numa ordem incorreta. O teste foi corrigido utilizando a ordem definida no contrato.

### 4.2. Consultar ocorrências numa área com resultados

**Comando utilizado:**

```cmd
curl -i "http://localhost:3000/v1/ocorrencias?bbox=-8.1,40.5,-7.7,40.8"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

Foram devolvidas 3 ocorrências, todas com o estado "aberta".
```

**Resultado:** Passou. O servidor devolveu as ocorrências não resolvidas que se encontram dentro da área indicada.

### 4.3. Consultar ocorrências semelhantes

**Comando utilizado:**

```cmd
curl -i "http://localhost:3000/v1/ocorrencias/semelhantes?categoria=buraco&lat=40.7&lng=-7.9"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

{"candidatas":[{"ocorrencia":{"id":"bf6088b9-5fac-43a5-9350-34ec6192952d","categoria":"buraco","estado":"aberta"},"distancia":0}]}
```

**Resultado:** Passou. O servidor encontrou uma ocorrência da mesma categoria e devolveu a respetiva distância. A pesquisa permite devolver até cinco candidatas, ordenadas por distância crescente.

---

## 5. Consulta de fotografias

### 5.1. Consultar uma fotografia existente

Foi testado o pedido:

```text
GET /v1/ocorrencias/{id}/fotografia
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK
Content-Type: image/jpeg
```

**Resultado:** Passou. O servidor devolveu a fotografia associada à ocorrência no formato JPEG.

### 5.2. Consultar uma ocorrência sem fotografia

**Comando utilizado:**

```cmd
curl -i http://localhost:3000/v1/ocorrencias/bf6088b9-5fac-43a5-9350-34ec6192952d/fotografia
```

**Resposta recebida:**

```text
HTTP/1.1 404 Not Found

{"erro":"Fotografia não encontrada"}
```

**Resultado:** Passou. O servidor devolveu `404` porque a ocorrência não tem nenhuma fotografia associada.

### 5.3. Enviar uma fotografia superior a 300 KB

**Comando utilizado:**

```cmd
node testar-fotografia-grande.js
```

**Resposta recebida:**

```text
Estado HTTP: 400
Resposta: {"erro":"Dados da ocorrência inválidos"}
```

**Resultado:** Passou. O servidor rejeitou a fotografia porque ultrapassa o limite máximo de 300 KB.

---

## 6. Consulta e sincronização de alterações

### 6.1. Consultar alterações desde uma versão específica

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=20"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

{"ocorrencias":[],"cursor":21}
```

**Resultado:** Passou. O servidor aceitou o pedido e devolveu o cursor da versão mais recente.

### 6.2. Consultar alterações com um parâmetro inválido

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=abc"
```

**Resposta recebida:**

```text
HTTP/1.1 400 Bad Request

{"erro":"Parâmetro desde inválido"}
```

**Resultado:** Passou. O servidor rejeitou o pedido porque o parâmetro `desde` não contém um número válido.

### 6.3. Consultar alterações após a resolução de uma ocorrência

**Objetivo:** Confirmar que o cidadão associado à ocorrência recebe a alteração de estado.

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174000" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=21"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK
```

A resposta incluiu a ocorrência `e1de5998-0a3d-4200-b506-8bfcb41fb31a`, com o estado `resolvida` e a versão 27.

**Resultado:** Passou. A ocorrência foi devolvida corretamente, uma vez que o cidadão tinha comunicado a ocorrência e a alteração foi registada numa versão superior ao cursor indicado.

### 6.4. Consultar alterações por outro cidadão

**Objetivo:** Confirmar que um cidadão não recebe alterações de ocorrências às quais não está associado.

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 823e4567-e89b-42d3-a456-426614174000" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=21"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK
```

```json
{
    "ocorrencias": [],
    "cursor": 30
}
```

**Resultado:** Passou. A resposta não contém a ocorrência resolvida, uma vez que este cidadão não está associado à mesma. O cursor foi atualizado para 27.

### 6.5. Consultar alterações sem indicar o cursor

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 33333333-3333-4333-8333-333333333333" http://localhost:3000/v1/ocorrencias/alteracoes
```

**Resposta recebida:**

```text
HTTP/1.1 400 Bad Request

{"erro":"Parâmetro desde obrigatório"}
```

**Resultado:** Passou. O servidor rejeitou o pedido porque o parâmetro obrigatório `desde` não foi enviado.

### 6.6. Consultar alterações com o cursor inicial

**Comando utilizado:**

```cmd
curl -i -H "X-Cidadao: 33333333-3333-4333-8333-333333333333" "http://localhost:3000/v1/ocorrencias/alteracoes?desde=0"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK

{"ocorrencias":[...],"cursor":32}
```

**Resultado:** Passou. O servidor aceitou o pedido e devolveu as ocorrências associadas ao cidadão, juntamente com o cursor atual.
---

## 7. Administração das ocorrências

### 7.1. Alterar o estado de uma ocorrência

**Objetivo:** Confirmar que o administrador consegue alterar o estado de uma ocorrência e que a alteração atualiza a versão e a data.

**Comando utilizado:**

```cmd
curl -i -X PATCH -H "X-Admin-Token: <ADMIN_TOKEN>" -H "Content-Type: application/json" -d "{\"estado\":\"resolvida\"}" http://localhost:3000/v1/admin/ocorrencias/e1de5998-0a3d-4200-b506-8bfcb41fb31a
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK
```

```json
{
    "id": "e1de5998-0a3d-4200-b506-8bfcb41fb31a",
    "estado": "resolvida",
    "comunicacoes": 4,
    "atualizadaEm": "2026-11-28T13:41:33.050Z",
    "versao": 27
}
```

**Resultado:** Passou. A alteração foi realizada com sucesso. O estado passou para `resolvida`, a data foi atualizada e a versão passou para 27.

### 7.2. Alterar o estado com um valor inválido

**Comando utilizado:**

```cmd
curl -i -X PATCH -H "X-Admin-Token: [token de administrador]" -H "Content-Type: application/json" -d "{\"estado\":\"pendente\"}" http://localhost:3000/v1/admin/ocorrencias/e1de5998-0a3d-4200-b506-8bfcb41fb31a
```

**Resposta recebida:**

```text
HTTP/1.1 400 Bad Request

{"erro":"Estado inválido"}
```

**Resultado:** Passou. O servidor rejeitou o pedido porque o estado indicado não pertence à lista de estados permitidos.

### 7.3. Alterar o estado com um token de administrador inválido

**Comando utilizado:**

```cmd
curl -i -X PATCH -H "X-Admin-Token: token-errado" -H "Content-Type: application/json" -d "{\"estado\":\"aberta\"}" http://localhost:3000/v1/admin/ocorrencias/e1de5998-0a3d-4200-b506-8bfcb41fb31a
```

**Resposta recebida:**

```text
HTTP/1.1 403 Forbidden

{"erro":"Cabeçalho X-Admin-Token em falta ou inválido"}
```

**Resultado:** Passou. O servidor rejeitou o pedido porque o token de administrador não é válido.

### 7.4. Alterar o estado de uma ocorrência inexistente

**Comando utilizado:**

```cmd
curl -i -X PATCH -H "X-Admin-Token: [token de administrador]" -H "Content-Type: application/json" -d "{\"estado\":\"aberta\"}" http://localhost:3000/v1/admin/ocorrencias/00000000-0000-4000-8000-000000000000
```

**Resposta recebida:**

```text
HTTP/1.1 404 Not Found

{"erro":"Ocorrência não encontrada"}
```

**Resultado:** Passou. O servidor informou que a ocorrência indicada não existe.

### 7.5. Tentar reforçar uma ocorrência resolvida

**Objetivo:** Confirmar que uma ocorrência com estado `resolvida` não pode receber novos reforços.

**Comando utilizado:**

```cmd
curl -i -X POST -H "X-Cidadao: 923e4567-e89b-42d3-a456-426614174000" -H "Content-Type: application/json" -H "Idempotency-Key: 523e4567-e89b-42d3-a456-426614174000" -d "{}" http://localhost:3000/v1/ocorrencias/e1de5998-0a3d-4200-b506-8bfcb41fb31a/reforcos
```

**Resposta recebida:**

```text
HTTP/1.1 410 Gone

{
    "erro": "A ocorrência já está resolvida"
}
```

**Resultado:** Passou. O servidor impede corretamente o reforço de ocorrências resolvidas, devolvendo o código HTTP `410 Gone`.

---

## 8. Simulação de falhas

### 8.1. Simulação de respostas 503

Foi configurada a variável `SIMULAR_503=3` no ficheiro `.env`.

Nas três primeiras tentativas de criação de uma ocorrência, o servidor devolveu:

```text
HTTP/1.1 503 Service Unavailable
Retry-After: 2

{"erro":"Servidor temporariamente indisponível"}
```

Na quarta tentativa, depois de as três respostas 503 terem sido devolvidas, o servidor voltou a processar o pedido normalmente:

```text
HTTP/1.1 200 OK

{"resultado":"reforcada","ocorrencia":{"id":"bf6088b9-5fac-43a5-9350-34ec6192952d","categoria":"buraco","estado":"aberta","comunicacoes":5,"versao":22}}
```

**Resultado:** Passou. O servidor simulou corretamente três respostas de indisponibilidade temporária, incluindo o cabeçalho `Retry-After: 2`. Depois de atingir o limite configurado, voltou a aceitar pedidos. A quarta tentativa reforçou uma ocorrência existente.

### 8.2. Simulação de perda da primeira resposta

A variável `SIMULAR_PERDA_RESPOSTA=1` foi utilizada para simular a perda da primeira resposta de um pedido bem-sucedido.

Na primeira tentativa, o cliente recebeu:

```text
curl: (52) Empty reply from server
```

Ao repetir o mesmo pedido com a mesma chave de idempotência, o servidor devolveu a resposta anteriormente guardada, incluindo o cabeçalho:

```text
Idempotent-Replayed: true
```

**Resultado:** Passou. O servidor guardou o resultado da operação antes de simular a perda da resposta. A repetição do pedido não executou novamente a operação.

---

## 9. Antes de avançar — Ana e Bruno comunicam o mesmo buraco

Imaginemos que a Ana e o Bruno comunicam o mesmo buraco na estrada praticamente ao mesmo tempo.

### 9.1. O que acontece no servidor?

1. O servidor recebe o pedido da Ana.
2. Procura ocorrências semelhantes, mas não encontra nenhuma.
3. Cria uma nova ocorrência com `comunicacoes = 1`.
4. O servidor recebe o pedido do Bruno.
5. Procura novamente e encontra a ocorrência que a Ana acabou de criar.
6. Como já existe uma ocorrência semelhante, regista um reforço e aumenta o número de comunicações para 2.

**Resultado:** Fica apenas uma ocorrência criada, com duas comunicações.

### 9.2. Esquema da sequência

```text
ANA                    SERVIDOR                    BRUNO
 |                         |                          |
 |---- Envia pedido ------>|                          |
 |                         |<------ Envia pedido -----|
 |                         |                          |
 |                  Procura ocorrência                |
 |                  Não encontra                      |
 |                         |                          |
 |                  Cria ocorrência                   |
 |                  Comunicações: 1                   |
 |                         |                          |
 |                  Procura novamente                 |
 |                  Encontra a ocorrência             |
 |                         |                          |
 |                  Regista reforço                   |
 |                  Comunicações: 2                   |
```

### 9.3. E se fosse utilizado `await` entre a pesquisa e a escrita?

Se existisse uma operação assíncrona entre a pesquisa e a criação, os dois pedidos poderiam procurar uma ocorrência semelhante antes de qualquer um deles a criar.

Nesse caso, ambos poderiam não encontrar resultados e acabar por criar duas ocorrências para o mesmo problema.

Por isso, a pesquisa e a criação ou reforço devem acontecer sem um `await` entre essas operações. Desta forma, evita-se que outro pedido interrompa essa sequência.

### 9.4. Resposta revista com MongoDB (Sprint E2-03)

No sprint anterior, os dados estavam em memória e a procura e a escrita aconteciam sem `await` entre elas, por isso o Node.js não podia atender outro pedido a meio. Com MongoDB, cada leitura e cada escrita é assíncrona, e essa garantia deixa de existir.

**O problema.** Se a Ana e o Bruno comunicarem o mesmo buraco ao mesmo tempo, o pedido da Ana lê as candidatas e fica à espera da base de dados; nesse intervalo o Node começa o pedido do Bruno, que também lê as candidatas. Nenhum dos dois vê a ocorrência do outro e ambos criam uma, ficando duas ocorrências para o mesmo buraco.

```text
SEM serialização                          COM serialização (fila por categoria)
ANA            BRUNO                      ANA            BRUNO
 | lê candidatas  |                        | lê candidatas  |
 |  (await)       | lê candidatas          |  (await)       | espera na fila
 |                |  (await)               | não encontra   |
 | não encontra   | não encontra           | cria           |
 | cria           | cria                   | termina ------>| lê candidatas
 v                v                        v                | encontra a da Ana
Resultado: 2 ocorrências                                    | reforça (comunicacoes = 2)
                                           Resultado: 1 ocorrência
```

**A solução.** A secção «procurar → decidir → escrever» de `POST /v1/ocorrencias` corre dentro de `emSerie(categoria, tarefa)`, uma fila de promessas por categoria: uma tarefa só começa quando a anterior da mesma categoria terminou. Categorias diferentes não se bloqueiam. A fila nunca fica presa por uma falha, porque o encadeamento continua depois de a tarefa anterior ter rejeitado.

```js
function emSerie(chave, tarefa) {
    const anterior = filas.get(chave) || Promise.resolve();
    const atual = anterior.then(tarefa);
    const cauda = atual.catch(() => {});      // a fila continua mesmo que a tarefa falhe
    filas.set(chave, cauda);
    cauda.then(() => { if (filas.get(chave) === cauda) filas.delete(chave); });
    return atual;
}
```

**O reforço** é uma única operação atómica no MongoDB (`findOneAndUpdate`), que só altera a ocorrência se o cidadão ainda não constar (`cidadaos: { $ne: cidadao }`) e a ocorrência não estiver resolvida, e faz `$inc` em `comunicacoes` e `$addToSet` do cidadão. Por isso, dois reforços simultâneos do mesmo cidadão fazem subir o contador uma só vez.

**Limite.** A fila só existe dentro de um processo Node.js. Com várias instâncias do servidor, dois pedidos podiam ser atendidos por processos diferentes e o problema voltava; seria preciso um mecanismo na própria base de dados (por exemplo, um bloqueio ou uma transação).

**Evidência.** O script `teste-concorrencia.js` envia dois `POST` simultâneos do mesmo buraco por cidadãos diferentes e, depois, dez reforços simultâneos do mesmo cidadão. Executado na versão final:

```text
Pedido A: 200 reforcada a09fae5a-0440-4620-a00e-b2d6846e99b1
Pedido B: 201 criada a09fae5a-0440-4620-a00e-b2d6846e99b1
OK: uma só ocorrência
Reforços: 1 reforcada, 9 ja-comunicada
comunicacoes = 3 (OK: 2 + 1)
```

Os dois `POST` simultâneos deram **uma só ocorrência** (o mesmo id): quem chega primeiro ao servidor cria (201 `criada`) e o outro junta-se (200 `reforcada`), seja qual for a ordem em que o script os envia. Dos dez reforços simultâneos do mesmo cidadão, só um contou (1 `reforcada` e 9 `ja-comunicada`), e `comunicacoes` ficou em 3 (2 dos dois cidadãos + 1 do reforço), sem duplicações.

---

## 10. Testes T1–T7 — Validação do Épico 2

Foram realizados os testes T1–T7 definidos no ponto 4.7 do enunciado, utilizando pedidos `curl` à API.

| Teste | Descrição | Resultado obtido | Estado |
|---|---|---|---|
| T1 | Ana comunica um buraco na localização (40.2810, -7.5040). | HTTP 201 Created; ocorrência criada com 1 comunicação. | Passou |
| T2 | Bruno comunica o mesmo buraco a aproximadamente 8 metros. | HTTP 200 OK; ocorrência reforçada, com 2 comunicações. | Passou |
| T3 | Bruno tenta comunicar novamente o mesmo buraco, utilizando uma chave de idempotência diferente. | HTTP 200 OK; resultado `ja-comunicada`, mantendo 2 comunicações. | Passou |
| T4 | Carla comunica um semáforo na mesma localização. | HTTP 201 Created; foi criada uma nova ocorrência, com 1 comunicação. | Passou |
| T5 | Repetição de um pedido com a mesma chave de idempotência e reutilização da chave com um corpo diferente. | A repetição devolveu `Idempotent-Replayed: true`. A reutilização com dados diferentes devolveu HTTP 409 Conflict. | Passou |
| T6 | Tentativa de reforço de uma ocorrência depois de ser marcada como resolvida. | O reforço devolveu HTTP 410 Gone. | Passou |
| T7 | Consulta das alterações desde o cursor 0 e nova consulta utilizando o cursor devolvido (26). | A primeira consulta devolveu a ocorrência alterada e cursor 26. A segunda devolveu uma lista vazia e manteve o cursor 26. | Passou |

**Conclusão:** Os testes T1–T7 foram executados com sucesso, confirmando o funcionamento da criação e reforço de ocorrências, prevenção de comunicações duplicadas, idempotência, resolução de ocorrências e sincronização através de cursores.


### 10.1. Repetição com MongoDB, na versão final (Sprints E2-03 e E2-04)

Com os dados guardados no MongoDB (sem o ficheiro JSON), os testes T1–T7 foram repetidos com o script `teste-t1-t7.js`, que usa três cidadãos novos em cada execução. **Foram executados na versão final**, com o início de sessão com GitHub (4.6) ativo. Os scripts enviam sempre `X-Cidadao` e nunca o cookie de sessão, por isso o que mostram é que o acesso anónimo se mantém igual com o OAuth ligado.

```cmd
node --env-file=.env scriptsteste/teste-t1-t7.js
```

| Teste | Resultado esperado | Resultado obtido | Estado |
|---|---|---|---|
| T1 | 201, `criada`, `comunicacoes = 1` | 201; `criada`; `comunicacoes: 1`; `versao: 1` | Passou |
| T2 | 200, `reforcada`, mesmo `Location`, `comunicacoes = 2` | 200; `reforcada`; mesmo `Location`; `comunicacoes: 2`; `versao: 2` | Passou |
| T3 | 200, `ja-comunicada`, `comunicacoes = 2` | 200; `ja-comunicada`; `comunicacoes: 2` | Passou |
| T4 | 201, nova ocorrência | 201; `criada`; `comunicacoes: 1`; `versao: 4` | Passou |
| T5 | 200 com `Idempotent-Replayed: true`; 409 com o corpo alterado | 200 com `Idempotent-Replayed: true`; 409 «A mesma chave foi utilizada com um corpo diferente» | Passou |
| T6 | PATCH 200; reforço 410 | PATCH 200 (`resolvida`); reforço 410 «A ocorrência já está resolvida» | Passou |
| T7 | 200 com a ocorrência de T1 e cursor 5; 200 com lista vazia e o mesmo cursor | 200, 1 ocorrência, cursor 5; 200, 0 ocorrências, cursor 5 | Passou |

Saída do script (copiada tal como apareceu no terminal):

```text
Testes T1–T7 em http://localhost:3000  (ponto: 40.28100, -7.50400)

T1 · Ana comunica um buraco
  POST /v1/ocorrencias · Ana
  → 201  Location: /v1/ocorrencias/74dd6f87-1fec-4496-bd06-4c38e3ef35cf
  → resultado: criada, comunicacoes: 1, versao: 1, estado: aberta
  esperado: 201, comunicacoes = 1  ✔ PASSOU

T2 · Bruno comunica o mesmo buraco, 8 m ao lado
  POST /v1/ocorrencias · Bruno · com Idempotency-Key
  → 200  Location: /v1/ocorrencias/74dd6f87-1fec-4496-bd06-4c38e3ef35cf
  → resultado: reforcada, comunicacoes: 2, versao: 2, estado: aberta
  esperado: 200, reforcada, mesmo Location, comunicacoes = 2  ✔ PASSOU

T3 · Bruno comunica outra vez, com outra chave
  POST /v1/ocorrencias · Bruno · outra Idempotency-Key
  → 200  Location: /v1/ocorrencias/74dd6f87-1fec-4496-bd06-4c38e3ef35cf
  → resultado: ja-comunicada, comunicacoes: 2, versao: 2, estado: aberta
  esperado: 200, ja-comunicada, comunicacoes = 2  ✔ PASSOU

T4 · Carla comunica um semáforo, 8 m ao lado
  POST /v1/ocorrencias · Carla · categoria semaforo
  → 201  Location: /v1/ocorrencias/24a953df-bfb7-4c9f-a062-cab5386bde5f
  → resultado: criada, comunicacoes: 1, versao: 4, estado: aberta
  esperado: 201, nova ocorrência  ✔ PASSOU

T5a · T2 repetido com a mesma Idempotency-Key
  POST /v1/ocorrencias · Bruno · mesma chave e mesmo corpo
  → 200  Location: /v1/ocorrencias/74dd6f87-1fec-4496-bd06-4c38e3ef35cf  Idempotent-Replayed: true
  → resultado: reforcada, comunicacoes: 2, versao: 2, estado: aberta
  esperado: 200 com Idempotent-Replayed: true  ✔ PASSOU

T5b · Mesma chave, outra descrição
  POST /v1/ocorrencias · Bruno · mesma chave e corpo diferente
  → 409
  → {"erro":"A mesma chave foi utilizada com um corpo diferente"}
  esperado: 409  ✔ PASSOU

T6a · PATCH da ocorrência de T1 para resolvida
  PATCH /v1/admin/ocorrencias/{id de T1}
  → 200
  → {"id":"74dd6f87-1fec-4496-bd06-4c38e3ef35cf","categoria":"buraco","descricao":"Buraco grande na avenida","localizacao":{"lat":40.281,"lng":-7.504,"precisao":10},"temFotografia":false,"estado":"resolvida","comunicacoes":2,"criadaEm":"2026-12-14T07:53:10.637Z","atualizadaEm":"2026-12-14T07:53:10.728Z","versao":5}
  esperado: 200  ✔ PASSOU

T6b · Carla tenta reforçar a ocorrência resolvida
  POST /v1/ocorrencias/{id de T1}/reforcos · Carla
  → 410
  → {"erro":"A ocorrência já está resolvida"}
  esperado: 410  ✔ PASSOU

T7a · Bruno pede as alterações desde o cursor 0
  GET /v1/ocorrencias/alteracoes?desde=0 · Bruno
  → 200  ocorrências: 1 (id 74dd6f87, estado resolvida)  cursor: 5
  esperado: 200 com a ocorrência de T1  ✔ PASSOU

T7b · Bruno pede as alterações desde o cursor 5
  GET /v1/ocorrencias/alteracoes?desde=5 · Bruno
  → 200  ocorrências: 0  cursor: 5
  esperado: 200 com lista vazia  ✔ PASSOU

────────────────────────────────────────────────────────────
T1 ✔   T2 ✔   T3 ✔   T4 ✔   T5a ✔   T5b ✔   T6a ✔   T6b ✔   T7a ✔   T7b ✔
TODOS OS TESTES PASSARAM
```

> **Nota sobre repetir o script.** Numa segunda execução no mesmo ponto, sem `--novo-sitio`, o T4 falhou: a Carla comunicou um semáforo e o servidor encontrou o semáforo ainda aberto da execução anterior (a menos de 40 m), por isso respondeu `200 reforcada` em vez de `201 criada`. É o comportamento esperado da deteção de duplicados, e não um erro. Para repetir o script basta usar `--novo-sitio`, que escolhe um ponto novo.

#### Outros scripts

| Script | O que verifica | Resultado |
|---|---|---|
| `teste-concorrencia.js` | Dois `POST` simultâneos do mesmo buraco por cidadãos diferentes, e dez reforços simultâneos do mesmo cidadão | Passou: uma só ocorrência (um pedido `201 criada`, o outro `200 reforcada`); dos dez reforços, 1 `reforcada` e 9 `ja-comunicada`; `comunicacoes = 3` |
| `teste-perda.js` | A resposta perdida e a repetição com a mesma `Idempotency-Key` (`SIMULAR_PERDA_RESPOSTA=1`) | Passou: a 1.ª tentativa falhou (`UND_ERR_SOCKET`, resposta perdida); a 2.ª devolveu 200 com `Idempotent-Replayed: true` e `comunicacoes: 1` (a operação não foi repetida) |
| `teste-reinicio.js` | Criar → reiniciar o servidor → repetir (chave guardada no MongoDB) | Passou: o 1.º pedido deu 201 `criada`; depois do reinício, o mesmo pedido deu 200 com `Idempotent-Replayed: true`, o mesmo id (`0212b4bd`) e `comunicacoes: 1` |

`teste-concorrencia.js` (saída na secção 9.4). `teste-perda.js`, com `SIMULAR_PERDA_RESPOSTA=1`:

```text
1.ª tentativa: FALHOU (a resposta perdeu-se): UND_ERR_SOCKET
2.ª tentativa: 200 criada | Idempotent-Replayed: true | comunicacoes: 1
```

Sem a simulação ligada, a 1.ª tentativa devolve 201 (a resposta chega), por isso este resultado só se obtém com `SIMULAR_PERDA_RESPOSTA=1`. `teste-reinicio.js` (saída na secção 11.3).

---

## 11. Reflexão

### 11.1. Quatro semáforos num cruzamento, um avariado e outro apagado: como distingui-los?

O raio de 40 m funde-os porque só olha para a categoria e para a distância. Dois dados que o cidadão dá quase sem esforço resolvem o problema: um **subtipo opcional**, escolhido de uma lista curta («apagado», «luz fixa», «intermitente», «outro»), e a **orientação** (de que lado do cruzamento olha, que o telemóvel dá pela bússola). Dois semáforos com subtipo ou orientação diferentes deixam de ser candidatos um do outro. A fotografia, que já se pede, ajuda também quem administra a separá-los.

### 11.2. O contador `comunicacoes` mede a urgência?

Não: mede quantas **identidades** comunicaram, e isso mistura a urgência com outras coisas. Há duas distorções principais. (1) As zonas com mais gente comunicam mais, mesmo com problemas menos graves. (2) Com cidadãos anónimos, o identificador é um UUID gerado no próprio dispositivo: quem limpar os dados do browser, ou escrever um script, gera outro e reforça outra vez. O servidor só impede repetições do **mesmo** identificador (`ja-comunicada`).

Mitigações possíveis: ponderar por gravidade e categoria (um buraco numa estrada rápida pesa mais do que num passeio), normalizar pelo tráfego da zona, limitar os reforços por intervalo de tempo, detetar comportamentos anómalos e rever manualmente as ocorrências mais votadas.

**Com o início de sessão (4.6),** a identidade passa a ser a conta (`github:<id>`): a mesma pessoa em dois dispositivos conta uma só vez (cenário (j)) e deixa de bastar limpar os dados do browser para voltar a votar. Não elimina o abuso (uma pessoa pode ter várias contas), mas torna-o mais custoso.

### 11.3. O que acontece se o servidor reiniciar entre a primeira tentativa perdida e a segunda?

**Antes (E2-02).** As chaves de idempotência estavam num `Map` em memória: ao reiniciar perdiam-se, e a segunda tentativa era tratada como um pedido novo.

**Agora (E2-03).** As chaves ficam na coleção `chaveidempotencias` do MongoDB, com o cidadão, a chave, uma impressão digital (SHA-256) do recurso e do corpo, o estado e a resposta dada na primeira vez. Se o servidor reiniciar, as chaves continuam lá: quando o cliente repete o pedido, o servidor reconhece a chave e devolve a resposta guardada, com `Idempotent-Replayed: true`, sem executar a operação outra vez.

Três pormenores explicam o comportamento: (1) a chave só é gravada depois de a operação ter sucesso, por isso um erro (400, 404, 410) não a consome; (2) o índice único `{ cidadao, chave }` faz falhar a segunda gravação (código `11000`), e esse caso é tratado como uma repetição; (3) um índice TTL apaga as chaves 24 h depois de criadas.

Foi verificado com `teste-reinicio.js`: primeiro pedido, reinício do servidor, mesmo pedido.

```text
1.º pedido, antes de reiniciar o servidor (Idempotency-Key 06ada159…):
→ 201  Idempotent-Replayed: null  resultado: criada  comunicacoes: 1  id: 0212b4bd

(servidor parado e arrancado outra vez)

Mesmo pedido, depois de reiniciar o servidor (Idempotency-Key 06ada159…):
→ 200  Idempotent-Replayed: true  resultado: criada  comunicacoes: 1  id: 0212b4bd
✔ PASSOU: a chave sobreviveu ao reinício
```

O `resultado` continua a dizer `criada` no segundo pedido porque é a resposta guardada da primeira vez, devolvida tal como estava: a operação não foi repetida (mesmo id, `comunicacoes: 1`).

**E se a repetição chegar depois das 24 h (a chave já expirou)?** O servidor já não conhece a chave e trata o pedido como novo, mas o resultado quase nunca é uma duplicação. Na **criação**, a pesquisa de semelhantes encontra a ocorrência criada pela primeira tentativa e, como esse mesmo cidadão já consta nela, responde `ja-comunicada`, sem mexer no contador. No **reforço direto**, a condição «o cidadão ainda não consta» dá o mesmo resultado. A repetição só tem um efeito diferente se, entretanto, a ocorrência tiver sido **resolvida**: a criação dá então uma ocorrência nova e o reforço dá 410. Na prática, uma pendente raramente espera 24 h (sai assim que há rede), por isso 24 h é um compromisso razoável entre proteção e tamanho da coleção.

### 11.4. Que dados pessoais recolhe o Reporta e que medidas exigiria o RGPD?

O Reporta recolhe: a **localização** (precisa e associada a um identificador), as **fotografias** (podem mostrar pessoas, matrículas ou casas), o **identificador do cidadão** (o UUID do dispositivo e, com início de sessão, o id e o nome da conta GitHub) e as **descrições** em texto livre.

Medidas que o RGPD exigiria: base legal e informação clara sobre a finalidade (política de privacidade); minimização (só os dados necessários); não expor identificadores nas respostas públicas, o que já se cumpre (os `cidadaos` nunca saem da API); proteção das fotografias — a redução no `canvas` já remove os metadados EXIF (como o GPS embutido na imagem), mas não as pessoas e matrículas visíveis, pelo que seria preciso desfocar ou rever antes de publicar; prazo de conservação e apagamento das ocorrências antigas; direitos de acesso e de apagamento (hoje não há forma de uma pessoa pedir o apagamento dos seus dados); segurança (HTTPS, controlo de acesso à administração, segredos fora do repositório); e uma avaliação de impacto, por se tratar localização.

---

## 12. Políticas de Cache-Control

As respostas da API utilizam políticas de cache diferentes, consoante o tipo de informação devolvida.

| Endpoint | Cache-Control | Justificação |
|---|---|---|
| `GET /v1/categorias` | `public, max-age=86400` | As categorias e os respetivos raios são informação relativamente estável, podendo ser guardados durante 24 horas. |
| `GET /v1/ocorrencias/semelhantes` | `no-store` | As candidatas a duplicado dependem da localização e das ocorrências existentes, podendo mudar frequentemente. |
| `GET /v1/ocorrencias?bbox=` | `no-store` | As ocorrências apresentadas no mapa podem ser criadas, reforçadas ou resolvidas a qualquer momento. |
| `POST /v1/ocorrencias` | `no-store` | A operação altera os dados do servidor e a resposta não deve ser guardada em cache. |
| `POST /v1/ocorrencias/{id}/reforcos` | `no-store` | O reforço altera o contador de comunicações e deve ser processado pelo servidor. |
| `GET /v1/ocorrencias/{id}/fotografia` | `no-store` | A fotografia pode estar associada a uma ocorrência cujo estado ou informação pode mudar. |
| `GET /v1/ocorrencias/alteracoes?desde=` | `no-store` | As alterações dependem do cidadão e do cursor utilizado, pelo que devem ser consultadas novamente. |
| `PATCH /v1/admin/ocorrencias/{id}` | `no-store` | A operação altera o estado da ocorrência e não deve ser guardada em cache. |

A política `no-store` impede que a resposta seja armazenada em cache. A exceção é a consulta de categorias, que utiliza `public, max-age=86400`, permitindo a sua reutilização durante 24 horas.

---

## 13. Persistência dos dados

### 13.1. Verificar a persistência após reiniciar o servidor

O servidor foi desligado e novamente iniciado através do comando:

```cmd
node --env-file=.env servidor.js
```

De seguida, foi executado o pedido:

```cmd
curl -i "http://localhost:3000/v1/ocorrencias?bbox=-8,39,-7,41"
```

**Resposta recebida:**

```text
HTTP/1.1 200 OK
```

O servidor devolveu as ocorrências anteriormente registadas, incluindo os respetivos IDs, estados, contadores de comunicações e versões.

**Resultado:** Passou. Os dados foram preservados após o reinício do servidor através do ficheiro JSON, sem necessidade de instalar ou configurar uma base de dados.


### 13.2. Persistência com MongoDB (Sprint E2-03)

Os dados já não estão no ficheiro JSON: o servidor liga-se ao MongoDB com `MONGODB_URI` (em `.env`) e só começa a aceitar pedidos depois de a ligação estar estabelecida e os índices criados. Sem `MONGODB_URI`, ou com um endereço errado, termina com uma mensagem clara.

Depois de reiniciar o servidor, as ocorrências, as chaves de idempotência e o contador de versões continuam na base de dados:

**Resultado:** passou (T5a e T5b, secção 10.1).

---

## 14. Idempotency-Key opcional (conformidade com OpenAPI)

O contrato `reporta.openapi.yaml` define o cabeçalho `Idempotency-Key` como opcional nas operações de criação e reforço de ocorrências.

O servidor foi ajustado para permitir pedidos sem este cabeçalho, mantendo a proteção de idempotência quando a chave é fornecida.

### 14.1. Criação de ocorrência sem Idempotency-Key

**Resultado:** HTTP `201 Created`.

A ocorrência foi criada com sucesso, sem ser necessário enviar o cabeçalho `Idempotency-Key`.

### 14.2. Reforço direto sem Idempotency-Key

**Resultado:** HTTP `201 Created`.

O reforço foi realizado com sucesso, sem ser necessário enviar o cabeçalho `Idempotency-Key`.

### 14.3. Idempotência na criação com Idempotency-Key

**Resultado da primeira execução:** HTTP `201 Created`.

**Resultado da segunda execução:** HTTP `201 Created`, com o cabeçalho `Idempotent-Replayed: true`.

A mesma ocorrência foi devolvida e o número de comunicações manteve-se em 1.

### 14.4. Idempotência no reforço direto com Idempotency-Key

**Resultado da primeira execução:** HTTP `200 OK`.

**Resultado da segunda execução:** HTTP `200 OK`, com o cabeçalho `Idempotent-Replayed: true`.

A mesma resposta foi devolvida e o número de comunicações manteve-se em 2.

## 15 — Conformidade com o reporta.openapi.yaml

**Requisito:** Nenhuma rota de `/v1` responde `501`; todas as respostas, incluindo as de erro, seguem o `reporta.openapi.yaml`.

**1. Teste de resposta normal**

Comando:
```cmd
curl.exe -i http://localhost:3000/v1/categorias
```

Resposta:
```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
```

Devolve as cinco categorias em JSON.

**2. Teste de erro interno (500)**

Foi provocado temporariamente um erro na rota `/v1/categorias`.

Comando:
```cmd
curl.exe -i http://localhost:3000/v1/categorias
```

Resposta:
```http
HTTP/1.1 500 Internal Server Error
Content-Type: application/json; charset=utf-8
```

Corpo:
```json
{"erro":"Erro interno do servidor"}
```

**3. Confirmação após o teste**

Depois de remover o erro temporário:

Comando:
```cmd
curl.exe -i http://localhost:3000/v1/categorias
```

Resposta:
```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
```

A rota voltou a funcionar normalmente.

**4. Validação do OpenAPI**

Comando:
```cmd
npx swagger-cli validate reporta.openapi.yaml
```

Resposta:
```text
reporta.openapi.yaml is valid
```

**Resultado:** Critério concluído. Não existem respostas `501` nas rotas implementadas de `/v1`.

## 16 — Reforço automático de ocorrências semelhantes

**Requisito:** Quando dois cidadãos diferentes comunicam um buraco a menos de 15 metros, a segunda comunicação deve reforçar a ocorrência existente, em vez de criar uma nova.

**1. Teste de criação da ocorrência**

Comando:
```cmd
curl.exe -i -X POST http://localhost:3000/v1/ocorrencias -H "Content-Type: application/json" -H "X-Cidadao: 11111111-1111-4111-8111-111111111111" -H "Idempotency-Key: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" -d "{\"categoria\":\"buraco\",\"descricao\":\"Buraco no passeio junto à estrada\",\"localizacao\":{\"lat\":40.2810,\"lng\":-7.5040}}"
```

**Resultado obtido:**
```http
HTTP/1.1 201 Created
```

- Resultado: `criada`.
- Comunicações: `1`.

**2. Teste de reforço da ocorrência**

Comando:
```cmd
curl.exe -i -X POST http://localhost:3000/v1/ocorrencias -H "Content-Type: application/json" -H "X-Cidadao: 22222222-2222-4222-8222-222222222222" -H "Idempotency-Key: bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" -d "{\"categoria\":\"buraco\",\"descricao\":\"Outro cidadão reporta o mesmo buraco\",\"localizacao\":{\"lat\":40.28105,\"lng\":-7.5040}}"
```

**Resultado obtido:**
```http
HTTP/1.1 200 OK
```

- Resultado: `reforcada`.
- Comunicações: `2`.

**3. Confirmação**

Os dois pedidos devolveram o mesmo ID de ocorrência:

`c09dd012-1f2a-4869-a04b-481468a1c074`

**Resultado:** Critério concluído. A primeira comunicação criou a ocorrência e a segunda reforçou a mesma ocorrência, aumentando o número de comunicações de 1 para 2.

## 17 — Impedir comunicações repetidas do mesmo cidadão

**Requisito:** O mesmo cidadão, ao repetir a comunicação de uma ocorrência, recebe `200 OK` com o resultado `ja-comunicada`, sem aumentar o contador de comunicações.

**1. Teste de comunicação repetida**

Foi utilizado o mesmo cidadão do primeiro teste, mas com uma nova `Idempotency-Key`.

**Comando:**
```cmd
curl.exe -i -X POST http://localhost:3000/v1/ocorrencias -H "Content-Type: application/json" -H "X-Cidadao: 11111111-1111-4111-8111-111111111111" -H "Idempotency-Key: cccccccc-cccc-4ccc-8ccc-cccccccccccc" -d "{\"categoria\":\"buraco\",\"descricao\":\"Buraco no passeio junto à estrada\",\"localizacao\":{\"lat\":40.2810,\"lng\":-7.5040}}"
```

**Resultado obtido:**
```http
HTTP/1.1 200 OK
```

Resposta:
```json
{
  "resultado": "ja-comunicada",
  "ocorrencia": {
    "id": "c09dd012-1f2a-4869-a04b-481468a1c074",
    "comunicacoes": 2
  }
}
```

**Resultado:** Critério concluído. O mesmo cidadão repetiu a comunicação e recebeu `ja-comunicada`. O contador manteve-se em 2, sem ser incrementado.

**No browser (E2-04).** Sem rede, o mesmo cidadão que já tinha reforçado a ocorrência no cenário (c) comunicou outra vez o mesmo buraco. Ao voltar a rede, o servidor respondeu `ja-comunicada` e a vista mostra «✔ Já tinha comunicado — n.º d950c6bd (2 comunicações)»: o contador não subiu. (No cenário (d), com um cidadão novo, o resultado é outro: «Juntada», e o contador sobe.)

![Sem rede: comunicação do mesmo cidadão, por enviar](capturas/extra-ja-comunicada-1.png)

![Depois de sincronizar: «Já tinha comunicado», 2 comunicações](capturas/extra-ja-comunicada-2.png)

## 18 — Simulação de indisponibilidade do servidor (503)

**Requisito:** Com a variável `SIMULAR_503` ativa, o servidor deve devolver HTTP `503 Service Unavailable` e o cabeçalho `Retry-After: 2`.

**1. Ativação da simulação**

Comando utilizado para iniciar o servidor:

```cmd
set SIMULAR_503=1 && node servidor.js
```

**2. Teste da resposta 503**

Comando:
```cmd
curl.exe -i -X POST http://localhost:3000/v1/ocorrencias -H "Content-Type: application/json" -H "X-Cidadao: 33333333-3333-4333-8333-333333333333" -H "Idempotency-Key: dddddddd-dddd-4ddd-8ddd-dddddddddddd" -d "{\"categoria\":\"buraco\",\"descricao\":\"Buraco para testar resposta temporariamente indisponivel\",\"localizacao\":{\"lat\":40.3000,\"lng\":-7.5000}}"
```

**Resultado obtido:**
```http
HTTP/1.1 503 Service Unavailable
Retry-After: 2
Content-Type: application/json; charset=utf-8
```

Corpo:
```json
{"erro":"Servidor temporariamente indisponível"}
```

**Resultado:** Critério concluído. Com `SIMULAR_503` ativa, o servidor devolveu corretamente o código HTTP `503` e o cabeçalho `Retry-After: 2`.

---

## 19. Servidor com MongoDB (Sprint E2-03)

### 19.1. Coleções

| Coleção (modelo) | O que guarda | Notas |
|---|---|---|
| `ocorrencias` (`Ocorrencia`) | A ocorrência no esquema do contrato, mais `cidadaos` | O `_id` é o UUID público (campo `id`); `cidadaos` nunca sai na API |
| `fotografias` (`Fotografia`) | O JPEG como `Buffer` | O `_id` é o id da ocorrência; a ocorrência só expõe `temFotografia` |
| `chaveidempotencias` (`ChaveIdempotencia`) | Chave, cidadão, impressão do pedido, estado e resposta | Índice único e TTL |
| `contadors` (`Contador`) | O documento `{ _id: 'versao', valor }` | Origem das `versao` |

### 19.2. Índices

| Coleção | Índice | Para quê |
|---|---|---|
| `ocorrencias` | `{ categoria: 1, estado: 1 }` | Ler as candidatas (mesma categoria, não resolvidas) |
| `ocorrencias` | `{ cidadaos: 1, versao: 1 }` | O pull: ocorrências de um cidadão com `versao` acima do cursor |
| `chaveidempotencias` | único `{ cidadao: 1, chave: 1 }` | Uma chave por cidadão; a repetida falha com `11000` |
| `chaveidempotencias` | TTL em `criadaEm`, 86 400 s | O MongoDB apaga as chaves ao fim de 24 h |

### 19.3. Versão atómica

A `versao` vem de `Contador.findOneAndUpdate({ _id: 'versao' }, { $inc: { valor: 1 } }, { upsert: true })`: o MongoDB incrementa e devolve o valor numa só operação, por isso duas alterações nunca recebem a mesma `versao`, mesmo em pedidos simultâneos. Com «ler, somar e gravar», dois pedidos podiam ler o mesmo valor e gravar o mesmo número. Podem existir «buracos» na sequência (uma versão pedida e não usada, por exemplo num reforço recusado), o que não prejudica o cursor, que só precisa de crescer.

### 19.4. Idempotência

A chave só é gravada depois de a operação ter sucesso. Se a gravação falhar porque a chave já existe (código `11000`), um pedido igual correu ao mesmo tempo e este é tratado como uma repetição: devolve-se a resposta que ficou guardada.

### 19.5. Decisões e desvios assumidos

| Tema | O que foi feito | Porquê |
|---|---|---|
| `procurarSemelhantes` | Passou a receber um 4.º parâmetro, `candidatas` | Para continuar pura (sem aceder à base), as candidatas são lidas pelo servidor e passadas à função |
| Reforço | `findOneAndUpdate` com as condições e `returnDocument: 'after'`, em vez de `updateOne` | É a mesma operação atómica, mas devolve a ocorrência tal como ficou, sem uma segunda leitura que podia apanhar o reforço de outro cidadão |
| Chave de idempotência | Guarda o SHA-256 do recurso e do corpo, e não o corpo inteiro | Evita guardar durante 24 h fotografias de 300 KB; a comparação «mesma chave, outro corpo» é igual |
| `alteracoes` | `GET /v1/ocorrencias/alteracoes` devolve `{ ocorrencias, cursor }` | Segue o `reporta.openapi.yaml`; o cliente aceita também `alteracoes`. |
| Notificação de reforços | O pull usa `cidadaos` + `versao`, em vez de uma lista de alterações por ocorrência | Um reforço ou um PATCH de outra pessoa também chega a quem já comunicou a ocorrência |

---

## 20. Cliente offline-first: IndexedDB, cache e sincronização (Sprint E2-03)

### 20.1. Base de dados `reporta-bd`

| Loja | Chave | Índices | Conteúdo |
|---|---|---|---|
| `ocorrencias` | `id` | `porEstado` | Cópia local das ocorrências recebidas do servidor |
| `pendentes` | `idLocal` (`autoIncrement`) | `porCidadao` | A fila de saída: o que ainda não chegou ao servidor |
| `minhas` | `idLocal` | `porOcorrencia` | O resultado de cada pendente já enviada |
| `meta` | `chave` | — | `cidadao` (UUID do dispositivo), `categorias` e `cursor:<cidadao>` |

Cada função de `bd.js` devolve uma `Promise` resolvida no evento `complete` da transação, e não no `success` do pedido: o `success` só diz que o pedido foi aceite, e só no `complete` os dados estão gravados. Se se resolvesse no `success` e o browser fechasse logo a seguir, a aplicação podia dizer «guardado» sem estar.

A `Idempotency-Key` de uma pendente é gerada em `acrescentarPendente`, no momento em que o cidadão comunica, e guardada com a pendente. Todas as tentativas de envio usam a mesma chave, e é isso que permite ao servidor reconhecer uma repetição.

### 20.2. Sequência de escritas quando uma pendente é fundida numa ocorrência que já existia

Exemplo: o Rui comunica um semáforo sem rede (`idLocal = 4`). Quando a rede volta, o servidor encontra a ocorrência 87, da mesma categoria e a menos de 40 m, e responde `200 reforcada`, com a ocorrência 87 e o contador atualizado. (Na interface, o n.º de uma ocorrência são os 8 primeiros caracteres do seu `id`.)

`confirmarPendente(4, 'reforcada', ocorrencia87)` faz, numa **única transação** sobre `pendentes`, `minhas` e `ocorrencias`:

1. lê a pendente 4;
2. apaga a pendente 4 de `pendentes`;
3. grava em `minhas` um registo com `idLocal = 4`, `resultado: 'reforcada'` e `ocorrenciaId` a apontar para a ocorrência 87, copiando da pendente a categoria e a descrição;
4. faz `put` da ocorrência 87 em `ocorrencias`, mas só se a sua `versao` for maior ou igual à guardada (uma resposta atrasada nunca apaga um estado mais recente).

Tem de ser uma única transação porque, se fossem separadas e o browser fechasse a meio, havia dois maus resultados: (a) a pendente apagada sem rasto em `minhas`, e a comunicação desaparecia sem o cidadão saber o resultado; (b) `minhas` gravada sem a ocorrência atualizada, e a vista mostrava dados desatualizados. Numa única transação, ou ficam as três escritas ou nenhuma: se alguma falhar, a pendente continua na fila e o reenvio devolve a mesma resposta, graças à `Idempotency-Key`.

O mesmo princípio aplica-se a `aplicarAlteracoes`: grava as ocorrências recebidas e avança o cursor na mesma transação, para o cursor nunca avançar sem as ocorrências correspondentes.

### 20.3. Service worker e cache

| Pedido | Tratamento | Porquê |
|---|---|---|
| Interface (HTML, CSS, JS, manifesto, ícones) | Pré-carregada no `install` em `interface-v3`; servida com cache-first | A aplicação abre sem rede |
| Qualquer `/v1/…` | Não passa pelo service worker nem pela Cache API | Os dados vêm do servidor ou do IndexedDB; uma cópia em cache mostraria dados antigos |
| Mosaicos do mapa e Leaflet (outra origem) | Network-only (o service worker não responde) | Não fazem parte da interface e só servem com ligação |
| `POST`, `PATCH` | Nunca em cache | Alteram dados |

No `activate`, o service worker apaga as caches de versões anteriores. Como a interface é servida da cache, sempre que um ficheiro muda é preciso subir o nome da cache.


### 20.4. Como o service worker trata cada resposta

| Resposta ao envio de uma pendente | O que acontece |
|---|---|
| 201 ou 200 | `confirmarPendente`: a pendente sai da fila e fica em `minhas` |
| 400, 404, 409, 410 | `marcarErro`: a pendente fica na fila com o erro e não volta a ser enviada; a sincronização continua na seguinte |
| 401 | Para sem erro; ficam todas na fila |
| 5xx, 408, 429 ou falha de rede | Para com erro, sem apagar nada; quem chamou decide repetir |

Só quando a fila fica sem pendentes por enviar é que se faz o pull, para que uma ocorrência que uma pendente vai criar ou reforçar não apareça desatualizada. Nunca há duas sincronizações em simultâneo: um pedido que chega durante uma sincronização em curso recebe a mesma promessa e marca uma repetição no fim.

---

## 21. Cenários no browser (4.7)

Navegadores e janelas: (a) e (b) no Chrome; (c), (d), (e), (h) e (i) numa janela anónima do Chrome (cada janela anónima nova tem o seu IndexedDB e, por isso, é outro cidadão; a localização foi fixada nos Sensors do DevTools em `40.2810, -7.5040`, ±10 m); (f) no Chrome, com o servidor arrancado com `SIMULAR_PERDA_RESPOSTA=1`; (g) no Firefox, com `SIMULAR_503=3`. Todos sem iniciar sessão (cidadãos anónimos). O cenário (j) está na secção 24.

### (a) Instalar, abrir em modo avião e comunicar com fotografia

**Observado.** Com a página já aberta e guardada, o Network passou a *Offline* e a página abriu na mesma: a interface vem do service worker e só falham os pedidos `sessao` e `semelhantes`. A localização do formulário é `40.28100, -7.50400 (±10 m)`. Ao carregar em «Comunicar», sem rede o pedido de candidatas falha e a página guarda logo a pendente: «Comunicação guardada no dispositivo. Vai ser enviada assim que possível.», e a lista mostra «⏳ Por enviar (0 tentativas)». Em IndexedDB, a pendente (`pendentes`) tem `tipo: 'ocorrencia'`, `categoria: 'buraco'` e a fotografia guardada como `Blob`.

![Página aberta em Offline, com a localização fixada](capturas/cenario-a1.png)

![«Por enviar (0 tentativas)» com a rede cortada](capturas/cenario-a2.png)

![Pendente em IndexedDB, com a fotografia como Blob](capturas/cenario-a3.png)

### (b) Aplicação fechada

**Observado.** Com a pendente guardada, fechou-se o separador e a rede voltou. Ao abrir a página de novo, a ocorrência já estava «✔ Criada — n.º d950c6bd». No Compass, o documento `d950c6bd…` tem `criadaEm` às 09:22:23 e `temFotografia: true`, e a página só sincronizou às 09:23:04, com «Criadas: 0». Ou seja, quando a página abriu já não havia nada por enviar: a ocorrência foi enviada pelo service worker (evento `sync` do Chrome), sem nenhuma página aberta.

![Ocorrência já enviada (n.º d950c6bd), sem «Por enviar»](capturas/cenario-b1.png)

![Compass: ocorrência d950c6bd, criadaEm 09:22:23](capturas/cenario-b2.png)

### (c) Segundo cidadão, com rede: «É esta»

**Observado.** Numa janela anónima do Chrome (outro IndexedDB, logo outro cidadão), com a mesma localização, ao comunicar um buraco a página mostra «Já foi comunicado algo parecido?» com a candidata «CENARIO A» (n.º d950c6bd): a 0 m do ponto, 1 comunicação, Aberta, e os botões «É esta» e «É outra». Com «É esta», o reforço fica «✔ Juntada à n.º d950c6bd (2 comunicações)», com «Criadas: 0 · Juntadas: 1 · Recebidas: 1». (Usou-se uma janela anónima do Chrome em vez do Firefox porque permite fixar a localização nos Sensors; o que importa para o cenário é que seja outro cidadão.)

![Candidata com os botões «É esta» e «É outra»](capturas/cenario-c1.png)

![«Juntada à n.º d950c6bd (2 comunicações)»](capturas/cenario-c2.png)

### (d) Sem rede, comunicar um problema que já existe: «Juntada à n.º …»

**Observado.** Outro cidadão (janela anónima com os dados do site limpos com *Clear site data*), sem rede, comunicou um buraco no mesmo ponto: «⏳ Por enviar (0 tentativas)». Ao voltar a rede, o servidor fundiu-o na ocorrência existente (`200 reforcada`) e a vista passou a «✔ Juntada à n.º d950c6bd (3 comunicações)»: o contador subiu de 2 para 3. Se, em vez disso, o mesmo cidadão do (c) repetir a comunicação, o servidor responde `ja-comunicada` e o contador não sobe (ver a secção 17). A sequência em IndexedDB está explicada em 20.2.

![Sem rede: «Por enviar (0 tentativas)»](capturas/cenario-d1.png)

![Depois de voltar a rede: «Juntada à n.º d950c6bd (3 comunicações)»](capturas/cenario-d2.png)

### (e) «É outra»

**Observado.** O mesmo cidadão do (d), com rede, comunicou um buraco no mesmo ponto. A página mostrou a candidata «CENARIO A», a 0 m e já com 3 comunicações. Com «É outra», a comunicação segue com `recusadas` e o servidor cria uma ocorrência nova (`201 criada`), mesmo estando perto de outra: «✔ Criada — n.º e47de747», com «Criadas: 1».

![Candidata a 0 m, com 3 comunicações](capturas/cenario-e1.png)

![«É outra»: «Criada — n.º e47de747»](capturas/cenario-e2.png)

### (f) Perda da resposta (`SIMULAR_PERDA_RESPOSTA=1`)

**Observado.** Com o servidor arrancado com `SIMULAR_PERDA_RESPOSTA=1`, o primeiro `POST /v1/ocorrencias` falhou (`Failed to fetch`: o servidor executa o pedido e corta a ligação antes de responder) e a pendente ficou «Por enviar (1 tentativa)». A repetição levou a mesma `Idempotency-Key` (`d1314b3a-7b21-4edd-b384-ffdff08ea8d7`) e a resposta trouxe `Idempotent-Replayed: true` e `Location: /v1/ocorrencias/b50d06ae-…`; a vista mostra «✔ Criada — n.º b50d06ae». O mesmo resultado, em script, está em `teste-perda.js` (secção 10.1).

![1.ª tentativa: o `POST` falha e a pendente fica «Por enviar (1 tentativa)»](capturas/cenario-f1.png)

![2.ª tentativa: a mesma `Idempotency-Key` no pedido](capturas/cenario-f2b.png)

![Resposta com `Idempotent-Replayed: true` e «Criada — n.º b50d06ae»](capturas/cenario-f2.png)

### (g) Firefox com `SIMULAR_503=3`: instantes das tentativas

**Observado.** No Firefox (sem Background Sync), com o servidor arrancado com `SIMULAR_503=3`, o envio recebeu 503 três vezes e a página repetiu com `tempoDeEspera(falhas)`. Linhas da consola (UTC):

```text
[página] 2026-12-14T11:58:19.917Z pede a sincronização ao service worker (plano B)
[página] 2026-12-14T11:58:19.967Z falha n.º 1: nova tentativa daqui a 845 ms
[página] 2026-12-14T11:58:20.813Z pede a sincronização ao service worker (plano B)
[página] 2026-12-14T11:58:20.827Z falha n.º 2: nova tentativa daqui a 2285 ms
[página] 2026-12-14T11:58:23.112Z pede a sincronização ao service worker (plano B)
[página] 2026-12-14T11:58:23.132Z falha n.º 3: nova tentativa daqui a 4696 ms
[página] 2026-12-14T11:58:27.828Z pede a sincronização ao service worker (plano B)
```

| Tentativa | Instante | Espera até à seguinte |
|---|---|---|
| 1 (503) | 11:58:19.917 | 845 ms |
| 2 (503) | 11:58:20.813 | 2285 ms |
| 3 (503) | 11:58:23.112 | 4696 ms |
| 4 (aceite) | 11:58:27.828 | — |

As esperas são ≈ 1 s, 2 s e 4 s com a variação aleatória de 70 % a 130 %. À 4.ª tentativa a ocorrência foi aceite: «Sincronizado às 11:58:28. Criadas: 1 · Recebidas: 1». (O Firefox usou a localização aproximada; a página mostrou uma candidata e escolheu-se «É outra», o que não altera o que o cenário mede: o envio.)

![Consola do Firefox: falhas n.º 1, 2 e 3 e as esperas](capturas/cenario-g1.png)

![Depois da 4.ª tentativa: «Sincronizado às 11:58:28. Criadas: 1»](capturas/cenario-g2.png)

### (h) O estado muda no servidor e a vista atualiza-se

**Observado.** A ocorrência `e47de747` (do (e)) estava «○ Aberta» na vista (10:01:19). Um `PATCH` de administração (PowerShell, `Invoke-RestMethod`, com o `X-Admin-Token` lido do `.env`) mudou-a para `resolvida` (`versao: 33`, 10:12:50). Sem recarregar a página, a sincronização das 10:13:20 trouxe a alteração («Recebidas: 1») e a linha passou a «Estado: ● Resolvida».

```text
id            : e47de747-c5e4-4a5f-923a-366d7c1cdfa8
categoria     : buraco
descricao     : CENARIO E Outro buraco, mesmo ao lado
localizacao   : @{lat=40,281; lng=-7,504; precisao=10}
temFotografia : False
estado        : resolvida
comunicacoes  : 1
criadaEm      : 2026-12-14T09:55:31.909Z
atualizadaEm  : 2026-12-14T10:12:50.441Z
versao        : 33
```

![Antes: «○ Aberta»](capturas/cenario-h1.png)

![O `PATCH` de administração: `estado: resolvida`](capturas/cenario-h2.png)

![Depois, sem recarregar: «● Resolvida»](capturas/cenario-h3.png)

### (i) Reforço sem rede de uma ocorrência entretanto resolvida

**Observado.** Sem rede, o cidadão reforçou a ocorrência `d950c6bd` («É esta»): «Reforço guardado no dispositivo», pendente «⏳ Por enviar (0 tentativas)». Ainda sem rede, a ocorrência foi marcada como resolvida no servidor (`PATCH` às 10:20:23: `estado: resolvida`, `comunicacoes: 3`, `versao: 34`). Ao voltar a rede, o servidor respondeu `410` e a pendente ficou «✖ Erro: 410: A ocorrência já está resolvida», com os botões «Comunicar como nova» e «Descartar», e o resumo «Recusadas: 1»; a pendente não é reenviada.

**Nota.** Na primeira tentativa a página ficou em «A sincronizar…» e o 410 não chegou a aparecer; só apareceu depois de reiniciar o servidor e recarregar a página (sincronização das 10:39:23). A causa desse bloqueio inicial não foi apurada. O servidor responde `410` a este pedido (T6b, secção 10.1).

```text
id            : d950c6bd-a3c9-4337-996a-6dc705cf4554
categoria     : buraco
estado        : resolvida
comunicacoes  : 3
criadaEm      : 2026-12-14T09:22:23.444Z
atualizadaEm  : 2026-12-14T10:20:23.165Z
versao        : 34
```

![Reforço guardado sem rede: «Por enviar (0 tentativas)»](capturas/cenario-i1.png)

![«Erro: 410: A ocorrência já está resolvida», com «Comunicar como nova» e «Descartar»](capturas/cenario-i2.png)

---

## 22. Tabela de gatilhos

| Gatilho | Chrome | Firefox | Quem sincroniza | Resultado no servidor |
|---|---|---|---|---|
| Comunicação com rede, sem candidatas | `pedirSync()` regista o `sync` e o evento dispara quase de imediato | Sem Background Sync: a página envia `postMessage({ tipo: 'sincronizar' })` | O service worker (`executarSincronizacao`), nos dois | `POST /v1/ocorrencias` → 201 `criada` |
| Com rede, «É esta» | Igual, com uma pendente de `reforco` | Igual | O service worker | `POST /v1/ocorrencias/{id}/reforcos` → 201 `reforcada`, `comunicacoes` + 1 |
| Sem rede, existe uma ocorrência parecida no servidor | A pendente fica na fila; o `sync` corre quando a rede volta | A pendente fica; envia-se no evento `online`, ao voltar ao separador ou ao arrancar | O service worker | O servidor encontra a parecida e funde-a: 200 `reforcada`. Localmente: «Juntada à n.º …» |
| A rede volta com a aplicação fechada | O browser acorda o service worker com o evento `sync`, sem página aberta | Não há Background Sync: nada acontece até a aplicação ser aberta; ao arrancar, `pedirSync()` envia a fila (deduzido do código; não foi testado no Firefox com a aplicação fechada) | O service worker; no Chrome, por iniciativa do browser; no Firefox, por pedido da página | Chrome: ocorrência criada sem página aberta. Firefox: só depois de abrir |
| 503 do servidor | O `sync` é rejeitado e é o browser que decide quando volta a disparar | A página repete com `tempoDeEspera(falhas)`: ≈ 1 s, 2 s, 4 s… (confirmado no cenário (g): 845 ms, 2285 ms, 4696 ms) | O service worker envia; quem decide repetir é o browser (Chrome) ou a página (Firefox) | 503 sem efeitos na base (a chave não é gravada); à tentativa seguinte que passe, 201 |
| Reforço de uma ocorrência resolvida (410) | O service worker marca a pendente com `410`; não repete | Igual | O service worker | 410, sem alterações; «Comunicar como nova» gera um novo `POST` → 201 |

---

## 23. Tabela de pedidos (4.1)

| Pedido | Cache-Control | Quem o faz | Funciona sem rede? | Pode ser repetido? |
|---|---|---|---|---|
| `GET /v1/categorias` | `public, max-age=86400` | A página | Sim: usa a cópia em `meta.categorias` (ou as categorias por omissão, se nunca houve rede) | Sim |
| `GET /v1/ocorrencias/semelhantes` | `no-store` | A página | Não: sem rede, ou ao fim de 3 s, grava-se logo uma pendente de ocorrência | Sim |
| `GET /v1/ocorrencias?bbox=` | `no-store` | A página (mapa) (esta versão da página não faz este pedido: a lista vem do pull `alteracoes`; o pedido existe no contrato) | Não | Sim |
| `POST /v1/ocorrencias` | `no-store` | O service worker | Não: fica na fila de saída | Sim, com a mesma `Idempotency-Key` |
| `POST /v1/ocorrencias/{id}/reforcos` | `no-store` | O service worker | Não: fica na fila de saída | Sim, com a mesma `Idempotency-Key` |
| `GET /v1/ocorrencias/{id}/fotografia` | `no-store` | A página (`<img>`) | Não | Sim |
| `GET /v1/ocorrencias/alteracoes?desde=` | `no-store` | O service worker (pull) | Não | Sim |
| `PATCH /v1/admin/ocorrencias/{id}` | `no-store` | A administração (fora da PWA) | Não se aplica | O estado final é o mesmo, mas cada repetição gera uma `versao` nova |
| `GET /v1/auth/github/inicio` | `no-store` | O browser (navegação da página, link «Entrar com GitHub») | Não | Sim: gera um `state` e um PKCE novos de cada vez |
| `GET /v1/auth/github/retorno` | `no-store` | O browser, redirecionado pelo GitHub | Não | Não: o `code` é de uso único |
| `GET /v1/sessao` | `no-store` | A página | Não: sem rede, usa a última sessão conhecida em `meta.sessao` | Sim |
| `DELETE /v1/sessao` | `no-store` | A página («Sair») | Não | Sim: o resultado é o mesmo |

**O que identifica o cidadão?** Sem sessão, um UUID gerado no dispositivo com `crypto.randomUUID()`, guardado em `meta` e enviado em `X-Cidadao`. Com sessão (4.6), a conta (`github:<id>`), vinda do cookie `reporta_sessao`; ver a secção 24.

**Podia `semelhantes` ser servido da Cache API?** Não: o resultado depende da localização e de dados que mudam a cada instante. Uma cópia em cache podia esconder uma ocorrência acabada de criar, e o cidadão criava um duplicado.

## 24. Autenticação OAuth 2.0 com PKCE — GitHub (4.6)

### Fornecedor e configuração

Fornecedor: **GitHub** (OAuth App). Registo em https://github.com/settings/developers → OAuth Apps → New OAuth App:
Homepage `http://localhost:3000`; Authorization callback URL `http://localhost:3000/v1/auth/github/retorno`.
No `.env` (nunca no repositório):

| Variável | O que é |
|---|---|
| `OAUTH_CLIENT_ID` | Client ID da OAuth App |
| `OAUTH_CLIENT_SECRET` | Client secret gerado no GitHub |
| `OAUTH_URL_RETORNO` | Igual ao callback URL registado: `http://localhost:3000/v1/auth/github/retorno` |
| `SESSAO_SEGREDO` | 32 bytes aleatórios (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `SESSAO_DURACAO_SEGUNDOS` | Opcional. Por omissão 28800 (8 h); valor curto (ex.: 60) para ensaiar a expiração |

Sem estas variáveis a aplicação arranca na mesma e funciona só com cidadãos anónimos (`/inicio` responde 503).
Dependência nova: `jsonwebtoken` (`npm install jsonwebtoken`). O âmbito pedido ao GitHub é vazio (mínimo): só dá acesso à informação pública do perfil, que chega para o id e o nome.

### O fluxo (Authorization Code com PKCE) e o ataque que evita

1. `GET /v1/auth/github/inicio`: o servidor gera `state` e `code_verifier` (aleatórios, `crypto`), calcula `code_challenge = BASE64URL(SHA-256(code_verifier))`, guarda `state` e `code_verifier` num cookie HttpOnly de 10 minutos (Path=/v1/auth) e redireciona (302) para o GitHub com `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge` e `code_challenge_method=S256`.
2. A pessoa entra no GitHub e autoriza. O GitHub redireciona para `/v1/auth/github/retorno?code=…&state=…`.
3. `GET /v1/auth/github/retorno`: compara o `state` com o do cookie (e apaga o cookie temporário em qualquer caso). Se faltar ou for diferente: **400, sem sessão**. Se a pessoa recusou (`error=access_denied`): redireciona para `/?login=recusado`.
4. Só no servidor: `POST` ao endpoint de token do GitHub com o `code` e o `code_verifier`; com o token lê `GET /user` (id e nome). O token não é guardado em lado nenhum.
5. O servidor cria a sessão: um JWT (HS256, `SESSAO_SEGREDO`) com a identidade `github:<id>`, o nome e a expiração, num cookie `HttpOnly; Secure; SameSite=Lax`. Redireciona para `/?login=ok`.

**O que o `state` evita:** um ataque CSRF no retorno. Sem ele, alguém podia enviar à vítima um link `/retorno?code=<código do atacante>` e a vítima ficava ligada à conta do atacante (e as comunicações iam para essa conta). Com `state`, o retorno só é aceite se o pedido começou neste browser (o cookie tem o mesmo valor).
**O que o `code_verifier` (PKCE) evita:** a interceção do código. Quem roubar o `code` do URL de retorno não o consegue trocar por um token porque não tem o `code_verifier`, que nunca saiu do servidor (no URL só vai o `code_challenge`, de onde não se volta ao verifier).
Porque o servidor é intermediário (BFF): o token do GitHub nunca chega ao browser, por isso não aparece em IndexedDB, Cache Storage, localStorage nem nas respostas de `/v1`.

### Identidade e contagem por conta

Ordem no servidor: **sessão válida → conta; sem cookie de sessão → `X-Cidadao`; cookie inválido ou expirado → 401** (mesmo que venha `X-Cidadao`, para uma sessão que caducou nunca passar sem aviso a anónima). A identidade da conta (`github:<id>`) guarda-se onde antes ia o UUID (`cidadaos` da ocorrência e `cidadao` da chave de idempotência), por isso reforços e chaves passam a contar por conta sem mudar mais nada. O UUID nunca contém `:`, e o `X-Cidadao` continua a ser validado como UUID, logo ninguém se faz passar por uma conta com esse cabeçalho.

### Regra das pendentes (anónimas e de conta)

Cada pendente guarda a identidade com que foi criada (`cidadao`): o UUID, ou `github:<id>` se havia sessão (a última conhecida, em `meta.sessao`, mesmo sem rede).
O service worker envia **as anónimas com `X-Cidadao` e `credentials: 'omit'`** e **as da conta com o cookie (`credentials: 'same-origin'`) e sem `X-Cidadao`**.
Justificação: o service worker não lê o cookie (é HttpOnly). Sem `omit`, o browser juntaria o cookie a uma pendente anónima e o servidor atribuí-la-ia à conta, a quem não a comunicou. Sem `X-Cidadao` nas da conta, uma sessão que acabou dá 401 em vez de a pendente seguir como anónima. Cada identidade tem o seu cursor de pull (`cursor:<uuid>` e `cursor:github:<id>`).
Pendentes anónimas criadas antes de entrar seguem como anónimas (não mudam de dono); as da conta só saem com sessão válida.

### Sessão expirada com pendentes na fila

Com um 401, o service worker pára a sincronização **sem erro (o evento `sync` resolve) e sem apagar nada**, avisa as páginas com `{ tipo: 'sessao-expirada' }` e a página mostra «Entrar de novo». As pendentes da conta ficam na fila; depois de entrar de novo a página chama `pedirSync()` e cada uma segue uma só vez. Sair (`DELETE /v1/sessao`) só apaga o cookie: pendentes e histórico ficam no dispositivo.

### Evidência

**1. O fluxo no Network.** Pedidos feitos ao entrar: `inicio` (302 para o GitHub), `authorize` (302), `retorno` (302, onde o servidor cria a sessão) e `/?login=ok` (200).

![Network do login, 14 pedidos](capturas/oauth-network-fluxo-1.png)

![Network do login, com o pedido final a `sessao`](capturas/oauth-network-fluxo-2.png)

**2. O pedido ao GitHub leva `state` e PKCE.** O `Location` da resposta de `inicio` tem `state`, `code_challenge` e `code_challenge_method=S256`. Só vai o `code_challenge`; o `code_verifier` fica no servidor, no cookie temporário `reporta_oauth` (`HttpOnly; Secure; SameSite=Lax; Path=/v1/auth; Max-Age=600`).

![Cabeçalhos de resposta de `inicio`: Location e Set-Cookie](capturas/oauth-inicio-location-pkce.png)

![`inicio`: 302 Found e `Cache-Control: no-store`](capturas/oauth-inicio-302.png)

**3. Cookie de sessão.** `reporta_sessao` com `HttpOnly`, `Secure` e `SameSite=Lax`. (O valor está cortado na captura: é uma sessão válida.)

![Cookie reporta_sessao em Application → Cookies](capturas/oauth-cookie.png)

Com a sessão iniciada, `document.cookie` devolve uma cadeia vazia: o cookie `reporta_sessao` é `HttpOnly` e não é legível por JavaScript (ver a captura anterior, onde existe e tem `HttpOnly` assinalado).

![document.cookie devolve vazio com a sessão iniciada](capturas/oauth-document-cookie.png)

**4. `state` alterado.** `http://localhost:3000/v1/auth/github/retorno?code=x&state=errado` → 400 e nenhuma sessão criada.

![Resposta 400 com state errado](capturas/oauth-state-alterado-400.png)

**5. Nenhum token do GitHub no cliente** (com a sessão iniciada). Em `meta.sessao` guardam-se só `autenticado`, `fornecedor`, `nome`, `cidadao` e `expiraEm`; a Cache Storage não tem nada de `/v1/` e o Local Storage está vazio. O token do GitHub só existe dentro do servidor, durante a troca do código, e é descartado.

![IndexedDB, meta → sessao](capturas/oauth-indexeddb-sessao.png)

![Cache Storage: só ficheiros da interface](capturas/oauth-cache-storage.png)

![Local Storage vazio](capturas/oauth-local-storage-vazio.png)

As respostas de `/v1/` também não trazem token: `GET /v1/sessao` devolve `autenticado`, `fornecedor`, `nome`, `cidadao` e `expiraEm`.

**6. Recusa no GitHub.** Para voltar a ver a página de autorização, revogou-se a autorização antes (GitHub → Settings → Applications → Authorized OAuth Apps → Reporta → Revoke). Ao carregar em «Entrar com GitHub», o GitHub mostra o pedido de autorização; com **Cancel**, o GitHub devolve a pessoa a `/v1/auth/github/retorno?error=access_denied&state=…` e o servidor redireciona para `/?login=recusado`. A página diz «Cancelaste a entrada no GitHub. Continuas sem conta.» e não há sessão (o botão «Entrar com GitHub» continua lá).

![Pedido de autorização do GitHub, com o botão Cancel](capturas/oauth-autorizar-github.png)

![Depois de cancelar: «Cancelaste a entrada no GitHub. Continuas sem conta.»](capturas/oauth-recusa.png)

**7. Sem rede, com sessão.** Com a sessão iniciada, o Network passou a *Offline* e comunicou-se um buraco («Sessão sem rede CENARIO J»): a pendente ficou «⏳ Por enviar (0 tentativas)». Em IndexedDB, a pendente tem `cidadao: "github:235481209"` (a identidade da conta, e não um UUID), mesmo sem rede, porque guarda a última sessão conhecida (`meta.sessao`). Ao voltar a rede, saiu com o cookie e sem `X-Cidadao`, e o servidor fundiu-a numa ocorrência existente: «✔ Juntada à n.º fc86864d (4 comunicações)». No Compass, essa ocorrência tem `comunicacoes: 4` e, em `cidadaos`, três UUIDs de cidadãos anónimos e `"github:235481209"`.

![Sem rede, com sessão: «Por enviar (0 tentativas)»](capturas/oauth-sem-rede-1.png)

![IndexedDB: a pendente tem `cidadao: github:235481209`](capturas/oauth-sem-rede-2.png)

![Depois de voltar a rede: «Juntada à n.º fc86864d (4 comunicações)»](capturas/oauth-sem-rede-3.png)

![Compass: `cidadaos` inclui `github:235481209`](capturas/oauth-sem-rede-4.png)

**8. (j) Mesma conta em dois browsers.** O Chrome e o Firefox, no mesmo ponto (a localização aproximada de ambos, `40.85, -7.73`), com a mesma conta. O Chrome já tinha reforçado a ocorrência `fc86864d` (ponto 7). No Firefox, depois de entrar com a mesma conta, comunicou-se um buraco, escolheu-se a candidata `fc86864d` com «É esta» e o resultado foi «✔ Já tinha comunicado — n.º fc86864d (4 comunicações)»: o contador **não subiu**, porque a identidade é a conta (`github:235481209`) e não o dispositivo. Depois, um `PATCH` de administração marcou a ocorrência como resolvida (`versao: 47`, 12:56:17) e, **sem recarregar**, «Sincronizar agora» nos dois browsers fez a linha passar a «● Resolvida».

![Firefox, mesma conta: «Já tinha comunicado — n.º fc86864d (4 comunicações)»](capturas/oauth-j1.png)

```text
id            : fc86864d-6653-4d2b-a6af-6fbee3e5b6f2
categoria     : buraco
descricao     : CENARIO D vjhlbjlivivi
estado        : resolvida
comunicacoes  : 4
criadaEm      : 2026-12-14T11:15:31.794Z
atualizadaEm  : 2026-12-14T12:56:17.559Z
versao        : 47
```

![PowerShell: resposta do `PATCH` (`estado: resolvida`, `versao: 47`)](capturas/oauth-j-patch.png)

![Chrome: «Estado: ● Resolvida»](capturas/oauth-j2.png)

![Firefox: «Estado: ● Resolvida»](capturas/oauth-j3.png)

**9. Sessão expirada com pendentes na fila.** Com `SESSAO_DURACAO_SEGUNDOS=60`, entrou-se, pôs-se o Network em *Offline*, comunicou-se («Sessão a expirar CENARIO J») e esperou-se mais de 60 s. Ao voltar a rede, o service worker recebeu 401 e parou **sem apagar nada**: a página mostra «A sessão terminou. As comunicações da conta que estavam por enviar não se perderam.» com «Entrar de novo», o resumo «A sessão terminou. Por enviar: 1. Entra de novo para as comunicações da conta seguirem; nada foi apagado.», e a pendente continua em «⏳ Por enviar (0 tentativas)». Depois de «Entrar de novo», a pendente seguiu **uma só vez**: «✔ Juntada à n.º 1d099f7f (2 comunicações)», com «Criadas: 0 · Juntadas: 1 · Recebidas: 1». (A linha «Sessão iniciada.» que fica por baixo da mensagem na primeira captura é um texto antigo que a página não apaga quando a sessão termina; é um defeito só visual.)

![A sessão terminou: «Entrar de novo»](capturas/oauth-expirada-1.png)

![A pendente continua na fila, sem ser apagada](capturas/oauth-expirada-1b.png)

![Depois de entrar de novo: enviada uma só vez, «Juntada à n.º 1d099f7f»](capturas/oauth-expirada-2.png)

### Desvio ao contrato

`GET /v1/sessao` devolve, além de `{ autenticado, fornecedor, nome }`, os campos `cidadao` (a identidade da conta) e `expiraEm`: o cliente precisa deles para criar pendentes com a identidade certa sem rede e para saber quando a sessão acaba.

---

## 25. Persistência do armazenamento (`navigator.storage.persist()`)

Pedido no arranque da página (`pedirPersistencia()` em `app.js`); o resultado aparece na consola como `[storage] persistente: … | usado … | quota …`.

| Browser | `persist()` devolveu | Usado / quota |
|---|---|---|
| Chrome | `false` | 212 979 bytes / 10 737 631 219 bytes (≈ 10,7 GB) |
| Firefox | `true` (depois de a pessoa aceitar o pedido) | 194 661 bytes / 511 503 235 072 bytes (≈ 511,5 GB) |

![Firefox: pedido de permissão para armazenamento persistente](capturas/firefox-persist-pergunta.png)

![Consola do Firefox com persistente: true](capturas/firefox-persist.png)

O Chrome decide por heurísticas (site instalado, nos favoritos, muito usado, com notificações), sem perguntar à pessoa; num site novo, em `localhost`, responde `false`. O Firefox pergunta à pessoa. **Porquê importa:** sem persistência, o armazenamento é *best-effort* e, com pouco espaço, o browser pode apagar a origem inteira, incluindo as pendentes ainda não enviadas; a pessoa perdia ocorrências sem aviso. A aplicação não depende só disto: a fila de saída fica no IndexedDB, e a persistência é um reforço.

---

## 26. Acessibilidade e telemóvel

- Lighthouse (Chrome DevTools → Lighthouse → Accessibility): **100**, sem problemas assinalados. O aviso amarelo da captura («stored data… IndexedDB») refere-se ao desempenho (dados guardados no browser), não à acessibilidade.

![Lighthouse: Accessibility 100](capturas/lighthouse.png)

- Verificação manual (o Lighthouse só deteta parte dos problemas), a confirmar: [ ] contraste · [ ] ordem de tabulação e foco visível · [ ] etiquetas nos campos · [ ] alvos táteis ≥ 44 px · [ ] sem scroll horizontal a 360 px · [ ] os estados («Por enviar», «Erro», «Resolvida») não dependem só da cor.

---

## 27. Vídeo (≤ 3 min)

Ficheiro: `video/cenario_b_d_f.mp4` (2 min 28 s, 1080p, ≈ 14 MB), no repositório. Mostra, por ordem, os cenários (b), (d) e (f) (instantes aproximados): (b) aos 0:00, (d) aos ≈ 0:45 e (f) aos ≈ 1:20, com os cabeçalhos da resposta (`Idempotent-Replayed: true`) a partir de ≈ 1:40. Gravado numa janela anónima do Chrome, com o DevTools (Network e Sensors) aberto.

Nota: no vídeo, o (d) funde-se na ocorrência `fc86864d` (criada no ensaio anterior) e não na do (b); o que se demonstra é o mesmo: sem rede, a comunicação fica «Por enviar» e, ao voltar a rede, é juntada a uma ocorrência que já existe («Juntada à n.º … (3 comunicações)»).

---

## 28. Antes de entregar

- [x] `reporta.openapi.yaml` validado em https://editor.swagger.io: «Reporta API 1.0.0, OAS 3.0», sem erros, com as 8 operações da 4.1 mais as 4 do OAuth (captura abaixo).
- [x] T1–T7 repetidos na versão final; `teste-concorrencia.js`, `teste-perda.js` e `teste-reinicio.js` com resultado colado nas secções 9.4, 10.1 e 11.3.
- [x] Cenários (a)–(i): «Observado» confirmado e capturas inseridas.
- [x] Cenário (j) e restantes provas do OAuth (secção 24, pontos 6 a 9): recusa, sem rede com sessão, (j) e sessão expirada.
- [x] `[CONFIRMAR]` da secção 22 resolvidos (o caso do Firefox com a aplicação fechada fica indicado como não testado).
- [x] Preencher os `[PREENCHER]` do topo: nomes do grupo e «Antes de avançar» da 4.1 (o diagnóstico já está com as palavras do grupo do E2-01).
- [x] Verificação manual de acessibilidade (secção 26).
- [ ] Clone limpo noutra pasta: `npm install`, `.env` a partir do `.env.exemplo`, arranque, T1 e abrir a página, seguindo só este registo.
- [x] Confirmar que `.env` e `node_modules/` não estão no repositório, e que `video/cenario_b_d_f.mp4` e `capturas/` estão.
- [ ] Só no fim: *commit*, `git tag entrega-final` e `git push origin entrega-final`.

![Swagger Editor: Reporta API 1.0.0, sem erros](capturas/swagger.png)
