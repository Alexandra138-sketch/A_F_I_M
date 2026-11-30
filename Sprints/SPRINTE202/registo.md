# Registo — Sprint E2-02: Servidor Reporta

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
curl -i -X PATCH -H "X-Admin-Token: token-admin-2026" -H "Content-Type: application/json" -d "{\"estado\":\"resolvida\"}" http://localhost:3000/v1/admin/ocorrencias/e1de5998-0a3d-4200-b506-8bfcb41fb31a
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

---

## 11. Reflexão

### 11.1. Como distinguir dois problemas no mesmo cruzamento?

Poderia ser acrescentada informação sobre o tipo de avaria, por exemplo, se o semáforo está apagado, se apresenta uma luz permanentemente ligada ou se apresenta luzes com funcionamento incorreto. Também poderia ser utilizada a orientação ou identificação do semáforo no cruzamento. Esta informação permitiria distinguir problemas próximos sem aumentar significativamente o esforço do cidadão.

### 11.2. O contador `comunicacoes` mede a urgência?

Não necessariamente. Um número elevado de comunicações pode indicar que um problema é importante, mas também pode resultar de uma zona com mais trânsito ou de vários identificadores utilizados pela mesma pessoa. Para reduzir estas distorções, poderia ser considerada a localização, a gravidade do problema, a categoria e a validação das comunicações. Também seria importante limitar comunicações repetidas e utilizar mecanismos para detetar comportamentos abusivos.

### 11.3. O que acontece se o servidor reiniciar entre a primeira tentativa perdida e a segunda?

As chaves de idempotência são guardadas numa `Map`, ou seja, apenas em memória. Se o servidor reiniciar, essa informação perde-se. Quando o cliente repetir o pedido, o servidor poderá não reconhecer que já o tinha processado e poderá executar novamente a operação.

Uma solução seria guardar as chaves, os corpos dos pedidos e as respetivas respostas num armazenamento persistente.

### 11.4. Que dados pessoais recolhe o Reporta e que medidas exigiria o RGPD?

A aplicação pode recolher a localização, fotografias que eventualmente contenham pessoas ou matrículas e, caso exista autenticação OAuth, dados associados à conta.

Para cumprir o RGPD, seria necessário recolher apenas os dados indispensáveis, informar os utilizadores sobre a sua finalidade, proteger os dados através de controlo de acessos e medidas de segurança, definir prazos de conservação e permitir o exercício dos direitos dos titulares. As fotografias deveriam também evitar a exposição desnecessária de pessoas e matrículas.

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