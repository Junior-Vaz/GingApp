# CONTRATO — Certificados: editar, regenerar e excluir rascunhos (em lote)

Estado: **rascunho para implementação** · 2026-12-03 · fonte única para backend e painel.
Complementa `docs/CONTRATO_CERTIFICADOS_PREPARACAO.md` (rascunho/liberação/ZIP/assinado) e `docs/CONTRATO_CERTIFICADOS_MODELOS.md`.
Escrito ANTES do código. Se o código precisar divergir, atualize este arquivo primeiro e avise.

## 0. Decisões do dono (fixas)

1. **Regenerar = atualizar mantendo as edições.** Nos rascunhos escolhidos: tira de novo a cópia do desenho do modelo (o do próprio certificado, ou outro que se escolha) e recalcula a corda atual/próxima pelos dados de hoje do aluno. Título, data e evento editados à mão ficam.
2. **Edição:** diálogo completo de um rascunho (título, data, evento, corda destino, modelo) **e** edição em lote (aplicar nos selecionados: título, data, evento, corda destino, modelo). Sem prévia de PDF e sem texto personalizado por rascunho nesta etapa.
3. **Excluir em seleção: só rascunhos.** Liberados selecionados são ignorados (contam em `skipped`) e continuam sendo excluídos um por vez.
4. **Extra:** baixar o ZIP **só dos selecionados** (a rota `GET /certificates/export?ids=` já aceita `ids`; falta o botão se ainda não existir).
5. Fora do escopo: retirar liberação em lote, "selecionar todos do filtro", lixeira/desfazer exclusão, prévia de PDF, textos personalizados.

## 1. Regras gerais dos lotes (iguais ao `bulk`/`release` existentes)

- Corpo `{ ids: number[] }` com 1..300 ids inteiros ≥ 1; repetidos são deduplicados. Mais de 300 → `409 BULK_LIMIT` (código já existente). Lista vazia → `400`.
- `organizationId` SEMPRE do token; respeita o **escopo de unidade** da equipe (`unitScope`/`unitScopeFilter`, como no `release`). Id de outro grupo, fora do escopo ou inexistente = mesmo resultado `NOT_FOUND` (não enumerável).
- **Só mexe em RASCUNHO** (`status = DRAFT`). Liberado vira `skipped` com `reason: "RELEASED"` (não é erro HTTP: a resposta é 200).
- Cada operação é **atômica por certificado e à prova de corrida**: o `WHERE` da gravação leva `status = DRAFT` de novo (uma liberação concorrente nunca é alterada/apagada). Quem altera `eventId` usa o MESMO advisory lock do lote (`BULK_LOCK_NS`, por grupo).
- Resposta sempre `200` com contagens + `skipped[]` (`{ id, reason, message }`, mensagens em português). Vocabulário de `reason` (fixo): `RELEASED | NOT_FOUND | LEVEL_INVALID | DUPLICATE_EVENT | TEMPLATE_INVALID`.
- Auditoria (catálogo `audit-actions.ts`, nunca texto livre/nomes no `meta`; só contagens, `templateId`, `eventId`, ids até 50): `CERTIFICATE_BULK_UPDATE`, `CERTIFICATE_BULK_DELETE`, `CERTIFICATE_REGENERATE`. Só grava se algo mudou. Rótulos em português no painel (`atividade-api.ts`) e no admin (`utils/audit.ts`) + testes que enumeram.
- Throttle: mesmo estilo dos lotes existentes (por usuário; `perUserOrIp`, envs novas `CERT_BULK_EDIT_THROTTLE_LIMIT` (padrão 20/min) e `CERT_BULK_EDIT_IP_THROTTLE_LIMIT` (padrão 200/min)). Confira como `bulk`/`release` fazem hoje e siga.
- Rascunho é invisível para aluno/QR/ranking: **excluir, editar e regenerar rascunho NÃO mexe no ranking** (sem `queueSync`).
- Rotas novas ficam ANTES de `:id` no controller.

