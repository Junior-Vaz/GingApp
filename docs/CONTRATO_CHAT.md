# CONTRATO — Chat do grupo (canal geral)

Estado: **rascunho para implementação** · 2026-11-28 · fonte única para backend, app, painel e admin.
Escrito ANTES do código. Se o código precisar divergir, atualize este arquivo primeiro e avise.

## 0. Decisões do dono (fixas)

1. **Um único canal geral por grupo.** Sem conversa privada, sem grupos livres, sem canais por turma.
2. **Ligado por padrão**, inclusive para menores de idade. O MESTRE pode desligar o chat do grupo.
3. **Conteúdo:** texto, emoji, **figurinhas** (pacote embutido + figurinhas próprias que o MESTRE envia) e **reações**. **Sem foto/arquivo** na v1.
4. **Moderação:** MESTRE, PROFESSOR e INSTRUTOR apagam mensagens e silenciam alunos; qualquer participante denuncia; só o MESTRE liga/desliga o chat e gerencia figurinhas do grupo.
5. **Retenção:** mensagens apagadas sozinhas após **90 dias** (denúncias guardadas à parte por 365 dias).
6. **UI:** botão flutuante no canto abre um **modal grande** (tela cheia no celular). Bem trabalhado: animações, emojis, figurinhas.

### Acréscimos do arquiteto (para avisar o dono; podem ser revertidos)
- **RESPONSAVEL só LÊ o canal** (não escreve): protege crianças e dá transparência aos pais.
- **Alunos (papel ALUNO) não enviam link, e-mail nem telefone** (rejeitado com `CHAT_CONTACT_INFO`); equipe está isenta. Menores ligados por padrão exigem essa higiene.
- **Nome exibido = apelido, ou o primeiro nome.** Nunca sobrenome, e-mail, CPF, telefone ou nascimento.
- **Sem push por mensagem** (spam e risco para menores). Só contador de não lidas no botão.
- **Tempo real por polling leve com ETag** (v1), não SSE (ver §6).

## 1. Modelo de dados (Prisma + migration escrita à mão, sem BOM)

Migration `20261128000000_group_chat`. Todas as tabelas têm `organizationId` e todo acesso filtra por ele.

```prisma
enum ChatMessageType   { TEXT STICKER }
enum ChatMessageStatus { PUBLISHED HIDDEN DELETED }   // HIDDEN = moderação; DELETED = o próprio autor
enum ChatReportReason  { OFENSIVO IMPROPRIO SPAM CONTATO OUTRO }
enum ChatReportStatus  { OPEN DISMISSED ACTIONED }

model ChatMessage {
  id             Int      @id @default(autoincrement())
  organizationId Int
  authorUserId   Int
  clientMsgId    String?  @db.VarChar(40)       // uuid do app: dedupe de reenvio; único por (authorUserId, clientMsgId)
  type           ChatMessageType
  body           String?  @db.VarChar(500)      // TEXT; limpo (NULL) quando DELETED
  stickerRef     String?  @db.VarChar(80)       // STICKER: "builtin:<chave>" ou "custom:<id>"
  status         ChatMessageStatus @default(PUBLISHED)
  hiddenById     Int?
  hiddenReason   String?  @db.VarChar(40)       // 'MODERATOR' | 'REPORTS'
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt            // reação/ocultação/exclusão MEXEM em updatedAt (ETag)
  reactions      ChatReaction[]
  @@unique([authorUserId, clientMsgId])
  @@index([organizationId, id])
  @@index([organizationId, updatedAt])
  @@index([organizationId, createdAt])          // purge de retenção
}

model ChatReaction {
  messageId Int
  userId    Int
  emoji     String @db.VarChar(16)
  createdAt DateTime @default(now())
  message   ChatMessage @relation(fields: [messageId], references: [id], onDelete: Cascade)
  @@id([messageId, userId, emoji])
}

model ChatMute {                                   // silenciado: lê, não escreve
  organizationId Int
  userId         Int
  mutedById      Int
  reason         String?  @db.VarChar(120)
  until          DateTime?                         // NULL = até um moderador desfazer
  createdAt      DateTime @default(now())
  @@id([organizationId, userId])
}

model ChatReadState {
  organizationId Int
  userId         Int
  lastReadId     Int      @default(0)
  updatedAt      DateTime @updatedAt
  @@id([organizationId, userId])
}

model ChatReport {                                  // sobrevive ao purge das mensagens (snapshot)
  id               Int      @id @default(autoincrement())
  organizationId   Int
  messageId        Int?                              // SetNull quando a mensagem é purgada
  reporterUserId   Int?                              // SetNull se o denunciante for anonimizado
  messageAuthorId  Int?
  snapshotBody     String?  @db.VarChar(500)         // texto/figurinha no momento da denúncia
  reason           ChatReportReason
  note             String?  @db.VarChar(300)
  status           ChatReportStatus @default(OPEN)
  resolvedById     Int?
  resolvedAt       DateTime?
  createdAt        DateTime @default(now())
  @@unique([reporterUserId, messageId])
  @@index([organizationId, status, createdAt])
}

model ChatSticker {                                 // figurinhas do grupo (upload do MESTRE)
  id             Int      @id @default(autoincrement())
  organizationId Int
  label          String   @db.VarChar(40)
  url            String   @db.VarChar(200)           // "/api/uploads/<uuid>.<ext>" (o scanner de órfãos já conta como referência)
  sortOrder      Int      @default(0)
  active         Boolean  @default(true)
  createdById    Int
  createdAt      DateTime @default(now())
  @@index([organizationId, active, sortOrder])
}
```

`Organization` ganha: `chatEnabled Boolean @default(true)` e `chatSlowModeSeconds Int @default(2)` (0..60).
Linhas existentes de `Organization` ficam com `chatEnabled = true` (é o padrão decidido).
Relações com `Organization`/`User` seguem o padrão do `FeedPost` (confirmar nomes no schema).

## 2. Papéis e regras de acesso

Resolvido pelo token (`organizationId`/`role` SEMPRE do token, nunca do corpo), no estilo `feed-access.ts` (`ChatAccessService.viewer(user)`).

