# Deploy do GingApp no Easypanel

Fluxo: **push na `master` → GitHub Actions builda e publica as imagens no Docker Hub → o Easypanel baixa o `:latest`.** (Este servidor não alcança `github.com`/`ghcr.io`; alcança `registry-1.docker.io`.) Dois arquivos:

- `docker-compose.easypanel.yml` – cole **inteiro** no serviço Compose do Easypanel.
- `.env.easypanel.example` – as variáveis: `POSTGRES_PASSWORD`, `JWT_SECRET`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_NAME`, `DOCKERHUB_USERNAME` e `COMPOSE_PARALLEL_LIMIT=1` (mais, opcionais, `DEMO_GROUP` e `DEMO_PASSWORD` — seção 5).

O compose sobe `postgres` (alias `gingapp-db`) + `backend` (alias `gingapp-api`) + `backup` (alias `gingapp-backup`, seção 7) + `painel` + `app` + `admin`. **O backend aplica as migrations e cria o super admin ao subir** (como o GestorPrint; não há serviço/imagem `migrate` separado). O Postgres roda dentro do compose, com volume `gingapp_pgdata`.

**Não existe URL de API para configurar** (nem `VITE_*`, nem domínio `api.`): cada front chama `/api` no **próprio domínio** e o nginx dele repassa para o serviço `backend`. Por isso não há CORS a ajustar.

> **Verificado localmente:** as imagens buildaram e a stack subiu com esse desenho (front → nginx → backend; `/api/health` 200 pelos 3 nginx; login do admin); o backend em um único container aplica as migrations, cria o admin e sobe. **Não verificado neste servidor:** o GitHub Actions publicando no Docker Hub e o Easypanel baixando de lá.

## 1. Antes do primeiro deploy (GitHub + Docker Hub)

1. Crie uma conta no [Docker Hub](https://hub.docker.com/) e um Access Token (*Account Settings → Personal access tokens*, permissão Read & Write).
2. No repositório GitHub: **Settings → Secrets and variables → Actions** e crie:
   - `DOCKERHUB_USERNAME` — usuário do Docker Hub (não o e-mail)
   - `DOCKERHUB_TOKEN` — o token
3. **Rode o workflow** *Build & Push Docker Images* (aba Actions → Run workflow, ou um push na `master`) e espere os 4 jobs ficarem verdes. No Docker Hub devem existir `gingapp-backend`, `gingapp-painel`, `gingapp-app` e `gingapp-admin`.
4. **Deixe os 4 repositórios públicos** (Docker Hub → cada repositório → Settings → Make public), senão o Easypanel precisa de `docker login` no host. Os 3 frontends são estáticos; `gingapp-backend` contém o código do backend.

## 2. Variáveis (Environment)

- **`POSTGRES_PASSWORD`:** só letras e números. Só vale na **primeira** criação do volume; trocar depois não muda a senha gravada (para trocar: `ALTER USER gingapp PASSWORD '...'` no Postgres e depois atualize a variável). Apagar o volume apaga o banco.
- **`JWT_SECRET`:** 32+ caracteres aleatórios (`openssl rand -hex 32`).
- **Super admin:** `EMAIL` e `PASSWORD` **juntos** (só um dos dois, ou senha fraca, faz o backend **não subir**: veja o log). Senha: 12–72 caracteres, 3 de 4 classes (minúscula, maiúscula, dígito, símbolo), sem conter o e-mail nem termos como `dev@12345`, `senha`, `admin`, `gingapp`. Se o e-mail já existir, nada é alterado (nem a senha).
- **`DOCKERHUB_USERNAME`:** o mesmo usuário do secret do Actions (as imagens são `USUARIO/gingapp-*`).
- **`COMPOSE_PARALLEL_LIMIT=1`:** baixa uma imagem por vez.
- *(Opcional)* `CORS_ORIGINS`: o padrão do compose já cobre `painel./app./admin.gingapp.com.br`.

## 3. Subir

1. **+ Service → Compose**, cole o `docker-compose.easypanel.yml` e as variáveis; **Save** e **Deploy**.
2. **Domínios** (DNS tipo A para o IP do servidor antes, para o Let's Encrypt emitir o certificado) – só **3**, em cada serviço, aba **Domains**, com HTTPS, **todos na porta 80**:

   | Domínio | Serviço | Porta |
   | --- | --- | --- |
   | `painel.seudominio.com.br` | `painel` | 80 |
   | `app.seudominio.com.br` | `app` | 80 |
   | `admin.seudominio.com.br` | `admin` | 80 |

   O `backend` não precisa de domínio. O painel monta o link do QR dos certificados trocando `painel.<dominio>` por `app.<dominio>` (use esses prefixos).
3. **A cada nova versão:** `git push` → espere o Actions ficar verde → **Deploy** no Easypanel (`pull_policy: always` baixa as imagens novas; o backend aplica as migrations pendentes ao subir).

## 4. Conferir

1. `https://painel.seudominio.com.br/api/health` → `{"status":"ok",...,"database":"up"}` (passa pelo nginx do painel até o backend). O backend leva até ~1–2 min para ficar pronto (aplica migrations e o bootstrap antes de subir a API).
2. Entre em `https://admin.seudominio.com.br` com o e-mail/senha do super admin e **troque a senha** (Equipe → Redefinir senha).
3. Crie o primeiro grupo e o MESTRE pelo admin ("Novo grupo"); depois entre no painel.

## 5. Grupo demo (opcional)

Um grupo de demonstração completo ("Grupo Axé Demo", slug `demo`), só com dados fictícios, para mostrar o sistema.

- **Ligar:** no Environment do serviço Compose defina `DEMO_GROUP=true` e `DEMO_PASSWORD=<senha forte>` (a senha de **todas** as contas demo; mesma política do super admin: 12–72 caracteres, 3 de 4 classes, sem `senha`, `admin`, `gingapp`, `dev@12345`) e faça **Deploy**. O backend cria o grupo ao subir (alguns segundos a mais no boot). Sem `DEMO_PASSWORD`, ou com senha fraca, o demo **não** é criado e a API sobe normalmente: o motivo aparece no log do backend (`[demo] ERRO: ...`).
- **O que é criado:** 3 unidades (Matriz Goiânia, Filiais Anápolis e Brasília), 30 alunos (crianças e adolescentes com responsável, adultos, 4 inativos), 6 turmas com matrículas, aulas dos últimos 2 meses e das próximas 2 semanas com frequência, cordas e histórico de graduações, mensalidades (pagas, pendentes e em atraso) e despesas, eventos, rodas, comunicados, notificações, certificados e Passaportes públicos. Plano `PROFISSIONAL` (criado se não existir) e assinatura ativa por 1 ano. Datas sempre relativas ao dia do deploy.
- **Contas** (login no `painel.` e no `app.`, senha = `DEMO_PASSWORD`): `mestre@demo.gingapp.com.br` (MESTRE), `professor1@`, `professor2@`, `professor3@` (PROFESSOR), `aluno1@`, `aluno2@`, `aluno3@` (ALUNO) e `aluno4@` (RESPONSAVEL com 2 dependentes, mostra o seletor de aluno no app) — todas `@demo.gingapp.com.br`.
- **Reexecução:** a cada deploy o demo é só **completado** (nada duplica, nada existente é sobrescrito); a senha das contas demo acompanha `DEMO_PASSWORD` e, com o tempo, entram as aulas, mensalidades e eventos novos. Nunca toca em outro grupo (recusa o slug `demo` se ele já for de outro grupo).
- **Desligar:** apague `DEMO_GROUP`/`DEMO_PASSWORD` (ou `DEMO_GROUP=false`) e faça Deploy. **Isso NÃO apaga os dados do demo** — o grupo e as contas continuam existindo; para tirá-lo do ar desative o grupo no admin (Grupos → desativar).
- **Local:** `npm run seed:demo` em `backend/` (sem `DEMO_PASSWORD` e fora de produção usa a senha padrão de desenvolvimento `Demo@Capoeira2026!`).

## 6. Problemas conhecidos

- **`TLS handshake timeout` / timeout em `ghcr.io` ou `github.com`:** neste servidor o GitHub está bloqueado; as imagens vêm do Docker Hub. Se o compose ainda tiver `ghcr.io/...`, atualize para `docker-compose.easypanel.yml`.
- **`unauthorized` / `denied` no Docker Hub:** repositório privado sem login no host — torne público (passo 1.4).
- **`manifest unknown` / `not found`:** o Actions ainda não publicou, ou `DOCKERHUB_USERNAME` no Easypanel não é o mesmo do secret.
- **Actions falhando em `Pull base images`:** os registros anônimos limitam pulls por IP; o passo tenta o espelho da AWS e o Docker Hub com nova tentativa por alguns minutos. Se esgotar, rode o workflow de novo.
- **`/api/...` dá 404 ("Cannot GET /api/...") ou `/api/health` responde `{"status":"ok","timestamp":...}` sem `"database":"up"`:** o front está falando com o backend de OUTRO projeto do mesmo Easypanel. Os serviços com domínio entram também numa rede compartilhada, e nomes genéricos (`backend`, `postgres`) existem em vários projetos: o DNS devolvia o container errado. Por isso o compose usa os aliases únicos `gingapp-api` e `gingapp-db` (e o nginx dos fronts aponta para `gingapp-api`). Cole de novo o YAML atualizado no Easypanel e faça Deploy. O `backend` não precisa de domínio: se houver um `api.` mapeado, pode remover.
- **`/api/...` dá 502 num front:** o backend não está de pé (veja o log dele).
- **Backend reiniciando em loop:** leia o log dele; causas comuns: senha do super admin fraca, `EMAIL` sem `PASSWORD`, ou `POSTGRES_PASSWORD` diferente da gravada no volume.

## 7. Backup e restore do banco

**O que roda:** o serviço `backup` do compose (imagem `postgres:16-alpine`, a mesma do banco; alias `gingapp-backup`) executa `pg_dump -Fc` contra `gingapp-db` assim que sobe e depois a cada `BACKUP_INTERVAL_HOURS` (padrão 24 h), gravando `gingapp-AAAAMMDDTHHMMSSZ.dump` no volume `gingapp_backups` (no contêiner: `/backups`). O dump é gravado como `.tmp` e só vira `.dump` se terminar bem e não estiver vazio; **só depois de um dump novo bem-sucedido** os `.dump` com mais de `BACKUP_KEEP_DAYS` dias são apagados (um dump que falha nunca remove os anteriores).

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `BACKUP_ENABLED` | `true` | `false` deixa o serviço parado (sem dump, sem erro) |
| `BACKUP_KEEP_DAYS` | `14` | retenção em dias (valor inválido volta a 14) |
| `BACKUP_INTERVAL_HOURS` | `24` | intervalo entre dumps |

**Imagens enviadas:** junto de cada dump o serviço grava `gingapp-uploads-AAAAMMDDTHHMMSSZ.tgz` (tar.gz do volume `gingapp_uploads`, montado só leitura em `/uploads`), com a mesma retenção. Para restaurar as imagens: `docker cp <backup>:/backups/gingapp-uploads-....tgz .` e extraia dentro do volume (`docker run --rm -v <projeto>_gingapp_uploads:/u -v "$PWD":/b alpine tar xzf /b/gingapp-uploads-....tgz -C /u`). O `restore.sh` cuida só do banco.

**Limites (leia):** o volume `gingapp_backups` fica **no mesmo servidor** do banco. Ele protege de erro de aplicação/migration e de apagão lógico, **não** de perda do servidor. Copie `/backups` para fora periodicamente (destino é decisão do dono: S3/R2/Backblaze, outro servidor, `rclone`…), ex.: `docker cp <container-backup>:/backups ./backups-$(date +%F)`. Acompanhe `docker logs <container-backup>`: cada rodada loga `[backup] ok: ...` ou `[backup] FALHOU ...`. Não há alerta automático de falha.