## 2. HTTP (todas sob `/api`, permissões iguais às do `release`/`bulk` atuais)

### 2.1 Excluir rascunhos em lote — `POST /certificates/bulk-delete`
Corpo `{ ids }`. Resposta `{ deleted: number, skipped: [{ id, reason: "RELEASED" | "NOT_FOUND", message }] }`.
- Apaga com UM comando atômico condicionado a `status = DRAFT` (+ `organizationId` + escopo), devolvendo a chave do arquivo assinado (`DELETE ... RETURNING "id","signedStorageKey"`); apaga os arquivos assinados do disco DEPOIS do commit (`deleteSignedFiles`, falha de disco = log, nunca desfaz). Um rascunho pode ter assinado enviado; o arquivo sai junto.
- `skipped` = ids pedidos que não foram apagados, com o motivo verdadeiro (liberado × inexistente/fora de escopo; diferencie com uma consulta APÓS a exclusão).

### 2.2 Editar rascunhos em lote — `POST /certificates/bulk-update`
Corpo `{ ids, changes }`, `changes` com pelo menos UMA chave (senão `400`), chaves permitidas (estrito, `forbidNonWhitelisted`):
- `title` (string 2..120, mesma regra do create), `issuedAt` (ISO date), `eventId` (int ≥ 1 | `null` = sem evento), `toLevelId` (int ≥ 1 | `null` = sem corda destino), `templateId` (int ≥ 1).
Regras por rascunho:
- `toLevelId`: precisa ser do grupo e **do mesmo sistema de graduação da corda atual do aluno** (sem graduação: qualquer corda do grupo) — mesma regra do `bulkCreate`; senão `skipped LEVEL_INVALID`.
- `eventId`: do grupo e dentro do escopo (senão `400` para o lote inteiro, como no PATCH); o aluno não pode já ter outro certificado no mesmo evento → `skipped DUPLICATE_EVENT` (um por aluno e evento, sob o advisory lock).
- `templateId`: modelo do grupo (senão `400`); **refaz a cópia do desenho** (`layoutSnapshot`) e grava `templateId` (mesma resolução do emitir: `templates.resolveForIssue(organizationId, templateId, purpose)`), UMA resolução por finalidade distinta. Modelo inválido para o item → `skipped TEMPLATE_INVALID`.
- `title`/`issuedAt` valem para todos.
Resposta `{ updated: number, skipped: [{ id, reason, message }] }`.

### 2.3 Regenerar rascunhos — `POST /certificates/regenerate`
Corpo `{ ids, templateId?: number, recalculateLevels?: boolean (padrão true) }`.
Por rascunho:
- **Desenho:** `layoutSnapshot` refeito. Modelo = `templateId` do corpo (se vier; inválido → `400`); senão o `templateId` do próprio certificado, se ainda existir; senão o padrão da finalidade (BATIZADO / EVENTO / OUTRO, pelo evento do certificado) — igual ao emitir (`resolveForIssue`). Grava também `templateId`.
- **Cordas:** `fromLevelId` ← corda atual do aluno AGORA (graduação mais recente: `graduatedAt desc, id desc`); se `recalculateLevels` (padrão): `toLevelId` ← `nextLevelFor(corda atual, níveis)` (mesma função do `bulkCreate`), exceto quando o aluno não tem próxima corda (fica `null`). Com `recalculateLevels = false`: `toLevelId` é mantido (só `fromLevelId` é atualizado).
- **Não muda:** `title`, `issuedAt`, `eventId`, aluno, `verificationCode`, `createdAt`. Apelido/nome completo já saem SEMPRE atuais no PDF (resolvidos na hora); a regeneração cuida só do que é congelado (desenho e cordas).
Resposta `{ regenerated: number, skipped: [{ id, reason, message }] }`.