| Papel | Lê | Escreve/reage/denuncia | Modera (apagar/silenciar) | Liga/desliga + figurinhas do grupo |
|---|---|---|---|---|
| ALUNO | sim | sim (com restrição de contato §3) | não | não |
| RESPONSAVEL | sim | **não escreve nem reage** (`403 CHAT_READ_ONLY`); **denuncia** | não | não |
| MONITOR | sim | sim | não | não |
| INSTRUTOR / PROFESSOR | sim | sim | **sim, no grupo todo** | não |
| MESTRE | sim | sim | sim | **sim** |

- Chat desligado (`chatEnabled=false`): todas as rotas, exceto `GET /chat/settings`, respondem `403 CHAT_DISABLED`.
- Aluno INATIVO já é barrado pela JwtStrategy.
- Silenciado: lê, mas escrever/reagir dá `403 CHAT_MUTED` com `until` no corpo (`null` = sem prazo). Mute vencido vale como inexistente.
- **Hierarquia:** PROFESSOR/INSTRUTOR NÃO ocultam mensagens nem silenciam MESTRE/PROFESSOR/INSTRUTOR (só MESTRE faz); o `MESTRE` modera todos exceto a si mesmo (não silencia a si). Quem foi ocultado por MESTRE só MESTRE restaura. Erro: `403 CHAT_MODERATION_NOT_ALLOWED`.
- Não usa `@CanAccess` nem a matriz de permissões (como o feed). Usa guards próprios no controller.
- Anti-enumeração: mensagem/figurinha inexistente ou de outro grupo = mesmo `404 CHAT_NOT_FOUND`.

## 3. Regras das mensagens

- `TEXT`: `normalizeUserText(body, true)` (de `feed-text.ts`; **aceita multilinha**, no máximo 1 linha em branco seguida). Tamanho 1..500 após normalizar; vazio → `400 CHAT_VALIDATION`.
- `STICKER`: `sticker` = `builtin:<chave>` (a chave precisa existir no catálogo embutido, lista em §8) ou `custom:<id>` (da mesma org e `active`). Sem texto.
- Palavras bloqueadas do grupo: reusar a MESMA lista/função do feed (`containsBlockedWord`, `cleanBlockedWords`; confirmar a coluna em `Organization`). Achou → `400 CHAT_BLOCKED_WORD`.
- **Contato (todos, menos MESTRE/PROFESSOR/INSTRUTOR — ver §14 item 15, que amplia a lista abaixo):** rejeitar texto com URL (`http`, `www.`, `.com`/`.br` com barra, encurtadores), e-mail (`@` com domínio) ou sequência de ≥ 8 dígitos (ignorando espaços/pontos/traços) → `400 CHAT_CONTACT_INFO`. Função pura testável (`chat-rules.ts`).
- **Slow mode:** mínimo `chatSlowModeSeconds` entre mensagens do mesmo usuário (equipe isenta) → `429 CHAT_SLOW_MODE` com `retryAfterMs`.
- **Duplicata:** mesma mensagem (texto/figurinha idênticos) do mesmo autor em < 10 s → `429 CHAT_DUPLICATE`.
- **Idempotência:** `clientMsgId` (uuid, opcional). Repetir o mesmo `(autor, clientMsgId)` devolve a mensagem já criada (`200`), sem criar outra.
- **Reações:** conjunto fixo `👍 ❤️ 😂 🔥 👏 😮`; no máximo 3 reações distintas do mesmo usuário por mensagem; só em `PUBLISHED`. Reagir mexe em `updatedAt` da mensagem.
- **Apagar:** o autor apaga a própria (`DELETED`, `body = NULL`); moderador oculta (`HIDDEN`, texto guardado até o purge para auditoria). `HIDDEN`/`DELETED` chegam ao cliente como `status` sem `body`/`sticker`/reações.
- **Denúncia:** 1 por usuário por mensagem (repetida = `200 {ok:true}` sem gravar); autodenúncia = `400`; **3 denúncias distintas OPEN ocultam sozinhas** (`HIDDEN`, `hiddenReason='REPORTS'`), **exceto mensagem de MESTRE/PROFESSOR/INSTRUTOR** (só fila; §14 item 20). Auditoria do denunciante grava `userId:null, ip:null`.
- Código `CONTATO` na denúncia = "pediu telefone/rede social".

## 4. Contrato HTTP (todas sob `/api`, JWT obrigatório)

Erros: corpo `{statusCode, error, message, code}` (padrão `feed-errors.ts`), `FeedExceptionFilter`-equivalente para 413/429.

### 4.1 Configuração
- `GET /chat/settings` → `{ enabled, canRead, canPost, canModerate, isMestre, mutedUntil: iso|null, slowModeSeconds, bodyMax: 500, reactions: ["👍","❤️","😂","🔥","👏","😮"], poll: { openMs: 4000, idleMs: 8000, badgeMs: 45000 } }`. Responde 200 mesmo com chat desligado (`enabled:false`, `canRead/canPost:false`).
- `PUT /chat/settings` (MESTRE) `{ enabled?: boolean, slowModeSeconds?: 0..60 }` → o mesmo corpo do GET. Auditoria `CHAT_SETTINGS_UPDATE`.

### 4.2 Mensagens
- `GET /chat/messages` → janela ao vivo **mais recente** `{ items: Message[], nextCursor: number|null }`, ordem **crescente por id**, `limit` 1..60 (padrão 50). Sem `before`/`after`. **ETag fraca** `W/"<maxUpdatedAtEpochMs>-<maxId>"` (agregado barato por `organizationId`); `If-None-Match` igual → `304` sem corpo.
- `GET /chat/messages?before=<id>&limit=40` → página mais antiga (crescente), sem ETag. `nextCursor` = menor id da página (ou `null` no fim). Cursor inválido → `400 CHAT_INVALID_CURSOR`.
- `POST /chat/messages` `{ type:"TEXT", body, clientMsgId? }` ou `{ type:"STICKER", sticker, clientMsgId? }` → `201 Message` (ou `200` no replay de `clientMsgId`).
- `DELETE /chat/messages/:id` → `200 {ok:true}` (autor apaga a própria; moderador oculta a de outro, `?reason` opcional ≤ 40). Auditoria `CHAT_MESSAGE_HIDE` só quando é moderação.
- `POST /chat/messages/:id/restore` (moderador) → `200 Message`. Só `HIDDEN`; auditoria `CHAT_MESSAGE_RESTORE`.
- `POST /chat/messages/:id/reactions` `{ emoji }` → `200 {reactions}`; `DELETE /chat/messages/:id/reactions/:emoji` (emoji URL-encoded) → `200 {reactions}`.
- `POST /chat/messages/:id/report` `{ reason, note? }` → `200 {ok:true}`. Auditoria `CHAT_MESSAGE_REPORT`.

