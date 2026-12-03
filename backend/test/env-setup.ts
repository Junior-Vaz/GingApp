// Roda antes de cada arquivo de teste (jest "setupFiles"), no mesmo processo dos testes —
// diferente de global-setup.ts (processo separado, só migration+seed). Sobe o limite do
// throttle de login (padrão 5/min em produção) para a suíte inteira não esbarrar nele: vários
// specs fazem login de verdade em sequência.
process.env.LOGIN_THROTTLE_LIMIT = '100';
// Idem para POST /organizations (padrão de produção: 10/min): organizations-create.e2e-spec.ts cria
// dezenas de grupos em sequência. O spec testa o rate limit por conta própria (limite rebaixado).
process.env.ORG_CREATE_THROTTLE_LIMIT = '100';
// Idem para POST /auth/change-password (padrão de produção: 5/min por IP e por usuário) e para o reset de
// senha de MESTRE (10/min): auth-password.e2e-spec.ts troca/reseta dezenas de senhas em sequência e prova o
// rate limit por conta própria (limite rebaixado).
process.env.CHANGE_PASSWORD_THROTTLE_LIMIT = '100';
process.env.MESTRE_RESET_THROTTLE_LIMIT = '100';
// "Esqueci a senha" (E05): limites por IP e por e-mail altos; password-reset.e2e-spec.ts prova o rate limit
// por conta própria (FORGOT_EMAIL_THROTTLE_LIMIT é lido a cada pedido). URLs dos frontends para os links dos e-mails.
process.env.FORGOT_THROTTLE_LIMIT = '1000';
process.env.RESET_THROTTLE_LIMIT = '1000';
process.env.FORGOT_EMAIL_THROTTLE_LIMIT = '1000';
process.env.APP_URL = 'https://app.e2e.test';
process.env.PAINEL_URL = 'https://painel.e2e.test';
process.env.ADMIN_URL = 'https://admin.e2e.test';
// Nunca SMTP real nos testes (o e-mail só liga quando o spec injeta o transporte em memória).
process.env.SMTP_HOST = '';
// Sem o job diario de mensalidade vencida (@nestjs/schedule) nos testes: nenhum timer/cron e registrado
// (AppModule so inclui ScheduleModule/JobsModule quando OVERDUE_CRON != 'false'). O job e testado a parte
// em test/overdue-cron.spec.ts (registro do cron e execucao direta, sem esperar o relogio).
process.env.OVERDUE_CRON = 'false';