### 2.4 Editar UM rascunho — `PATCH /certificates/:id` (estende o existente)
Acrescentar `templateId?: number` ao `UpdateCertificateDto`: **só em rascunho** (liberado → `409 CERTIFICATE_RELEASED`), mesma regra de §2.2 (refaz a cópia do desenho; modelo inválido → `400`). Passa a valer a regra do mesmo sistema de graduação para `toLevelId` também no PATCH (hoje só confere o grupo) — se mudar o comportamento existente, cubra com teste e anote.
Atualize `CONTRATO_CERTIFICADOS_MODELOS.md` §7 item 3 ("o modelo nunca muda num certificado") registrando a exceção: **em rascunho**, o modelo pode ser trocado/regenerado (certificado liberado continua imutável).

## 3. Testes de backend (provas obrigatórias, e2e com banco real e org própria)

Isolamento entre grupos (ids de outro grupo viram `NOT_FOUND`, nada muda); escopo de unidade (professor de uma unidade não mexe em aluno de outra); liberado nunca é alterado/apagado (e a corrida: liberar e apagar/editar em paralelo → sem alterar o liberado); limite 300 e lista vazia; deduplicação; `bulk-delete` apaga o arquivo assinado do rascunho e não os de outros; `bulk-update` com cada chave (incl. `null`), `LEVEL_INVALID` (sistema diferente), `DUPLICATE_EVENT` (inclusive 2 requisições simultâneas), `templateId` de outro grupo (400) e troca do desenho (o `layoutSnapshot` muda de fato); `regenerate` (desenho refeito após EDITAR o modelo; `fromLevelId` acompanha nova graduação; `recalculateLevels` true/false; título/data/evento preservados; modelo excluído cai no padrão); `PATCH` com `templateId`; auditoria (ações novas, `meta` sem texto/nome); throttle; `member-privacy`/`audit-coverage` e `bootstrap` verdes. Prove os testes novos por mutação (quebre de propósito e veja falhar).

## 4. Painel (`painel.gingapp.com.br`)

Arquivos existentes a estender: `src/modules/certificados/{certificados-page.tsx, batch-bar.tsx, api.ts, certificate-utils.ts}` (e `preparar/*` se listar rascunhos). Leia o código real antes. Novos componentes em `src/modules/certificados/edicao/`.
- **Seleção:** a lista já tem seleção e barra de ações em lote. A barra ganha: **Editar selecionados…**, **Regenerar…**, **Excluir rascunhos** e **Baixar ZIP dos selecionados** (usa `GET /certificates/export?ids=` com os ids marcados; limite 300, mensagem clara acima disso).
- Cada ação em lote mostra quantos dos selecionados são rascunhos e quantos serão **ignorados por já estarem liberados** (texto "N liberados serão ignorados"); com zero rascunhos a ação fica desabilitada com a explicação.
- **Editar selecionados (diálogo):** campos opcionais com caixa "alterar" por campo (título, data, evento (inclui "sem evento"), corda destino (inclui "sem corda destino"), modelo). Só envia o que foi marcado; sem nenhum campo marcado o botão fica desabilitado. Resumo antes de confirmar.
- **Regenerar (diálogo):** escolha opcional de modelo ("manter o modelo de cada certificado" é o padrão), caixa "Recalcular corda atual e próxima corda pelos dados de hoje" (marcada). Texto explicando o que muda e o que NÃO muda (título, data, evento; nome/apelido já saem atuais).
- **Excluir rascunhos:** confirmação com contagem ("Excluir N rascunhos? Não dá para desfazer. M liberados serão mantidos."). Sem digitar confirmação (rascunhos nunca foram vistos pelo aluno).
- **Por linha (rascunho):** ações "Editar" (diálogo completo: título, data, evento, corda destino, modelo — usa `PATCH /certificates/:id`), "Regenerar" e "Excluir" (a existente). Liberado: sem essas ações (mantém as atuais).
- **Resultado:** toast com contagens e, quando houver `skipped`, uma lista agrupada por motivo em português (`RELEASED` "já liberados", `NOT_FOUND` "não encontrados", `LEVEL_INVALID` "corda de outro sistema de graduação", `DUPLICATE_EVENT` "aluno já tem certificado neste evento", `TEMPLATE_INVALID` "modelo inválido"). Recarrega a lista e limpa a seleção.
- Erros por `code` em português (`BULK_LIMIT`, `CERTIFICATE_RELEASED`, 400/403/429/5xx); sem exibir texto técnico.
- Responsivo (cards em celular, como o resto), alvos ≥ 44 px em toque, acessível (diálogos Radix, foco, rótulos). Papéis: os mesmos que já podem liberar/criar certificados.
- Testes (vitest): cada diálogo (enviar só o marcado; desabilitado sem seleção válida; ignorados), a barra (contagens), erros, resultado agrupado, ZIP por seleção; fixture REAL do backend (`real-contract-certificados-edicao.ts`, capturada do e2e do backend, byte a byte) conferindo que os parsers leem EXATAMENTE as chaves do servidor.
- Rótulos de auditoria novos (painel e admin) + testes que enumeram rótulos.