**Restaurar passo a passo** (testar a restauração periodicamente — um backup que nunca foi restaurado não é prova de nada):

1. Escolha o dump: `docker exec <container-backup> ls -lh /backups` (use o mais recente bom).
2. **Verificar sem tocar no banco real** (recomendado, rode sempre antes do passo 4 e como teste periódico):
   ```sh
   docker cp ops/backup/restore.sh <container-backup>:/tmp/restore.sh
   docker exec <container-backup> sh /tmp/restore.sh verify /backups/gingapp-AAAAMMDDTHHMMSSZ.dump
   ```
   O script confere o formato do dump (`pg_restore --list`), restaura num banco descartável `gingapp_restore_check` (o container já traz `PGHOST/PGUSER/PGPASSWORD`), conta `User`, `Organization`, `Student`, `_prisma_migrations` e as tabelas do schema, e remove o banco descartável (`--keep` mantém). Saída `[restore] OK` e código 0 = dump íntegro e restaurável. Códigos: 2 dump corrompido, 3 falha no restore, 4 conferência falhou.
3. **Dump de segurança do estado atual** antes de sobrescrever: `docker exec <container-backup> pg_dump -Fc -f /backups/antes-do-restore.dump` (o prefixo diferente impede que a retenção o apague).
4. **Restaurar de verdade:** pare o `backend` (Easypanel → serviço `backend` → Stop; os fronts podem continuar), e rode:
   ```sh
   docker exec <container-backup> sh /tmp/restore.sh replace /backups/gingapp-AAAAMMDDTHHMMSSZ.dump --yes
   ```
   (`pg_restore --clean --if-exists` no banco `gingapp`.) Inicie o `backend` de novo: ele aplica as migrations que faltarem em relação ao dump. Confira `/api/health` (`"database":"up"`) e entre no painel.
5. Desastre total (servidor/volume perdido): suba o compose com o mesmo `POSTGRES_PASSWORD`, deixe o `backend` criar o schema, pare-o, copie o `.dump` guardado fora do servidor para dentro do container `backup` (`docker cp`) e faça o passo 4.

> **Não verificado neste ambiente:** o serviço `backup` e o `restore.sh` foram validados só por leitura — `docker compose config` (YAML, alias, volume, variáveis) e `sh -n` no script (sintaxe). O Docker deste ambiente não consegue baixar imagens, então **não houve execução de `pg_dump`/`pg_restore`**. Faça o passo 2 uma vez em staging/produção logo no primeiro deploy e registre o resultado.

## 8. Privacidade (LGPD): termos, exportação e pedidos de exclusão

- **Textos legais:** versionados em `backend/src/shared/legal/` (`terms-of-use.ts`, `privacy-policy.ts`, `legal-documents.ts`) e servidos publicamente em `GET /api/legal/terms` e `/api/legal/privacy`; os 3 frontends renderizam o mesmo conteúdo (páginas `/termos` e `/privacidade` no app e no painel). **São um MODELO** ("MODELO — revisar com assessoria jurídica"): preencha os campos entre colchetes (razão social, CNPJ, encarregado/DPO, contato, comarca, localização da hospedagem) e revise com um advogado antes de divulgar. Ao mudar qualquer texto, **troque `LEGAL_VERSION`**: todos os usuários passam a ver o aceite pendente.
- **Aceite:** `POST /api/auth/accept-terms {version}` grava `User.acceptedTermsVersion/At` e uma linha em `AuditLog` (ação `ACCEPT_TERMS`, versão, IP) como evidência. O login devolve `termsAcceptanceRequired`. **Decisão:** por padrão o **servidor não bloqueia** quem não aceitou — a tela de aceite é bloqueante só nos frontends — para não quebrar seed, grupo demo e testes. Para o servidor também barrar (403 `TERMS_NOT_ACCEPTED`), defina `TERMS_ENFORCEMENT=true` no backend.
- **Direitos do titular:** `GET /api/auth/me/export` devolve um JSON com os dados do próprio usuário (e dos dependentes de quem é responsável). `POST /api/auth/me/delete-request` apenas **registra** o pedido em `DataDeletionRequest` (status `PENDING`); **nada é apagado automaticamente**.
- **Tratar um pedido de exclusão (manual):** no admin, tela **Pedidos LGPD** (`GET /api/data-deletion-requests`, filtros por status, grupo e período; qualquer usuário da equipe consulta, só **super admin** altera). O ciclo é `PENDING` -> `IN_PROGRESS` -> `DONE` ou `REJECTED` (`PATCH /api/data-deletion-requests/:id {status, note}`; **rejeitar exige a justificativa em `note`**; cada mudança grava `DATA_DELETION_REQUEST_UPDATE` na auditoria). **Marcar `DONE` NÃO apaga nem anonimiza nada: só registra a data e a nota** — a execução é manual. Roteiro: (1) abra o pedido no admin e mude para `IN_PROGRESS`; (2) avalie com o Mestre do grupo (histórico de frequência/financeiro pode ter de ser mantido; nesse caso anonimize nome/e-mail/telefone/documento em vez de apagar); (3) execute no banco (ex.: `UPDATE "User" SET name='Anonimizado', email='anon-<id>@removido.invalid', phone=NULL, photo=NULL, status='INACTIVE', "tokenValidAfter"=now() WHERE id=...;` e os campos equivalentes de `Student`), com backup recente; (4) volte ao admin e marque `DONE` com a nota do que foi feito (ou `REJECTED` com o motivo); (5) responda ao titular no prazo legal. Consulta direta, se precisar: `SELECT d.id, d."requestedAt", d.status, u.email, d."organizationId", d.reason FROM "DataDeletionRequest" d JOIN "User" u ON u.id = d."userId" WHERE d.status IN ('PENDING','IN_PROGRESS') ORDER BY d."requestedAt";`. Enquanto há pedido em aberto (`PENDING` ou `IN_PROGRESS`) o titular não consegue abrir outro.

## 9. Jobs agendados

O backend roda, todo dia às **03:00 (America/Sao_Paulo)**, `FinanceOverdueService.markOverdueAndNotify()` para todas as organizações (mensalidade `PENDING` vencida vira `OVERDUE` e o aluno/responsável é notificado; idempotente). Desligue com `OVERDUE_CRON=false`. Os testes e2e rodam com ele desligado. Com mais de uma réplica do backend o job roda em cada uma (seguro por ser idempotente, só redundante).

Formulários de inscrição (`FORMS_RETENTION_PURGE`, padrão `dry-run`; ver seção 26): retenção LGPD todo dia às **04:45**; limpeza dos anexos pendentes expirados **a cada 15 min**; varredura disco x banco dos anexos privados aos **domingos 05:15**.

## 10. O que este repositório não cobre

Cópia dos backups para fora do servidor e alertas de falha do backup (seção 7), monitoramento/alertas, logs centralizados (o log por requisição existe, seção 15, mas não há coletor) e rotação de segredos. Os testes (lint, unitários, e2e) ficam em `.github/workflows/tests.yml`, em pull request ou manualmente, e não bloqueiam o deploy.

## 11. Imagens enviadas (fotos, logo, capas)

- **Onde ficam:** em disco, no volume Docker `gingapp_uploads` montado em `/app/uploads` do serviço `backend` (variável `UPLOADS_DIR`, padrão local `./uploads`). **Sem S3/R2 nem conta externa.** O volume sobrevive a redeploy; apagar o volume apaga as imagens (os campos no banco passam a apontar para arquivos que não existem mais, e a tela mostra a imagem quebrada).
- **Como funciona:** `POST /api/uploads` (multipart, campo `file`, autenticado) aceita **JPEG/PNG/WebP até 5 MB**, confere os *magic bytes* (não confia em mimetype/extensão), corrige a rotação, remove EXIF/GPS, reduz a no máximo 1600 px no maior lado e grava como WebP com nome aleatório (uuid). Devolve `{ url: "/api/uploads/<uuid>.webp" }`, que o painel/app gravam em `Student.photo`, `Organization.logo`, `Event.imageUrl`, `Roda.imageUrl` e na foto/capa do perfil. `GET /api/uploads/<arquivo>` é público (o nome é imprevisível), com cache de 1 ano, `nosniff` e sem listagem de diretório. Como as imagens passam por `/api` do próprio domínio, o nginx dos fronts (`client_max_body_size 10m`) já cobre.
- **Limites:** 20 envios/min por usuário e por IP (`UPLOAD_THROTTLE_LIMIT`); cota de **1024 MB por grupo** (`UPLOAD_ORG_QUOTA_MB`, 0 = sem limite). Cada envio vira uma linha na tabela `Upload` (grupo, usuário, tamanho).
- **Pendência conhecida:** imagens substituídas/removidas na tela **não** são apagadas do disco (ficam órfãs e contam na cota). Limpeza: listar `Upload` cujo `filename` não aparece em nenhuma coluna de imagem e apagar linha + arquivo (ainda não automatizado).
- **Backup:** ver a seção 7 (`gingapp-uploads-*.tgz`).

## 12. E-mail transacional (opcional): "Esqueci minha senha", convite e certificado em PDF

- **Desligado por padrão.** Sem `SMTP_HOST` (e um remetente) nada muda: `GET /api/auth/capabilities` devolve `{ "passwordResetByEmail": false }`, os 3 frontends **não mostram** "Esqueci minha senha", `POST /api/auth/forgot-password` responde **503** claro e o convite por e-mail é recusado (400). Quem esquecer a senha continua dependendo do Mestre (Professores/Alunos > Redefinir senha) ou do super admin.
- **Variáveis do backend** (ficam no Environment do Compose; ver `.env.easypanel.example`): `SMTP_HOST`, `SMTP_PORT` (padrão 587/STARTTLS; 465 quando `SMTP_SECURE=true`), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (ex.: `GingApp <nao-responder@seudominio.com.br>`; se vazio usa `SMTP_USER` quando for um e-mail) e `SMTP_SECURE`. Além delas, `APP_URL`, `PAINEL_URL` e `ADMIN_URL` (padrão: os domínios `*.gingapp.com.br`) montam o link do e-mail conforme o tipo de usuário (aluno/responsável -> app; mestre/professor -> painel; equipe -> admin) e o QR do certificado PDF (`APP_URL/verificar/<código>`).
- **Como funciona:** `POST /api/auth/forgot-password {email, organizationSlug?}` responde sempre **202** com a mesma mensagem (não revela se o e-mail existe; o envio roda em segundo plano). Gera um token aleatório de 256 bits, grava só o **SHA-256** (`PasswordResetToken`), expira em **1 h**, vale **uma vez** e cada pedido novo invalida os anteriores. `POST /api/auth/reset-password {token, newPassword}` aplica a política de senha (12+ caracteres), consome o token, **revoga todas as sessões** e zera a troca obrigatória. Aluno inativo e grupo inativo não recebem link. Limites: 5/min por IP e 3 a cada 10 min por e-mail no pedido; 10/min por IP no consumo (`FORGOT_THROTTLE_LIMIT`, `FORGOT_EMAIL_THROTTLE_LIMIT`, `RESET_THROTTLE_LIMIT`).
- **Convite:** ao criar o acesso de aluno/responsável com `sendInvite: true` (checkbox "Enviar convite por e-mail" no painel, só aparece com o e-mail ligado) a pessoa recebe um link de 72 h para definir a própria senha, em vez da senha provisória (fluxo padrão, que continua igual). A resposta traz `inviteSent` (false se o e-mail falhou; o acesso já foi criado e o Mestre pode usar "Esqueci minha senha" ou definir senha provisória).
- **Privacidade:** o conteúdo dos e-mails, os endereços e os links **nunca são logados** (só o nome do modelo e o código técnico do erro, ex.: `ECONNREFUSED`); falha de envio não vaza detalhe ao cliente. Atenção: a conta da equipe GingApp (admin) também pode ser recuperada por e-mail — proteja a caixa do super admin.
- **Certificado em PDF:** `GET /api/certificates/:id/pdf` (autenticado; Mestre/Professor do grupo, ou o próprio aluno/responsável) e `GET /api/public/certificates/:código/pdf` (público, mesmos dados da verificação pública) geram um A4 paisagem com grupo, aluno, título, graduação (só na rota autenticada), data, código e QR. Não depende de SMTP.