// Nunca Web Push real nos testes (o push so liga quando o spec injeta o remetente em memoria; VAPID_* vazias).
process.env.VAPID_PUBLIC_KEY = "";
process.env.VAPID_PRIVATE_KEY = "";
process.env.VAPID_SUBJECT = "";
// Idem FCM: nunca o Firebase real nos testes (so liga quando o spec injeta o remetente em memoria). O aviso de teste
// (POST /push/test, 3/min) sobe aqui; push.e2e-spec.ts prova o rate limit com um limite proprio.
for (const name of [
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'FIREBASE_WEB_API_KEY',
  'FIREBASE_WEB_AUTH_DOMAIN',
  'FIREBASE_WEB_STORAGE_BUCKET',
  'FIREBASE_WEB_MESSAGING_SENDER_ID',
  'FIREBASE_WEB_APP_ID',
  'FIREBASE_WEB_VAPID_KEY',
]) {
  process.env[name] = '';
}
process.env.PUSH_TEST_THROTTLE_LIMIT = '1000';
// Retencao da auditoria (semanal), limpeza de imagens orfas (semanal), log de requisicao e 2FA: nada disso roda nos
// testes por padrao (os specs proprios chamam os servicos direto / ligam a env que precisam).
process.env.AUDIT_RETENTION_CRON = 'false';
process.env.UPLOADS_GC = 'false';
process.env.REQUEST_LOG = 'false';
process.env.TWO_FACTOR_THROTTLE_LIMIT = '1000';
// Ginga Rank: sem o recalculo noturno (02:30) nem o fechamento mensal de temporada nos testes (RankingCronService e' chamado direto
// pelos specs; o motor RankingService tambem).
process.env.RANKING_CRON = 'false';
// Aulas continuas (geracao rolante diaria 01:30): sem o job nos testes (LessonsCronService/ClassLessonsRollingService sao chamados
// direto pelos specs; so o job agendado fica desligado — criar/editar turma continua gerando aulas, fire-and-forget).
process.env.LESSONS_CRON = 'false';
// Transferencias (expiracao diaria 04:15): sem o job nos testes (TransferCronService/TransfersService.runMaintenance sao chamados direto).
process.env.TRANSFER_CRON = 'false';
// Link publico de aprovacao de transferencia (leitura 30/min, decisao 5/min por IP em producao): sobe nos e2e; o spec prova o rate limit
// por conta propria.
process.env.TRANSFER_APPROVAL_READ_THROTTLE_LIMIT = '1000';
process.env.TRANSFER_APPROVAL_WRITE_THROTTLE_LIMIT = '1000';
// Pagamentos (Pix na conta Mercado Pago do grupo): SEMPRE o provedor simulado (sem rede), sem a reconciliacao agendada
// (PixService.reconcilePending e chamado direto) e com um segredo de webhook de teste (nunca credenciais reais).
process.env.PAYMENTS_PROVIDER = 'stub';
process.env.PAYMENTS_RECONCILE_CRON = 'false';
process.env.MERCADOPAGO_CLIENT_ID = '';
process.env.MERCADOPAGO_CLIENT_SECRET = '';
process.env.MERCADOPAGO_REDIRECT_URI = '';
process.env.MERCADOPAGO_WEBHOOK_SECRET = 'e2e-webhook-secret';
process.env.PAYMENTS_APPLICATION_FEE_PERCENT = '';
process.env.PAYMENTS_FALLBACK_PAYER_EMAIL = '';
process.env.PIX_THROTTLE_LIMIT = '1000';
process.env.PIX_READ_THROTTLE_LIMIT = '1000';
// Formularios de inscricao publicos: sem o job de retencao (o spec chama FormsRetentionCronService direto) e limites
// por IP altos (registration-forms.e2e-spec.ts prova o 429 rebaixando um deles; os limites sao lidos a cada pedido).
process.env.FORMS_RETENTION_PURGE = 'false';
// Comunicar: sem o agendador por minuto nos testes (CommunicationsSchedulerService.run/CommunicationsService.sendDueScheduled sao
// chamados direto, com `now` injetado); e cotas altas por padrao (communications.e2e-spec.ts rebaixa as cotas por conta propria).
process.env.COMM_SCHEDULER = 'false';
process.env.COMM_DAILY_LIMIT_ORG = '1000';
process.env.COMM_DAILY_LIMIT_AUTHOR = '1000';
// Aniversariantes: sem os jobs (resumo 07:30 + varredura horaria) nos testes; birthdays.e2e-spec.ts chama
// BirthdayAutomationService/BirthdaysCronService direto, com `now` injetado (o flag so desliga o agendador, nao o servico).
process.env.BIRTHDAY_CRON = 'false';
process.env.FORMS_READ_THROTTLE_LIMIT = '1000';
process.env.FORMS_SHARE_THROTTLE_LIMIT = '1000';
process.env.FORMS_UPLOAD_THROTTLE_LIMIT = '1000';
process.env.FORMS_SUBMIT_THROTTLE_LIMIT = '1000';
process.env.FORMS_LOOKUP_THROTTLE_LIMIT = '1000';
// Tetos por IP do envio (5/h e 20/dia por formulario em producao): todos os e2e saem do mesmo IP (127.0.0.1); o spec
// prova o 429 rebaixando o limite (lido a cada envio).
process.env.FORMS_SUBMISSIONS_PER_IP_HOUR = '1000';
process.env.FORMS_SUBMISSIONS_PER_IP_DAY = '1000';
// Feed do grupo: sem a limpeza agendada das fotos (feed.e2e-spec.ts chama FeedMediaCleanupCronService.run direto) e
// throttles de escrita/envio altos (o spec prova o 429 rebaixando um deles; os limites sao lidos a cada pedido).
process.env.FEED_MEDIA_CLEANUP = 'false';
process.env.FEED_WRITE_THROTTLE_LIMIT = '1000';
process.env.FEED_WRITE_IP_THROTTLE_LIMIT = '5000';
process.env.FEED_UPLOAD_THROTTLE_LIMIT = '1000';
process.env.FEED_UPLOAD_IP_THROTTLE_LIMIT = '5000';
// Check-in por localizacao (10/min por usuario em producao; teto por IP = o global): alto nos e2e; geo-checkin.e2e-spec.ts
// prova o 429 rebaixando o limite por usuario (lido a cada pedido).
process.env.GEO_CHECKIN_THROTTLE_LIMIT = '1000';
process.env.GEO_CHECKIN_IP_THROTTLE_LIMIT = '5000';
// Check-in diario do Ginga Rank (30/min por usuario em producao; teto por IP = o global): alto nos e2e;
// ranking-student.e2e-spec.ts prova o 429 rebaixando o limite por usuario (lido a cada pedido).
process.env.RANKING_DAILY_CHECKIN_THROTTLE_LIMIT = '1000';
process.env.RANKING_DAILY_CHECKIN_IP_THROTTLE_LIMIT = '5000';
// Patrocinadores (docs/CONTRATO_PATROCINADORES.md): impressao 120/min por usuario e clique 60/min por IP em producao; altos nos
// e2e (sponsors.e2e-spec.ts prova os 429 rebaixando os limites, lidos a cada pedido). SPONSORS_ENABLED fica no padrao (ligado).
process.env.SPONSOR_IMPRESSION_THROTTLE_LIMIT = '1000';
process.env.SPONSOR_IMPRESSION_IP_THROTTLE_LIMIT = '5000';
process.env.SPONSOR_CLICK_THROTTLE_LIMIT = '5000';
// Transparencia (docs/CONTRATO_TRANSPARENCIA.md): GET /transparency 60/min por IP em producao; alto nos e2e
// (transparency.e2e-spec.ts prova o 429 rebaixando o limite, lido a cada pedido).
process.env.TRANSPARENCY_THROTTLE_LIMIT = '5000';
// Adesao de grupos (docs/CONTRATO_ADESAO_GRUPOS.md): pedido 5/HORA e status 30/min por IP em producao; altos nos e2e
// (group-applications.e2e-spec.ts prova os 429 rebaixando os limites, lidos a cada pedido). Sem o job de retencao
// agendado (o spec chama GroupApplicationsRetentionCronService.run direto, ligando GROUP_APPLICATIONS_PURGE por conta propria).
process.env.GROUP_APPLICATION_SUBMIT_THROTTLE_LIMIT = '5000';
process.env.GROUP_APPLICATION_STATUS_THROTTLE_LIMIT = '5000';
process.env.GROUP_APPLICATIONS_PURGE = 'false';
// Confirmacao do e-mail (docs/CONTRATO_ADESAO_GRUPOS_EMAIL.md): confirmar 20/min e reenviar 3/HORA por IP em producao; altos
// nos e2e (o spec prova os 429 rebaixando os limites). Aviso a equipe: sem lista fixa (padrao = super admins PLATFORM ativos;
// o spec liga a env quando precisa).
process.env.GROUP_APPLICATION_CONFIRM_THROTTLE_LIMIT = '5000';
process.env.GROUP_APPLICATION_RESEND_THROTTLE_LIMIT = '5000';
process.env.GROUP_APPLICATIONS_NOTIFY_EMAILS = '';
// Campeonatos ao vivo (docs/CONTRATO_CHAVEAMENTO.md 5): telao publico 1200/min e abrir stream 120/min por IP em producao; altos nos e2e
// (tournaments.e2e-spec.ts prova o 429 rebaixando o limite, lido a cada pedido).
process.env.TOURNAMENT_PUBLIC_THROTTLE_LIMIT = '100000';
process.env.TOURNAMENT_PUBLIC_STREAM_THROTTLE_LIMIT = '100000';
// Foto do atleta de fora do chaveamento (docs/CONTRATO_FOTO_UPLOAD_CAMERA.md 1): sem os jobs agendados (GC semanal e expiracao diaria;
// tournament-photos.e2e-spec.ts chama TournamentPhotosCronService direto, ligando as envs por conta propria) e envio de foto sem o
// teto de 20/min por usuario (o spec prova o 429 rebaixando o limite, lido a cada pedido).
process.env.TOURNAMENT_PHOTOS_GC = 'false';
process.env.TOURNAMENT_PHOTOS_PURGE = 'false';
process.env.TOURNAMENT_PHOTO_THROTTLE_LIMIT = '100000';
// Reconciliacao diaria das anonimizacoes do chaveamento: sem o job nos testes (tournament-photos.e2e-spec.ts chama runReconcile direto).
process.env.TOURNAMENT_ANON_RECONCILE = 'false';
// Certificados em lote (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md): ZIP 5/min e envio do assinado 20/min por usuario em producao; altos nos
// e2e (certificates-preparation-adversarial.e2e-spec.ts prova o 429 rebaixando o limite, lido a cada pedido).
process.env.CERT_EXPORT_THROTTLE_LIMIT = '1000';
process.env.CERT_SIGNED_THROTTLE_LIMIT = '1000';
process.env.CERT_EXPORT_IP_THROTTLE_LIMIT = '100000';
process.env.CERT_SIGNED_IP_THROTTLE_LIMIT = '100000';
// Editar/regenerar/excluir rascunhos em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md): 20/min por usuario em producao; altos nos e2e
// (certificates-bulk-edit.e2e-spec.ts prova o 429 rebaixando o limite, lido a cada pedido).
process.env.CERT_BULK_EDIT_THROTTLE_LIMIT = '1000';
process.env.CERT_BULK_EDIT_IP_THROTTLE_LIMIT = '100000';
// Relacao de alunos em PDF (docs/CONTRATO_RELACAO_ALUNOS_PDF.md): 6/min por usuario em producao; altos nos e2e (student-roster.e2e-spec.ts prova o
// 429 rebaixando o limite, lido a cada pedido).
process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '1000';
process.env.STUDENT_ROSTER_IP_THROTTLE_LIMIT = '100000';
// Chat do grupo (docs/CONTRATO_CHAT.md): sem a retencao agendada (03:40) nos testes (chat.e2e-spec.ts chama ChatPurgeCronService.run direto, ligando a env por
// conta propria) e tetos de escrita/leitura altos (o spec prova os 429 rebaixando o limite por usuario, lido a cada pedido).
process.env.CHAT_PURGE = 'false';
process.env.CHAT_WRITE_THROTTLE_LIMIT = '5000';
process.env.CHAT_WRITE_IP_THROTTLE_LIMIT = '100000';
process.env.CHAT_READ_THROTTLE_LIMIT = '5000';
process.env.CHAT_UNREAD_THROTTLE_LIMIT = '5000';
process.env.CHAT_UPLOAD_THROTTLE_LIMIT = '1000';
process.env.CHAT_UPLOAD_IP_THROTTLE_LIMIT = '100000';