`Message`:
```json
{ "id": 1042, "type": "TEXT", "status": "PUBLISHED",
  "body": "Boa noite, pessoal! 🎉", "sticker": null,
  "author": { "userId": 7, "name": "Dani", "photo": "/api/uploads/<uuid>.webp|null", "roleLabel": "Aluno|Mestre|Professor|Instrutor|Monitor|null" },
  "mine": true,
  "reactions": [ { "emoji": "🔥", "count": 3, "mine": true } ],
  "createdAt": "2026-11-28T21:05:11.000Z", "clientMsgId": "…|null" }
```
- `sticker`: `{ "ref": "builtin:berimbau", "kind": "builtin", "key": "berimbau" }` ou `{ "ref": "custom:12", "kind": "custom", "url": "/api/uploads/….webp", "label": "Axé" }`; `null` se TEXT.
- `HIDDEN`/`DELETED`: `body:null, sticker:null, reactions:[]`; mantém `author` mínimo `{userId,name,photo:null,roleLabel:null}`.
- `name` = apelido ou primeiro nome (regra §0). `photo` = foto do perfil (já pública no padrão do feed) ou `null`.
- Presenter único (`chat-presenter.ts`); nenhum outro campo pessoal.

### 4.3 Não lidas
- `GET /chat/unread` → `{ count: number (máx. 99), more: boolean, lastId: number }` (mensagens `PUBLISHED` de OUTROS com `id > lastReadId`).
- `POST /chat/read` `{ lastId }` → `200 {ok:true}`; só avança (`max(atual, lastId)`), e `lastId` no máximo o maior id do grupo.

### 4.4 Moderação (MESTRE/PROFESSOR/INSTRUTOR)
- `GET /chat/moderation/reports?status=OPEN|DISMISSED|ACTIONED&cursor=` → `{ items: [{ id, messageId, reason, note, status, count (denúncias OPEN da mesma mensagem), snapshot: {type, body|stickerRef}, author: {userId,name,photo,roleLabel}, messageStatus, reportedAt }], nextCursor }`. O denunciante NÃO aparece.
- `POST /chat/moderation/reports/:messageId/resolve` `{ action: "DISMISS" | "HIDE" }` → `200 {ok:true}`. Auditoria `CHAT_REPORT_RESOLVE`.
- `GET /chat/mutes` → `[{ userId, name, photo, until, reason, mutedBy: {name}, createdAt }]`.
- `POST /chat/mutes` `{ userId, minutes?: 5..43200 | null, reason? }` → `200`. `null`/omitido = sem prazo. Auditoria `CHAT_USER_MUTE`.
- `DELETE /chat/mutes/:userId` → `200`. Auditoria `CHAT_USER_UNMUTE`.
- `GET /chat/moderation/messages?cursor=&q=` (últimas 200, inclui HIDDEN/DELETED sem corpo) para o painel mostrar o histórico recente.

### 4.5 Figurinhas do grupo
- `GET /chat/stickers` (qualquer participante) → `[{ id, label, url }]` ativas, por `sortOrder`.
- `POST /chat/stickers` (MESTRE, multipart `file` + campo `label` 1..40) → `201`. PNG/WebP/JPEG, reprocessar (sharp) para **512×512 máx., peso final ≤ 150 KB**, sem EXIF (reaproveitar o fluxo de `uploads.saveGroupSponsor`, com novo limite). Máximo **40 ativas** por grupo (`409 CHAT_STICKER_LIMIT`). Auditoria `CHAT_STICKER_CREATE`.
- `PATCH /chat/stickers/:id` (MESTRE) `{ label?, sortOrder?, active? }`; `DELETE /chat/stickers/:id` (MESTRE) → desativa e apaga o registro se nenhuma mensagem o usa (senão só `active=false`; mensagens antigas seguem exibindo a imagem). Auditoria `CHAT_STICKER_DELETE`.

### 4.6 Limites (throttle)
- **Atenção:** o `ThrottlerGuard` global conta por IP (600/min). Uma turma inteira atrás do mesmo Wi-Fi estouraria só com o polling. Por isso `GET /chat/messages` (janela ao vivo) e `GET /chat/unread` usam `@SkipThrottle()` do guard global e só o limite POR USUÁRIO (`UserThrottlerGuard`).
- `GET /chat/messages` (ao vivo): 40/min por usuário (`CHAT_READ_THROTTLE_LIMIT`). `GET /chat/unread`: 20/min (`CHAT_UNREAD_THROTTLE_LIMIT`).
- Escritas (POST mensagem/reação/denúncia/read, DELETE): 40/min por usuário e 400/min por IP (`CHAT_WRITE_THROTTLE_LIMIT`, `CHAT_WRITE_IP_THROTTLE_LIMIT`) via `perUserOrIp`.
- Upload de figurinha: 10/min usuário.
- Cota diária: **sem** (o slow mode e o limite por minuto bastam).
- Envs lidas a cada requisição (padrão do repo); `test/env-setup.ts` sobe os tetos.

## 5. Auditoria (catálogo em `audit-actions.ts`)

`CHAT_SETTINGS_UPDATE`, `CHAT_MESSAGE_HIDE`, `CHAT_MESSAGE_RESTORE`, `CHAT_MESSAGE_REPORT`, `CHAT_REPORT_RESOLVE`, `CHAT_USER_MUTE`, `CHAT_USER_UNMUTE`, `CHAT_STICKER_CREATE`, `CHAT_STICKER_DELETE`, `CHAT_PURGE` (só contagem, sem `userId`). Entidades `chat_message`, `chat_report`, `chat_mute`, `chat_sticker`, `chat_settings`.
**NUNCA** texto da mensagem, nota de denúncia ou nome no `meta`: só ids, status, motivo, minutos e contagens. Rótulos em português no painel e no admin (`atividade-api.ts`, `admin .../utils/audit.ts`) e testes que cobrem cada código.

## 6. Tempo real (v1: polling com ETag)