## 13. Web Push VAPID (opcional, fallback): avisos no celular

> Desde a seção 13b o transporte **principal** é o **FCM** (Firebase). Esta seção descreve o Web Push VAPID, que continua valendo como **fallback**: ele só é oferecido ao app quando o FCM **não** está configurado (`GET /api/push/config` → `provider: "webpush"`). Os dois podem ficar ligados ao mesmo tempo; o FCM tem prioridade e as inscrições antigas (VAPID) continuam recebendo.

- **Desligado por padrão.** Sem `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT` (as três, válidas) nada muda: `GET /api/push/config` devolve `{ "enabled": false, "provider": null, "publicKey": null, "firebase": null }`, o app **não mostra** "Ativar avisos no celular" e `POST /api/push/subscribe` responde **503**. As notificações continuam aparecendo no sino do app.
- **Gerar as chaves (uma vez):** `npx web-push generate-vapid-keys`. Copie a *Public Key* para `VAPID_PUBLIC_KEY` e a *Private Key* para `VAPID_PRIVATE_KEY` no Environment do Compose (ver `.env.easypanel.example`); `VAPID_SUBJECT` é um contato, ex.: `mailto:contato@seudominio.com.br`. **Não troque as chaves depois**: isso invalida todas as inscrições já feitas (cada aparelho teria de reativar). A chave privada é segredo: nunca commite nem logue.
- **Como funciona:** o aluno/responsável abre Notificações no app e toca em "Ativar avisos no celular"; o navegador pede permissão e a inscrição (`PushSubscription`, única por `endpoint`) é gravada ligada ao usuário (até 10 aparelhos por usuário). Toda notificação gravada pelo `NotificationsService` (aula cancelada/alterada, mensalidade vencida, evento/roda novo, graduação, comunicados) dispara o push **em segundo plano** (falha de push nunca derruba a ação principal). Inscrições recusadas pelo serviço de push com **404/410** são removidas sozinhas.
- **Preferências por usuário:** `GET/PUT /api/push/preferences` (aulas, financeiro, eventos/rodas, graduações, comunicados). Desligar uma categoria só desliga o **push**; a notificação continua no sino.
- **Privacidade:** o push leva só `{title, body, url, tag}` (corpo cortado em 140 caracteres). Mensalidade vencida **não** mostra descrição nem valor na tela de bloqueio ("Há uma pendência financeira..."). Endpoint e chaves do aparelho nunca são logados; só são aceitos endpoints `https` de host público (sem IP/localhost).
- **iPhone/iPad:** o iOS só entrega push para o app **instalado na tela inicial** (Safari > Compartilhar > Adicionar à Tela de Início, iOS 16.4+); o app mostra essa dica.
- **Service worker:** o `sw.js` (workbox, precache do shell) importa `sw-push.js` (handler de `push` e `notificationclick`); as respostas da API continuam fora de qualquer cache.
- **Teste:** o app tem o botão "Enviar aviso de teste" (`POST /api/push/test`, ver 13b), que também vale para o Web Push.

## 14. Mapa da comunidade (Google Maps) e geocodificação (opcional)## 13b. Firebase Cloud Messaging (FCM, opcional): avisos com o app aberto e fechado

O **FCM** é o transporte principal dos avisos push. Diferente de só "notificar em segundo plano", com o app **aberto** o navegador recebe a mensagem na hora (`onMessage`): o app mostra um aviso na tela (toast), atualiza o sino e, se o usuário permitiu, também uma notificação do navegador; com o app **fechado ou em segundo plano** quem mostra é o service worker `firebase-messaging-sw.js`. O Web Push VAPID (seção 13) segue como **fallback** quando o FCM não está configurado.

**Regra de ligação.** O FCM só liga quando as **duas metades** estão válidas: (1) a conta de serviço (o backend envia) e (2) a config do app Web (o navegador se inscreve). Faltando qualquer campo, `GET /api/push/config` devolve `provider: "webpush"` (se houver VAPID) ou `{ "enabled": false, "provider": null, "publicKey": null, "firebase": null }` e o app esconde o botão. **Nada disso vai no build do app** (não existe `VITE_FIREBASE_*`): o app lê a config em tempo de execução em `GET /api/push/config` (rota autenticada) — por isso basta trocar as variáveis do backend e reiniciar.

### Passo a passo no console Firebase (https://console.firebase.google.com)

1. **Criar o projeto:** *Adicionar projeto* → nome (ex.: `gingapp`) → o Google Analytics pode ficar desligado → *Criar projeto*. O **ID do projeto** aparece em *Configurações do projeto* (ex.: `gingapp-ab123`).
2. **Adicionar um app Web:** na página inicial do projeto, ícone **`</>`** (Web) → apelido `GingApp` → **não** marque o Firebase Hosting → *Registrar app*. Na tela seguinte (ou depois em *Configurações do projeto → Geral → Seus apps → Configuração do SDK*, opção **Config**) copie o objeto `firebaseConfig` e preencha:

   | Campo do `firebaseConfig` | Variável do backend |
   | --- | --- |
   | `apiKey` | `FIREBASE_WEB_API_KEY` |
   | `authDomain` | `FIREBASE_WEB_AUTH_DOMAIN` (opcional; vazio = `<projectId>.firebaseapp.com`) |
   | `projectId` | `FIREBASE_PROJECT_ID` |
   | `storageBucket` | `FIREBASE_WEB_STORAGE_BUCKET` (opcional) |
   | `messagingSenderId` | `FIREBASE_WEB_MESSAGING_SENDER_ID` |
   | `appId` | `FIREBASE_WEB_APP_ID` |

3. **Gerar o par de chaves Web Push:** *Configurações do projeto → **Cloud Messaging** → **Configuração da Web** (Web configuration) → Certificados push da Web (Web Push certificates) → **Gerar par de chaves***. Copie a **chave pública** (começa com `B`, ~87 caracteres) para `FIREBASE_WEB_VAPID_KEY`. (Não confunda com o `VAPID_*` da seção 13: é outro par, gerenciado pelo Firebase.)
4. **Gerar a chave da conta de serviço (envio):** *Configurações do projeto → **Contas de serviço** → **Gerar nova chave privada*** → baixa um `.json`. Dele saem:

   | Campo do `.json` | Variável do backend |
   | --- | --- |
   | `project_id` | `FIREBASE_PROJECT_ID` (o mesmo do passo 2) |
   | `client_email` | `FIREBASE_CLIENT_EMAIL` |
   | `private_key` | `FIREBASE_PRIVATE_KEY` — cole **inteiro**, de `-----BEGIN PRIVATE KEY-----` a `-----END PRIVATE KEY-----`, numa linha só com os `\n` escapados como está no `.json` (com ou sem aspas) ou com quebras de linha reais |

   **Alternativa:** em vez dos três campos acima, defina só `FIREBASE_SERVICE_ACCOUNT_JSON` = o `.json` **inteiro em base64** (PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("chave.json"))`). Se as duas formas existirem, as variáveis soltas têm precedência campo a campo.
5. **API habilitada:** a conta de serviço usa a *Firebase Cloud Messaging API (V1)*, que vem ligada em projetos novos. Se o envio falhar com `messaging/third-party-auth-error` ou "API not enabled", ative-a em *Google Cloud Console → APIs e serviços → Firebase Cloud Messaging API*.
6. **Easypanel:** preencha as variáveis no Environment do Compose (ver `.env.easypanel.example`; `docker-compose.easypanel.yml` repassa todas com padrão vazio) e faça **Deploy**. A chave privada é **segredo**: nunca commite nem logue (o backend não loga credenciais nem tokens).
7. **Conferir:** logado no app, `GET /api/push/config` deve mostrar `"provider": "fcm"` e o bloco `firebase`; em *Notificações* toque em **Ativar avisos**, aceite a permissão e use **Enviar aviso de teste** (`POST /api/push/test`).

### Como funciona
- **Inscrição:** o app (SDK `firebase`, carregado sob demanda em um chunk separado e **só** se a config trouxer `provider: "fcm"`) registra `/firebase-messaging-sw.js` (escopo próprio `/firebase-cloud-messaging-push-scope`, sem conflito com o `sw.js` do PWA), pede permissão, obtém o *registration token* e faz `POST /api/push/subscribe` com `{ "provider": "fcm", "token": "...", "platform": "web" }`. O token é **único** no sistema (aparelho compartilhado: o último usuário logado fica com ele), no máximo **10 aparelhos por usuário** (os mais antigos saem). O app renova o token a cada abertura.
- **Envio:** cada notificação gravada (`NotificationsService`) vira push em segundo plano, via `sendEachForMulticast` (até 500 tokens por chamada; avisos iguais viram um único multicast), prioridade alta, TTL de 24 h e link para a tela do app. O payload é mínimo — `data` `{title, body, url, tag}` + `notification` `{title, body}`; mensalidade continua genérica (sem descrição nem valor). Respeita as preferências por categoria da seção 13.
- **Limpeza:** token recusado pelo FCM (`messaging/registration-token-not-registered`, `messaging/invalid-registration-token`, `messaging/invalid-argument`) é apagado sozinho; erro transitório ou falha geral do serviço **não** apaga nada.
- **Desativar:** o botão apaga o token no servidor (`DELETE /api/push/subscribe` com `{ "token": "..." }`) e chama `deleteToken` no SDK.
- **Aviso de teste:** `POST /api/push/test` (autenticado, 3 por minuto por usuário) envia um aviso genérico só aos aparelhos do **próprio** usuário e devolve `{ "sent": n, "devices": m }`; responde 503 se nenhum transporte estiver ligado.
- **iPhone/iPad:** o iOS só entrega push ao app **instalado na tela inicial** (iOS 16.4+); o app mostra a dica.
- **Service workers:** o PWA continua com o `sw.js` (workbox: precache do shell + `sw-push.js` do VAPID). O `firebase-messaging-sw.js` é separado, importa o SDK compat do `www.gstatic.com` (versão fixa) e recebe a config pela URL de registro (`?apiKey=...`), porque um service worker não enxerga a config de runtime. As respostas da API continuam fora de qualquer cache.

### Não validado automaticamente
A suíte usa um remetente FCM falso (nunca fala com o Firebase) e o app é testado com o SDK simulado. O envio real, a entrega em segundo plano, o `onMessage` em primeiro plano e o iOS **só podem ser confirmados** com um projeto Firebase real e um aparelho: faça o passo 7 após o primeiro deploy.


- **Desligado por padrão.** Sem `GOOGLE_MAPS_API_KEY`, `GET /api/map/config` devolve `{ "enabled": false, "apiKey": null, "mapId": null }` e o app (`/comunidade`) mostra a lista no lugar do mapa. `GET /api/map/places` (unidades, treinos, eventos e rodas com posição) funciona mesmo sem chave: só o desenho do mapa depende do Google.
- **Variáveis do backend** (Environment do Compose; ver `.env.easypanel.example`): `GOOGLE_MAPS_API_KEY` (chave de **navegador**, entregue ao app em `/api/map/config` — é pública por natureza, por isso precisa de restrição por referrer), `GOOGLE_MAPS_SERVER_KEY` (chave de **servidor**, só para geocodificar endereços; **nunca** sai do backend nem é logada) e `GOOGLE_MAPS_MAP_ID` (opcional, mapa estilizado). Se só `GOOGLE_MAPS_API_KEY` existir, a geocodificação tenta usá-la como reserva, mas uma chave restrita por referrer **não funciona no servidor** (o Google responde `REQUEST_DENIED` e nada é geocodificado): crie a chave de servidor separada.
- **Criar as chaves no Google Cloud** (console.cloud.google.com):
  1. Crie (ou escolha) um projeto e **ative o faturamento** (a Maps Platform dá crédito mensal gratuito; sem faturamento a API não responde).
  2. Em *APIs e serviços > Biblioteca*, ative **Maps JavaScript API** e **Geocoding API**.
  3. *APIs e serviços > Credenciais > Criar credenciais > Chave de API* — faça **duas** chaves:
     - **Navegador** (`GOOGLE_MAPS_API_KEY`): *Restrições de aplicativo* = **Sites (referenciadores HTTP)** com `https://app.gingapp.com.br/*` (acrescente `http://localhost:*` só se for testar localmente); *Restrições de API* = **Maps JavaScript API**.
     - **Servidor** (`GOOGLE_MAPS_SERVER_KEY`): *Restrições de aplicativo* = **Endereços IP** com o IP de saída do servidor do Easypanel (se o IP mudar, a geocodificação para de funcionar; sem IP fixo use apenas a restrição de API); *Restrições de API* = **Geocoding API**.
  4. (Opcional) *Maps > Gerenciamento de mapas > Criar ID do mapa* (tipo JavaScript, Vetor) e copie para `GOOGLE_MAPS_MAP_ID`.
  5. Defina um **orçamento/alerta** e uma **cota diária** das duas APIs em *APIs e serviços > Cotas* para limitar custo.
  6. Cole as variáveis no Environment do Compose e faça o redeploy do `backend`.