## 5. Notas do backend (implementação — 2026-12-03)

Decisões e divergências em relação ao texto acima (o código segue esta seção):

1. **Permissão do `bulk-delete` = `certificates:delete`** (e não `edit`). O `DELETE /certificates/:id` já exige `delete`, que só o MESTRE tem (PROFESSOR/INSTRUTOR `delete: false` na matriz). Com `edit` o professor passaria a apagar em lote o que não apaga um por vez. `bulk-update` e `regenerate` usam `certificates:edit` (como `release`). **O painel deve mostrar "Excluir rascunhos" só para quem tem `delete`**; se o dono preferir `edit`, é trocar um decorator no controller + o teste de permissões.
2. **Throttle:** `bulk`/`release` NÃO têm throttle próprio hoje (só o global); as 3 rotas novas usam o padrão de `export`/`signed` (`UserThrottlerGuard` + `perUserOrIp`), 20/min por usuário e 200/min por IP, **contados por rota** (cada rota tem o seu contador).
3. **Limite 300:** conferido sobre o tamanho recebido de `ids` (antes de deduplicar), como no `bulkCreate`; 301 repetidos = 409. Acima de 2000 itens o DTO responde 400.
4. **Título do `bulk-update`:** 2..120 caracteres, aparado (trim). O `POST /certificates` não limita o máximo (e o `bulk` aceita 200); o `PATCH /certificates/:id` segue só com mínimo 2 (inalterado).
5. **`TEMPLATE_INVALID` é raro por construção:** com `templateId` explícito a emissão não depende da finalidade; modelo de outro grupo/inexistente = 400 para o lote inteiro (validado antes de ler). O `skipped TEMPLATE_INVALID` só aparece se o modelo deixar de valer no meio do pedido para um item (resolução por modelo+finalidade, em cache). No `regenerate` sem `templateId` no corpo vale o `templateId` do próprio certificado; se ele foi excluído (FK `SetNull`) cai no padrão da finalidade (BATIZADO / EVENTO / OUTRO pelo evento do certificado; sem evento = OUTRO).
6. **`PATCH /certificates/:id`:** `templateId` (só rascunho; liberado = 409 `CERTIFICATE_RELEASED`; modelo de outro grupo = 400) e **mudança de comportamento:** `toLevelId` agora exige o MESMO sistema de graduação da corda atual do aluno (400 com mensagem em português; sem graduação = qualquer corda do grupo; `null` continua limpando). A mensagem do 409 passou a citar "a corda, o evento e o modelo".
7. **Ordem e atomicidade:** `bulk-delete` = um `DELETE ... WHERE status='DRAFT' RETURNING` (resposta e auditoria com ids em ordem crescente); `bulk-update`/`regenerate` = uma transação com `UPDATE ... WHERE id AND organizationId AND status='DRAFT'` por certificado (o `count = 0` vira `skipped RELEASED`/`NOT_FOUND`); `eventId` alterado (número ou `null`) toma o advisory lock `BULK_LOCK_NS`. Dois rascunhos do mesmo aluno movidos no mesmo pedido para o mesmo evento: o 1º (na ordem de `ids`) entra, o 2º é `DUPLICATE_EVENT`.
8. **`skipped[]`:** `{ id, reason, message }`; o `NOT_FOUND` de outro grupo/fora do escopo é idêntico ao de id inexistente (mesmo `reason` e `message`). Ordem: motivos de classificação na ordem de `ids`, depois os de corrida.
9. **Auditoria `meta`:** `bulk-update` = `{ updated, skipped, fields[], eventId?, toLevelId?, templateId?, ids[<=50] }` (nomes dos CAMPOS, nunca valores de texto); `bulk-delete` = `{ deleted, skipped, ids[] }`; `regenerate` = `{ regenerated, skipped, templateId|null, recalculateLevels, ids[] }`. Só grava se algo mudou. Os rótulos em português do painel/admin ficam com as frentes deles.
10. **Refatoração sem mudar comportamento:** `loadLevels`/`currentLevels` saíram do `CertificatePreparationService` para `certificate-levels.ts` (SSOT usado também pelo PATCH); `purposeOf` (finalidade pelo evento) passou a ser compartilhado com o `bulkCreate`.
11. **Env:** `CERT_BULK_EDIT_THROTTLE_LIMIT` (20) e `CERT_BULK_EDIT_IP_THROTTLE_LIMIT` (200) em `.env.easypanel.example`, `docker-compose.easypanel.yml`, `backend/.env.example`, `docs/EASYPANEL.md` (seção 30) e tetos altos em `backend/test/env-setup.ts`. Sem migration (sem schema novo).
12. **Revisão adversarial — 3 defeitos de disponibilidade corrigidos (2026-12-03):**
    - **Deadlock (40P01) → 500:** lotes simultâneos com os mesmos ids em ordem diferente travavam linhas em ordens diferentes. Agora `DUPLICATE_EVENT` continua decidido NA ordem de `ids`, mas a gravação do `bulk-update` e do `regenerate` é em **ordem crescente de id** (todo lote trava na mesma ordem); o `bulk-delete` trava antes (`SELECT ... ORDER BY id FOR UPDATE`, mesma transação do `DELETE`). Qualquer deadlock/falha de serialização residual (P2034, 40P01, 40001) vira **409 `BULK_CONFLICT`** (código novo; mensagem: "Outro lote mexeu nos mesmos certificados ao mesmo tempo. Tente de novo."), com a transação desfeita; **o painel deve tratar `BULK_CONFLICT` como "tente de novo"**. Observação: o `release` (pré-existente) segue travando fora de ordem; o 409 só cobre os 3 lotes novos.
    - **`issuedAt` inválido → 500:** `@IsDateString` aceitava `2026-W01-1`, `2026-123`, `20261231` (viravam `Invalid Date`) e `2026-02-30` (o `Date` movia para 02 de março). Novo decorator `IsStrictIsoDate` (`dto/strict-iso-date.ts`: forma extensa `AAAA-MM-DD[Thh:mm...]` + `IsISO8601 strict`), usado em `issuedAt` do `bulk-update`, do PATCH, do `POST /certificates`, do `POST /certificates/bulk` e em `from`/`to` da listagem — tudo 400.
    - **Inteiro gigante → 500:** `@Max(2147483647)` (`INT4_MAX`) nos `ids` (bulk-delete, bulk-update, regenerate, release) e em `eventId`/`toLevelId`/`templateId`/`studentId`/`studentGraduationId` dos DTOs de certificado; e o `PrismaRangeFilter` passou a capturar também `PrismaClientValidationError` com "64-bit signed integer" (ex.: `1e308`) → 400 "Valor numérico fora do intervalo permitido." (cobre rotas sem DTO com `@Max`, ex.: `GET /certificates/prepare/candidates?eventId=1e308`). Fora do escopo (decisão do dono): o PATCH que altera `title`/`issuedAt`/`fileUrl` de certificado liberado.