- `EventSource` não envia `Authorization`, e o limite por IP é um risco para turmas; por isso **polling** no app com `fetch` + `If-None-Match`:
  - modal aberto e aba visível: a cada `poll.openMs` (4 s); sem mensagem nova por 60 s → `poll.idleMs` (8 s); volta a 4 s ao receber algo ou ao enviar;
  - aba oculta ou offline: para; ao voltar faz uma busca imediata;
  - modal fechado: só `GET /chat/unread` a cada `poll.badgeMs` (45 s), apenas com a aba visível e `enabled`.
- A janela ao vivo traz `updatedAt` implícito pela ETag: exclusão/ocultação/reação das últimas 50 mensagens aparecem no próximo poll. Mensagens mais antigas que a janela só se atualizam ao reabrir o modal (aceito).
- Resposta `304` não tem corpo. O app mantém o estado e agenda o próximo poll.
- Evolução futura (fora do escopo): stream por `fetch` com `Authorization` + hub em memória (como o chaveamento). Documentar no plano.

## 7. Retenção, LGPD e limpeza

- **Cron** `ChatPurgeCronService` (`backend/src/jobs/`), diário `40 3 * * *` America/Sao_Paulo, mesmo padrão de modos do `tournament-photos-cron.service.ts`: `CHAT_PURGE=on|off|dry-run` (**padrão `on`**; aviso no boot se não for `on`), `CHAT_RETENTION_DAYS` (padrão 90), `CHAT_REPORT_RETENTION_DAYS` (padrão 365). Apaga mensagens com `createdAt` < corte (reações em cascata), `ChatReadState` de usuários inexistentes e `ChatReport` resolvidos/antigos além do prazo. `run({now, organizationId?})` chamável pelos testes; flag `running` contra reentrada; advisory lock `pg_advisory_xact_lock(CHAT_LOCK_NS, orgId)`. Registrar em `jobs.module.ts` e na condição do `app.module.ts`; `test/env-setup.ts` com `CHAT_PURGE='false'`.
- **Anonimização/exclusão de conta** (`anonymization.service.ts`): apagar as mensagens do usuário (e reações), `ChatMute`, `ChatReadState`; em `ChatReport` zerar `reporterUserId`/`messageAuthorId` e o `snapshotBody` quando o autor é o anonimizado.
- **Exportação dos dados da conta:** incluir as mensagens do usuário (data, tipo, texto/figurinha) — localizar o serviço de export existente.
- Figurinhas do grupo: arquivos em `/api/uploads/…` (referência contada pelo `UploadReferenceScanner`).

## 8. Catálogo de figurinhas embutidas (SSOT no app, chaves validadas no backend)

O backend precisa conhecer as chaves válidas: `backend/src/interface/http/chat/chat-builtin-stickers.ts` com `export const BUILTIN_STICKER_KEYS = [...]` e o app `app.gingapp.com.br/src/lib/chat/stickers-catalog.ts` com a MESMA lista (teste de paridade no app lê o arquivo do backend por caminho relativo ou compara com a fixture real). Pacote inicial (28):
- **Capoeira (ilustrações SVG, 8):** `berimbau`, `pandeiro`, `atabaque`, `corda`, `roda`, `ginga`, `au`, `meia-lua`.
- **Emojis grandes animados (20):** `palmas`, `fogo`, `coracao`, `risada`, `forca`, `parabens`, `festa`, `trofeu`, `estrela`, `joia`, `uau`, `tchau`, `bora`, `axe`, `saudade`, `pensando`, `choro`, `legal`, `oss`, `vitoria`.
Cada chave tem rótulo em português (`aria-label`) e animação própria (§9). Chave fora da lista → `400 CHAT_VALIDATION`.

## 9. UI do app (`app.gingapp.com.br`) — "bem trabalhada"

### Arquivos (dono único por arquivo; ver §11)
`src/lib/chat/{api.ts, queries.ts, polling.ts, rules.ts, stickers-catalog.ts, emoji-data.ts}`, `src/components/gingapp/chat/{chat-fab.tsx, chat-modal.tsx, message-list.tsx, message-bubble.tsx, composer.tsx, picker.tsx, sticker-view.tsx, stickers/*.tsx, reaction-bar.tsx, report-sheet.tsx, mod-menu.tsx}`, estilos em `styles.css` (bloco `/* chat */`), testes `src/test/chat-*.test.ts(x)`, fixture `src/test/real-contract-chat.ts`.

### Botão flutuante (`ChatFab`)
- Montado no `app-shell.tsx` junto do `QuickPostFab`; aparece só com `settings.enabled && canRead`. Some em `.map-fullscreen` e dentro do próprio modal aberto.
- Ocupa a posição atual do FAB de postar (`right:16px; bottom: calc(var(--bottom-nav-h)+16px)`; desktop `right/bottom:28px`) e **o FAB de postar sobe 72 px** quando os dois existem (variável CSS `--fab-stack-offset`). Ícone de balão, pulso suave a cada vez que chega mensagem nova com o modal fechado, **badge** de não lidas (`99+`), com animação de "pop" quando o número muda. `aria-label="Abrir o chat do grupo"`.