- **Como os pontos entram no mapa:** unidade, evento e roda têm `latitude`/`longitude` opcionais (painel: formulários + botão "Localizar pelo endereço" + link "Ver no Google Maps"). Se o usuário **não** informar as coordenadas e o texto do local mudou (endereço/cidade/UF da unidade; local/cidade/estado do evento ou roda), o backend tenta geocodificar com a chave de servidor — sem chave não faz nada e não dá erro (o item só não aparece no mapa até alguém informar o ponto). Evento sem ponto próprio usa o da sua unidade. `POST /api/map/geocode {query}` (MESTRE/PROFESSOR, 30/min por usuário) alimenta o botão do painel.
- **Visibilidade:** o Mestre liga/desliga "Aparecer no mapa da comunidade" em Configurações (`Organization.mapVisible`, padrão ligado). Grupo desligado ou inativo some do mapa por inteiro (unidades, treinos, eventos e rodas). Eventos só aparecem se públicos (ou do próprio grupo do usuário); rascunho/cancelado nunca. Nenhum dado de aluno, responsável, professor, e-mail ou telefone é devolvido.
- **Privacidade da chave:** a chave de servidor e a URL de geocodificação (que carrega a chave) nunca são logadas — só mensagens genéricas de falha.

## 15. Auditoria, imagens órfãs, 2FA e logs de requisição

- **Retenção da auditoria:** todo domingo às 04:00 (America/Sao_Paulo) o backend apaga linhas de `AuditLog` com mais de `AUDIT_RETENTION_DAYS` dias (padrão **365**; `0` = nunca apagar; `AUDIT_RETENTION_CRON=false` desliga o job). Cada limpeza deixa uma linha `AUDIT_PURGE` (quantas, até que data).
- **Imagens órfãs:** todo domingo às 05:00 o backend remove de `UPLOADS_DIR` (e da tabela `Upload`, devolvendo a cota do grupo) as imagens que **nenhum campo do banco cita** (a lista de colunas vem do schema do Prisma: `Student.photo/coverPhoto`, `Organization.logo`, `Event/Roda.imageUrl`, etc., e campos futuros entram sozinhos) **e** que têm mais de 24 h. `UPLOADS_GC=false` desliga; `UPLOADS_GC=dry-run` só escreve no log o que apagaria (use na primeira vez). O backup diário das imagens (`.tgz`) continua valendo para desfazer um engano.
- **2FA (TOTP, opcional por usuário):** qualquer usuário (app, painel e admin) ativa pela tela da conta; recomendado para a equipe da plataforma e para o MESTRE. Os segredos ficam **cifrados** (AES-256-GCM) com chave derivada de `TWO_FACTOR_KEY` (ou, se vazia, do `JWT_SECRET`). **Defina `TWO_FACTOR_KEY` em produção e guarde-a**: perdê-la (ou girar o `JWT_SECRET` sem ela) deixa os segredos ilegíveis e esses usuários não conseguem concluir o login (resposta 503 "indisponível"). Quem perde o aplicativo usa um dos 8 códigos de recuperação; sem eles um administrador redefine o 2FA: `POST /api/auth/2fa/reset/:userId` (botão **Redefinir 2FA** no admin — detalhe do grupo e Equipe — e no painel — Professores e Acesso do aluno). Quem pode: super admin ativo (qualquer usuário) ou o **Mestre** (só usuários do próprio grupo, exceto outro Mestre e contas que também pertencem a outro grupo); nunca no próprio usuário (este usa "Desativar"). Zera segredo, flag, códigos de recuperação e encerra as sessões do alvo; fica na auditoria (`TWO_FACTOR_RESET`). Codigos errados: 5 em 15 min bloqueiam o usuário (429) e ficam na auditoria (`TWO_FACTOR_FAILURE`).
- **Logs de requisição:** `REQUEST_LOG=true` escreve **uma linha JSON por requisição** no stdout (`ts, level, msg:"http_request", requestId, method, route, status, ms, userId, ip`). A rota é o **padrão** (`/api/students/:id`), nunca a URL real; não há corpo, querystring nem cabeçalhos. O `X-Request-Id` (aceita o do proxy se for curto/inofensivo) sai em **toda** resposta, ligado o log ou não, e é exposto ao navegador via CORS. `/api/health` não é logado. Para ver: `docker logs` do serviço `backend` (ou o log do Easypanel) e filtre por `"msg":"http_request"`.

## 16. Check-in por QR (eventos e aulas)

- **Como funciona:** a equipe abre a tela de QR no painel (rota `/checkin/evento/:id` ou `/checkin/aula/:id`, pelos botões "QR de check-in" de Eventos e "QR de presença" da Frequência); o aluno (ou o responsável, por um dependente) lê o QR no app ou digita o código curto (`E12-K7QXM3PA2B`) e o servidor confirma a presença. O link do QR é `APP_URL/checkin?token=...`.
- **O token NÃO gira:** ele é determinístico (HMAC-SHA256 de tipo + id + grupo, com subchave derivada do `JWT_SECRET`), sem tabela e sem expiração própria. A única "validade" é a **janela do próprio evento/aula** — evento: de 2 h antes até 6 h depois do início; aula: de 2 h antes do início até 2 h depois do fim (sem horário, o dia inteiro); fora dela o servidor recusa mesmo com o código correto. Cada evento/aula tem o **seu** código (o id entra no HMAC), então o QR de hoje não serve para a aula de amanhã. O risco real é quem fotografa o QR e o repassa **dentro da janela**: ainda assim só confirma presença quem já está inscrito no evento / matriculado na turma, e em nome do próprio titular (ou dependente).
- **Boa prática:** **exiba o QR na tela** (a rota `/checkin/...` do painel, projetada ou no celular da equipe, só durante o evento/aula) **e não o imprima de forma permanente** (cartaz fixo, camiseta, folder): um QR impresso fica circulando e, como o código só muda quando o id muda, continua válido durante toda a janela de qualquer pessoa que o tenha. Se um código vazar durante a janela, **cancele o evento** (o servidor recusa evento cancelado) ou oriente a equipe a fazer a chamada manual; girar o `JWT_SECRET` invalida TODOS os tokens e as sessões, então não é um remédio pontual.
- **Decisão (rotação):** não foi implementada rotação (ex.: "epoch" de 5 min no token) porque quebraria o QR impresso/projetado antes de o aluno chegar e não existe hoje nenhum mecanismo de "renovar código"; adicionar um exigiria um campo/tabela de segredo por evento/aula (migração) e a tela correspondente. Fica como evolução opcional: um `checkinNonce` por evento/aula, incluído no HMAC e regenerado por um botão "Renovar código" no painel.


## 17. Ginga Rank (ranking de alunos e grupos)

- **Pontos** (derivados de presença, evento, roda, graduação e certificado; **mensalidade/financeiro nunca entra**): aula presente **10** (1 por aula, no máximo **3 por dia**); bônus de sequência **+5 por semana consecutiva** com ao menos 1 aula (2ª semana +5, 3ª +10 ... teto **+25**), 1 por semana; evento com presença (`ATTENDED`) **30**; roda já realizada **25**; consistência mensal **+50** (mês encerrado com frequência ≥ 80% e ≥ 4 aulas com chamada); graduação **100 × ordem da corda** (mínimo 1); certificado **20**. Só vale presença marcada pela equipe ou check-in dentro da janela (o aluno não consegue se inscrever como `ATTENDED`).
- **Ligas** (pontos de todos os tempos): Crua 0, Verde 300, Amarela 900, Azul 2000, Roxa 4000, Marrom 7500, Preta 12000. Conquistas: `SEQ_4W`, `FIRST_GRADUATION`, `RODA_10`, `EVENT_5`, `PERFECT_MONTH`, `CENTURION`. Conquista nova e subida de liga geram **uma** notificação cada (vira push FCM); nada é reavisado.
- **Temporada** mensal (`YYYY-MM`, fuso America/Sao_Paulo). Todo dia **02:30** o backend recalcula todos os alunos e no dia **1 às 03:00** fecha o mês anterior: grava o top 10 (`SeasonResult`) por grupo, do Brasil (só opt-in) e dos grupos, e avisa o campeão do grupo e o do Brasil (uma vez; refazer o fechamento não repete). **`RANKING_CRON=false`** desliga os dois jobs (os testes rodam assim). O recálculo também roda na hora, em segundo plano, ao marcar presença, fazer check-in, graduar, emitir/remover certificado e confirmar roda (rodas futuras só entram no recálculo noturno).
- **Backfill** (histórico existente): `npm run ranking:backfill` (idempotente, sem notificar, fecha as temporadas passadas). No boot do Docker (`server`) roda depois do bootstrap e do demo: **`RANKING_BACKFILL`** vazio = só se a tabela de pontos estiver vazia (1 vez); `true` = a cada boot; `false` = nunca. Falha no backfill não impede a API de subir.
- **Privacidade:** no ranking do **próprio grupo** aparecem todos os alunos ativos (menores também) com nome curto ("Maria S.") e avatar. Nos rankings **abertos** (cidade/estado/Brasil) só quem fez opt-in (`PUT /api/ranking/me/settings`), e **menor de idade só com o consentimento do responsável**: é o **mesmo** consentimento do Passaporte (`StudentGuardian.consentPublicProfile`, `PATCH /api/passport/guardian-consent`) — revogar lá tira o menor do ranking aberto na hora. O apelido (2–20 caracteres, filtro de palavrões) substitui o nome. Grupo `INACTIVE` nunca aparece. Ranking de **grupos**: média de pontos por aluno ativo; entra só grupo ativo, com ≥ 3 alunos ativos e **`mapVisible = true`** ("Aparecer no mapa da comunidade" vale também como "aparecer em rankings abertos"). Mudanças de configuração ficam na auditoria (`RANKING_SETTINGS`, sem o texto do apelido).

## 18. Aulas contínuas (geração rolante, sem data final)

