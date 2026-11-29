import { INestApplication } from '@nestjs/common';
import { OrgRole, Prisma, PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { chatEtagQuery } from '../src/interface/http/chat/chat.service';
import { createTestApp } from './utils/test-app';
import { capture, ChatUser, ChatWorld, LEAK } from './utils/chat-fixtures';

/**
 * Chat do grupo (docs/CONTRATO_CHAT.md secoes 2, 3, 4 e 6): configuracao, mensagens (texto/figurinha), regras (palavra bloqueada, contato,
 * slow mode, duplicata, idempotencia), janela ao vivo com ETag/304, reacoes, nao lidas, chat desligado, isolamento entre grupos,
 * privacidade das respostas e throttle por usuario (sem depender do IP). A moderacao, as figurinhas do grupo, a retencao e a LGPD ficam em
 * chat-moderation.e2e-spec.ts. Grupos e usuarios PROPRIOS (@e2e-chat.local); nao toca no seed. Limpa tudo no after() e confere por consulta.
 * `CHAT_CAPTURE_DIR=<pasta>` grava o JSON REAL das respostas (para os fronts); sem a env nada e gravado.
 */
const MSG_KEYS = ['author', 'body', 'clientMsgId', 'createdAt', 'id', 'mine', 'reactions', 'status', 'sticker', 'type'];
const AUTHOR_KEYS = ['name', 'photo', 'roleLabel', 'userId'];
const REACTIONS = ['👍', '❤️', '😂', '🔥', '👏', '😮'];

interface Msg {
  id: number;
  type: string;
  status: string;
  body: string | null;
  sticker: { ref: string; kind: string; key?: string; url?: string | null; label?: string | null } | null;
  author: { userId: number; name: string; photo: string | null; roleLabel: string | null };
  mine: boolean;
  reactions: Array<{ emoji: string; count: number; mine: boolean }>;
  createdAt: string;
  clientMsgId: string | null;
}

describe('Chat do grupo (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let w: ChatWorld;
  const u = {} as Record<string, ChatUser>;
  const oldEnv: Record<string, string | undefined> = {};
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  let seq = 0;
  /** Texto unico SEM digitos (8+ digitos seguidos contam como telefone para o papel ALUNO). */
  const uniq = (prefix = 'mensagem') => `${prefix} ${(++seq + 1000).toString(26).replace(/[0-9]/g, (d) => 'qrstuvwxyz'[Number(d)])}`;

  const withEnv = async <T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> => {
    const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    try {
      return await fn();
    } finally {
      for (const [k, v] of Object.entries(old)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };

  const say = (who: ChatUser, body: string, extra: Record<string, unknown> = {}) => w.post(who.token, '/api/chat/messages', { type: 'TEXT', body, ...extra });
  const sticker = (who: ChatUser, ref: string) => w.post(who.token, '/api/chat/messages', { type: 'STICKER', sticker: ref });
  const posted = async (who: ChatUser, body = uniq()): Promise<Msg> => (await say(who, body).expect(201)).body as Msg;
  const live = (who: ChatUser, query = '', etag?: string) => {
    const req = w.get(who.token, `/api/chat/messages${query}`);
    return etag ? req.set('If-None-Match', etag) : req;
  };
  const settingsOf = async (who: ChatUser) => (await w.get(who.token, '/api/chat/settings').expect(200)).body;
  /** Nenhuma resposta do chat pode trazer sobrenome, e-mail, telefone, nascimento ou documento de ninguem. */
  const noLeak = (res: { text?: string }, what = ''): void => {
    const text = res.text ?? '';
    for (const marker of [LEAK.phone, LEAK.personPhone, LEAK.personEmail, LEAK.birth, LEAK.document, 'Sobrenome', '@e2e-chat', 'passwordHash', 'Souza', 'Santos Oliveira']) {
      assert.ok(!text.includes(marker), `${what} vazou "${marker}": ${text.slice(0, 300)}`);
    }
  };
  const shiftCreatedAt = (ids: number[], ms: number) =>
    prisma.chatMessage.updateMany({ where: { id: { in: ids } }, data: { createdAt: new Date(Date.now() - ms) } });
  const dbMax = async (org: number) => (await prisma.chatMessage.aggregate({ where: { organizationId: org }, _max: { id: true, updatedAt: true } }))._max;

  before(async () => {
    for (const k of ['CHAT_READ_THROTTLE_LIMIT', 'CHAT_UNREAD_THROTTLE_LIMIT', 'CHAT_WRITE_THROTTLE_LIMIT']) oldEnv[k] = process.env[k];
    app = await createTestApp();
    w = new ChatWorld(app, prisma, 'core');
    await w.init();
    await prisma.organization.update({ where: { id: w.orgB }, data: { chatSlowModeSeconds: 0 } });
    u.mestre = await w.user(w.orgA, OrgRole.MESTRE, 'mestre');
    u.prof1 = await w.user(w.orgA, OrgRole.PROFESSOR, 'prof1');
    u.instrutor = await w.user(w.orgA, OrgRole.INSTRUTOR, 'instrutor');
    u.monitor = await w.user(w.orgA, OrgRole.MONITOR, 'monitor');
    u.ana = await w.user(w.orgA, OrgRole.ALUNO, 'ana', { nickname: 'Aninha', photo: '/api/uploads/00000000-0000-4000-8000-000000000001.webp' });
    u.beto = await w.user(w.orgA, OrgRole.ALUNO, 'beto', { fullName: 'Beto Santos Oliveira' });
    u.caio = await w.user(w.orgA, OrgRole.ALUNO, 'caio', { person: false });
    u.dani = await w.user(w.orgA, OrgRole.ALUNO, 'dani', { fullName: 'Daniela Souza Lima', nickname: 'Dani' });
    u.resp = await w.user(w.orgA, OrgRole.RESPONSAVEL, 'resp');
    for (let i = 1; i <= 8; i += 1) u[`thr${i}`] = await w.user(w.orgA, OrgRole.ALUNO, `thr${i}`);
    u.mestreB = await w.user(w.orgB, OrgRole.MESTRE, 'mestreb');
    u.anaB = await w.user(w.orgB, OrgRole.ALUNO, 'anab');
  });

  after(async () => {
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await w.cleanup();
    await prisma.$disconnect();
    await app.close();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Configuracao e papeis
  // ---------------------------------------------------------------------------------------------------------------

  it('padrao do grupo: chat LIGADO e slow mode de 2 s; GET /chat/settings por papel (RESPONSAVEL le mas nao escreve)', async () => {
    const row = await prisma.organization.findUniqueOrThrow({ where: { id: w.orgA }, select: { chatEnabled: true, chatSlowModeSeconds: true } });
    assert.deepEqual(row, { chatEnabled: true, chatSlowModeSeconds: 2 });

    const res = await w.get(u.ana.token, '/api/chat/settings').expect(200);
    capture('settings', 'GET /api/chat/settings (aluno)', res);
    assert.deepEqual(res.body, {
      enabled: true, canRead: true, canPost: true, canModerate: false, isMestre: false, muted: false, mutedUntil: null,
      slowModeSeconds: 2, bodyMax: 500, reactions: REACTIONS, poll: { openMs: 4000, idleMs: 8000, badgeMs: 45000 },
    });
    const mestre = await settingsOf(u.mestre);
    capture('settings-mestre', 'GET /api/chat/settings (mestre)', { status: 200, body: mestre });
    assert.equal(mestre.canModerate, true);
    assert.equal(mestre.isMestre, true);
    for (const who of [u.prof1, u.instrutor]) {
      const s = await settingsOf(who);
      assert.deepEqual([s.canModerate, s.isMestre, s.canPost], [true, false, true], who.email);
    }
    const monitor = await settingsOf(u.monitor);
    assert.deepEqual([monitor.canModerate, monitor.canPost], [false, true], 'MONITOR escreve mas nao modera');
    const resp = await settingsOf(u.resp);
    assert.deepEqual([resp.enabled, resp.canRead, resp.canPost, resp.canModerate], [true, true, false, false], 'RESPONSAVEL so le');
    await w.http().get('/api/chat/settings').expect(401);
    await w.http().get('/api/chat/messages').expect(401);
    await w.http().post('/api/chat/messages').send({ type: 'TEXT', body: 'oi' }).expect(401);

    // os testes seguintes usam o slow mode DESLIGADO (o de slow mode liga por conta propria)
    await prisma.organization.update({ where: { id: w.orgA }, data: { chatSlowModeSeconds: 0 } });
  });

  it('PUT /chat/settings: so o MESTRE; slowModeSeconds 0..60; auditoria sem texto; mesmo corpo do GET', async () => {
    for (const who of [u.prof1, u.instrutor, u.monitor, u.ana, u.resp]) await w.put(who.token, '/api/chat/settings', { slowModeSeconds: 5 }).expect(403);
    for (const bad of [{ slowModeSeconds: 61 }, { slowModeSeconds: -1 }, { slowModeSeconds: 1.5 }, { slowModeSeconds: 'x' }, { enabled: 'sim' }, { enabled: true, extra: 1 }]) {
      const res = await w.put(u.mestre.token, '/api/chat/settings', bad).expect(400);
      assert.equal(res.body.code, 'CHAT_VALIDATION', JSON.stringify(bad));
    }
    assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: w.orgA } })).chatSlowModeSeconds, 0, 'recusados nao gravam');
    const res = await w.put(u.mestre.token, '/api/chat/settings', { slowModeSeconds: 7 }).expect(200);
    assert.equal(res.body.slowModeSeconds, 7);
    assert.deepEqual(res.body, await settingsOf(u.mestre));
    for (const n of [0, 60]) assert.equal((await w.put(u.mestre.token, '/api/chat/settings', { slowModeSeconds: n }).expect(200)).body.slowModeSeconds, n);
    await w.put(u.mestre.token, '/api/chat/settings', {}).expect(200);
    await w.put(u.mestre.token, '/api/chat/settings', { slowModeSeconds: 0 }).expect(200);
    const rows = await prisma.auditLog.findMany({ where: { organizationId: w.orgA, action: 'CHAT_SETTINGS_UPDATE' }, orderBy: { id: 'asc' } });
    assert.ok(rows.length >= 3);
    assert.equal(rows[0].resource, 'chat_settings');
    assert.equal(rows[0].userId, u.mestre.id);
    assert.deepEqual((rows[0].metadata as { slowModeSeconds: number }).slowModeSeconds, 7);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Mensagens
  // ---------------------------------------------------------------------------------------------------------------

  it('POST TEXT: 201 com a forma publica (autor = apelido/1o nome, nunca sobrenome); outros nao veem o clientMsgId', async () => {
    const clientMsgId = '3f0c3a1e-8f6d-4a52-9e6a-5a6b6e5f4d11';
    const res = await say(u.ana, 'Boa noite, pessoal! 🎉', { clientMsgId }).expect(201);
    capture('post-text', 'POST /api/chat/messages {type:TEXT}', res);
    noLeak(res, 'POST');
    const m = res.body as Msg;
    assert.deepEqual(Object.keys(m).sort(), MSG_KEYS);
    assert.deepEqual(Object.keys(m.author).sort(), AUTHOR_KEYS);
    assert.equal(m.type, 'TEXT');
    assert.equal(m.status, 'PUBLISHED');
    assert.equal(m.body, 'Boa noite, pessoal! 🎉');
    assert.equal(m.sticker, null);
    assert.deepEqual(m.author, { userId: u.ana.id, name: 'Aninha', photo: '/api/uploads/00000000-0000-4000-8000-000000000001.webp', roleLabel: 'Aluno' });
    assert.equal(m.mine, true);
    assert.deepEqual(m.reactions, []);
    assert.equal(m.clientMsgId, clientMsgId);
    assert.ok(!Number.isNaN(Date.parse(m.createdAt)));

    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.id } });
    assert.deepEqual([row.organizationId, row.authorUserId, row.type, row.status, row.stickerRef], [w.orgA, u.ana.id, 'TEXT', 'PUBLISHED', null]);

    const other = await live(u.beto).expect(200);
    const seen = (other.body.items as Msg[]).find((x) => x.id === m.id)!;
    assert.equal(seen.mine, false);
    assert.equal(seen.clientMsgId, null, 'o clientMsgId e so do proprio autor');
    assert.equal(seen.author.name, 'Aninha');
    // nome: apelido; sem apelido = 1o nome; sem ficha = 1o nome do login; staff com rotulo
    assert.equal((await posted(u.beto)).author.name, 'Beto');
    assert.equal((await posted(u.dani)).author.name, 'Dani');
    const caio = await posted(u.caio);
    assert.equal(caio.author.name, 'Caio');
    assert.equal(caio.author.photo, null);
    for (const [who, label] of [[u.mestre, 'Mestre'], [u.prof1, 'Professor'], [u.instrutor, 'Instrutor'], [u.monitor, 'Monitor']] as const) {
      const staff = await posted(who);
      assert.equal(staff.author.roleLabel, label);
      if (who === u.mestre || who === u.prof1) capture(`post-text-staff-${label.toLowerCase()}`, `POST /api/chat/messages (${label})`, { status: 201, body: staff });
    }
  });

  it('texto puro e normalizado: HTML fica literal, CRLF/espacos/linhas em branco normalizados, 500 caracteres no maximo', async () => {
    const html = '<img src=x onerror=alert(1)> &amp; <b>oi</b>';
    assert.equal((await posted(u.ana, html)).body, html, 'nada e interpretado: o app escapa');
    const multi = await say(u.ana, 'linha 1\r\n\r\n\r\n\r\nlinha 2   com   espacos\t\ttab ‮oculto').expect(201);
    assert.equal(multi.body.body, 'linha 1\n\nlinha 2 com espacos tab oculto', 'multilinha com no maximo 1 linha em branco; invisiveis fora');
    assert.equal((await say(u.ana, `${'a'.repeat(499)}b`).expect(201)).body.body.length, 500);
    const long = await say(u.ana, 'a'.repeat(501)).expect(400);
    assert.equal(long.body.code, 'CHAT_VALIDATION');
  });

  it('validacao estrita do corpo: vazio, tipo invalido, campo a mais, texto com figurinha e figurinha com texto = 400 CHAT_VALIDATION', async () => {
    const before = await prisma.chatMessage.count({ where: { organizationId: w.orgA } });
    const send = (body: object) => w.post(u.ana.token, '/api/chat/messages', body);
    for (const body of [
      {},
      { type: 'TEXT' },
      { type: 'TEXT', body: '' },
      { type: 'TEXT', body: '   \n\t ' },
      { type: 'TEXT', body: 123 },
      { type: 'TEXT', body: 'oi', organizationId: w.orgB },
      { type: 'TEXT', body: 'oi', authorUserId: u.beto.id },
      { type: 'TEXT', body: 'oi', status: 'HIDDEN' },
      { type: 'TEXT', body: 'oi', sticker: 'builtin:axe' },
      { type: 'TEXT', body: 'x'.repeat(4001) },
      { type: 'IMAGE', body: 'oi' },
      { type: 'STICKER' },
      { type: 'STICKER', sticker: 'builtin:axe', body: 'oi' },
      { type: 'STICKER', sticker: 'builtin:nao-existe' },
      { type: 'STICKER', sticker: 'custom:999999999' },
      { type: 'STICKER', sticker: 'custom:abc' },
      { type: 'STICKER', sticker: 5 },
      { type: 'TEXT', body: 'oi', clientMsgId: 'curto' },
      { type: 'TEXT', body: 'oi', clientMsgId: 'x'.repeat(41) },
      { type: 'TEXT', body: 'oi', clientMsgId: 'ab cd ef gh ij' },
    ]) {
      const res = await send(body).expect(400);
      assert.equal(res.body.code, 'CHAT_VALIDATION', JSON.stringify(body).slice(0, 80));
    }
    assert.equal(await prisma.chatMessage.count({ where: { organizationId: w.orgA } }), before, 'nenhum pedido recusado gravou algo');
  });

  it('figurinha embutida: 201 com {ref, kind:"builtin", key}; as 28 chaves do catalogo valem', async () => {
    const res = await sticker(u.ana, 'builtin:berimbau').expect(201);
    capture('post-sticker-builtin', 'POST /api/chat/messages {type:STICKER, sticker:builtin:berimbau}', res);
    noLeak(res);
    assert.deepEqual(Object.keys(res.body).sort(), MSG_KEYS);
    assert.equal(res.body.type, 'STICKER');
    assert.equal(res.body.body, null);
    assert.deepEqual(res.body.sticker, { ref: 'builtin:berimbau', kind: 'builtin', key: 'berimbau' });
    const keys = [
      'berimbau', 'pandeiro', 'atabaque', 'corda', 'roda', 'ginga', 'au', 'meia-lua', 'palmas', 'fogo', 'coracao', 'risada', 'forca', 'parabens', 'festa', 'trofeu',
      'estrela', 'joia', 'uau', 'tchau', 'bora', 'axe', 'saudade', 'pensando', 'choro', 'legal', 'oss', 'vitoria',
    ];
    assert.equal(keys.length, 28);
    for (const key of keys.filter((k) => k !== 'berimbau')) {
      const r = await sticker(u.beto, `builtin:${key}`).expect(201);
      assert.equal(r.body.sticker.key, key);
    }
  });

  it('palavra bloqueada do grupo (a MESMA lista do feed): 400 CHAT_BLOCKED_WORD para todos os papeis; figurinha nao e afetada', async () => {
    await prisma.organization.update({ where: { id: w.orgA }, data: { feedBlockedWords: ['palavrao', 'pau mole'] } });
    const before = await prisma.chatMessage.count({ where: { organizationId: w.orgA } });
    try {
      for (const who of [u.ana, u.mestre, u.prof1]) {
        const res = await say(who, uniq('que PALAVRÃO feio!')).expect(400);
        capture('error-blocked-word', 'POST /api/chat/messages (palavra bloqueada)', res);
        assert.equal(res.body.code, 'CHAT_BLOCKED_WORD', who.email);
      }
      // sem acento/caixa, com pontuacao e expressao de duas palavras
      for (const text of ['palavrao', 'Palavrão!!!', 'isso é pau, mole mesmo', 'PAU   MOLE']) {
        assert.equal((await say(u.beto, uniq(text)).expect(400)).body.code, 'CHAT_BLOCKED_WORD', text);
      }
      // palavra INTEIRA: o que so contem a palavra no meio passa
      await say(u.beto, uniq('palavraozinho do pau duro')).expect(201);
      assert.equal(await prisma.chatMessage.count({ where: { organizationId: w.orgA } }), before + 1, 'as recusadas nao gravam');
    } finally {
      await prisma.organization.update({ where: { id: w.orgA }, data: { feedBlockedWords: [] } });
    }
    await sticker(u.ana, 'builtin:festa').expect(201);
  });

  it('contato: telefone, e-mail, rede social e link (inclusive ofuscados) = 400 CHAT_CONTACT_INFO para ALUNO e MONITOR; so MESTRE/PROFESSOR/INSTRUTOR isentos', async () => {
    const before = await prisma.chatMessage.count({ where: { organizationId: w.orgA } });
    const forms = [
      'me chama (11) 99999-8888', 'zap 11999998888', 'fulano@gmail.com', 'fulano arroba gmail', 'https://exemplo.com/x', 'www.exemplo.com.br', 'instagram.com/fulano', 'bit.ly/x1',
      // burlas do revisor: todas passavam como 201
      'fulano @gmail.com', '11/99999/9999', 'me segue @fulano_2012 no insta', 'meusite[.]com', '1️⃣1️⃣9️⃣9️⃣9️⃣9️⃣9️⃣9️⃣',
      'evil.ru/x', '11,99999,8888', '11­99999­8888', '11ㅤ99999ㅤ8888', '١١٩٩٩٩٨٨٨٨', 'fulano @ gmail . com',
      'fulano (arroba) gmail', 'fulano@gmail', 'meusite . com', 'meusite(.)com', 'hxxp://x', 'pontocom', 'gmaildotcom', 'olha evil.social', 'um um nove nove nove nove nove',
    ];
    for (const text of forms) {
      const res = await say(u.ana, uniq(text)).expect(400);
      assert.equal(res.body.code, 'CHAT_CONTACT_INFO', text);
      assert.equal((await say(u.monitor, uniq(text)).expect(400)).body.code, 'CHAT_CONTACT_INFO', `MONITOR: ${text}`);
    }
    const err = await say(u.beto, uniq('liga 21 98888-7777')).expect(400);
    capture('error-contact-info', 'POST /api/chat/messages (contato)', err);
    assert.equal(err.body.message, 'Por segurança, não envie telefone, e-mail ou links.');
    assert.equal(await prisma.chatMessage.count({ where: { organizationId: w.orgA } }), before, 'recusadas nao gravam');
    for (const who of [u.mestre, u.prof1, u.instrutor]) {
      const text = uniq('equipe: 11999998888 e fulano@x.com e https://x.com');
      assert.equal((await say(who, text).expect(201)).body.body, text, `${who.role} isenta`);
    }
    // o MONITOR segue a regra (so e isento do slow mode); texto comum passa
    assert.equal((await say(u.monitor, uniq('monitor liberando a quadra 3 as 19h30')).expect(201)).status, 201);
    assert.equal((await say(u.ana, uniq('treino as 19h30 na quadra 3, valeu mestre!')).expect(201)).status, 201);
  });

  it('RESPONSAVEL le e DENUNCIA, mas nao escreve nem reage: POST e reacao = 403 CHAT_READ_ONLY', async () => {
    const m = await posted(u.ana);
    const list = await live(u.resp).expect(200);
    assert.ok((list.body.items as Msg[]).some((x) => x.id === m.id));
    await w.get(u.resp.token, '/api/chat/unread').expect(200);
    await w.get(u.resp.token, '/api/chat/stickers').expect(200);
    await w.post(u.resp.token, '/api/chat/read', { lastId: m.id }).expect(200);
    const sent = await say(u.resp, 'oi').expect(403);
    capture('error-read-only', 'POST /api/chat/messages (responsavel)', sent);
    assert.equal(sent.body.code, 'CHAT_READ_ONLY');
    assert.equal((await sticker(u.resp, 'builtin:axe').expect(403)).body.code, 'CHAT_READ_ONLY');
    assert.equal((await w.post(u.resp.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' }).expect(403)).body.code, 'CHAT_READ_ONLY');
    assert.equal(await prisma.chatMessage.count({ where: { authorUserId: u.resp.id } }), 0);
    assert.equal(await prisma.chatReaction.count({ where: { userId: u.resp.id } }), 0);
    // denunciar NAO e escrever: o responsavel (que le o canal dos filhos) pode denunciar
    const reported = await w.post(u.resp.token, `/api/chat/messages/${m.id}/report`, { reason: 'IMPROPRIO', note: 'responsavel avisando' }).expect(200);
    capture('report-responsavel', 'POST /api/chat/messages/:id/report (responsavel)', reported);
    assert.deepEqual(reported.body, { ok: true });
    const stored = await prisma.chatReport.findMany({ where: { organizationId: w.orgA, messageId: m.id } });
    assert.deepEqual(stored.map((x) => [x.reporterUserId, x.reason, x.status]), [[u.resp.id, 'IMPROPRIO', 'OPEN']]);
    await w.put(u.resp.token, '/api/chat/settings', { enabled: false }).expect(403);
  });

  it('slow mode: 429 CHAT_SLOW_MODE com retryAfterMs; equipe isenta; passado o intervalo volta a enviar; 0 desliga', async () => {
    assert.equal((await w.put(u.mestre.token, '/api/chat/settings', { slowModeSeconds: 3 }).expect(200)).body.slowModeSeconds, 3);
    // as mensagens anteriores (de outros testes, ha pouco) nao contam: envelhece 1 h
    await prisma.chatMessage.updateMany({ where: { authorUserId: { in: [u.ana.id, u.beto.id] } }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
    await say(u.ana, uniq('primeira')).expect(201);
    const before = await prisma.chatMessage.count({ where: { organizationId: w.orgA, authorUserId: u.ana.id } });
    const blocked = await say(u.ana, uniq('segunda')).expect(429);
    capture('error-slow-mode', 'POST /api/chat/messages (slow mode)', blocked);
    assert.equal(blocked.body.code, 'CHAT_SLOW_MODE');
    assert.equal(blocked.body.statusCode, 429);
    assert.ok(blocked.body.retryAfterMs > 0 && blocked.body.retryAfterMs <= 3000, `retryAfterMs ${blocked.body.retryAfterMs}`);
    assert.equal(await prisma.chatMessage.count({ where: { organizationId: w.orgA, authorUserId: u.ana.id } }), before, 'bloqueada nao grava');
    // reacao e outro usuario nao sao afetados pelo slow mode da Ana
    await say(u.beto, uniq('beto')).expect(201);
    // equipe isenta (MESTRE, PROFESSOR, INSTRUTOR e MONITOR): duas seguidas
    for (const who of [u.mestre, u.prof1, u.instrutor, u.monitor]) {
      await say(who, uniq('a')).expect(201);
      await say(who, uniq('b')).expect(201);
    }
    // passado o intervalo (envelhece a ultima mensagem dela)
    const last = await prisma.chatMessage.findFirstOrThrow({ where: { authorUserId: u.ana.id }, orderBy: { id: 'desc' } });
    await shiftCreatedAt([last.id], 4000);
    await say(u.ana, uniq('terceira')).expect(201);
    await w.put(u.mestre.token, '/api/chat/settings', { slowModeSeconds: 0 }).expect(200);
    await say(u.ana, uniq('x')).expect(201);
    await say(u.ana, uniq('y')).expect(201);
  });

  it('duplicata: mesmo texto/figurinha do mesmo autor em < 10 s = 429 CHAT_DUPLICATE; outro autor ou outro texto passa', async () => {
    const text = uniq('combinado entao');
    const first = await posted(u.ana, text);
    const dup = await say(u.ana, text).expect(429);
    capture('error-duplicate', 'POST /api/chat/messages (duplicada)', dup);
    assert.equal(dup.body.code, 'CHAT_DUPLICATE');
    assert.ok(dup.body.retryAfterMs > 0 && dup.body.retryAfterMs <= 10_000);
    await say(u.beto, text).expect(201);
    await say(u.ana, uniq('outro')).expect(201);
    await sticker(u.ana, 'builtin:legal').expect(201);
    assert.equal((await sticker(u.ana, 'builtin:legal').expect(429)).body.code, 'CHAT_DUPLICATE');
    await sticker(u.ana, 'builtin:oss').expect(201);
    await shiftCreatedAt([first.id], 11_000);
    await say(u.ana, text).expect(201);
    assert.equal(await prisma.chatMessage.count({ where: { authorUserId: u.ana.id, body: text } }), 2);
  });

  it('idempotencia: o mesmo clientMsgId do mesmo autor devolve a mensagem ja criada (200), sem criar outra', async () => {
    const clientMsgId = `idem-${Date.now()}-aaaa`;
    const body = uniq('reenvio');
    const first = await say(u.ana, body, { clientMsgId }).expect(201);
    const again = await say(u.ana, body, { clientMsgId }).expect(200);
    assert.equal(again.body.id, first.body.id);
    assert.deepEqual(again.body, first.body);
    const different = await say(u.ana, uniq('texto diferente'), { clientMsgId }).expect(200);
    assert.equal(different.body.id, first.body.id, 'devolve a original, nao grava a nova');
    assert.equal(different.body.body, body);
    assert.equal(await prisma.chatMessage.count({ where: { authorUserId: u.ana.id, clientMsgId } }), 1);
    // o mesmo uuid de OUTRO autor e outra mensagem (unico por autor)
    const other = await say(u.beto, uniq('do beto'), { clientMsgId }).expect(201);
    assert.notEqual(other.body.id, first.body.id);
    // concorrencia: 5 envios simultaneos do mesmo clientMsgId = uma mensagem so
    const cid = `idem-${Date.now()}-conc`;
    const text = uniq('simultaneo');
    const results = await Promise.all(Array.from({ length: 5 }, () => say(u.ana, text, { clientMsgId: cid })));
    assert.ok(results.every((r) => r.status === 201 || r.status === 200), results.map((r) => r.status).join());
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
    assert.equal(await prisma.chatMessage.count({ where: { authorUserId: u.ana.id, clientMsgId: cid } }), 1);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Leitura: janela ao vivo, paginacao, ETag
  // ---------------------------------------------------------------------------------------------------------------

  it('janela ao vivo (50 mais recentes, ordem crescente) e paginacao por before cobrem TODAS as mensagens uma vez so', async () => {
    await w.seedMessages(w.orgA, u.caio.id, 125, 'enchimento');
    const all = (await prisma.chatMessage.findMany({ where: { organizationId: w.orgA }, orderBy: { id: 'asc' }, select: { id: true } })).map((r) => r.id);
    assert.ok(all.length > 150, `mensagens do grupo: ${all.length}`);

    const res = await live(u.ana).expect(200);
    capture('messages-live', 'GET /api/chat/messages', res);
    noLeak(res, 'janela ao vivo');
    const items = res.body.items as Msg[];
    assert.equal(items.length, 50);
    assert.deepEqual(items.map((m) => m.id), all.slice(-50), 'as 50 mais recentes, em ordem crescente');
    assert.equal(res.body.nextCursor, items[0].id);
    assert.deepEqual(Object.keys(res.body).sort(), ['items', 'nextCursor']);
    for (const m of items) assert.deepEqual(Object.keys(m).sort(), MSG_KEYS);

    const collected = [...items.map((m) => m.id)];
    let cursor: number | null = res.body.nextCursor;
    let pages = 0;
    while (cursor !== null) {
      const page = await live(u.ana, `?before=${cursor}&limit=40`).expect(200);
      if (pages === 0) capture('messages-before', 'GET /api/chat/messages?before=<id>&limit=40', page);
      // A pagina mais antiga nao tem a ETag do chat (so a janela ao vivo); o Express so poe a ETag automatica generica (W/"<bytes>-<hash>") em todo JSON.
      assert.doesNotMatch(String(page.headers.etag ?? ''), /^W\/"\d+-\d+"$/, 'a pagina mais antiga nao tem a ETag do agregado');
      const ids = (page.body.items as Msg[]).map((m) => m.id);
      assert.ok(ids.length > 0 && ids.length <= 40);
      assert.deepEqual(ids, [...ids].sort((a, b) => a - b), 'crescente');
      assert.ok(ids.every((id) => id < (cursor as number)));
      collected.unshift(...ids);
      cursor = page.body.nextCursor;
      assert.ok(++pages < 20);
    }
    assert.deepEqual(collected, all, 'todas as mensagens, sem repetir nem faltar');

    assert.equal((await live(u.ana, '?limit=60').expect(200)).body.items.length, 60);
    assert.equal((await live(u.ana, '?limit=3').expect(200)).body.items.length, 3);
    for (const q of ['?limit=61', '?limit=0', '?limit=abc', '?limit=-1']) assert.equal((await live(u.ana, q).expect(400)).body.code, 'CHAT_VALIDATION', q);
    for (const q of ['?before=abc', '?before=0', '?before=-5', '?before=01', '?before=1.5', '?before=99999999999', '?before=']) {
      assert.equal((await live(u.ana, q).expect(400)).body.code, 'CHAT_INVALID_CURSOR', q);
    }
    const first = await live(u.ana, `?before=${all[0]}`).expect(200);
    assert.deepEqual(first.body, { items: [], nextCursor: null });
    await live(u.ana, '?organizationId=1').expect(400);
  });

  it('ETag fraca W/"<maxUpdatedAt>-<maxId>": 304 sem corpo se nada mudou; mensagem, reacao e exclusao mudam a ETag e aparecem no poll seguinte', async () => {
    const expected = async () => {
      const max = await dbMax(w.orgA);
      return `W/"${max.updatedAt!.getTime()}-${max.id}"`;
    };
    const first = await live(u.ana).expect(200);
    const etag = first.headers.etag as string;
    assert.equal(etag, await expected(), 'a ETag e o agregado do grupo (conferido por consulta ao banco)');
    assert.match(etag, /^W\/"\d+-\d+"$/);
    assert.equal(first.headers['cache-control'], 'private, no-cache');
    assert.match(String(first.headers.vary), /Authorization/i);

    const notModified = await live(u.ana, '', etag).expect(304);
    capture('messages-304', 'GET /api/chat/messages (If-None-Match igual)', notModified);
    assert.equal(notModified.text, '');
    assert.equal(notModified.headers.etag, etag);
    assert.equal((await live(u.beto, '', etag).expect(304)).text, '', 'qualquer usuario do grupo; ETag do agregado');
    assert.equal((await live(u.ana, '', `"outra", ${etag}`).expect(304)).text, '');
    assert.equal((await live(u.ana, '', '*').expect(304)).text, '');
    await live(u.ana, '', 'W/"1-1"').expect(200);
    await live(u.ana, `?before=${(await dbMax(w.orgA)).id}`, etag).expect(200); // pagina antiga ignora If-None-Match

    // 1. mensagem nova
    await sleep(5);
    const m = await posted(u.beto, uniq('nova para a etag'));
    const afterPost = await live(u.ana, '', etag).expect(200);
    const etag2 = afterPost.headers.etag as string;
    assert.notEqual(etag2, etag);
    assert.ok((afterPost.body.items as Msg[]).some((x) => x.id === m.id));
    await live(u.ana, '', etag2).expect(304);

    // 2. reacao (mexe em updatedAt, o id maximo continua o mesmo)
    await sleep(5);
    await w.post(u.ana.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '🔥' }).expect(200);
    const afterReaction = await live(u.beto, '', etag2).expect(200);
    const etag3 = afterReaction.headers.etag as string;
    assert.notEqual(etag3, etag2);
    assert.equal(etag3, await expected());
    assert.deepEqual((afterReaction.body.items as Msg[]).find((x) => x.id === m.id)!.reactions, [{ emoji: '🔥', count: 1, mine: false }]);
    await live(u.beto, '', etag3).expect(304);

    // 3. exclusao pelo autor: aparece como DELETED, sem corpo, no poll seguinte
    await sleep(5);
    await w.del(u.beto.token, `/api/chat/messages/${m.id}`).expect(200);
    const afterDelete = await live(u.ana, '', etag3).expect(200);
    assert.notEqual(afterDelete.headers.etag, etag3);
    const gone = (afterDelete.body.items as Msg[]).find((x) => x.id === m.id)!;
    capture('message-deleted', 'GET /api/chat/messages (mensagem apagada pelo autor)', { status: 200, body: gone });
    assert.deepEqual([gone.status, gone.body, gone.sticker, gone.reactions], ['DELETED', null, null, []]);
    await live(u.ana, '', afterDelete.headers.etag as string).expect(304);
  });

  it('apagar a propria mensagem: DELETED sem corpo/figurinha/reacoes; idempotente; ninguem apaga a dos outros (403) e inexistente/outro grupo = o mesmo 404', async () => {
    const m = await posted(u.ana);
    await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' }).expect(200);
    const forbidden = await w.del(u.beto.token, `/api/chat/messages/${m.id}`).expect(403);
    assert.equal(forbidden.body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal((await w.del(u.monitor.token, `/api/chat/messages/${m.id}`).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal((await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.id } })).status, 'PUBLISHED');

    const ok = await w.del(u.ana.token, `/api/chat/messages/${m.id}`).expect(200);
    assert.deepEqual(ok.body, { ok: true });
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.id } });
    assert.deepEqual([row.status, row.body, row.stickerRef], ['DELETED', null, null]);
    assert.equal(await prisma.chatReaction.count({ where: { messageId: m.id } }), 0, 'reacoes saem junto');
    assert.deepEqual((await w.del(u.ana.token, `/api/chat/messages/${m.id}`).expect(200)).body, { ok: true }, 'idempotente');

    const items = (await live(u.beto).expect(200)).body.items as Msg[];
    const view = items.find((x) => x.id === m.id)!;
    assert.deepEqual(view.author, { userId: u.ana.id, name: 'Aninha', photo: null, roleLabel: null });
    assert.equal(view.mine, false);
    // nao autor numa apagada = 404; inexistente e de outro grupo = mesmo 404
    assert.equal((await w.del(u.beto.token, `/api/chat/messages/${m.id}`).expect(404)).body.code, 'CHAT_NOT_FOUND');
    const foreign = await posted(u.anaB, uniq('grupo B'));
    const ghost = await w.del(u.beto.token, '/api/chat/messages/2147483000').expect(404);
    const cross = await w.del(u.beto.token, `/api/chat/messages/${foreign.id}`).expect(404);
    assert.deepEqual(cross.body, ghost.body, 'mensagem de outro grupo = inexistente (anti-enumeracao)');
    assert.equal((await prisma.chatMessage.findUniqueOrThrow({ where: { id: foreign.id } })).status, 'PUBLISHED');
    for (const id of ['abc', 'null', '1.5']) await w.del(u.beto.token, `/api/chat/messages/${id}`).expect(400);
    await w.del(u.beto.token, '/api/chat/messages/99999999999').expect(404);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Reacoes
  // ---------------------------------------------------------------------------------------------------------------

  it('reacoes: conjunto fixo de 6, ate 3 por usuario por mensagem (409 CHAT_REACTION_LIMIT), idempotente, so em PUBLISHED', async () => {
    const m = await posted(u.ana);
    const r1 = await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' }).expect(200);
    capture('reactions', 'POST /api/chat/messages/:id/reactions', r1);
    assert.deepEqual(r1.body, { reactions: [{ emoji: '👍', count: 1, mine: true }] });
    const again = await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' }).expect(200);
    assert.deepEqual(again.body, r1.body, 'idempotente');
    // coracao com e sem U+FE0F = o mesmo canonico
    await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '❤' }).expect(200);
    await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '😂' }).expect(200);
    const limit = await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '🔥' }).expect(409);
    assert.equal(limit.body.code, 'CHAT_REACTION_LIMIT');
    assert.equal(await prisma.chatReaction.count({ where: { messageId: m.id, userId: u.beto.id } }), 3);
    // outro usuario tem o proprio limite; contagem por emoji; ordem do conjunto fixo
    await w.post(u.caio.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '😂' }).expect(200);
    const both = await w.post(u.caio.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' }).expect(200);
    assert.deepEqual(both.body.reactions, [{ emoji: '👍', count: 2, mine: true }, { emoji: '❤️', count: 1, mine: false }, { emoji: '😂', count: 2, mine: true }]);
    // fora do conjunto
    for (const emoji of ['💩', 'a', '👍👍', '', '❤️❤️']) {
      assert.equal((await w.post(u.ana.token, `/api/chat/messages/${m.id}/reactions`, { emoji }).expect(400)).body.code, 'CHAT_VALIDATION', emoji);
    }
    await w.post(u.ana.token, `/api/chat/messages/${m.id}/reactions`, {}).expect(400);
    // a mensagem na lista leva as reacoes
    const view = ((await live(u.beto).expect(200)).body.items as Msg[]).find((x) => x.id === m.id)!;
    assert.deepEqual(view.reactions.map((r) => [r.emoji, r.count, r.mine]), [['👍', 2, true], ['❤️', 1, true], ['😂', 2, true]]);
    // remover (emoji URL-encoded)
    const removed = await w.del(u.beto.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('❤️')}`).expect(200);
    assert.deepEqual(removed.body.reactions.map((r: { emoji: string }) => r.emoji), ['👍', '😂']);
    assert.deepEqual((await w.del(u.beto.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('❤️')}`).expect(200)).body, removed.body, 'remover de novo e inofensivo');
    assert.equal((await w.del(u.beto.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('💩')}`).expect(400)).body.code, 'CHAT_VALIDATION');
    await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '🔥' }).expect(200); // agora cabe
    // mexe em updatedAt (ETag)
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(row.updatedAt.getTime() > row.createdAt.getTime());

    // so em PUBLISHED; outro grupo e inexistente = 404
    await w.del(u.ana.token, `/api/chat/messages/${m.id}`).expect(200);
    assert.equal((await w.post(u.beto.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👏' }).expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await w.del(u.beto.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('👍')}`).expect(404)).body.code, 'CHAT_NOT_FOUND');
    const foreign = await posted(u.anaB, uniq('grupo B'));
    await w.post(u.beto.token, `/api/chat/messages/${foreign.id}/reactions`, { emoji: '👍' }).expect(404);
    await w.post(u.beto.token, '/api/chat/messages/2147483000/reactions', { emoji: '👍' }).expect(404);
    assert.equal(await prisma.chatReaction.count({ where: { messageId: foreign.id } }), 0);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Nao lidas
  // ---------------------------------------------------------------------------------------------------------------

  it('nao lidas: PUBLISHED de OUTROS depois do ultimo lido (maximo 99 + more); POST /chat/read so avanca e fica no maior id do grupo', async () => {
    const first = await w.get(u.dani.token, '/api/chat/unread').expect(200);
    capture('unread', 'GET /api/chat/unread', first);
    assert.deepEqual(Object.keys(first.body).sort(), ['count', 'lastId', 'more']);
    assert.deepEqual([first.body.count, first.body.more], [99, true], 'mais de 99 nao lidas: 99+');
    const max = (await dbMax(w.orgA)).id!;
    assert.equal(first.body.lastId, max);

    assert.deepEqual((await w.post(u.dani.token, '/api/chat/read', { lastId: first.body.lastId }).expect(200)).body, { ok: true });
    assert.deepEqual((await w.get(u.dani.token, '/api/chat/unread').expect(200)).body, { count: 0, more: false, lastId: max });

    const m1 = await posted(u.ana);
    const m2 = await posted(u.beto);
    await posted(u.dani); // a propria nao conta
    assert.deepEqual((await w.get(u.dani.token, '/api/chat/unread').expect(200)).body.count, 2);
    // apagada/oculta nao conta
    await w.del(u.beto.token, `/api/chat/messages/${m2.id}`).expect(200);
    assert.equal((await w.get(u.dani.token, '/api/chat/unread').expect(200)).body.count, 1);
    // so avanca: lastId menor nao recua; maior que o grupo fica no maior id
    const stateOf = async () => (await prisma.chatReadState.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: w.orgA, userId: u.dani.id } } })).lastReadId;
    await w.post(u.dani.token, '/api/chat/read', { lastId: m1.id }).expect(200);
    assert.equal(await stateOf(), m1.id);
    await w.post(u.dani.token, '/api/chat/read', { lastId: 1 }).expect(200);
    assert.equal(await stateOf(), m1.id, 'nao recua');
    await w.post(u.dani.token, '/api/chat/read', { lastId: 2_147_483_647 }).expect(200);
    assert.equal(await stateOf(), (await dbMax(w.orgA)).id, 'no maximo o maior id do grupo');
    assert.deepEqual((await w.get(u.dani.token, '/api/chat/unread').expect(200)).body.count, 0);
    for (const bad of [{ lastId: -1 }, { lastId: 1.5 }, { lastId: 'x' }, {}, { lastId: 1, extra: true }, { lastId: 2_147_483_648 }]) {
      assert.equal((await w.post(u.dani.token, '/api/chat/read', bad).expect(400)).body.code, 'CHAT_VALIDATION', JSON.stringify(bad));
    }
    // por usuario e por grupo: a Ana nao leu nada; o grupo B e separado
    assert.equal((await w.get(u.mestreB.token, '/api/chat/unread').expect(200)).body.lastId, (await dbMax(w.orgB)).id, 'o lastId e do grupo do token');
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Chat desligado
  // ---------------------------------------------------------------------------------------------------------------

  it('chat desligado: todas as rotas = 403 CHAT_DISABLED, menos GET/PUT /chat/settings (o MESTRE religa)', async () => {
    const m = await posted(u.ana);
    const off = await w.put(u.mestre.token, '/api/chat/settings', { enabled: false }).expect(200);
    assert.equal(off.body.enabled, false);
    try {
      const aluno = await w.get(u.ana.token, '/api/chat/settings').expect(200);
      capture('settings-disabled', 'GET /api/chat/settings (chat desligado)', aluno);
      assert.deepEqual([aluno.body.enabled, aluno.body.canRead, aluno.body.canPost, aluno.body.canModerate], [false, false, false, false]);
      const mestre = await settingsOf(u.mestre);
      assert.deepEqual([mestre.enabled, mestre.isMestre, mestre.canModerate], [false, true, false]);
      const profSettings = await settingsOf(u.prof1);
      assert.equal(profSettings.canModerate, false);

      const probes: Array<[string, () => ReturnType<ChatWorld['get']>]> = [
        ['GET messages', () => w.get(u.ana.token, '/api/chat/messages')],
        ['GET messages before', () => w.get(u.ana.token, '/api/chat/messages?before=5')],
        ['POST messages', () => say(u.ana, uniq())],
        ['POST sticker', () => sticker(u.ana, 'builtin:axe')],
        ['DELETE message', () => w.del(u.ana.token, `/api/chat/messages/${m.id}`)],
        ['POST reaction', () => w.post(u.ana.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' })],
        ['DELETE reaction', () => w.del(u.ana.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('👍')}`)],
        ['POST report', () => w.post(u.beto.token, `/api/chat/messages/${m.id}/report`, { reason: 'SPAM' })],
        ['GET unread', () => w.get(u.ana.token, '/api/chat/unread')],
        ['POST read', () => w.post(u.ana.token, '/api/chat/read', { lastId: 1 })],
        ['GET stickers', () => w.get(u.ana.token, '/api/chat/stickers')],
        ['GET reports (prof)', () => w.get(u.prof1.token, '/api/chat/moderation/reports')],
        ['GET messages mod (mestre)', () => w.get(u.mestre.token, '/api/chat/moderation/messages')],
        ['GET mutes (prof)', () => w.get(u.prof1.token, '/api/chat/mutes')],
        ['POST mute (prof)', () => w.post(u.prof1.token, '/api/chat/mutes', { userId: u.ana.id })],
        ['POST restore (mestre)', () => w.post(u.mestre.token, `/api/chat/messages/${m.id}/restore`)],
        ['POST sticker upload (mestre)', () => w.post(u.mestre.token, '/api/chat/stickers', { label: 'x' })],
      ];
      let captured = false;
      for (const [name, call] of probes) {
        const res = await call();
        assert.equal(res.status, 403, `${name} -> ${res.status} ${res.text}`);
        assert.equal(res.body.code, 'CHAT_DISABLED', name);
        if (!captured) {
          captured = true;
          capture('error-disabled', `${name} (chat desligado)`, res);
        }
      }
    } finally {
      assert.equal((await w.put(u.mestre.token, '/api/chat/settings', { enabled: true }).expect(200)).body.enabled, true);
    }
    await live(u.ana).expect(200);
    assert.equal((await settingsOf(u.ana)).canPost, true);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Isolamento entre grupos e privacidade
  // ---------------------------------------------------------------------------------------------------------------

  it('isolamento multi-tenant: cada grupo so ve o proprio chat; ids do outro grupo = 404 igual ao inexistente; organizationId do corpo/query e recusado', async () => {
    const textB = uniq('so existe no grupo B');
    const b = await posted(u.anaB, textB);
    const textA = uniq('so existe no grupo A');
    const a = await posted(u.ana, textA);

    const listA = await live(u.ana).expect(200);
    const listB = await live(u.anaB).expect(200);
    const idsA = (listA.body.items as Msg[]).map((m) => m.id);
    const idsB = (listB.body.items as Msg[]).map((m) => m.id);
    assert.ok(idsA.includes(a.id) && !idsA.includes(b.id));
    assert.ok(idsB.includes(b.id) && !idsB.includes(a.id));
    assert.ok(!listA.text.includes(textB) && !listB.text.includes(textA));
    assert.ok((listB.body.items as Msg[]).every((m) => [u.anaB.id, u.mestreB.id].includes(m.author.userId)), 'so autores do grupo B');
    assert.equal(await prisma.chatMessage.count({ where: { organizationId: w.orgB, authorUserId: { in: [u.ana.id, u.beto.id] } } }), 0);

    // a ETag de um grupo nao muda com a atividade do outro
    const etagB = (await live(u.anaB).expect(200)).headers.etag;
    await posted(u.ana);
    await live(u.anaB, '', etagB as string).expect(304);
    const etagA = (await live(u.ana).expect(200)).headers.etag;
    await posted(u.anaB);
    await live(u.ana, '', etagA as string).expect(304);

    // acoes sobre mensagem do outro grupo: o mesmo 404 do id inexistente (corpo identico)
    const ghost = 2_147_483_000;
    const attempts: Array<[string, (id: number) => ReturnType<ChatWorld['get']>]> = [
      ['react', (id) => w.post(u.ana.token, `/api/chat/messages/${id}/reactions`, { emoji: '👍' })],
      ['unreact', (id) => w.del(u.ana.token, `/api/chat/messages/${id}/reactions/${encodeURIComponent('👍')}`)],
      ['report', (id) => w.post(u.ana.token, `/api/chat/messages/${id}/report`, { reason: 'SPAM' })],
      ['delete (moderador)', (id) => w.del(u.mestre.token, `/api/chat/messages/${id}`)],
      ['restore', (id) => w.post(u.mestre.token, `/api/chat/messages/${id}/restore`)],
      ['resolve', (id) => w.post(u.mestre.token, `/api/chat/moderation/reports/${id}/resolve`, { action: 'HIDE' })],
    ];
    for (const [name, call] of attempts) {
      const foreign = await call(b.id);
      const none = await call(ghost);
      assert.equal(foreign.status, 404, name);
      assert.deepEqual(foreign.body, none.body, `${name}: igual ao inexistente`);
    }
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: b.id } });
    assert.equal(row.status, 'PUBLISHED');
    assert.equal(await prisma.chatReaction.count({ where: { messageId: b.id } }), 0);
    assert.equal(await prisma.chatReport.count({ where: { messageId: b.id } }), 0);

    // organizationId so vem do token
    assert.equal((await say(u.ana, uniq(), { organizationId: w.orgB }).expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await live(u.ana, `?organizationId=${w.orgB}`).expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await w.put(u.mestre.token, '/api/chat/settings', { organizationId: w.orgB, enabled: false }).expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: w.orgB } })).chatEnabled, true);
    // as configuracoes sao por grupo: desligar o A nao desliga o B
    await w.put(u.mestre.token, '/api/chat/settings', { enabled: false }).expect(200);
    assert.equal((await settingsOf(u.anaB)).enabled, true);
    await live(u.anaB).expect(200);
    await w.put(u.mestre.token, '/api/chat/settings', { enabled: true }).expect(200);
    // o MESTRE do B nao mexe no A: PUT sempre vale para o grupo do token
    await w.put(u.mestreB.token, '/api/chat/settings', { slowModeSeconds: 9 }).expect(200);
    assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: w.orgA } })).chatSlowModeSeconds, 0);
    assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: w.orgB } })).chatSlowModeSeconds, 9);
    await w.put(u.mestreB.token, '/api/chat/settings', { slowModeSeconds: 0 }).expect(200);
  });

  it('privacidade: nenhuma resposta traz sobrenome, e-mail, telefone, nascimento ou documento; campos exatos do contrato', async () => {
    const m = await posted(u.beto, uniq('privacidade'));
    await w.post(u.ana.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👏' }).expect(200);
    for (const who of [u.ana, u.beto, u.caio, u.dani, u.prof1, u.mestre, u.resp]) {
      for (const url of ['/api/chat/settings', '/api/chat/messages', '/api/chat/messages?limit=60', '/api/chat/unread', '/api/chat/stickers']) {
        noLeak(await w.get(who.token, url).expect(200), `${who.role} ${url}`);
      }
      const rows = (await live(who, '?limit=60').expect(200)).body.items as Msg[];
      for (const row of rows) {
        assert.deepEqual(Object.keys(row).sort(), MSG_KEYS);
        assert.deepEqual(Object.keys(row.author).sort(), AUTHOR_KEYS);
      }
    }
    const names = new Set(((await live(u.ana, '?limit=60').expect(200)).body.items as Msg[]).map((x) => x.author.name));
    for (const name of names) assert.ok(!/Sobrenome|Souza|Santos|Oliveira|Lima/.test(name), `nome exibido com sobrenome: ${name}`);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Throttle: por usuario, sem depender do IP
  // ---------------------------------------------------------------------------------------------------------------

  it('nome exibido sem bidi/invisiveis: apelido com marcas de direcao e tags Unicode chega limpo', async () => {
    const bidi = await w.user(w.orgA, OrgRole.ALUNO, 'bidi', { nickname: 'a؜b⁦c⁪d\u{E0041}e' });
    const m = await posted(bidi, uniq('ola'));
    assert.equal(m.author.name, 'abcde');
    const seen = ((await live(u.ana).expect(200)).body.items as Msg[]).find((x) => x.id === m.id)!;
    assert.equal(seen.author.name, 'abcde');
    // so invisiveis no apelido: cai para o 1o nome
    const empty = await w.user(w.orgA, OrgRole.ALUNO, 'vazio', { fullName: 'Vazio Sobrenome', nickname: '‮⁦​' });
    assert.equal((await posted(empty, uniq('oi'))).author.name, 'Vazio');
  });

  it('403 de rota so do MESTRE tem code CHAT_FORBIDDEN (o app trata tudo por code); os demais 403 mantem o proprio code', async () => {
    const put = await w.put(u.prof1.token, '/api/chat/settings', { slowModeSeconds: 5 }).expect(403);
    capture('error-forbidden', 'PUT /api/chat/settings (professor)', put);
    assert.equal(put.body.code, 'CHAT_FORBIDDEN');
    assert.equal(put.body.statusCode, 403);
    for (const call of [
      () => w.http().post('/api/chat/stickers').set(w.auth(u.prof1.token)).field('label', 'x'),
      () => w.patch(u.ana.token, '/api/chat/stickers/1', { label: 'x' }),
      () => w.del(u.monitor.token, '/api/chat/stickers/1'),
      () => w.put(u.resp.token, '/api/chat/settings', { enabled: false }),
    ]) {
      const res = await call();
      assert.equal(res.status, 403);
      assert.equal(res.body.code, 'CHAT_FORBIDDEN');
    }
    assert.equal((await say(u.resp, 'oi').expect(403)).body.code, 'CHAT_READ_ONLY', 'os outros codigos seguem');
    assert.equal((await w.get(u.ana.token, '/api/chat/moderation/reports').expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
  });

  it('evidencia: o que o AUTOR apaga sai de TODAS as visoes (janela, before, exportacao, o proprio autor) e fica so para moderadores; denunciar a apagada vale', async () => {
    const text = uniq('evidenciasecreta');
    const m = await posted(u.ana, text);
    const st = (await sticker(u.beto, 'builtin:uau').expect(201)).body as Msg;
    await w.del(u.ana.token, `/api/chat/messages/${m.id}`).expect(200);
    await w.del(u.beto.token, `/api/chat/messages/${st.id}`).expect(200);
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.id } });
    assert.deepEqual([row.status, row.body, row.stickerRef, row.evidenceBody, row.evidenceSticker], ['DELETED', null, null, text, null]);
    const srow = await prisma.chatMessage.findUniqueOrThrow({ where: { id: st.id } });
    assert.deepEqual([srow.status, srow.body, srow.stickerRef, srow.evidenceBody, srow.evidenceSticker], ['DELETED', null, null, null, 'builtin:uau']);

    // ninguem ve: janela ao vivo e pagina before, equipe incluida (rotas publicas nunca mostram a evidencia)
    const olderCursor = ((await dbMax(w.orgA)).id as number) + 1;
    for (const who of [u.ana, u.beto, u.caio, u.resp, u.monitor, u.prof1, u.mestre]) {
      const win = await live(who, '?limit=60').expect(200);
      assert.ok(!win.text.includes(text), `janela de ${who.role}`);
      assert.ok(!win.text.includes('builtin:uau'), 'figurinha apagada nao aparece');
      const page = await live(who, `?before=${olderCursor}&limit=60`).expect(200);
      assert.ok(!page.text.includes(text));
      const view = (win.body.items as Msg[]).find((x) => x.id === m.id);
      assert.ok(view, 'a apagada continua na janela como DELETED');
      assert.deepEqual([view.status, view.body, view.sticker, view.reactions], ['DELETED', null, null, []]);
      assert.deepEqual(Object.keys(view).sort(), MSG_KEYS, 'nenhum campo extra na forma publica');
    }
    const exp = await w.get(u.ana.token, '/api/auth/me/export').expect(200);
    assert.ok(!exp.text.includes(text), 'a exportacao nao devolve a evidencia nem ao proprio autor');
    const exported = (exp.body.chatMessages as Array<{ id: number; status: string; body: string | null; stickerRef: string | null }>).find((x) => x.id === m.id)!;
    assert.deepEqual([exported.status, exported.body, exported.stickerRef], ['DELETED', null, null]);
    assert.ok(!JSON.stringify(exp.body).includes('evidence'));
    // quem nao modera nao chega na evidencia (nem o autor)
    for (const who of [u.ana, u.beto, u.monitor, u.resp]) await w.get(who.token, '/api/chat/moderation/messages').expect(403);

    // moderador ve: historico recente
    const mod = await w.get(u.prof1.token, '/api/chat/moderation/messages?limit=100').expect(200);
    const items = mod.body.items as Array<Record<string, unknown> & { id: number }>;
    const item = items.find((x) => x.id === m.id)!;
    assert.deepEqual([item.status, item.body, item.deletedByAuthor, item.evidence, item.canHide, item.canRestore], ['DELETED', null, true, { type: 'TEXT', body: text }, false, false]);
    const sitem = items.find((x) => x.id === st.id)!;
    assert.deepEqual([sitem.deletedByAuthor, sitem.evidence], [true, { type: 'STICKER', stickerRef: 'builtin:uau' }]);
    capture('moderation-messages-deleted-by-author', 'GET /api/chat/moderation/messages (apagadas pelo autor)', { status: 200, body: { items: [item, sitem], nextCursor: null } });
    const normal = items.find((x) => x.status === 'PUBLISHED')!;
    assert.deepEqual([normal.deletedByAuthor, normal.evidence], [false, null]);

    // denunciar a mensagem JA apagada pelo autor e aceito e usa a evidencia no snapshot; aparece na fila
    assert.deepEqual((await w.post(u.caio.token, `/api/chat/messages/${m.id}/report`, { reason: 'OFENSIVO' }).expect(200)).body, { ok: true });
    assert.equal((await prisma.chatReport.findFirstOrThrow({ where: { messageId: m.id } })).snapshotBody, text);
    assert.deepEqual((await w.post(u.dani.token, `/api/chat/messages/${st.id}/report`, { reason: 'SPAM' }).expect(200)).body, { ok: true });
    assert.equal((await prisma.chatReport.findFirstOrThrow({ where: { messageId: st.id } })).snapshotBody, '[figurinha] builtin:uau');
    assert.equal((await w.post(u.ana.token, `/api/chat/messages/${m.id}/report`, { reason: 'SPAM' }).expect(400)).body.code, 'CHAT_VALIDATION', 'autodenuncia segue 400');
    const queue = await w.get(u.prof1.token, '/api/chat/moderation/reports?limit=50').expect(200);
    const qitems = queue.body.items as Array<Record<string, unknown>>;
    capture('moderation-reports-deleted-by-author', 'GET /api/chat/moderation/reports (mensagem apagada pelo autor)', {
      status: 200,
      body: { items: qitems.filter((i) => [m.id, st.id].includes(i.messageId as number)), nextCursor: null },
    });
    const qi = qitems.find((i) => i.messageId === m.id)!;
    assert.deepEqual([qi.messageStatus, qi.deletedByAuthor, qi.evidence, qi.snapshot], ['DELETED', true, { type: 'TEXT', body: text }, { type: 'TEXT', body: text }]);
    const qs = qitems.find((i) => i.messageId === st.id)!;
    assert.deepEqual([qs.deletedByAuthor, qs.evidence], [true, { type: 'STICKER', stickerRef: 'builtin:uau' }]);
    // denuncia de mensagem comum: sem evidencia
    const plain = await posted(u.beto, uniq());
    await w.post(u.ana.token, `/api/chat/messages/${plain.id}/report`, { reason: 'SPAM' }).expect(200);
    const q2 = ((await w.get(u.prof1.token, '/api/chat/moderation/reports?limit=50').expect(200)).body.items as Array<Record<string, unknown>>).find((i) => i.messageId === plain.id)!;
    assert.deepEqual([q2.deletedByAuthor, q2.evidence], [false, null]);
    // apagada ANTES da regra (sem evidencia): 404
    const legacy = await prisma.chatMessage.create({ data: { organizationId: w.orgA, authorUserId: u.beto.id, type: 'TEXT', status: 'DELETED' } });
    assert.equal((await w.post(u.ana.token, `/api/chat/messages/${legacy.id}/report`, { reason: 'SPAM' }).expect(404)).body.code, 'CHAT_NOT_FOUND');
    // reenviar o mesmo texto logo depois de apagar nao e "duplicata" (a apagada nao conta)
    await say(u.ana, text).expect(201);
  });

  it('ETag: o agregado e UM SELECT com dois MAX por grupo resolvidos por index-only scan (EXPLAIN) e da o mesmo resultado do aggregate do Prisma', async () => {
    await prisma.$executeRawUnsafe('ANALYZE "ChatMessage"'); // estatisticas reais (como em producao), senao o planner chuta 1 linha por grupo
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off'); // o planner so escolheria o indice com a tabela grande; aqui provamos que ELE EXISTE e serve
      return tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`EXPLAIN (FORMAT JSON) ${chatEtagQuery(w.orgA)}`);
    });
    const text = JSON.stringify(plan);
    assert.ok((text.match(/"Node Type":"Index Only Scan"/g) ?? []).length >= 2, `plano: ${text.replace(/"(Parallel Aware|Async Capable|Startup Cost|Total Cost|Plan Rows|Plan Width)":[^,]+,/g, '').slice(0, 1500)}`);
    assert.ok((text.match(/"Node Type":"Limit"/g) ?? []).length >= 2, 'ORDER BY ... LIMIT 1 (o MAX do indice): O(log n) por grupo');
    assert.ok((text.match(/"Scan Direction":"Backward"/g) ?? []).length >= 2, 'lendo o indice de tras para frente');
    assert.ok(text.includes('ChatMessage_organizationId_updatedAt_idx') && text.includes('ChatMessage_organizationId_id_idx'), 'os dois indices do contrato');
    assert.ok(!text.includes('Seq Scan'), 'sem varredura da tabela');
    const [raw] = await prisma.$queryRaw<Array<{ u: Date | null; id: number | null }>>(chatEtagQuery(w.orgA));
    const agg = await dbMax(w.orgA);
    assert.deepEqual([raw.u?.getTime(), raw.id], [agg.updatedAt?.getTime(), agg.id]);
    const empty = await prisma.organization.create({ data: { name: `E2E chat vazio ${w.stamp}`, slug: `e2e-chat-vazio-${w.stamp}` } });
    try {
      assert.deepEqual(await prisma.$queryRaw(chatEtagQuery(empty.id)), [{ u: null, id: null }], 'grupo sem mensagem: NULLs (ETag W/"0-0")');
    } finally {
      await prisma.organization.delete({ where: { id: empty.id } });
    }
  });

  it('throttle por USUARIO: no limite baixo o 429 e so de quem estourou (mesmo IP); leitura, nao lidas e escrita; corpo com code', async () => {
    await withEnv({ CHAT_READ_THROTTLE_LIMIT: '5' }, async () => {
      for (let i = 0; i < 5; i += 1) await live(u.thr5).expect(200);
      const res = await live(u.thr5).expect(429);
      capture('error-too-many-requests', 'GET /api/chat/messages (limite por usuario)', res);
      assert.equal(res.body.code, 'CHAT_TOO_MANY_REQUESTS');
      assert.equal(res.body.statusCode, 429);
      await live(u.thr8).expect(200); // outro usuario, MESMO IP: livre
    });
    await withEnv({ CHAT_UNREAD_THROTTLE_LIMIT: '3' }, async () => {
      for (let i = 0; i < 3; i += 1) await w.get(u.thr6.token, '/api/chat/unread').expect(200);
      assert.equal((await w.get(u.thr6.token, '/api/chat/unread').expect(429)).body.code, 'CHAT_TOO_MANY_REQUESTS');
      await w.get(u.thr8.token, '/api/chat/unread').expect(200);
    });
    await withEnv({ CHAT_WRITE_THROTTLE_LIMIT: '3' }, async () => {
      for (let i = 0; i < 3; i += 1) await say(u.thr7, uniq()).expect(201);
      const res = await say(u.thr7, uniq()).expect(429);
      assert.equal(res.body.code, 'CHAT_TOO_MANY_REQUESTS');
      assert.equal(await prisma.chatMessage.count({ where: { authorUserId: u.thr7.id } }), 3, 'a 4a nao gravou');
      await say(u.thr8, uniq()).expect(201); // outro usuario do mesmo IP
    });
  });

  it('teto por IP FOLGADO do polling (CHAT_POLL_IP_THROTTLE_LIMIT): um flood SEM token do mesmo IP passa a levar 429 (app novo = contador novo)', async () => {
    const app2 = await createTestApp();
    try {
      await withEnv({ CHAT_POLL_IP_THROTTLE_LIMIT: '40' }, async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 60; i += 1) statuses.push((await request(app2.getHttpServer()).get('/api/chat/messages')).status);
        assert.deepEqual(statuses.slice(0, 40), Array(40).fill(401), 'ate o teto: so o 401 normal de quem nao tem token');
        assert.deepEqual(statuses.slice(40), Array(20).fill(429), 'acima do teto: 429');
        const res = await request(app2.getHttpServer()).get('/api/chat/unread');
        assert.equal(res.status, 401, 'o contador e por rota: o outro polling segue com o seu');
      });
      // com o teto padrao (6000, 10x o global) a turma atras do mesmo NAT nao e afetada: provado no teste do polling, logo abaixo
    } finally {
      await app2.close();
    }
  });

  it('polling NAO depende do IP: mais de 600 pedidos/min do MESMO IP em /chat/messages e /chat/unread, com usuarios diferentes, sem 429', async () => {
    const users = [u.thr1, u.thr2, u.thr3, u.thr4];
    const etag = (await live(u.thr1).expect(200)).headers.etag as string;
    const started = Date.now();
    const statuses = new Map<number, number>();
    const tally = (status: number) => statuses.set(status, (statuses.get(status) ?? 0) + 1);
    let total = 0;
    for (let i = 0; i < 160; i += 1) {
      for (const who of users) {
        tally((await live(who, '', etag)).status); // 304: barato e conta igual no guard global
        total += 1;
      }
    }
    assert.ok(total > 600, `total ${total}`);
    assert.deepEqual([...statuses.keys()], [304], `so 304 (sem 429): ${JSON.stringify([...statuses])}`);
    assert.ok(Date.now() - started < 55_000, 'a prova so vale dentro da janela de 60 s do limite por IP');

    const started2 = Date.now();
    const unread = new Map<number, number>();
    for (let i = 0; i < 160; i += 1) {
      for (const who of users) {
        const status = (await w.get(who.token, '/api/chat/unread')).status;
        unread.set(status, (unread.get(status) ?? 0) + 1);
      }
    }
    assert.deepEqual([...unread.keys()], [200], `unread sem 429: ${JSON.stringify([...unread])}`);
    assert.ok(Date.now() - started2 < 55_000);
  });

  it('controle: uma rota SEM a excecao (GET /chat/settings) continua limitada por IP (600/min) com usuarios diferentes', async () => {
    // Prova que o limite por IP esta ATIVO neste ambiente (senao o teste acima nao provaria nada): 4 usuarios, ~650 pedidos.
    const users = [u.thr1, u.thr2, u.thr3, u.thr4];
    const statuses = new Map<number, number>();
    const started = Date.now();
    for (let i = 0; i < 165; i += 1) {
      for (const who of users) {
        const res = await w.get(who.token, '/api/chat/settings');
        statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
        if (res.status === 429) assert.equal(res.body.code, 'CHAT_TOO_MANY_REQUESTS');
      }
    }
    assert.ok(Date.now() - started < 55_000);
    assert.ok((statuses.get(429) ?? 0) > 0, `esperado 429 do guard global por IP: ${JSON.stringify([...statuses])}`);
    assert.ok((statuses.get(200) ?? 0) >= 500, `os primeiros ~600 passam: ${JSON.stringify([...statuses])}`);
  });
});