### Modal (`ChatModal`, Radix Dialog + `motion`)
- Desktop: centralizado, `max-w-3xl`, altura `min(85vh, 760px)`; **celular: tela cheia** (`100dvh`, safe areas). Entrada com escala + fade (mola), saída suave. Foco preso no modal, `Esc` fecha, restaura o foco no FAB, `aria-modal`, `role="dialog"` nomeado "Chat do grupo".
- **Cabeçalho:** logo/nome do grupo, "Canal geral", botão fechar; para moderador, menu "Moderação" (abre o painel quando houver link) e para o MESTRE atalho para as configurações.
- **Lista:** mensagens agrupadas por autor e por dia ("Hoje", "Ontem", data), balões do próprio usuário à direita (cor da marca), dos outros à esquerda com avatar (foto ou iniciais) e `roleLabel` em selo para equipe. Horário discreto. Entrada de cada mensagem nova com animação (deslize + mola), figurinhas com "pop" e leve rotação. **Mensagem só de emoji (1 a 3)** aparece grande. Mensagens ocultas/apagadas viram "🚫 Mensagem removida" em cinza. Links nunca clicáveis (texto puro, escapado pelo React).
- **Rolagem:** gruda no fim se o usuário já está perto do fim; se estiver lendo acima, aparece o botão "↓ Novas mensagens (n)". "Carregar mensagens anteriores" no topo (cursor `before`). Estado vazio ilustrado ("Seja o primeiro a mandar um axé!"). Esqueleto no carregamento. Reconexão/offline: faixa "Sem conexão. Tentando de novo…".
- **Composer:** campo que cresce até 4 linhas, contador a partir de 450/500, `Enter` envia e `Shift+Enter` quebra linha (celular: Enter quebra e o botão envia), botão de emoji/figurinha, botão enviar animado. Envio **otimista** (`clientMsgId`): balão aparece já com "enviando…" e vira confirmado; falha vira "Não enviada — tentar de novo" sem duplicar. Erros em português por `code` (`CHAT_SLOW_MODE`: "Calma! Espere um instante", `CHAT_CONTACT_INFO`: "Por segurança, não envie telefone, e-mail ou links.", `CHAT_MUTED`: "Você está sem poder escrever até …", `CHAT_BLOCKED_WORD`, `CHAT_READ_ONLY`: mostra "Você acompanha este chat como responsável" no lugar do campo).
- **Picker** (aba **Emojis** | aba **Figurinhas**): emojis em categorias com **busca em português** (dados locais, ~300 emojis, carregados em chunk separado/lazy), recentes (localStorage, tolerante a falha); figurinhas: seção "Capoeira", "Carinhas e festa", "Do grupo" (custom). Toque numa figurinha envia direto. Animações de abertura e de hover/toque.
- **Reações:** pressionar/clicar na mensagem mostra a barra com os 6 emojis (animação "pop" ao escolher, contador com animação ao mudar), chips de reação abaixo do balão (toque alterna a própria).
- **Menu da mensagem** (⋯/pressão longa): Reagir, Denunciar (sheet com motivo + nota opcional), Apagar (própria), e para moderador: Ocultar, Silenciar (1 h, 24 h, 7 dias, até desfazer), Restaurar.
- **Animações:** biblioteca `motion` já instalada (`LazyMotion`/`m`), sem dependência nova. **Respeitar `prefers-reduced-motion`** (sem mola/rotação, só fade). Animações das figurinhas embutidas: cada chave com um movimento (`pulse`, `wiggle`, `bounce`, `spin-slow`, `float`) definido no catálogo.
- **Acessibilidade e mobile:** alvos ≥ 44 px, lista `role="log"` com `aria-live="polite"`, rótulos em português, teclado completo no picker, contraste ≥ 4,5:1, testado em 360 px e 1280 px.
- **Privacidade no app:** nunca guardar mensagens em `localStorage`; só "recentes" de emojis e a flag de "abrir ao entrar" (não existe). Cache só do react-query (memória).

### PWA
`public/sw-push.js` e o service worker NÃO cacheiam `/api`. Não adicionar chunk do chat ao precache além do necessário: o chunk dos emojis e as ilustrações entram em `globIgnores` se passarem de ~150 KiB (conferir o tamanho do precache antes/depois e relatar).

## 10. Painel (`painel.gingapp.com.br`) e admin

- Rota `/chat-moderacao` → `modules/chat/` (`chat-moderacao-page.tsx`, `settings-card.tsx`, `reports-queue.tsx`, `mutes-list.tsx`, `recent-messages.tsx`, `stickers-manager.tsx`, `api.ts`, `types.ts`). Item em `lib/nav.ts` ("Chat do grupo", ícone `MessageCircle`, `roles` MESTRE/PROFESSOR/INSTRUTOR); guard `beforeLoad` com `canAccessRoute`.
- Abas: **Denúncias** (fila com ações "Ocultar mensagem" e "Dispensar"), **Silenciados** (lista + "Remover silêncio"), **Mensagens recentes** (últimas 200, ocultar/restaurar), **Figurinhas** (MESTRE: upload com prévia, rótulo, ativar/desativar, reordenar por botões, excluir com confirmação, contador `n/40`), **Configurações** (MESTRE: switch "Chat ligado", "Intervalo entre mensagens" 0–60 s, texto explicando retenção de 90 dias e a regra de contato).
- Confirmações para ocultar/silenciar/excluir; erros por `code`; toasts.
- Admin Vue: só rótulos de auditoria (`utils/audit.ts`) + teste.
- Aviso na tela de Configurações: "O chat vem LIGADO por padrão para todos os alunos, inclusive menores."

## 11. Divisão de trabalho (arquivos com dono único)

| Frente | Dono | Arquivos |
|---|---|---|
| Backend | agente-backend | `backend/prisma/*` (schema + migration), `backend/src/interface/http/chat/*`, `backend/src/jobs/chat-purge-cron.service.ts`, `jobs.module.ts`, `app.module.ts`, `audit-actions.ts`, `anonymization.service.ts`, serviço de export, `main.ts` (CORS expõe `ETag`), env/compose/`env-setup.ts`, `package.json` (specs novos), testes `chat*.spec/e2e-spec`, `member-privacy` (allowlist) |
| App núcleo | agente-app | `src/lib/chat/{api,queries,polling,rules}.ts`, `components/gingapp/chat/*` (menos `stickers/*`, `emoji-data.ts`, `stickers-catalog.ts`), `app-shell.tsx`, `quick-post-fab.tsx`/`styles.css`, testes |
| App assets | agente-assets | `src/lib/chat/emoji-data.ts`, `src/lib/chat/stickers-catalog.ts`, `src/components/gingapp/chat/stickers/*` (8 SVG + 20 emojis animados), `sticker-view.tsx`, teste de paridade |
| Painel + admin | agente-painel | `painel.../src/modules/chat/*`, rota, `nav.ts`, `session.ts` se preciso, rótulos de auditoria (painel + admin), testes |

Ordem: contrato (este arquivo) → as 4 frentes em paralelo → **conferência cruzada contra o JSON REAL capturado do e2e do backend** (`real-contract-chat.ts` em app e painel) → 1 gate completo → revisão adversarial (Opus: menores, privacidade, hierarquia de moderação, throttle, XSS, retenção/LGPD) → plano + commits por caminho + push.

## 12. Critérios de pronto