- **Como funciona:** turma **ativa**, com dia da semana (`weekday`) e `autoGenerateLessons = true` mantém sozinha as aulas geradas de **hoje até hoje + `LESSONS_HORIZON_DAYS`** dias (padrão **60**, aceita 1 a 365). O Mestre não precisa mais informar data final: `POST /classes/:id/generate-lessons` sem `to` (ou com `continuous: true`) liga o modo contínuo e gera até o horizonte; com `from` + `to` continua valendo o período manual de no máximo 90 dias.
- **Job diário:** todo dia **01:30** (America/Sao_Paulo) o backend percorre todas as turmas elegíveis de todos os grupos ativos e completa o horizonte. Também roda na hora, em segundo plano, ao **criar** a turma e ao **editar** dia, horário, status ou `autoGenerateLessons`. É idempotente (rodar de novo não duplica), nunca recria uma aula **cancelada**, nunca apaga nada e **não notifica** ninguém (aula gerada é silenciosa).
- **Turmas já existentes:** a migration cria `Class.autoGenerateLessons` com padrão **true**. Na primeira execução do job (ou ao editar a turma), toda turma ativa que já tem dia da semana passa a receber aulas até o horizonte. Quem não quiser isso desliga por turma (`PATCH /classes/:id` com `autoGenerateLessons: false`) — as aulas já geradas continuam existindo. Turma **inativa** ou com o modo desligado não gera; as aulas futuras já geradas de uma turma desativada **não** são apagadas (cancele-as pela tela de aulas se necessário). Mudar o **dia ou o horário** de uma turma não reescreve as aulas futuras já geradas (só as novas saem com o dia/horário novo).
- **Variáveis:** `LESSONS_HORIZON_DAYS` (padrão 60) e `LESSONS_CRON=false` (desliga só o job agendado; os testes rodam assim). Estão no `docker-compose.easypanel.yml` com esses padrões.
- **Fotos:** turma, unidade e o perfil do professor/mestre (`User.photo`, vale em todos os grupos) têm foto opcional (`/api/uploads/...` ou URL http(s)); a turma e a unidade aparecem com foto no mapa da comunidade.

## 19. Ficha única do capoeirista (Fase 1)

- **O que é:** cada pessoa tem **uma** ficha no GingApp inteiro (tabela `Person`, ligada ao CPF e a um **código GingApp** `GING-XXXX-XXXX`); o cadastro de aluno de cada grupo (`Student`) vira a **matrícula** dessa pessoa no grupo (`Student.personId`). Desenho completo, fases e rollback em [`docs/FICHA_UNICA.md`](FICHA_UNICA.md).
- **Cadastro sem duplicar:** `POST /api/students` com CPF (ou CPF do responsável + nascimento, ou código GingApp) que já tem ficha devolve **409** (`PERSON_ALREADY_IN_GROUP` / `PERSON_EXISTS_ELSEWHERE` com um preview mínimo) e nada é criado; nome + nascimento parecidos em outro grupo = **409 `POSSIBLE_DUPLICATE`** (o painel oferece "Cadastrar mesmo assim", que fica na auditoria). A transferência entre grupos chega na Fase 2.
- **Backfill** (matrículas que já existiam): `npm run person:backfill` (idempotente). No boot do Docker (`server`) roda depois do demo e antes do ranking: **`PERSON_BACKFILL`** vazio = só quando há matrícula sem ficha; `true` = a cada boot; `false` = nunca. Junta matrículas pelo **mesmo login** ou **mesmo CPF válido**; **nunca** por nome (os candidatos aparecem em `GET /api/people/duplicates` e o super admin mescla com `POST /api/people/merge`). Falha no backfill não impede a API de subir (a API cria a ficha sob demanda).
- **Chaves — defina ANTES do primeiro boot e NÃO TROQUE:** `PERSON_DOC_KEY` (cifra o CPF guardado na ficha, AES-256-GCM) e `PERSON_DOC_PEPPER` (segredo do hash HMAC usado para achar a ficha pelo CPF). Vazias = derivam do `JWT_SECRET` — e então **o `JWT_SECRET` também não pode mais ser trocado**. Trocar o pepper faz todo CPF deixar de achar a ficha existente (o próximo cadastro vira duplicata); trocar a chave torna os CPFs cifrados ilegíveis. Guarde as duas junto do backup do banco.
- **Privacidade:** o CPF nunca sai inteiro pela API (só `***.***.***-XX`); o preview do 409 traz só nome, apelido, foto, grupos atuais e corda atual. Consultas que acham alguém ficam na auditoria (`PERSON_LOOKUP_MATCH`, `PERSON_DUPLICATE_CONFIRMED`, `PERSON_MERGE`, `PERSON_LINK_CONFLICT`).

## 20. Transferência entre grupos (ficha única, Fase 2)

- **Fluxo:** o cadastro de quem já tem ficha em outro grupo devolve 409 com `transferAvailable: true`; o **Mestre** do grupo novo pede (`POST /api/transfers`, tela Transferências do painel); a **pessoa** (ou o **responsável**, se menor) aprova ou recusa no app (Perfil → Pedidos de transferência). O grupo antigo é avisado e pode **contestar** pendências (financeira/material/outro) até `TRANSFER_CONTEST_DAYS` dias após o pedido — informativo, **não bloqueia**. Aprovado: matrícula nova ativa no grupo novo (mesma ficha; o login ganha o grupo), a antiga vira **Ex-aluno** (`leftReason TRANSFER`; o login daquele grupo deixa de entrar como aluno) e o grupo novo passa a ver, só leitura, frequência por turma, graduações e certificados das matrículas anteriores (**nunca financeiro**).
- **Job diário 04:15** (America/Sao_Paulo): expira pedidos sem resposta após `TRANSFER_EXPIRY_DAYS` (padrão 14) e encerra (COMPLETED) as aprovações cuja contestação fechou. `TRANSFER_CRON=false` desliga (os testes rodam assim). Auditoria: `TRANSFER_REQUEST/APPROVE/DECLINE/CONTEST/CANCEL/EXPIRE`.
- **CPF legado (Fase 2):** a partir desta fase o CPF da matrícula sai **mascarado** em todas as respostas de `/api/students*` (a exportação CSV mantém o CPF completo só para o Mestre, para a reimportação).

## 21. Cargos acumuláveis (ficha única, Fase 3)

- **Todo mundo é aluno:** mestre, professor, instrutor e monitor têm ficha, matrícula, graduação, frequência e ranking (opt-in) como qualquer aluno. **Cargos** (`MESTRE > PROFESSOR > INSTRUTOR > MONITOR`) se acumulam por pessoa e grupo; o **maior** cargo ativo é o papel de acesso (matriz de permissões). O papel é relido do banco a cada requisição: conceder/revogar vale na hora.
- **Permissões novas:** INSTRUTOR = professor que nunca exclui, sem financeiro, sem graduar/emitir certificado; MONITOR = leitura de alunos/turmas/aulas + chamada; sem financeiro, equipe, dashboard e certificados. As linhas novas da matriz entram pelo `bootstrap` (só as ausentes).
- **Migração sem regressão:** a migration `20261013010000_staff_roles` transforma cada MESTRE/PROFESSOR ativo em cargo equivalente (o acesso não muda). No boot, `prisma/roles-backfill.ts --auto` cria a **matrícula de aluno** da equipe que ainda não tem (`isStaff`: não conta no limite de alunos do plano e não gera mensalidade). **`ROLES_BACKFILL`** vazio = só quando há equipe sem matrícula; `true` = sempre; `false` = nunca. Manual: `npm run roles:backfill`.
- **Promoção:** o sistema de graduação do grupo define a corda mínima de cada cargo (`PUT /api/graduations/systems/:id/role-rules`); quando um aluno a atinge, o Mestre recebe **um** aviso e vê a sugestão (`GET /api/roles/suggestions`); confirma com `POST /api/roles/grant` (revoga com `/api/roles/revoke`, a matrícula de aluno continua). Auditoria: `ROLE_GRANT`, `ROLE_REVOKE`, `GRADUATION_ROLE_RULES_SET`.

## 22. Ocorrências e equivalência de cordas (ficha única, Fases 4 e 5)

- **Ocorrências** (advertência, suspensão, expulsão, outra): registradas e lidas **só pelo Mestre** do grupo da matrícula (ficha do aluno no painel). Quem recebe o aluno por transferência aprovada vê as ocorrências dos grupos anteriores (somente leitura; retratadas não vão; toda leitura fica na auditoria `OCCURRENCE_READ_SHARED`). A própria pessoa (ou o responsável, se menor) vê no app, com o motivo, e pode **contestar** uma vez; o Mestre autor pode **retratar**. Expulsão pode encerrar a matrícula (Ex-aluno). **Não há purga automática**; a retenção está proposta em `docs/FICHA_UNICA.md` §6 para decisão do owner.
- **Equivalência de cordas:** ao receber um aluno transferido, o Mestre vê a corda de origem e a **sugestão** (posição relativa nos dois sistemas), declara a equivalência e pode **reconhecer** a graduação (cria a graduação do grupo com a data de origem; a antiga não muda). A reconhecida pontua no Ginga Rank só na matrícula nova; a de origem (Ex-aluno) não entra nos rankings, então nada pontua dobrado.
- Nenhuma variável de ambiente nova. Migration `20261013030000_occurrences_equivalences` (só adiciona tabelas e colunas).

## 23. Cargos do grupo (ficha única, seção 13)

- **Cada grupo cria os seus cargos** (Contramestre, Formado, Treinel...) em **Equipe › Cargos do grupo** (só o Mestre): nome, cor, ícone, ordem (rank) e o **perfil de acesso** (Mestre, Professor, Instrutor ou Monitor), que define o que a pessoa pode fazer no sistema. Até 20 cargos por grupo; o acesso de quem tem vários cargos é o **maior** perfil entre eles.
- **Migração sem regressão:** a migration `20261015000000_group_roles` cria os 4 cargos padrão (Mestre, Professor, Instrutor, Monitor) em cada grupo e liga cada cargo existente ao padrão do mesmo perfil — **ninguém ganha nem perde acesso**. Grupos novos já nascem com os 4.
- **Boot:** `prisma/group-roles-backfill.ts --auto` (antes do `roles-backfill`) completa grupos sem os padrão. **`GROUP_ROLES_BACKFILL`** vazio = só quando há pendência; `true` = sempre; `false` = nunca. Manual: `npm run group-roles:backfill`. Falha só vai para o log (as rotas criam os padrão sob demanda).
- Cargo **em uso** não é excluído, inativado nem muda de perfil (migre as pessoas antes: `POST /api/group-roles/:id/migrate`); os 4 padrão não se excluem; sempre resta um cargo ativo com perfil Mestre.

## 24. Aviso de presença e envio rápido de avisos

- **Aviso de presença:** quando a chamada de uma aula marca o aluno **presente** (e no check-in por QR), ele (se tiver login) e os responsáveis com login recebem "Presença registrada" (sino + push, categoria **Aulas** das preferências, abre `/frequencia`). Só avisa na **1ª vez** que o aluno fica presente naquela aula (tabela `AttendanceNotice`); ausente não avisa; falha na notificação nunca derruba a chamada. O Mestre liga/desliga em `PATCH /api/organizations/me` (`attendanceNotifications`, padrão ligado; `GET /api/organizations` devolve o valor).
- **Envio rápido:** `POST /api/notifications/send` (quem publica comunicados: Mestre/Professor/Instrutor; 10 por minuto por usuário) envia notificação/push ao grupo, unidade, turma, papel ou alunos escolhidos (+ responsáveis), opcionalmente publicando também no mural (`alsoPublish`). `GET /api/notifications/audiences` lista as opções de alcance. Auditoria `NOTIFICATION_SEND` (alcance e contagem, nunca o texto).
- **Variáveis:** nenhuma obrigatória. Opcional `QUICK_SEND_THROTTLE_LIMIT` (padrão 10/min, só para e2e). Migration `20261016000000_attendance_notifications` (só adiciona coluna e tabela; grupos existentes ficam com o aviso ligado). Rodar `prisma migrate deploy` (sem reset).

## 25. Pix de mensalidade na conta Mercado Pago de cada grupo (opcional)