1. Backend: build limpo, unit + e2e novos verdes rodados com banco real; nenhum erro novo de `tsc` além dos 71 antigos; `member-privacy` e `audit-coverage` atualizados e verdes; bootstrap segue verde.
2. App: lint/tsc/testes verdes; modal e FAB verificados visualmente em 360 px e 1280 px (CDP/mock), com e sem `prefers-reduced-motion`; precache do PWA medido.
3. Painel/admin: lint/tsc/testes/build verdes; telas verificadas visualmente.
4. Provas obrigatórias (testes): isolamento multi-tenant; RESPONSAVEL não escreve; ALUNO não manda contato; mute/hierarquia; 3 denúncias ocultam; ETag/304 e propagação de exclusão; idempotência de `clientMsgId`; slow mode; purge de retenção (dry-run e on); anonimização apaga mensagens; chat desligado = 403; throttle por usuário sem depender do IP.
5. Honestidade: relatar o que NÃO foi testado (dispositivo real, carga com muitos usuários simultâneos, Safari/Firefox).

## 13. Fora do escopo (v1)

Foto/arquivo, respostas (reply), menções, indicador "digitando", "visto", push por mensagem, conversa privada, canais por turma, busca no histórico, GIFs externos, tradução, SSE/WebSocket.

## 14. Notas do backend (implementado em 2026-11-28; vale sobre o texto acima onde houver diferença)