Cada **grupo** liga a **própria** conta do Mercado Pago colando as credenciais dela na **tela de configuração do painel** (Financeiro): o Pix da mensalidade cai direto na conta do grupo e o GingApp nunca toca no dinheiro. A baixa é automática (webhook + consulta do Pix + reconciliação a cada 15 min). Detalhes e decisões: `PLANO_PROJETO.md` §10.52, §10.53, §10.54 (UI das credenciais), §10.55 (backend do modo manual) e §10.56 (endurecimento pós-auditoria). **Nunca** coloque credenciais reais em arquivo versionado.

### 25.1 Servidor (Easypanel): nenhuma variável do Mercado Pago é necessária

O backend **não exige** nenhuma variável do Mercado Pago (nenhuma `MERCADOPAGO_*`) nem a `PAYMENTS_TOKEN_KEY`: o boot sobe sem elas. Variáveis **opcionais**:

- `PAYMENTS_TOKEN_KEY` — **recomendada** (não obrigatória). Chave-mestra das credenciais cifradas dos grupos: gere um valor aleatório de 32 bytes em hex (ex.: `openssl rand -hex 32`). Vazia = deriva do `JWT_SECRET`. **Retrocompatível**: pode ser definida **depois** (com contas já gravadas) — o GingApp ainda decifra pela chave antiga (derivada do `JWT_SECRET`) e re-cifra com a nova no primeiro uso. Para **rotacionar** a chave, ponha a antiga em `PAYMENTS_TOKEN_KEY_PREVIOUS` (opcional) e a nova em `PAYMENTS_TOKEN_KEY`; depois de todas as contas usadas, a `_PREVIOUS` pode sair.
  > **Aviso:** sem `PAYMENTS_TOKEN_KEY`, **trocar o `JWT_SECRET`** torna as credenciais gravadas ilegíveis: no primeiro uso a conta do grupo vira **ERROR** (com aviso único ao Mestre) e o Mestre precisa **colar o Access Token de novo** (o sistema não cai, não entra em loop). Definir a `PAYMENTS_TOKEN_KEY` antes de qualquer troca de `JWT_SECRET` evita isso.
- `PAINEL_URL` (já existente) — monta a URL do webhook de cada grupo: `https://painel.gingapp.com.br/api/webhooks/mercadopago?org=<id do grupo>`. Ela vai em cada Pix (`notification_url`), então o Mestre **não precisa** cadastrar webhook no Mercado Pago. **Só https**: com `PAINEL_URL` em http a URL nem é mostrada no painel e não vai no Pix; sem ela a baixa vem da consulta do Pix e da reconciliação.
- `PAYMENTS_PROVIDER` — padrão `mercadopago` em produção (`stub` é proibido em produção e derruba o boot).
- `PAYMENTS_ALLOW_TEST_ACCOUNTS` — padrão `false`; `true` só em homologação com credenciais de **TESTE** (em produção real, credencial de teste é recusada e pagamento de teste nunca dá baixa).
- `PAYMENTS_FALLBACK_PAYER_EMAIL` — e-mail técnico do pagador quando aluno/responsável não tem e-mail.
- `PAYMENTS_RECONCILE_CRON` — padrão `true` (conferência dos Pix pendentes a cada 15 min; até 20 Pix por grupo e 300 no total por rodada).
- Limites do webhook (raramente mexidos): `WEBHOOK_THROTTLE_LIMIT` (por IP, 1200/min), `WEBHOOK_UNSIGNED_KNOWN_ORG_LIMIT` (gatilhos sem assinatura válida de um Pix **já conhecido** do grupo, 120/min por grupo), `WEBHOOK_UNSIGNED_ORG_LIMIT` (gatilhos de id **desconhecido**, 10/min por grupo), `WEBHOOK_UNSIGNED_COOLDOWN_MS` (1 consulta do mesmo pagamento a cada 5 s). **Atenção:** esses limites e o cache são **por processo** — com N réplicas do backend o teto efetivo é N vezes maior.

Redeploy do backend aplica as migrations `20261020000000_payments_pix_mercadopago`, `20261021000000_payments_audit_fixes`, `20261022000000_payments_manual_credentials` e `20261023000000_payments_manual_hardening` (só criam tabelas/colunas; a última preenche a conta de origem dos Pix já gerados).

### 25.2 Passo a passo para o MESTRE (uma vez por grupo)

> As telas do Mercado Pago mudam com o tempo: os nomes abaixo são orientação geral — **conferir no painel do Mercado Pago**.

1. Entre com a conta Mercado Pago **do grupo** (a que vai receber o dinheiro; precisa ter uma **chave Pix** cadastrada) no painel de desenvolvedores do Mercado Pago (Mercado Pago Developers → "Suas integrações").
2. Crie uma **aplicação** (qualquer nome, ex.: "GingApp mensalidades"), escolhendo pagamentos online / API de pagamentos quando o painel perguntar o tipo — conferir no painel do Mercado Pago.
3. Na aplicação, abra **Credenciais de produção** (pode ser preciso ativá-las informando dados do negócio — conferir no painel do Mercado Pago) e copie o **Access Token de produção** (começa com `APP_USR-`). Opcional: copie também a **Public Key**.
4. No GingApp, **Painel → Financeiro → Mercado Pago**, cole o Access Token (e a Public Key, se quiser), digite **a sua senha do painel** (campo "Sua senha (para confirmar)"; com verificação em duas etapas ativa, o painel pede também o código do aplicativo) e salve. O GingApp confere o token no Mercado Pago na hora: token recusado aparece como "credenciais inválidas". O token fica **cifrado**; a tela mostra só os 4 últimos caracteres (para reconhecer; não identificam o token). **Todos os Mestres** do grupo recebem um aviso no sino sempre que o token é definido ou trocado.
5. **Webhook — nada a cadastrar.** O GingApp envia a URL do webhook do grupo em **cada Pix**. O **segredo do webhook é opcional** e só aumenta a verificação: se a sua aplicação do Mercado Pago tiver Webhooks configurados no painel do Mercado Pago, você pode colar a **assinatura secreta** dela no GingApp. Se a assinatura **não conferir** (ou não vier), o Pix **ainda é confirmado** pela consulta ao Mercado Pago (o aviso só vale como gatilho; nada é confiado no corpo) e o Mestre recebe **um** aviso por dia "a assinatura não confere; confira o segredo". Se aparecer esse aviso, confira o segredo ou simplesmente remova-o.
6. Gere o Pix de uma mensalidade de teste de baixo valor e pague para conferir: o lançamento vira **Pago (Pix automático)**, sai o recibo, aluno e Mestre recebem o aviso.

Importante para o Mestre: **não use** credenciais de teste (`TEST-...`) em produção; **gerar um novo Access Token ou apagar a aplicação** no Mercado Pago invalida o token colado — a conta fica em ERROR (o painel mostra o motivo e oferece Desconectar) e o Mestre recebe aviso para colar o novo. Trocar para **outra** conta Mercado Pago é bloqueado enquanto houver Pix **não resolvido** da conta atual — pendente, ou vencido há menos de 7 dias sem confirmação do Mercado Pago (`PIX_OPEN_ACCOUNT_CHANGE`). Um Pix que ficou na conta antiga vira "conta anterior" com alerta ao Mestre (conferir naquela conta e dar baixa à mão).

### 25.3 Modo manual: o que muda (trade-offs)

- **Sem split / taxa da plataforma**: o Pix é criado com o token da própria conta do grupo; `PAYMENTS_APPLICATION_FEE_PERCENT` **não** se aplica.
- **Token de longa duração** colado pelo Mestre (sem renovação automática). Fica cifrado (AES-256-GCM com AAD do grupo), nunca volta em resposta, log ou auditoria.
- **Webhook como gatilho** quando o grupo não tem assinatura **ou ela não confere**: o corpo nunca é confiado; o pagamento é sempre buscado no Mercado Pago com o token do grupo e conferido (referência do grupo, recebedor, valor, status aprovado). Abuso fica limitado por IP, por grupo (120/min para Pix já conhecido do grupo, 10/min para id desconhecido) e por pagamento (1 consulta a cada 5 s) — **por processo**. Gatilho que não resolve a nada não grava linha no banco. A resposta do webhook é sempre `{ "received": true }` (não revela se o grupo/pagamento existe); 429 = acima do limite; 503 = Mercado Pago fora ou conta do grupo inutilizável (o Mercado Pago reenvia).
- O segredo **global** `MERCADOPAGO_WEBHOOK_SECRET` (se existir no ambiente, herdado da primeira versão) **nunca** vale para grupo do modo manual — só para contas OAuth.

### 25.4 Homologação do modo manual (passo a passo; conferir no painel do Mercado Pago)

1. Ambiente de homologação com `PAYMENTS_ALLOW_TEST_ACCOUNTS=true` (nunca em produção real) e `PAINEL_URL` **https** público (o Mercado Pago só entrega webhook em https).
2. No painel do Mercado Pago, crie uma aplicação de testes e **contas de teste** (vendedor e comprador) — conferir no painel do Mercado Pago.
3. No GingApp (Mestre), cole o **Access Token de TESTE** do vendedor + a sua senha. Confira: status "Conectado", modo "Teste", final do token correto, aviso no sino de todos os Mestres.
4. Gere o Pix de uma mensalidade e pague com o comprador de teste. Confira: baixa automática (webhook), recibo, avisos; na tabela `PaymentWebhookEvent` a linha do webhook com `signatureVerified`/`signatureProblem`.
5. **Conferir no sandbox (pendências da §10.56):** (a) se o Mercado Pago **assina** a notificação da `notification_url` e com qual segredo (anote se `signatureProblem` vier `MISSING`/`MISMATCH` mesmo com o segredo certo — nesse caso remova o segredo do grupo); (b) o `live_mode` dos pagamentos de teste; (c) o HTTP que o Mercado Pago devolve para pagamento de **outra** conta (404 ou 403) e para token revogado em `/users/me` (401 esperado; 403 é tratado como falha transitória, sem ERROR).
6. Teste negativo: troque o segredo do webhook por um errado e pague outro Pix: a baixa **ainda** acontece e o Mestre recebe **um** aviso "assinatura não confere".
7. Só depois, em produção, repita com o **Access Token de PRODUÇÃO** e um Pix de valor baixo.

### 25.5 OAuth (opcional/avançado, dormente sem variáveis)

O fluxo OAuth do vendedor (antigo caminho principal) continua no código e só liga com `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET` e `MERCADOPAGO_REDIRECT_URI` (aplicação **do GingApp** no Mercado Pago; `REDIRECT_URI` = `https://painel.gingapp.com.br/api/payments/mercadopago/callback`). Sem as três, `GET /api/payments/mercadopago/status` devolve `oauthAvailable: false` e `POST /connect` responde 409 `OAUTH_UNAVAILABLE`. Só no OAuth valem `PAYMENTS_APPLICATION_FEE_PERCENT` (taxa da plataforma, padrão 0) e a renovação automática do token. `MERCADOPAGO_WEBHOOK_SECRET` (assinatura global) é só compatibilidade e vale **apenas para contas OAuth** (conta OAuth não aceita segredo próprio: 409 `WEBHOOK_SECRET_NOT_SUPPORTED`). Se o OAuth for desligado (variáveis removidas) e o acesso de uma conta OAuth vencer, a conta vira ERROR com o aviso "reconecte colando as credenciais".

**Variáveis do OAuth** (só se for ligá-lo): `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET`, `MERCADOPAGO_REDIRECT_URI`; opcionais `MERCADOPAGO_WEBHOOK_SECRET` (assinatura global) e `PAYMENTS_APPLICATION_FEE_PERCENT`. `PAYMENTS_TOKEN_KEY` continua só **recomendada** (o boot não exige mais). `PAINEL_URL` é para onde o Mestre volta depois de conectar (`/financeiro?mp=ok|erro|pix-aberto`). Sem as três variáveis o OAuth fica dormente (`oauthAvailable: false`), mas os pagamentos continuam **disponíveis** (`available: true`) pelo modo manual.

**Passo a passo do OAuth (opcional/avançado; uma vez, conta do GingApp no Mercado Pago):**

1. Em https://www.mercadopago.com.br/developers/panel/app, **Criar aplicação** (produto: pagamentos online / "Checkout Transparente" ou "Marketplace"; integração via **OAuth**). Na aplicação, habilite o fluxo **OAuth** e cadastre a **URL de redirecionamento**: `https://painel.gingapp.com.br/api/payments/mercadopago/callback` — **exatamente** o valor de `MERCADOPAGO_REDIRECT_URI` (não há domínio `api.`: o nginx do painel repassa `/api` ao backend).
2. Em **Credenciais de produção**, copie **Client ID** e **Client Secret** para `MERCADOPAGO_CLIENT_ID` / `MERCADOPAGO_CLIENT_SECRET`.
3. Em **Webhooks › Configurar notificações**: URL de produção `https://painel.gingapp.com.br/api/webhooks/mercadopago`, evento **Pagamentos**; salve e copie a **assinatura secreta** para `MERCADOPAGO_WEBHOOK_SECRET`. (Cada Pix também é criado com `notification_url` = `<PAINEL_URL>/api/webhooks/mercadopago?org=<id>`.) Sem segredo nenhum (nem do grupo, nem global), o webhook vale só como gatilho: o pagamento é conferido no Mercado Pago antes de qualquer baixa (desde a §10.55 não responde mais 503).
4. Redeploy do backend (aplica a migration `20261020000000_payments_pix_mercadopago`, que só cria tabelas/colunas).
5. No painel, o **Mestre** de cada grupo vai em **Financeiro › Conectar Mercado Pago**, autoriza com a conta do grupo e volta com `mp=ok`. A conta precisa ter uma **chave Pix** cadastrada no Mercado Pago.

**Testar com contas de teste (antes de produção):** em **Contas de teste** da aplicação crie um **vendedor** e um **comprador** de teste. Use as **credenciais de teste** da aplicação (ou uma aplicação separada de testes) num ambiente de homologação, conecte o grupo logado no navegador com o **vendedor de teste**, gere o Pix de uma mensalidade e pague com o **comprador de teste** (o Pix de teste pode ser aprovado pelo simulador do Mercado Pago). Confira: o lançamento vira **Pago (Pix automático)**, sai o recibo, o aluno e o Mestre recebem o aviso. Itens a conferir no sandbox: lista em `PLANO_PROJETO.md` §10.52.

**Operação:** desconectar (`DELETE /api/payments/mercadopago/disconnect`) cancela os Pix em aberto no Mercado Pago (best-effort) e apaga token, assinatura e o final do token. Se o Mercado Pago recusar o token em uso (modo manual) ou a renovação falhar (OAuth), a conta fica em **ERROR** e o Mestre recebe um aviso para colar as credenciais de novo / reconectar. Pix recebido com valor divergente, em lançamento já pago/cancelado, ou estornado/contestado no Mercado Pago **não** mexe sozinho no lançamento: gera alerta ao Mestre (sino) e auditoria `PAYMENT_PIX_ALERT`.

## 26. Formulários de inscrição públicos (substituem o Google Forms)

O Mestre monta o formulário no painel (ligado a um evento ou avulso) e publica o link `https://app.gingapp.com.br/i/<slug>`; qualquer pessoa se inscreve **sem login** e anexa o comprovante do Pix (Pix **manual** nesta versão: chave do grupo + comprovante conferido pelo Mestre). Plano e decisões: `docs/PLANO_FORMULARIOS_INSCRICAO.md`; detalhes técnicos: `PLANO_PROJETO.md` (subseção "Formulários de inscrição (F1): backend").

**Anexos privados (obrigatório no deploy).** Comprovantes/documentos ficam em `PRIVATE_UPLOADS_DIR` = `/app/private-uploads`, no volume **próprio** `gingapp_private_uploads` (já declarado no `docker-compose.easypanel.yml`; sobrevive a redeploy). Esse diretório **nunca** é servido por `/api/uploads/*` nem por rota pública: o arquivo só sai por `GET /api/event-forms/:id/submissions/:sid/files/:fileId` (autenticado, mesmo grupo, **só o MESTRE**, auditado, `Content-Security-Policy: sandbox` em imagem e PDF). O backend **não sobe** se `PRIVATE_UPLOADS_DIR` estiver dentro de `UPLOADS_DIR`. Tipos aceitos pelos magic bytes: JPG, PNG, WEBP e PDF (SVG/HTML/outros = 415); **imagens são regravadas sem EXIF/GPS** (sharp; imagem que não decodifica = 415; PDF intocado; lado maior até 2400 px). Limite `FORMS_FILE_MAX_MB` (padrão 5; **no máximo 9**, valores maiores viram 9, para ficar abaixo do `client_max_body_size 10m` do nginx do app). Tetos de anexos **pendentes** (enviados e ainda sem inscrição, contando também os expirados que a limpeza ainda não apagou): por formulário `FORMS_PENDING_FILES_MAX` (padrão 200), por IP + formulário `FORMS_PENDING_FILES_PER_IP` (padrão 10; IPv6 agrupado por /64) e bytes por grupo `FORMS_PENDING_BYTES_MAX_MB` (padrão 500). Acima = 429. **Backup:** o serviço `backup` copia só `gingapp_uploads` (imagens públicas); os comprovantes **não** entram no backup automático (dado pessoal; decisão pendente — ver PLANO_PROJETO.md). Para copiar manualmente: `docker run --rm -v gingapp_gingapp_private_uploads:/d:ro -v $PWD:/o alpine tar czf /o/private-uploads.tgz -C /d .` (o nome real do volume aparece em `docker volume ls`).

**Retenção (LGPD).** Job diário 04:45 (America/Sao_Paulo) controlado por `FORMS_RETENTION_PURGE`:
- `dry-run` (**padrão no código**, proteção contra perda de dados): só registra no log quantas inscrições/anexos seriam apagados. **O texto padrão do termo promete apagar/anonimizar depois de N meses**: em produção, confira um dry-run no log e mude para `true`. Enquanto não for `true`, o backend avisa no boot (`WARN FORMS_RETENTION_PURGE=dry-run: N inscrição(ões)...`) e o painel mostra o aviso no resumo do formulário (`GET /api/event-forms/:id/summary` -> `retention: {mode, months}`);
- `true`: passados `retentionMonths` (por formulário, padrão 12) da data de encerramento (a mais tardia entre prazo, encerramento manual, arquivamento e data do evento), **anonimiza** as inscrições (respostas, nome, contato, CPF, IP-hash e notas; protocolo, situação e contadores ficam; o nome copiado para o participante do evento vira "Participante anonimizado") e apaga os anexos do disco. Formulário **sem data de encerramento** (aberto, sem prazo e sem evento): conta **por inscrição** (data do envio + N meses). Uma linha `REGISTRATION_FORM_PURGE` na auditoria por formulário;
- `false`: desliga os três jobs.
A limpeza de anexos **pendentes expirados** (upload anônimo de mais de 2 h que nunca virou inscrição) roda **a cada 15 min** em `dry-run` e em `true` (não é dado de inscrito). A varredura semanal (domingo 05:15) lista arquivos do diretório privado sem registro no banco há mais de 7 dias (apaga só com `true`) e registros sem arquivo (só log). Pedido de exclusão do titular **com conta** (LGPD, anonimização pelo super admin) também anonimiza as inscrições com o mesmo e-mail/CPF; titular **sem conta**: o Mestre usa "Anonimizar inscrição" no painel (`POST /api/event-forms/:id/submissions/:sid/anonymize`, só MESTRE, auditado `REGISTRATION_SUBMISSION_ANONYMIZE`).

**Termo de consentimento.** Cada versão do texto efetivo (termo do formulário ou o padrão com os meses de retenção + os textos dos campos de aceite) fica guardada com SHA-256 (`RegistrationConsentVersion`) e a inscrição aponta para a versão aceita. Termo mudou com a página aberta = 409 `CONSENT_OUTDATED` (o app recarrega o termo).

**Permissões no painel.** Listar e ver inscrições: quem gerencia eventos (`events.edit`; a listagem é auditada `REGISTRATION_SUBMISSION_LIST`). **Só o MESTRE:** exportar CSV, abrir comprovante/anexo, confirmar pagamento, anonimizar. Os demais veem o detalhe sem anexos (`filesRestricted: true`). CPF que bate com aluno ativo do grupo vira só **sugestão** (`suggestedStudent`); o vínculo com a ficha é feito pelo Mestre ao aprovar/confirmar (`linkStudentId`). Confirmar respeita as vagas do **evento** ligado (`Event.capacity`; lotado = 409 `FORM_FULL`).

**Chave Pix.** A chave fica visível a qualquer pessoa enquanto o formulário está aberto: oriente o Mestre a usar uma **chave aleatória** (não CPF/telefone pessoal).

**Limites por IP (por minuto, padrões):** leitura do formulário 60, preview 120, anexo 10, envio 10, consulta por protocolo 5 (`FORMS_*_THROTTLE_LIMIT`, ver `backend/.env.example`); IPv6 contado por /64. Inscrições por IP + formulário: `FORMS_SUBMISSIONS_PER_IP_HOUR` (padrão 5) e `FORMS_SUBMISSIONS_PER_IP_DAY` (padrão 20) — **academia/escola que inscreve muitos alunos da mesma rede pode precisar subir esses valores**. Lista de espera com teto `FORMS_WAITLIST_MAX` (padrão 200, ou as vagas se menor; cheia = 410 `FULL`). Respostas acima de 64 KB = 400. E-mail ao inscrito (só protocolo + título + situação, nunca texto digitado): no máximo `FORMS_MAIL_PER_RECIPIENT_DAILY` (padrão 3) por endereço em 24 h e `FORMS_MAIL_FORM_HOURLY_MAX` (padrão 100) por formulário/hora, quando quem dispara é o envio anônimo (ações do Mestre sempre avisam). Antispam: honeypot + tempo mínimo de preenchimento (2 s) medido pelo **relógio do servidor** (`startedToken` assinado devolvido pelo GET) + duplicidade por CPF/e-mail no mesmo formulário (e-mail normalizado: sem `+tag`; Gmail sem pontos). `FORMS_PUBLIC_LEGACY` (padrão `true`, transição) ainda aceita o app antigo em cache (`startedAt` do navegador, envio sem versão do termo): **mude para `false` depois que o app novo estiver no ar**. A resposta 409 `ALREADY_REGISTERED` revela que aquele CPF/e-mail já se inscreveu no formulário (risco aceito pela UX, limitado pelos tetos acima). Sem CAPTCHA nesta versão.

**Pré-visualização no WhatsApp/Instagram (nginx do app).** O `app.gingapp.com.br/nginx.conf` reconhece os robôs de preview pelo user-agent (WhatsApp, facebookexternalhit, Facebot, Twitterbot, TelegramBot, Slackbot, LinkedInBot, Discordbot, Pinterestbot, SkypeUriPreview, Google-InspectionTool, bingbot, Applebot) em `/i/<slug>` e os manda para `GET /api/public/forms/<slug>/share` (HTML com Open Graph: título, descrição, banner/logo do grupo, URL). Pessoas recebem a SPA normal. Testar depois do deploy:

```bash
# robô (deve devolver HTML com <meta property="og:title" ...>)
curl -s -A "WhatsApp/2.23.20.0 A" https://app.gingapp.com.br/i/<slug> | grep -i 'og:'
# pessoa (deve devolver o index.html da SPA)
curl -s -A "Mozilla/5.0" https://app.gingapp.com.br/i/<slug> | head -c 300
```
Depois, cole o link numa conversa do WhatsApp para ver o cartão (o WhatsApp guarda o preview em cache; para testar de novo, use outro formulário ou acrescente `?v=2` ao link).