O backend está feito e provado (e2e `chat.e2e-spec.ts` e `chat-moderation.e2e-spec.ts`). **JSON real das respostas** (um arquivo por endpoint, formato `{request, status, headers, body}`): `D:\tmp\chat-capture\`. As diferenças abaixo são o que os fronts devem seguir.

**Divergências de contrato (decisões do backend)**
1. **Throttle do polling (§4.6).** `@SkipThrottle()` do pacote pula os DOIS guards (o global por IP e o `UserThrottlerGuard` leem o mesmo metadado), então o limite por usuário sumiria. Em `GET /chat/messages` e `GET /chat/unread` o `@Throttle` usa um limite que depende de já existir `req.user`: por usuário (40 e 20/min, `CHAT_READ_THROTTLE_LIMIT`/`CHAT_UNREAD_THROTTLE_LIMIT`) e um teto por IP **folgado** (`CHAT_POLL_IP_THROTTLE_LIMIT`, padrão 6000/min = 10x o global) antes do login (ver item 21). Provado com mais de 600 pedidos/min do mesmo IP e usuários diferentes sem nenhum 429 (e com a mutação "teto 600 por IP" o teste falha). O 429 por usuário vem com `code: "CHAT_TOO_MANY_REQUESTS"`.
2. **`GET /chat/settings` ganhou `muted: boolean`** (§4.1). `mutedUntil: null` sozinho não distingue "não silenciado" de "silenciado sem prazo": silêncio sem prazo = `muted:true, mutedUntil:null`. `canPost` já considera papel, silêncio e chat ligado; `canModerate` é `false` com o chat desligado.
3. **`PUT /chat/settings` funciona com o chat desligado** (senão ninguém religaria). Todo o resto responde `403 CHAT_DISABLED`, inclusive as rotas de moderação e de figurinhas. Um corpo inválido responde `400` ANTES do `403 CHAT_DISABLED` (o pipe de validação roda antes do handler).
4. **`roleLabel`** (§4.2): `Mestre`, `Professor`, `Instrutor`, `Monitor`, `Aluno`; `RESPONSAVEL` e desconhecido = `null`. O app mostra o selo só para a equipe (decisão do app). **`clientMsgId` só vem preenchido nas mensagens do próprio usuário** (nas dos outros é `null`).
5. **Códigos de erro além dos do contrato** (corpo sempre `{statusCode, error, message, code}`; todo `400` do pipe de validação vem com `code: "CHAT_VALIDATION"`): `CHAT_REACTION_LIMIT` (409, 4ª reação distinta na mesma mensagem), `CHAT_INVALID_STATE` (409, restaurar o que não está `HIDDEN`), `CHAT_FORBIDDEN` (403, `includeInactive` de quem não é MESTRE), `CHAT_FILE_TOO_LARGE` (413) e `CHAT_FILE_TYPE_NOT_ALLOWED` (415) no upload de figurinha, `CHAT_TOO_MANY_REQUESTS` (429 do throttler). `CHAT_SLOW_MODE` e `CHAT_DUPLICATE` trazem `retryAfterMs`; `CHAT_MUTED` traz `until` (ISO ou `null`).
6. **ETag (§6).** Só a janela ao vivo usa a ETag do chat (`W/"<ms>-<id>"`, agregado por grupo; não inclui `limit`: use sempre o mesmo `limit` com o mesmo `If-None-Match`). A resposta leva `Cache-Control: private, no-cache` e `Vary: Authorization`; `ETag` está em `exposedHeaders` do CORS. **O Express acrescenta uma ETag genérica (`W/"<bytes>-<hash>"`) em todo JSON**, inclusive nas páginas `before`: o app deve guardar e reenviar só a ETag da janela ao vivo. Reação, exclusão, ocultação, restauração e anonimização mexem em `updatedAt`.
7. **Equipe isenta do slow mode** = MESTRE, PROFESSOR, INSTRUTOR e MONITOR; **isentos da regra de contato: só MESTRE, PROFESSOR e INSTRUTOR** (ver item 15 para o que a regra bloqueia). Palavra bloqueada = `Organization.feedBlockedWords` (mesma lista do feed), vale para TODOS os papéis.
8. **`DELETE /chat/messages/:id`**: o autor apaga a própria (`DELETED`, texto e figurinha limpos, reações apagadas); apagar uma já oculta/apagada é no-op `200` (não vira `DELETED`: preserva a evidência). Moderador oculta a de outra pessoa (`HIDDEN`, `hiddenReason` = o `?reason` ou `MODERATOR`). Quem não é autor nem moderador: `403 CHAT_MODERATION_NOT_ALLOWED` numa publicada e `404` no resto. **Reagir em mensagem que não está `PUBLISHED` = `404`; denunciar vale em `PUBLISHED` e em `DELETED` pelo autor com evidência (itens 17 e 18), o resto = `404`.** RESPONSAVEL e silenciado **denunciam** (item 19; a tabela da §2 foi corrigida).
9. **Hierarquia estendida:** além de ocultar/silenciar, o que o MESTRE ocultou/silenciou só o MESTRE restaura/libera/troca (`403 CHAT_MODERATION_NOT_ALLOWED`); ninguém silencia a si mesmo; silenciar alvo fora do grupo = `404`. Resolver denúncia com `HIDE` segue a mesma hierarquia da ocultação; `DISMISS` é de qualquer moderador e **devolve a mensagem só se ela foi ocultada pelas denúncias** (`hiddenBy: "REPORTS"`). Restaurar dispensa as denúncias abertas. Cada usuário denuncia uma mensagem **uma vez para sempre** (mesmo depois de dispensada).
10. **Formas dos endpoints de moderação** (ver os JSON capturados): `GET /chat/moderation/reports?status=OPEN|DISMISSED|ACTIONED&cursor=&limit=1..50` → `{items, nextCursor}`, **uma linha por mensagem** (`id` = a denúncia mais recente, `reason`/`note` dela, `count` = denúncias daquela mensagem no status, `snapshot: {type:"TEXT", body}` ou `{type:"STICKER", stickerRef}`, `author`, `messageStatus`, `reportedAt`; o denunciante nunca aparece); `cursor` = o `id` da última linha (texto). `GET /chat/mutes` → array; `POST /chat/mutes` → o mesmo item `{userId, name, photo, until, reason, mutedBy:{name}, createdAt}`; `DELETE /chat/mutes/:userId` → `{ok:true}`. `GET /chat/moderation/messages?cursor=&q=&limit=1..100` → `{items, nextCursor}` **da mais nova para a mais antiga** (o inverso da janela do app), só as 200 mais recentes, cada item é uma `Message` + `hiddenBy` (`"REPORTS"|"MODERATOR"|null`), `canHide`, `canRestore`; `q` busca no texto das publicadas.
11. **Figurinhas do grupo:** `GET /chat/stickers` → `[{id,label,url}]` das ativas; `GET /chat/stickers?includeInactive=true` (só MESTRE) → `[{id,label,url,sortOrder,active}]` de todas. `POST` (201), `PATCH` → `{id,label,url,sortOrder,active}`; `DELETE` → `{ok:true, removed:boolean}` (`removed:false` = estava em uso, só desativou). Reativar com 40 ativas = `409 CHAT_STICKER_LIMIT`. Peso final: `CHAT_STICKER_MAX_KB` (padrão 150), lado maior 512 px, WebP sem EXIF; o envio também grava `UPLOAD_CREATE` (`meta.scope = "chat-sticker"`) e conta na cota de imagens do grupo. Não há auditoria de `PATCH` (o contrato só define criar/excluir).
12. **Retenção (§7):** o `ChatPurgeCronService` também apaga figurinhas inativas sem uso (item 27), silêncios vencidos e dispensa (`DISMISSED`) as denúncias ABERTAS das mensagens purgadas (o `messageId` delas vira `NULL`; o snapshot fica). `ChatReadState` de usuário inexistente não existe (FK em cascata). A auditoria `CHAT_PURGE` é uma linha POR GRUPO (`organizationId` do grupo, entidade `chat_message`, sem usuário, só contagens). Aviso no boot se `CHAT_PURGE` não for `on`. Env opcional nova: `CHAT_STICKER_MAX_KB`.
13. **LGPD:** anonimizar apaga as mensagens do titular e as reações dele, o silêncio e o "lido até aqui"; em `ChatReport` o texto das denúncias abertas/acionadas FICA (evidência, item 24) e só o vínculo com o autor some; `reporterUserId`/`note` (denunciante) viram `NULL`. `GET /auth/me/export` ganhou `chatMessages: [{id, organizationId, type, body, stickerRef, status, createdAt}]` (só as do próprio usuário; demais chaves no item 25).
14. **Migration** `20261128000000_group_chat` (escrita à mão, sem BOM): `chatEnabled` nasce `true` em TODOS os grupos (inclusive os existentes) e `chatSlowModeSeconds` `2` com CHECK 0..60; FKs com `ON DELETE CASCADE` (grupo/usuário) e `SET NULL` nas denúncias (mensagem e denunciante).

**Correções da revisão adversarial (2026-11-29) — valem sobre o que está acima (itens 1, 7, 8, 12 e 13 foram reescritos)**

15. **Regra de contato (§3) mais dura.** Vale para todos, **menos MESTRE/PROFESSOR/INSTRUTOR** (o MONITOR agora segue a regra; continua isento só do slow mode). Passam a ser `400 CHAT_CONTACT_INFO`: e-mail com espaços ou sem TLD (`fulano @gmail.com`, `fulano @ gmail . com`, `fulano@gmail`, "arroba"/"(arroba)"/"(at)"/"[at]"); usuário de rede social (`@fulano_2012` no começo ou depois de espaço/`:`/`(`); URL com `hxxp(s)`, `meusite[.]com`, `meusite(.)com`, `meusite [dot] com`, `meusite . com`, `pontocom`, `gmaildotcom`, "fulano ponto com" no fim da frase (NÃO "ponto com certeza"), TLD fora da lista antiga (`.ru`, `.social`, `.xyz`…) e qualquer `dominio.xx/caminho`; telefone = **8+ dígitos Unicode seguidos** (`\p{Nd}`: árabe-índico, devanágari, largura total, keycap `1️⃣`) **ou 9+ com até 3 caracteres que não são letra entre eles** (espaço, `. - , / _ *`, soft hyphen, Hangul filler e demais invisíveis são removidos antes); 7+ números por extenso em sequência. **Mudança:** com separadores o limite subiu de 8 para 9 dígitos (data `10/12/2026` e `2026-11-28` passam; 8 dígitos SEGUIDOS ainda bloqueiam). Falsos positivos medidos: 34 frases naturais em português (horários, preços `R$ 150,00`, "turma 2024", "3 lugares no carro", "https" sem URL, "ponto com certeza"…) passam todas; **falso positivo conhecido:** 9+ dígitos soltos numa lista de preços (`R$ 150,00 - 2024`). **Risco residual aceito:** número por extenso fora do padrão, contato dividido em várias mensagens, homóglifos (letras de outro alfabeto) e telefone de 8 dígitos com separadores.
16. **ETag (§6) sem `aggregate`.** `chatEtagQuery` é um `SELECT` com dois subselects `ORDER BY organizationId DESC, <coluna> DESC LIMIT 1` com o grupo como faixa; o `EXPLAIN` (com estatísticas reais) mostra **dois `Index Only Scan Backward`** (`ChatMessage_organizationId_updatedAt_idx` e `ChatMessage_organizationId_id_idx`). Medido: `MAX("updatedAt")` cai num Index Scan do índice de `createdAt` e `MAX("id")` na chave primária com filtro (lento em grupo novo numa tabela grande), por isso não foi usado `MAX`. A ETag e o 304 não mudaram. Com estatísticas velhas o planner pode escolher outro caminho: mantenha o autovacuum/`ANALYZE` ligado.
17. **EVIDÊNCIA da mensagem apagada pelo autor (decisão do dono: GUARDAR).** Colunas novas `ChatMessage.evidenceBody` (VarChar 500) e `evidenceSticker` (VarChar 80), migration `20261129000000_chat_evidence`. Quando o AUTOR apaga, `status=DELETED`, `body` e `stickerRef` continuam `NULL` (a janela ao vivo, `before`, os pares do autor e a exportação NÃO mudam: sem corpo, sem figurinha) e o texto/chave vai para a evidência, que **só sai** em `GET /chat/moderation/messages` e `GET /chat/moderation/reports` (MESTRE/PROFESSOR/INSTRUTOR) e é apagada pelo purge junto da mensagem (90 dias). Aluno, monitor, responsável, o próprio autor e a exportação nunca recebem a evidência (provado). Moderador que oculta a mensagem de outra pessoa (`HIDDEN`) continua sem expor o texto (como antes). Duplicata: a mensagem apagada não conta (reenviar o mesmo texto logo depois de apagar é permitido).
18. **Campos novos no JSON (moderação).** `GET /chat/moderation/messages`: cada item ganha `deletedByAuthor: boolean` e `evidence: {type:"TEXT", body} | {type:"STICKER", stickerRef} | null` (`null` fora de `DELETED` ou quando a apagada é anterior à regra). `GET /chat/moderation/reports`: cada linha ganha `deletedByAuthor` e `evidence` (do estado ATUAL da mensagem; `snapshot` continua sendo o que foi denunciado). **`POST /chat/messages/:id/report` aceita mensagem `DELETED` pelo autor que tenha evidência** (o `snapshotBody` usa a evidência); apagada sem evidência, `HIDDEN` e inexistente continuam `404`.
19. **Denunciar não é escrever.** `RESPONSAVEL` (e silenciado) **denuncia** (`200 {ok:true}`); continua sem enviar mensagem nem reagir (`403 CHAT_READ_ONLY`). Silenciado também **não remove reação** (`DELETE .../reactions/:emoji` → `403 CHAT_MUTED`).
20. **Auto-ocultar (§3) não vale para a equipe.** 3 denúncias abertas de mensagem de MESTRE/PROFESSOR/INSTRUTOR só enchem a fila (`autoHidden:false`); MONITOR e aluno continuam sumindo sozinhos.
21. **Throttle do polling (item 1 reescrito).** Teto por IP folgado `CHAT_POLL_IP_THROTTLE_LIMIT` (padrão **6000**/min, 10x o global) em `GET /chat/messages` e `GET /chat/unread`, além do limite por usuário. Provado: mais de 600 pedidos/min do mesmo IP com usuários diferentes sem 429, e um flood **sem token** passa a levar `429 CHAT_TOO_MANY_REQUESTS` acima do teto.
22. **`403` sem `code`** (rotas só do MESTRE: `PUT /chat/settings`, `POST/PATCH/DELETE /chat/stickers`) agora vem com **`code: "CHAT_FORBIDDEN"`**.
23. **Silenciar em paralelo:** `INSERT ... ON CONFLICT` atômico (antes 2 pedidos simultâneos para o mesmo usuário davam 500 por violação de unicidade).
24. **LGPD (item 13 reescrito; base legal: art. 16, I e II da LGPD — cumprimento de obrigação legal/regulatória e estudo/defesa em processo, retenção só pelo prazo de `CHAT_REPORT_RETENTION_DAYS`, 365 dias).** Anonimizar apaga as mensagens do titular (inclusive a evidência), as reações dele, o silêncio e o "lido até aqui". Em `ChatReport` sobre mensagens dele: **só `messageAuthorId` vira `NULL`**; o `snapshotBody` das denúncias **abertas e acionadas fica** até os 365 dias (o cron apaga); as **abertas viram `ACTIONED`** (a mensagem foi removida; não ficam órfãs) e as **dispensadas perdem o texto**. Denúncias feitas por ele: `reporterUserId` e `note` viram `NULL`. As denúncias órfãs (sem `messageId`) NÃO aparecem na fila: ficam só guardadas.
25. **Exportação da conta** (`GET /auth/me/export`): além de `chatMessages`, agora `chatReactions: [{messageId, organizationId, emoji, createdAt}]`, `chatReportsMade: [{id, organizationId, messageId, reason, note, status, createdAt}]` (sem o texto nem o autor do denunciado), `chatMutes: [{organizationId, reason, until, createdAt}]` (só o vigente) e `chatReadStates: [{organizationId, lastReadId, updatedAt}]` — sempre só os do próprio usuário. `chatMessages` nunca leva a evidência.
26. **Nome exibido sem bidi/invisíveis:** `chatDisplayName` passa o apelido/nome por `normalizeUserText`, e o `INVISIBLE` do `feed-text.ts` agora inclui `U+061C`, `U+206A..206F` e as tags `U+E0000..E007F` (vale também para o feed).
27. **Retenção (item 12 reescrito):** o cron também apaga **figurinha do grupo INATIVA que nenhuma mensagem usa** (registro + arquivo pelo fluxo de uploads; `CHAT_PURGE` auditado com `stickers` no meta; resultado de `run()` ganhou `stickers`). O `CHAT_PURGE` por grupo grava `meta.stickers` sempre.
28. **`UploadReferenceScanner`** ignora `ChatMessage.body`, `ChatMessage.evidenceBody`, `ChatReport.snapshotBody` e `ChatReport.note`: aluno citando `/api/uploads/<uuid>` não segura arquivo. A URL da figurinha (`ChatSticker.url`) continua sendo referência.
29. **Sharp ausente (decisão: deixar como está).** Se o binário do `sharp` não existir na plataforma, o upload da figurinha segue **sem** redimensionar/limpar EXIF (aviso no log do boot do módulo de uploads); o teto de peso final (150 KB) continua valendo. Em produção o `sharp` vem no `package.json`.
30. **Env nova:** `CHAT_POLL_IP_THROTTLE_LIMIT` (6000). Migration nova `20261129000000_chat_evidence` (só adiciona 2 colunas opcionais).