## 27. Feed do grupo (fotos privadas, moderação)

Linha do tempo **só do grupo** (app: `/feed`; moderação no painel: `/feed-moderacao`). Contrato: `docs/CONTRATO_FEED_ANIVERSARIOS_COMUNICACAO.md` seção 4; detalhes técnicos: `PLANO_PROJETO.md` (subseção "Feed do grupo (backend)").

**Fotos privadas (obrigatório no deploy).** As fotos do feed (podem ser de **menores**) ficam em `FEED_MEDIA_DIR` = `/app/private-uploads/feed` (padrão no compose), **dentro do volume persistente `gingapp_private_uploads`** (o mesmo dos anexos dos formulários; sobrevive a redeploy). Sem volume persistente as fotos somem a cada deploy. Esse diretório **nunca** é servido por `/api/uploads/*`: a foto só sai por `GET /api/feed/media/:id?e=&s=` com **URL assinada** (HMAC derivado do `JWT_SECRET`, presa ao grupo, à foto e à variante, validade `FEED_MEDIA_URL_TTL_HOURS`, padrão 6 h; foto ainda **não aprovada** só com URL de revisão de 30 min). Trocar o `JWT_SECRET` invalida as URLs já entregues (o app só recarrega o feed). O backend **não sobe** se `FEED_MEDIA_DIR` estiver dentro de `UPLOADS_DIR` ou for igual a `PRIVATE_UPLOADS_DIR`. Envio: só JPEG/PNG/WEBP pelos magic bytes, até 5 MB, **regravada pelo sharp** (sem EXIF/GPS, lado maior 1600 px + miniatura 480 px, imagens acima de ~25 MP recusadas). **Sem o binário do sharp a plataforma recusa fotos do feed (503)** em vez de gravar com EXIF.

**Variáveis (todas opcionais):** `FEED_MEDIA_DIR`, `FEED_MEDIA_URL_TTL_HOURS` (6), `FEED_POSTS_PER_DAY` (10 por usuário/dia civil SP), `FEED_COMMENTS_PER_DAY` (60), `FEED_MEDIA_CLEANUP` (true; `false` desliga a limpeza a cada 15 min das fotos pendentes vencidas em 24 h e de posts removidos, e a varredura diária 05:30 disco x banco). Tetos avançados no `backend/.env.example`.

**Stories (migration `20261101000000_feed_stories`).** Foto + legenda curta (≤ 140) que **expira**: `FEED_STORY_TTL_HOURS` (padrão 24; valor numérico limitado a 1..48) e `FEED_STORIES_PER_DAY` (padrão 5 por usuário/dia civil SP; não conta nos posts). Mesmo feed, mesma moderação, mesma mídia privada e mesmas regras de menor (sempre aprovação) e de modo de postagem; só aparecem com o feed ligado. O story some da lista e a foto passa a dar 404 **no instante do vencimento**; a limpeza (a mesma `FEED_MEDIA_CLEANUP`, a cada 15 min) marca `REMOVED` e apaga a foto (banco + disco) **1 h depois** de vencer. Aplique `prisma migrate deploy` antes de subir a versão; os posts existentes não mudam.

**Backup (pendente, decisão do dono).** O serviço `backup` copia só `gingapp_uploads` (imagens públicas): as **fotos do feed não entram no backup automático**, assim como os comprovantes dos formulários. Perder o volume `gingapp_private_uploads` = perder as fotos do feed (os posts continuam, sem foto). Para copiar manualmente: `docker run --rm -v gingapp_private_uploads:/data -v "$PWD":/out alpine tar czf /out/gingapp-private-uploads-$(date +%F).tgz -C /data .` (guarde o arquivo cifrado: contém fotos de menores).

**O feed nasce DESLIGADO em todos os grupos (migration `20261031000000_feed_default_off`).** A migration também **desliga o feed dos grupos que já existem** (`UPDATE ... SET feedEnabled = false`): ninguém posta nem vê o feed, e o atalho/aba "Grupo" some do app, até o **Mestre ligar** em *Configurações do feed* no painel (`/feed-moderacao`) ou por `PUT /api/feed/settings`. Antes de ligar: confira o **modo de postagem** (padrão: alunos com aprovação; menores sempre com aprovação) e **avise os responsáveis sobre fotos de menores**. Quem chegar por link em `/feed` com o feed desligado vê "O feed deste grupo está desligado". Rode `prisma migrate deploy` antes de subir a versão nova.

**Moderação.** Modo padrão `MODERATED` (post de aluno/responsável/monitor espera aprovação; equipe publica direto); **menor de 18 anos sempre passa por aprovação**; 3 denúncias distintas ocultam o post até a decisão (um post **fixado** ocultado por denúncias volta ainda fixado se as denúncias forem arquivadas). O Mestre configura em `PUT /api/feed/settings` (ligado, modo, comentários, palavras bloqueadas).

**Hierarquia da moderação.** Professor/Instrutor (dentro do escopo de unidade) **não desfaz o que o Mestre ocultou ou recusou** (restaurar volta 403 `MODERATION_NOT_ALLOWED`; o arquivamento de denúncias do professor não republica o post) e **não apaga de vez** (remoção é irreversível) post cujo autor é Mestre nem post que um Mestre ocultou. Arquivar (`DISMISS`) denúncias de um **comentário** só o republica se ele foi ocultado **pelas denúncias** e ainda tem denúncia aberta. As colunas `FeedPost.hiddenById`/`FeedComment.hiddenById` guardam quem ocultou (nulo = ocultação automática).

**Denunciante protegido.** A trilha de auditoria (`GET /api/audit-logs/me-group`, vista pelo Mestre) grava `FEED_POST_REPORT` **sem usuário e sem IP** de quem denunciou.

## 28. Aniversariantes e Comunicar (comunicação com todo o grupo)

Contrato: `docs/CONTRATO_FEED_ANIVERSARIOS_COMUNICACAO.md` seções 2 e 3; detalhes técnicos no `PLANO_PROJETO.md` (subseções "Aniversariantes (backend)" e "Comunicar (backend)"). Painel: `/aniversariantes` e `/comunicar`; app: faixa de aniversariantes e comunicados fixados na Home e no `/feed`.

**Sem infraestrutura nova.** As duas funções usam as tabelas já migradas (`prisma migrate deploy`, migration `20261030000000_feed_birthdays_communications`), as notificações (sino e push) que já existem e o agendador de jobs. Nenhuma credencial, volume ou serviço externo.

**Variáveis (todas opcionais):**
- `BIRTHDAY_CRON` (true): `false` desliga o **resumo diário às 07:30 (America/Sao_Paulo)** aos gestores e a **varredura de hora em hora dos parabéns automáticos** (que só enviam para grupos que ligaram a opção na tela do painel).
- `COMM_SCHEDULER` (true): `false` desliga o envio dos **comunicados agendados** (o agendador roda a cada minuto e é idempotente, inclusive com mais de uma réplica).
- `COMM_DAILY_LIMIT_ORG` (30) e `COMM_DAILY_LIMIT_AUTHOR` (15): cotas de comunicados por **dia civil de São Paulo**, por grupo e por autor (cancelados não contam). Acima do limite o envio responde 429 `COMM_QUOTA_EXCEEDED`.
- Os jobs só rodam se algum cron do grupo de jobs estiver ligado (`BIRTHDAY_CRON`, `COMM_SCHEDULER`, `OVERDUE_CRON`, `FEED_MEDIA_CLEANUP` etc.): desligando **todos** o agendador nem é carregado.

**Privacidade (LGPD).** O aniversário é dado pessoal: para alunos o app mostra só **dia e mês** de **adultos** que não desligaram "Mostrar meu aniversário ao grupo"; a **idade é só da equipe**; **menores só aparecem para a equipe** (quem faz 18 anos amanhã ainda é tratado como menor). O alcance "Aniversariantes do mês" do Comunicar nunca notifica menores.

**Parabéns automáticos.** Desligados por padrão; o Mestre liga em `/aniversariantes` (Configurações), escolhe o horário (padrão 8 h) e a mensagem (`{nome}` e `{grupo}`). Se a opção for ligada **depois** do horário, o parabéns do dia ainda é enviado naquele dia.

**Comunicados fixados e confirmação.** Um comunicado com "Fixar no feed" aparece no topo do feed e da Home de quem está no alcance, com botões "Li e entendi" ou "Vou / Não vou". O mural antigo (`/announcements`) continua funcionando e passa a listar só os **enviados** (os agendados não aparecem até o envio).

## 29. Chat do grupo (canal geral, retenção de 90 dias)

Um único canal por grupo (texto, emoji, figurinhas e reações; sem foto/arquivo). **Vem LIGADO em todos os grupos, inclusive para menores**; o Mestre desliga em `PUT /chat/settings` (painel: Chat do grupo > Configurações). Contrato: `docs/CONTRATO_CHAT.md`.

**Variáveis (todas opcionais):**
- `CHAT_PURGE` (**on**): retenção diária às **03:40 (America/Sao_Paulo)** — apaga as mensagens com mais de `CHAT_RETENTION_DAYS` (**90**) e as reações em cascata; `dry-run` só conta no log; `false` desliga (o backend avisa no boot: as mensagens, de menores inclusive, deixam de expirar).
- `CHAT_REPORT_RETENTION_DAYS` (365): as denúncias (com o texto no momento da denúncia) são guardadas à parte por mais tempo que as mensagens.
- `CHAT_READ_THROTTLE_LIMIT` (40/min por usuário, `GET /chat/messages`) e `CHAT_UNREAD_THROTTLE_LIMIT` (20/min por usuário, `GET /chat/unread`): o app consulta por *polling* (4 s com o chat aberto, 45 s só o contador) e uma turma inteira costuma estar atrás do **mesmo IP**; por isso estas duas rotas têm o teto por usuário e só um teto por **IP folgado**, `CHAT_POLL_IP_THROTTLE_LIMIT` (6000/min = 10x o global de 600: a turma atrás do mesmo NAT cabe e um *flood* sem token ainda leva 429). `CHAT_WRITE_THROTTLE_LIMIT` (40/min por usuário) e `CHAT_WRITE_IP_THROTTLE_LIMIT` (400/min por IP) valem nas escritas. Lidos a cada pedido.
- `CHAT_STICKER_MAX_KB` (150): peso final máximo da figurinha do grupo (o Mestre envia; reprocessada para WebP de no máximo 512 px, sem EXIF; até 40 ativas por grupo). As imagens ficam em `UPLOADS_DIR` (`/api/uploads`).

**Privacidade (LGPD).** O chat só mostra apelido (ou primeiro nome), foto e papel da equipe; alunos não enviam telefone, e-mail nem link. Ao **anonimizar** um titular as mensagens dele são apagadas; a exportação da conta (`/auth/me/export`) inclui as mensagens dele (`chatMessages`). Sem push por mensagem.

## 30. Certificados: editar, regenerar e excluir rascunhos em lote

Rotas `POST /api/certificates/bulk-update`, `/regenerate` e `/bulk-delete` (só **rascunhos**; liberados são ignorados). Contrato: `docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md`. **Nenhuma migration nem variável obrigatória** (sem schema novo).

**Variáveis (opcionais, lidas a cada pedido):**
- `CERT_BULK_EDIT_THROTTLE_LIMIT` (**20**/min por usuário) e `CERT_BULK_EDIT_IP_THROTTLE_LIMIT` (**200**/min por IP, usado antes do login): valem para cada uma das três rotas (contados por rota). Acima do limite = `429`.
- O arquivo assinado de um rascunho excluído sai do disco (`CERTIFICATE_SIGNED_DIR`) depois da exclusão; se o disco falhar, o backend só registra um aviso no log (a exclusão não é desfeita).
