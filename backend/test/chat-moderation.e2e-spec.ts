import { INestApplication } from '@nestjs/common';
import { OrgRole, PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { AnonymizationService } from '../src/interface/http/data-deletion-requests/anonymization.service';
import { ChatPurgeCronService } from '../src/jobs/chat-purge-cron.service';
import { AUDIT_ACTION_CODES } from '../src/shared/audit/audit-actions';
import { AuditService } from '../src/shared/audit/audit.service';
import { UploadReaper } from '../src/shared/uploads/upload-reaper.service';
import { UploadReferenceScanner } from '../src/shared/uploads/upload-reference-scanner';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { capture, ChatUser, ChatWorld } from './utils/chat-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * Chat do grupo, parte 2 (docs/CONTRATO_CHAT.md secoes 2, 3, 4.4, 4.5, 5 e 7): ocultar/restaurar com a hierarquia PROFESSOR x MESTRE,
 * denuncias (3 distintas ocultam sozinhas), fila e resolucao, silenciar (prazo, sem prazo, vencido), historico recente, figurinhas do
 * grupo (upload 512 px / 150 KB, limite 40, excluir), retencao (dry-run e on), LGPD (anonimizacao e exportacao) e auditoria sem texto.
 * Grupos e usuarios PROPRIOS (@e2e-chat.local; UPLOADS_DIR temporario). Limpa tudo no after() e confere por consulta.
 * `CHAT_CAPTURE_DIR=<pasta>` grava o JSON REAL das respostas para os fronts; sem a env nada e gravado.
 */
const SECRET = 'SEGREDOCHAT';

interface Msg {
  id: number;
  status: string;
  body: string | null;
  sticker: { ref: string; kind: string; url?: string | null; label?: string | null } | null;
  author: { userId: number; name: string; photo: string | null; roleLabel: string | null };
  reactions: Array<{ emoji: string; count: number; mine: boolean }>;
}

describe('Chat do grupo: moderacao, figurinhas, retencao e LGPD (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let w: ChatWorld;
  let uploadDir = '';
  const u = {} as Record<string, ChatUser>;
  let seq = 0;
  /** Texto unico SEM digitos (8+ digitos seguidos contam como telefone para o papel ALUNO). */
  const uniq = (prefix = SECRET) => `${prefix} ${(++seq + 1000).toString(26).replace(/[0-9]/g, (d) => 'qrstuvwxyz'[Number(d)])}`;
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

  const say = (who: ChatUser, body: string) => w.post(who.token, '/api/chat/messages', { type: 'TEXT', body });
  const posted = async (who: ChatUser, body = uniq()): Promise<Msg> => (await say(who, body).expect(201)).body as Msg;
  const items = async (who: ChatUser, query = '?limit=60') => (await w.get(who.token, `/api/chat/messages${query}`).expect(200)).body.items as Msg[];
  const viewOf = async (who: ChatUser, id: number): Promise<Msg> => {
    const found = (await items(who)).find((m) => m.id === id);
    assert.ok(found, `mensagem ${id} fora da janela`);
    return found;
  };
  const row = (id: number) => prisma.chatMessage.findUniqueOrThrow({ where: { id } });
  const hide = (who: ChatUser, id: number, query = '') => w.del(who.token, `/api/chat/messages/${id}${query}`);
  const restore = (who: ChatUser, id: number) => w.post(who.token, `/api/chat/messages/${id}/restore`);
  const report = (who: ChatUser, id: number, body: object = { reason: 'OFENSIVO' }) => w.post(who.token, `/api/chat/messages/${id}/report`, body);
  const resolve = (who: ChatUser, id: number, action: string) => w.post(who.token, `/api/chat/moderation/reports/${id}/resolve`, { action });
  const audits = (action: string) => prisma.auditLog.findMany({ where: { organizationId: w.orgA, action }, orderBy: { id: 'asc' } });
  const png = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 20, g: 120, b: 200, alpha: 0.6 } } }).png().toBuffer();
  const uploadSticker = (who: ChatUser, file: Buffer | null, label: string | null, filename = 'figurinha.png', contentType = 'image/png') => {
    let req = w.http().post('/api/chat/stickers').set(w.auth(who.token));
    if (label !== null) req = req.field('label', label);
    if (file) req = req.attach('file', file, { filename, contentType });
    return req;
  };
  const filesOnDisk = async () => (await fs.readdir(uploadDir)).filter((f) => /\.(webp|png|jpg)$/.test(f));

  before(async () => {
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gingapp-chat-mod-'));
    process.env.UPLOADS_DIR = uploadDir;
    app = await createTestApp();
    w = new ChatWorld(app, prisma, 'mod');
    await w.init();
    await prisma.organization.updateMany({ where: { id: { in: [w.orgA, w.orgB] } }, data: { chatSlowModeSeconds: 0 } });
    u.mestre = await w.user(w.orgA, OrgRole.MESTRE, 'mestre');
    u.mestre2 = await w.user(w.orgA, OrgRole.MESTRE, 'mestretwo');
    u.prof1 = await w.user(w.orgA, OrgRole.PROFESSOR, 'prof1');
    u.prof2 = await w.user(w.orgA, OrgRole.PROFESSOR, 'prof2');
    u.instrutor = await w.user(w.orgA, OrgRole.INSTRUTOR, 'instrutor');
    u.monitor = await w.user(w.orgA, OrgRole.MONITOR, 'monitor');
    u.ana = await w.user(w.orgA, OrgRole.ALUNO, 'ana', { nickname: 'Aninha' });
    u.beto = await w.user(w.orgA, OrgRole.ALUNO, 'beto');
    u.caio = await w.user(w.orgA, OrgRole.ALUNO, 'caio');
    u.dani = await w.user(w.orgA, OrgRole.ALUNO, 'dani');
    u.eva = await w.user(w.orgA, OrgRole.ALUNO, 'eva');
    u.resp = await w.user(w.orgA, OrgRole.RESPONSAVEL, 'resp');
    u.lgpd = await w.user(w.orgA, OrgRole.ALUNO, 'lgpd', { nickname: 'Lara' });
    u.mestreB = await w.user(w.orgB, OrgRole.MESTRE, 'mestreb');
    u.anaB = await w.user(w.orgB, OrgRole.ALUNO, 'anab');
  });

  after(async () => {
    delete process.env.UPLOADS_DIR;
    await w.cleanup();
    await fs.rm(uploadDir, { recursive: true, force: true });
    await prisma.$disconnect();
    await app.close();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Ocultar (moderador) e hierarquia
  // ---------------------------------------------------------------------------------------------------------------

  it('ocultar: moderador oculta a mensagem de aluno (HIDDEN sem corpo para todos, texto guardado, auditado sem texto); idempotente', async () => {
    const text = uniq();
    const m = await posted(u.ana, text);
    const ok = await hide(u.prof1, m.id, '?reason=spam').expect(200);
    assert.deepEqual(ok.body, { ok: true });
    const stored = await row(m.id);
    assert.deepEqual([stored.status, stored.hiddenById, stored.hiddenReason, stored.body], ['HIDDEN', u.prof1.id, 'spam', text], 'o texto fica guardado ate o purge (auditoria)');
    for (const who of [u.ana, u.beto, u.prof1, u.mestre]) {
      const view = await viewOf(who, m.id);
      assert.deepEqual([view.status, view.body, view.sticker, view.reactions], ['HIDDEN', null, null, []], who.email);
      assert.deepEqual(view.author, { userId: u.ana.id, name: 'Aninha', photo: null, roleLabel: null });
    }
    const hidden = (await w.get(u.beto.token, '/api/chat/messages?limit=60').expect(200)).body.items.find((x: Msg) => x.id === m.id);
    capture('message-hidden', 'GET /api/chat/messages (mensagem oculta por moderador)', { status: 200, body: hidden });
    assert.deepEqual((await hide(u.prof1, m.id).expect(200)).body, { ok: true });
    const rows = (await audits('CHAT_MESSAGE_HIDE')).filter((r) => r.resourceId === String(m.id));
    assert.equal(rows.length, 1, 'idempotente: nao audita de novo');
    assert.equal(rows[0].userId, u.prof1.id);
    assert.equal(rows[0].resource, 'chat_message');
    assert.ok(!JSON.stringify(rows[0].metadata).includes(SECRET) && !JSON.stringify(rows[0].metadata).includes('spam'), 'sem texto da mensagem nem o motivo livre');
    assert.equal((await hide(u.prof1, m.id, `?reason=${'x'.repeat(41)}`).expect(400)).body.code, 'CHAT_VALIDATION');
  });

  it('hierarquia: PROFESSOR/INSTRUTOR nao ocultam MESTRE/PROFESSOR/INSTRUTOR (403 CHAT_MODERATION_NOT_ALLOWED); MESTRE oculta todos; monitor/aluno nao moderam', async () => {
    const mestre = await posted(u.mestre);
    const prof1 = await posted(u.prof1);
    const prof2 = await posted(u.prof2);
    const instrutor = await posted(u.instrutor);
    const monitor = await posted(u.monitor);
    const aluno = await posted(u.ana);
    for (const [actor, target, name] of [
      [u.prof1, mestre, 'prof->mestre'], [u.prof1, prof2, 'prof->prof'], [u.prof1, instrutor, 'prof->instrutor'],
      [u.instrutor, mestre, 'instrutor->mestre'], [u.instrutor, prof1, 'instrutor->prof'], [u.prof2, mestre, 'prof2->mestre'],
    ] as const) {
      const res = await hide(actor, target.id).expect(403);
      assert.equal(res.body.code, 'CHAT_MODERATION_NOT_ALLOWED', name);
      assert.equal((await row(target.id)).status, 'PUBLISHED', `${name}: nada mudou`);
    }
    capture('error-moderation-not-allowed', 'DELETE /api/chat/messages/:id (professor tentando ocultar o mestre)', await hide(u.prof1, mestre.id));
    // quem nao e protegido
    await hide(u.prof1, monitor.id).expect(200);
    await hide(u.instrutor, aluno.id).expect(200);
    // o MESTRE oculta professor e instrutor
    await hide(u.mestre, prof1.id).expect(200);
    await hide(u.mestre, instrutor.id).expect(200);
    assert.deepEqual((await row(prof1.id)).hiddenById, u.mestre.id);
    // o autor apaga a propria sem depender de papel (MESTRE incluso: vira DELETED, nao HIDDEN)
    await hide(u.mestre, mestre.id).expect(200);
    assert.equal((await row(mestre.id)).status, 'DELETED');
    await hide(u.prof2, prof2.id).expect(200);
    assert.equal((await row(prof2.id)).status, 'DELETED');
    // monitor/aluno/responsavel nao moderam
    const other = await posted(u.beto);
    for (const who of [u.monitor, u.ana, u.resp]) assert.equal((await hide(who, other.id).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED', who.role);
    assert.equal((await row(other.id)).status, 'PUBLISHED');
  });

  it('restaurar: so HIDDEN; o que o MESTRE ocultou so o MESTRE restaura; 409 em PUBLISHED/DELETED; 404 inexistente; aluno 403; auditado', async () => {
    const byMestre = await posted(u.ana);
    const byProf = await posted(u.beto);
    await hide(u.mestre, byMestre.id).expect(200);
    await hide(u.prof1, byProf.id).expect(200);
    for (const who of [u.prof1, u.prof2, u.instrutor]) {
      assert.equal((await restore(who, byMestre.id).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED', `${who.role} nao restaura o que o MESTRE ocultou`);
    }
    assert.equal((await row(byMestre.id)).status, 'HIDDEN');
    const back = await restore(u.mestre, byMestre.id).expect(200);
    capture('message-restored', 'POST /api/chat/messages/:id/restore', back);
    assert.equal(back.body.status, 'PUBLISHED');
    assert.equal(back.body.body, byMestre.body, 'o texto guardado volta');
    assert.equal(back.body.author.name, 'Aninha');
    assert.deepEqual([(await row(byMestre.id)).hiddenById, (await row(byMestre.id)).hiddenReason], [null, null]);
    assert.equal((await restore(u.instrutor, byProf.id).expect(200)).body.status, 'PUBLISHED', 'outro moderador restaura o que o PROFESSOR ocultou');

    assert.equal((await restore(u.mestre, byMestre.id).expect(409)).body.code, 'CHAT_INVALID_STATE', 'PUBLISHED');
    const deleted = await posted(u.caio);
    await w.del(u.caio.token, `/api/chat/messages/${deleted.id}`).expect(200);
    assert.equal((await restore(u.mestre, deleted.id).expect(409)).body.code, 'CHAT_INVALID_STATE', 'DELETED (apagada pelo autor) nao volta');
    assert.equal((await row(deleted.id)).status, 'DELETED');
    assert.equal((await restore(u.mestre, 2_147_483_000).expect(404)).body.code, 'CHAT_NOT_FOUND');
    for (const who of [u.ana, u.monitor, u.resp]) await restore(who, byMestre.id).expect(403);
    const rows = (await audits('CHAT_MESSAGE_RESTORE')).map((r) => r.resourceId);
    assert.ok(rows.includes(String(byMestre.id)) && rows.includes(String(byProf.id)));
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Denuncias
  // ---------------------------------------------------------------------------------------------------------------

  it('denunciar: 1 por usuario por mensagem (repetida = 200 sem gravar), autodenuncia = 400, validacao estrita, so PUBLISHED do proprio grupo', async () => {
    const m = await posted(u.beto, uniq(`${SECRET} mensagem denunciada`));
    const note = `nota privada ${SECRET}`;
    const first = await report(u.ana, m.id, { reason: 'OFENSIVO', note }).expect(200);
    assert.deepEqual(first.body, { ok: true });
    const stored = await prisma.chatReport.findMany({ where: { messageId: m.id } });
    assert.equal(stored.length, 1);
    assert.deepEqual([stored[0].reporterUserId, stored[0].messageAuthorId, stored[0].status, stored[0].reason, stored[0].note, stored[0].snapshotBody], [u.ana.id, u.beto.id, 'OPEN', 'OFENSIVO', note, m.body], 'snapshot do texto no momento da denuncia');
    assert.deepEqual((await report(u.ana, m.id, { reason: 'SPAM' }).expect(200)).body, { ok: true });
    assert.equal(await prisma.chatReport.count({ where: { messageId: m.id } }), 1, 'repetida nao grava');

    const self = await report(u.beto, m.id).expect(400);
    assert.equal(self.body.code, 'CHAT_VALIDATION');
    for (const body of [{}, { reason: 'XYZ' }, { reason: 'SPAM', note: 'x'.repeat(301) }, { reason: 'SPAM', extra: 1 }, { reason: 'SPAM', note: 5 }]) {
      assert.equal((await report(u.caio, m.id, body).expect(400)).body.code, 'CHAT_VALIDATION', JSON.stringify(body).slice(0, 60));
    }
    for (const reason of ['OFENSIVO', 'IMPROPRIO', 'SPAM', 'CONTATO', 'OUTRO']) {
      const other = await posted(u.beto);
      await report(u.dani, other.id, { reason }).expect(200);
    }
    // oculta, apagada, inexistente e de outro grupo: o mesmo 404
    const hiddenOne = await posted(u.beto);
    await hide(u.prof1, hiddenOne.id).expect(200);
    const foreign = await posted(u.anaB);
    const ghost = await report(u.ana, 2_147_483_000).expect(404);
    for (const id of [hiddenOne.id, foreign.id]) assert.deepEqual((await report(u.ana, id).expect(404)).body, ghost.body);
    assert.equal(await prisma.chatReport.count({ where: { messageId: { in: [hiddenOne.id, foreign.id] } } }), 0);
    // a apagada pelo PROPRIO autor vale (decisao do dono): usa a evidencia no snapshot
    const deletedOne = await posted(u.beto);
    await w.del(u.beto.token, `/api/chat/messages/${deletedOne.id}`).expect(200);
    assert.deepEqual((await report(u.ana, deletedOne.id).expect(200)).body, { ok: true });
    assert.equal((await prisma.chatReport.findFirstOrThrow({ where: { messageId: deletedOne.id } })).snapshotBody, deletedOne.body);
    // quem esta silenciado ainda pode denunciar (so le/denuncia)
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.eva.id, mutedById: u.mestre.id, until: null } });
    await report(u.eva, m.id, { reason: 'SPAM' }).expect(200);
    await prisma.chatMute.deleteMany({ where: { userId: u.eva.id } });
  });

  it('3 denuncias DISTINTAS abertas ocultam sozinhas (REPORTS); a trilha nao leva denunciante nem texto; a fila nao mostra quem denunciou', async () => {
    const text = uniq(`${SECRET} conteudo a ser denunciado`);
    const m = await posted(u.beto, text);
    await report(u.ana, m.id, { reason: 'OFENSIVO', note: `nota da ana ${SECRET}` }).expect(200);
    assert.equal((await row(m.id)).status, 'PUBLISHED', '1 denuncia nao oculta');
    await report(u.caio, m.id, { reason: 'SPAM' }).expect(200);
    assert.equal((await row(m.id)).status, 'PUBLISHED', '2 denuncias nao ocultam');
    await new Promise((r) => setTimeout(r, 5));
    await report(u.dani, m.id, { reason: 'CONTATO', note: `pediu telefone ${SECRET}` }).expect(200);
    const stored = await row(m.id);
    assert.deepEqual([stored.status, stored.hiddenReason, stored.hiddenById], ['HIDDEN', 'REPORTS', null]);
    assert.deepEqual((await viewOf(u.eva, m.id)).body, null, 'some do chat para todos');

    const rows = (await audits('CHAT_MESSAGE_REPORT')).filter((r) => r.resourceId === String(m.id));
    assert.equal(rows.length, 3);
    for (const r of rows) {
      assert.equal(r.userId, null, 'denunciante protegido: sem usuario');
      assert.equal(r.ipAddress, null, 'denunciante protegido: sem IP');
      assert.equal(r.organizationId, w.orgA);
      assert.ok(!JSON.stringify(r.metadata).includes(SECRET) && !JSON.stringify(r.metadata).includes(text), 'sem texto nem nota');
    }
    assert.deepEqual(rows.map((r) => (r.metadata as { autoHidden: boolean }).autoHidden), [false, false, true]);

    const queue = await w.get(u.prof1.token, '/api/chat/moderation/reports').expect(200);
    capture('moderation-reports', 'GET /api/chat/moderation/reports', queue);
    const item = (queue.body.items as Array<Record<string, unknown>>).find((i) => i.messageId === m.id)!;
    assert.deepEqual(Object.keys(item).sort(), ['author', 'count', 'deletedByAuthor', 'evidence', 'id', 'messageId', 'messageStatus', 'note', 'reason', 'reportedAt', 'snapshot', 'status']);
    assert.equal(item.count, 3);
    assert.equal(item.status, 'OPEN');
    assert.equal(item.messageStatus, 'HIDDEN');
    assert.equal(item.reason, 'CONTATO', 'a denuncia mais recente do grupo');
    assert.equal(item.note, `pediu telefone ${SECRET}`);
    assert.deepEqual(item.snapshot, { type: 'TEXT', body: text });
    assert.deepEqual(item.author, { userId: u.beto.id, name: 'Beto', photo: null, roleLabel: 'Aluno' });
    assert.ok(!Number.isNaN(Date.parse(item.reportedAt as string)));
    for (const reporter of [u.ana, u.caio, u.dani]) {
      assert.ok(!queue.text.includes(reporter.email), 'e-mail do denunciante');
      assert.ok(!queue.text.includes(`"userId":${reporter.id},`), 'denunciante fora da resposta');
    }
    assert.ok(!queue.text.includes('reporter'));
    assert.ok(!queue.text.includes(`nota da ana`), 'so a nota mais recente');
    assert.deepEqual(Object.keys(queue.body).sort(), ['items', 'nextCursor']);
    // o aluno nao ve a fila
    for (const who of [u.ana, u.monitor, u.resp]) assert.equal((await w.get(who.token, '/api/chat/moderation/reports').expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    // o snapshot sobrevive a exclusao do autor
    await w.del(u.beto.token, `/api/chat/messages/${m.id}`).expect(200);
    assert.equal((await row(m.id)).status, 'HIDDEN', 'o autor nao apaga o que ja esta oculto (guarda a evidencia)');
  });

  it('fila de denuncias: paginacao por cursor, filtro de status, cursor/status invalidos; resolver DISMISS e HIDE com a hierarquia', async () => {
    const reported = async (author: ChatUser, by: ChatUser = u.ana) => {
      const m = await posted(author, uniq(`${SECRET} fila`));
      await report(by, m.id, { reason: 'IMPROPRIO' }).expect(200);
      await new Promise((r) => setTimeout(r, 3));
      return m;
    };
    // limpa o que sobrou das fases anteriores: so as 4 mensagens abaixo + a do teste anterior
    const mestreMsg = await reported(u.mestre);
    const r1 = await reported(u.caio);
    const r2 = await reported(u.caio, u.dani);
    const r3 = await reported(u.beto);
    const open = await w.get(u.mestre.token, '/api/chat/moderation/reports?limit=50').expect(200);
    const ids = (open.body.items as Array<{ messageId: number }>).map((i) => i.messageId);
    assert.deepEqual(ids.slice(0, 4), [r3.id, r2.id, r1.id, mestreMsg.id], 'da denuncia mais recente para a mais antiga');
    assert.equal(new Set(ids).size, ids.length, 'uma linha por mensagem');

    const page1 = await w.get(u.mestre.token, '/api/chat/moderation/reports?limit=2').expect(200);
    assert.deepEqual((page1.body.items as Array<{ messageId: number }>).map((i) => i.messageId), [r3.id, r2.id]);
    assert.equal(typeof page1.body.nextCursor, 'string');
    const page2 = await w.get(u.mestre.token, `/api/chat/moderation/reports?limit=2&cursor=${page1.body.nextCursor}`).expect(200);
    assert.deepEqual((page2.body.items as Array<{ messageId: number }>).map((i) => i.messageId), [r1.id, mestreMsg.id]);
    let cursor: string | null = page1.body.nextCursor;
    const walked: number[] = (page1.body.items as Array<{ messageId: number }>).map((i) => i.messageId);
    for (let i = 0; cursor && i < 20; i += 1) {
      const page = await w.get(u.mestre.token, `/api/chat/moderation/reports?limit=2&cursor=${cursor}`).expect(200);
      walked.push(...(page.body.items as Array<{ messageId: number }>).map((x) => x.messageId));
      cursor = page.body.nextCursor;
    }
    assert.deepEqual(walked, ids, 'a paginacao cobre a fila inteira, sem repetir');
    assert.equal((await w.get(u.mestre.token, '/api/chat/moderation/reports?cursor=abc').expect(400)).body.code, 'CHAT_INVALID_CURSOR');
    assert.equal((await w.get(u.mestre.token, '/api/chat/moderation/reports?cursor=0').expect(400)).body.code, 'CHAT_INVALID_CURSOR');
    assert.equal((await w.get(u.mestre.token, '/api/chat/moderation/reports?status=XYZ').expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await w.get(u.mestre.token, '/api/chat/moderation/reports?limit=51').expect(400)).body.code, 'CHAT_VALIDATION');

    // HIDE por PROFESSOR numa mensagem comum: oculta e as denuncias viram ACTIONED
    assert.deepEqual((await resolve(u.prof1, r1.id, 'HIDE').expect(200)).body, { ok: true });
    const hiddenRow = await row(r1.id);
    assert.deepEqual([hiddenRow.status, hiddenRow.hiddenById, hiddenRow.hiddenReason], ['HIDDEN', u.prof1.id, 'MODERATOR']);
    const actioned = await prisma.chatReport.findMany({ where: { messageId: r1.id } });
    assert.deepEqual(actioned.map((r) => [r.status, r.resolvedById]), [['ACTIONED', u.prof1.id]]);
    assert.ok(actioned[0].resolvedAt);
    // HIDE por PROFESSOR na mensagem do MESTRE: 403 e nada muda
    const denied = await resolve(u.prof1, mestreMsg.id, 'HIDE').expect(403);
    assert.equal(denied.body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal((await row(mestreMsg.id)).status, 'PUBLISHED');
    assert.equal(await prisma.chatReport.count({ where: { messageId: mestreMsg.id, status: 'OPEN' } }), 1);
    // DISMISS (qualquer moderador): as denuncias viram DISMISSED e a mensagem fica
    assert.deepEqual((await resolve(u.prof1, mestreMsg.id, 'DISMISS').expect(200)).body, { ok: true });
    assert.equal((await row(mestreMsg.id)).status, 'PUBLISHED');
    assert.equal(await prisma.chatReport.count({ where: { messageId: mestreMsg.id, status: 'DISMISSED' } }), 1);
    // o autor apaga a propria depois de denunciada: a fila guarda o snapshot e mostra o estado atual
    await w.del(u.beto.token, `/api/chat/messages/${r3.id}`).expect(200);
    const afterDelete = ((await w.get(u.prof2.token, '/api/chat/moderation/reports').expect(200)).body.items as Array<{ messageId: number; messageStatus: string; snapshot: { body: string } }>).find((i) => i.messageId === r3.id)!;
    assert.deepEqual([afterDelete.messageStatus, afterDelete.snapshot.body], ['DELETED', r3.body]);

    const dismissedList = await w.get(u.mestre.token, '/api/chat/moderation/reports?status=DISMISSED').expect(200);
    assert.ok((dismissedList.body.items as Array<{ messageId: number }>).some((i) => i.messageId === mestreMsg.id));
    const actionedList = await w.get(u.mestre.token, '/api/chat/moderation/reports?status=ACTIONED').expect(200);
    assert.ok((actionedList.body.items as Array<{ messageId: number; status: string; messageStatus: string }>).some((i) => i.messageId === r1.id && i.status === 'ACTIONED' && i.messageStatus === 'HIDDEN'));

    // sem denuncia aberta / inexistente = 404; acao invalida = 400; aluno = 403
    assert.equal((await resolve(u.mestre, r1.id, 'DISMISS').expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await resolve(u.mestre, 2_147_483_000, 'HIDE').expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await resolve(u.mestre, r2.id, 'APAGAR').expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await w.post(u.mestre.token, `/api/chat/moderation/reports/${r2.id}/resolve`, {}).expect(400)).body.code, 'CHAT_VALIDATION');
    for (const who of [u.ana, u.monitor, u.resp]) await resolve(who, r2.id, 'HIDE').expect(403);
    assert.equal((await row(r2.id)).status, 'PUBLISHED');
    const resolved = await audits('CHAT_REPORT_RESOLVE');
    assert.ok(resolved.length >= 2);
    for (const r of resolved) assert.ok(!JSON.stringify(r.metadata).includes(SECRET));
    assert.deepEqual(resolved.map((r) => (r.metadata as { action: string }).action).slice(0, 2), ['HIDE', 'DISMISS']);
  });

  it('DISMISS devolve a mensagem ocultada SO pelas denuncias; a ocultada por moderador continua oculta; depois do DISMISS a contagem recomeca', async () => {
    const auto = await posted(u.beto);
    for (const who of [u.ana, u.caio, u.dani]) await report(who, auto.id).expect(200);
    assert.equal((await row(auto.id)).status, 'HIDDEN');
    await resolve(u.prof1, auto.id, 'DISMISS').expect(200);
    const back = await row(auto.id);
    assert.deepEqual([back.status, back.hiddenReason, back.hiddenById], ['PUBLISHED', null, null]);
    assert.equal(await prisma.chatReport.count({ where: { messageId: auto.id, status: 'DISMISSED' } }), 3);
    // reportar de novo (outro usuario): 1 aberta, nao oculta
    await report(u.monitor, auto.id).expect(200);
    assert.equal((await row(auto.id)).status, 'PUBLISHED');
    // moderador oculta + denuncias abertas: DISMISS nao a traz de volta
    const manual = await posted(u.beto);
    await report(u.ana, manual.id).expect(200);
    await hide(u.prof1, manual.id).expect(200);
    assert.equal(await prisma.chatReport.count({ where: { messageId: manual.id, status: 'ACTIONED' } }), 1, 'ocultar resolve as denuncias abertas');
    const manual2 = await posted(u.beto);
    await hide(u.prof1, manual2.id).expect(200);
    await report(u.ana, manual2.id).expect(404); // ja oculta
    // restaurar uma ocultada por moderador dispensa as abertas
    const reportedThenHidden = await posted(u.caio);
    await report(u.ana, reportedThenHidden.id).expect(200);
    await prisma.chatMessage.update({ where: { id: reportedThenHidden.id }, data: { status: 'HIDDEN', hiddenById: u.prof1.id, hiddenReason: 'MODERATOR' } });
    await restore(u.prof2, reportedThenHidden.id).expect(200);
    assert.equal(await prisma.chatReport.count({ where: { messageId: reportedThenHidden.id, status: 'OPEN' } }), 0);
    assert.equal(await prisma.chatReport.count({ where: { messageId: reportedThenHidden.id, status: 'DISMISSED' } }), 1);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Silenciar
  // ---------------------------------------------------------------------------------------------------------------

  it('silenciar com prazo: le mas nao escreve nem reage (403 CHAT_MUTED com until); settings mostra; lista de silenciados; auditado sem motivo', async () => {
    const res = await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.ana.id, minutes: 30, reason: `motivo ${SECRET}` }).expect(200);
    capture('mute-create', 'POST /api/chat/mutes', res);
    assert.deepEqual(Object.keys(res.body).sort(), ['createdAt', 'mutedBy', 'name', 'photo', 'reason', 'until', 'userId']);
    assert.equal(res.body.userId, u.ana.id);
    assert.equal(res.body.name, 'Aninha');
    assert.deepEqual(res.body.mutedBy, { name: 'Prof1' });
    const until = Date.parse(res.body.until);
    assert.ok(Math.abs(until - (Date.now() + 30 * 60_000)) < 30_000, 'ate daqui a 30 minutos');

    const blocked = await w.post(u.ana.token, '/api/chat/messages', { type: 'TEXT', body: uniq() }).expect(403);
    capture('error-muted', 'POST /api/chat/messages (silenciado)', blocked);
    assert.equal(blocked.body.code, 'CHAT_MUTED');
    assert.equal(blocked.body.until, res.body.until);
    assert.equal((await w.post(u.ana.token, '/api/chat/messages', { type: 'STICKER', sticker: 'builtin:axe' }).expect(403)).body.code, 'CHAT_MUTED');
    const target = await posted(u.beto);
    assert.equal((await w.post(u.ana.token, `/api/chat/messages/${target.id}/reactions`, { emoji: '👍' }).expect(403)).body.code, 'CHAT_MUTED');
    // le normalmente, apaga a propria, denuncia e marca como lido
    await w.get(u.ana.token, '/api/chat/messages').expect(200);
    await w.get(u.ana.token, '/api/chat/unread').expect(200);
    await w.post(u.ana.token, '/api/chat/read', { lastId: 1 }).expect(200);
    await report(u.ana, target.id).expect(200);
    const settings = (await w.get(u.ana.token, '/api/chat/settings').expect(200)).body;
    assert.deepEqual([settings.enabled, settings.canRead, settings.canPost, settings.muted, settings.mutedUntil], [true, true, false, true, res.body.until]);
    assert.equal((await w.get(u.beto.token, '/api/chat/settings').expect(200)).body.muted, false);
    await say(u.beto, uniq()).expect(201); // os outros seguem escrevendo

    const list = await w.get(u.prof2.token, '/api/chat/mutes').expect(200);
    capture('mutes', 'GET /api/chat/mutes', list);
    const mine = (list.body as Array<{ userId: number }>).find((x) => x.userId === u.ana.id);
    assert.ok(mine);
    assert.equal(list.text.includes(u.ana.email), false);
    const rows = await audits('CHAT_USER_MUTE');
    assert.ok(rows.length >= 1);
    assert.ok(!JSON.stringify(rows[0].metadata).includes(SECRET), 'o motivo livre nao vai para a trilha');
    assert.equal(rows[0].resourceId, String(u.ana.id));
    assert.equal((rows[0].metadata as { minutes: number }).minutes, 30);

    // desfazer: PROFESSOR libera o que o PROFESSOR silenciou
    assert.deepEqual((await w.del(u.prof2.token, `/api/chat/mutes/${u.ana.id}`).expect(200)).body, { ok: true });
    await say(u.ana, uniq()).expect(201);
    assert.equal((await w.del(u.prof2.token, `/api/chat/mutes/${u.ana.id}`).expect(404)).body.code, 'CHAT_NOT_FOUND', 'ja liberada');
    assert.equal((await audits('CHAT_USER_UNMUTE')).length, 1);
  });

  it('silenciar sem prazo (minutes ausente/null) e o que o MESTRE silenciou so o MESTRE troca/libera; hierarquia e validacao', async () => {
    for (const body of [{ userId: u.caio.id }, { userId: u.caio.id, minutes: null }]) {
      const res = await w.post(u.mestre.token, '/api/chat/mutes', body).expect(200);
      assert.equal(res.body.until, null, JSON.stringify(body));
    }
    const settings = (await w.get(u.caio.token, '/api/chat/settings').expect(200)).body;
    assert.deepEqual([settings.canPost, settings.muted, settings.mutedUntil], [false, true, null], 'sem prazo: muted true com mutedUntil null');
    const blocked = await say(u.caio, uniq()).expect(403);
    assert.equal(blocked.body.code, 'CHAT_MUTED');
    assert.equal(blocked.body.until, null);
    // o que o MESTRE aplicou: PROFESSOR/INSTRUTOR nao trocam nem liberam; outro MESTRE sim
    assert.equal((await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.caio.id, minutes: 5 }).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal((await w.del(u.instrutor.token, `/api/chat/mutes/${u.caio.id}`).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal((await say(u.caio, uniq()).expect(403)).body.code, 'CHAT_MUTED');
    await w.del(u.mestre2.token, `/api/chat/mutes/${u.caio.id}`).expect(200);
    await say(u.caio, uniq()).expect(201);

    // hierarquia do silencio
    for (const target of [u.mestre, u.mestre2, u.prof2, u.instrutor]) {
      assert.equal((await w.post(u.prof1.token, '/api/chat/mutes', { userId: target.id }).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED', `prof->${target.role}`);
    }
    assert.equal((await w.post(u.instrutor.token, '/api/chat/mutes', { userId: u.prof1.id }).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal(await prisma.chatMute.count({ where: { userId: { in: [u.mestre.id, u.prof2.id, u.instrutor.id, u.prof1.id] } } }), 0);
    await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.monitor.id, minutes: 5 }).expect(200);
    await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.resp.id, minutes: 5 }).expect(200);
    // o MESTRE silencia professor/instrutor, mas nao a si
    await w.post(u.mestre.token, '/api/chat/mutes', { userId: u.prof2.id, minutes: 5 }).expect(200);
    assert.equal((await say(u.prof2, uniq()).expect(403)).body.code, 'CHAT_MUTED');
    assert.equal((await w.post(u.mestre.token, '/api/chat/mutes', { userId: u.mestre.id }).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    assert.equal((await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.prof1.id }).expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    // quem nao e do grupo (outro grupo ou inexistente) = 404
    assert.equal((await w.post(u.mestre.token, '/api/chat/mutes', { userId: u.anaB.id }).expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await w.post(u.mestre.token, '/api/chat/mutes', { userId: 2_147_483_000 }).expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal(await prisma.chatMute.count({ where: { organizationId: w.orgB } }), 0);
    // validacao: minutos 5..43200
    for (const body of [{ userId: u.beto.id, minutes: 4 }, { userId: u.beto.id, minutes: 43_201 }, { userId: u.beto.id, minutes: 1.5 }, { userId: u.beto.id, minutes: 'x' }, { userId: 0 }, {}, { userId: u.beto.id, extra: 1 }, { userId: u.beto.id, reason: 'x'.repeat(121) }]) {
      assert.equal((await w.post(u.mestre.token, '/api/chat/mutes', body).expect(400)).body.code, 'CHAT_VALIDATION', JSON.stringify(body));
    }
    for (const body of [{ userId: u.beto.id, minutes: 5 }, { userId: u.beto.id, minutes: 43_200 }]) await w.post(u.mestre.token, '/api/chat/mutes', body).expect(200);
    // quem nao modera nao silencia nem lista
    for (const who of [u.monitor, u.ana, u.resp]) {
      await w.post(who.token, '/api/chat/mutes', { userId: u.beto.id }).expect(403);
      await w.get(who.token, '/api/chat/mutes').expect(403);
      await w.del(who.token, `/api/chat/mutes/${u.beto.id}`).expect(403);
    }
    await prisma.chatMute.deleteMany({ where: { organizationId: w.orgA } });
  });

  it('silencio VENCIDO vale como inexistente: escreve, some da lista e das configuracoes, nao ha o que liberar', async () => {
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.dani.id, mutedById: u.mestre.id, until: new Date(Date.now() - 60_000), reason: 'vencido' } });
    const settings = (await w.get(u.dani.token, '/api/chat/settings').expect(200)).body;
    assert.deepEqual([settings.canPost, settings.muted, settings.mutedUntil], [true, false, null]);
    await say(u.dani, uniq()).expect(201);
    const list = (await w.get(u.mestre.token, '/api/chat/mutes').expect(200)).body as Array<{ userId: number }>;
    assert.ok(!list.some((x) => x.userId === u.dani.id));
    assert.equal((await w.del(u.mestre.token, `/api/chat/mutes/${u.dani.id}`).expect(404)).body.code, 'CHAT_NOT_FOUND');
    // um silencio novo substitui o vencido (upsert)
    await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.dani.id, minutes: 5 }).expect(200);
    assert.equal((await say(u.dani, uniq()).expect(403)).body.code, 'CHAT_MUTED');
    assert.equal(await prisma.chatMute.count({ where: { userId: u.dani.id } }), 1);
    await w.del(u.prof1.token, `/api/chat/mutes/${u.dani.id}`).expect(200);
    // silencio por prazo que vence "agora": o relogio libera sozinho
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.dani.id, mutedById: u.prof1.id, until: new Date(Date.now() + 700) } });
    assert.equal((await say(u.dani, uniq()).expect(403)).body.code, 'CHAT_MUTED');
    await new Promise((r) => setTimeout(r, 900));
    await say(u.dani, uniq()).expect(201);
    await prisma.chatMute.deleteMany({ where: { organizationId: w.orgA } });
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Historico recente do painel
  // ---------------------------------------------------------------------------------------------------------------

  it('mensagens recentes (painel): ultimas 200, da mais nova para a mais antiga, com HIDDEN/DELETED sem corpo, canHide/canRestore e busca', async () => {
    const zebra = await posted(u.beto, `${SECRET} zebra azul`);
    const toHide = await posted(u.caio, uniq());
    await hide(u.prof1, toHide.id).expect(200);
    const mestreOne = await posted(u.mestre);
    const hiddenByMestre = await posted(u.beto);
    await hide(u.mestre, hiddenByMestre.id).expect(200);
    const deleted = await posted(u.dani);
    await w.del(u.dani.token, `/api/chat/messages/${deleted.id}`).expect(200);
    await w.seedMessages(w.orgA, u.caio.id, 215, 'historico');

    const total: Array<Record<string, unknown> & { id: number }> = [];
    let cursor: string | null = null;
    let first: { status: number; body: unknown } | null = null;
    for (let i = 0; i < 5; i += 1) {
      const query: string = cursor ? `&cursor=${cursor}` : '';
      const res = await w.get(u.prof1.token, `/api/chat/moderation/messages?limit=100${query}`).expect(200);
      if (!first) first = res;
      assert.deepEqual(Object.keys(res.body).sort(), ['items', 'nextCursor']);
      total.push(...res.body.items);
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    capture('moderation-messages', 'GET /api/chat/moderation/messages (primeiros 8 itens)', { status: 200, body: { items: (first!.body as { items: unknown[] }).items.slice(0, 8), nextCursor: (first!.body as { nextCursor: unknown }).nextCursor } });
    assert.equal(total.length, 200, 'a janela e de 200 mensagens');
    assert.equal(cursor, null);
    const ids = total.map((m) => m.id);
    assert.deepEqual(ids, [...ids].sort((a, b) => b - a), 'decrescente');
    assert.equal(new Set(ids).size, 200);
    for (const m of total) {
      assert.deepEqual(Object.keys(m).sort(), ['author', 'body', 'canHide', 'canRestore', 'clientMsgId', 'createdAt', 'deletedByAuthor', 'evidence', 'hiddenBy', 'id', 'mine', 'reactions', 'status', 'sticker', 'type']);
    }

    // a busca olha so o texto das PUBLICADAS recentes
    const found = await w.get(u.prof1.token, `/api/chat/moderation/messages?q=${encodeURIComponent('ZEBRA')}`).expect(200);
    assert.deepEqual(found.body.items.map((m: { id: number }) => m.id), [], 'zebra ficou antes da janela de 200 (215 mensagens novas)');
    const recent = await posted(u.beto, `${SECRET} girafa laranja`);
    const found2 = await w.get(u.prof1.token, `/api/chat/moderation/messages?q=${encodeURIComponent('GIRAFA')}`).expect(200);
    assert.deepEqual(found2.body.items.map((m: { id: number }) => m.id), [recent.id]);
    assert.equal(found2.body.items[0].body, `${SECRET} girafa laranja`);
    assert.deepEqual([found2.body.items[0].canHide, found2.body.items[0].canRestore, found2.body.items[0].hiddenBy], [true, false, null]);
    assert.equal(zebra.status, 'PUBLISHED');

    // flags por papel (as 5 mais novas do mestre/hidden etc. ficam fora da janela; cria de novo)
    const mine = await posted(u.mestre);
    const hid1 = await posted(u.beto);
    await hide(u.prof1, hid1.id).expect(200);
    const hid2 = await posted(u.beto);
    await hide(u.mestre, hid2.id).expect(200);
    const del = await posted(u.dani);
    await w.del(u.dani.token, `/api/chat/messages/${del.id}`).expect(200);
    const asProf = (await w.get(u.prof2.token, '/api/chat/moderation/messages?limit=20').expect(200)).body.items as Array<Record<string, unknown> & { id: number }>;
    const by = (id: number) => asProf.find((m) => m.id === id)!;
    assert.deepEqual([by(mine.id).canHide, by(mine.id).canRestore], [false, false], 'professor nao oculta mensagem do MESTRE');
    assert.deepEqual([by(hid1.id).status, by(hid1.id).body, by(hid1.id).hiddenBy, by(hid1.id).canHide, by(hid1.id).canRestore], ['HIDDEN', null, 'MODERATOR', false, true]);
    assert.deepEqual([by(hid2.id).hiddenBy, by(hid2.id).canRestore], ['MODERATOR', false], 'o que o MESTRE ocultou o professor nao restaura');
    assert.deepEqual([by(del.id).status, by(del.id).body, by(del.id).canHide, by(del.id).canRestore], ['DELETED', null, false, false]);
    const asMestre = (await w.get(u.mestre.token, '/api/chat/moderation/messages?limit=20').expect(200)).body.items as Array<Record<string, unknown> & { id: number }>;
    assert.deepEqual([asMestre.find((m) => m.id === hid2.id)!.canRestore, asMestre.find((m) => m.id === mine.id)!.canHide], [true, false], 'MESTRE restaura; nao "oculta" a propria (apaga)');
    // erros e papeis
    assert.equal((await w.get(u.prof1.token, '/api/chat/moderation/messages?cursor=abc').expect(400)).body.code, 'CHAT_INVALID_CURSOR');
    assert.equal((await w.get(u.prof1.token, '/api/chat/moderation/messages?limit=101').expect(400)).body.code, 'CHAT_VALIDATION');
    for (const who of [u.ana, u.monitor, u.resp]) assert.equal((await w.get(who.token, '/api/chat/moderation/messages').expect(403)).body.code, 'CHAT_MODERATION_NOT_ALLOWED');
    // outro grupo: nunca aparece
    const foreign = await posted(u.anaB, `${SECRET} do grupo B`);
    const listA = await w.get(u.mestre.token, '/api/chat/moderation/messages?limit=100').expect(200);
    assert.ok(!listA.body.items.some((m: { id: number }) => m.id === foreign.id));
    assert.ok(mestreOne.id > 0 && hiddenByMestre.id > 0 && deleted.id > 0);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Figurinhas do grupo
  // ---------------------------------------------------------------------------------------------------------------

  it('figurinha do grupo: upload do MESTRE vira WebP <= 512 px e <= 150 KB, sem EXIF, arquivo no disco; lista, envio e auditoria', async () => {
    const created = await uploadSticker(u.mestre, await png(900, 700), 'Axé do grupo').expect(201);
    capture('sticker-create', 'POST /api/chat/stickers (multipart file + label)', created);
    assert.deepEqual(Object.keys(created.body).sort(), ['active', 'id', 'label', 'sortOrder', 'url']);
    assert.equal(created.body.label, 'Axé do grupo');
    assert.equal(created.body.active, true);
    assert.match(created.body.url, /^\/api\/uploads\/[0-9a-f-]{36}\.webp$/);
    const file = path.join(uploadDir, created.body.url.replace('/api/uploads/', ''));
    const meta = await sharp(file).metadata();
    assert.equal(meta.format, 'webp');
    assert.ok((meta.width ?? 0) <= 512 && (meta.height ?? 0) <= 512, `${meta.width}x${meta.height}`);
    assert.deepEqual([meta.width, meta.height], [512, 398], 'cabe em 512 mantendo a proporcao');
    assert.equal(meta.exif, undefined, 'sem EXIF');
    assert.ok((await fs.stat(file)).size <= 150 * 1024);
    assert.equal((await prisma.upload.findFirstOrThrow({ where: { filename: created.body.url.replace('/api/uploads/', '') } })).organizationId, w.orgA, 'conta na cota do grupo');

    // GET: qualquer participante, so as ativas, so id/label/url
    const list = await w.get(u.ana.token, '/api/chat/stickers').expect(200);
    capture('stickers', 'GET /api/chat/stickers', list);
    assert.deepEqual(list.body, [{ id: created.body.id, label: 'Axé do grupo', url: created.body.url }]);
    await w.get(u.resp.token, '/api/chat/stickers').expect(200);
    assert.deepEqual((await w.get(u.anaB.token, '/api/chat/stickers').expect(200)).body, [], 'outro grupo nao ve');

    // enviar
    const sent = await w.post(u.ana.token, '/api/chat/messages', { type: 'STICKER', sticker: `custom:${created.body.id}` }).expect(201);
    capture('post-sticker-custom', 'POST /api/chat/messages {type:STICKER, sticker:custom:<id>}', sent);
    assert.deepEqual(sent.body.sticker, { ref: `custom:${created.body.id}`, kind: 'custom', url: created.body.url, label: 'Axé do grupo' });
    assert.equal(sent.body.body, null);
    const audit = (await audits('CHAT_STICKER_CREATE')).filter((r) => r.resourceId === String(created.body.id));
    assert.equal(audit.length, 1);
    assert.equal(audit[0].userId, u.mestre.id);
    assert.ok(!JSON.stringify(audit[0].metadata).includes('Axé'), 'sem o rotulo no meta');
    const up = (await prisma.auditLog.findMany({ where: { organizationId: w.orgA, action: 'UPLOAD_CREATE' } })).filter((r) => (r.metadata as { scope?: string } | null)?.scope === 'chat-sticker');
    assert.ok(up.length >= 1);

    // outro grupo e inexistente nao podem ser enviados
    const foreignSticker = await prisma.chatSticker.create({ data: { organizationId: w.orgB, label: 'B', url: '/api/uploads/00000000-0000-4000-8000-0000000000ff.webp', createdById: u.mestreB.id } });
    for (const ref of [`custom:${foreignSticker.id}`, 'custom:2147483000']) {
      assert.equal((await w.post(u.beto.token, '/api/chat/messages', { type: 'STICKER', sticker: ref }).expect(400)).body.code, 'CHAT_VALIDATION', ref);
    }
    // imagem quadrada pequena e JPEG tambem valem
    const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#fa0' } }).jpeg().toBuffer();
    const small = await uploadSticker(u.mestre, jpeg, 'Pequena', 'x.jpg', 'image/jpeg').expect(201);
    assert.equal((await sharp(path.join(uploadDir, small.body.url.replace('/api/uploads/', ''))).metadata()).width, 64, 'nao amplia');
    assert.deepEqual([small.body.sortOrder > created.body.sortOrder], [true], 'vai para o fim da ordem');
  });

  it('upload de figurinha: so o MESTRE (403 antes de ler o arquivo), rotulo 1..40, tipo/tamanho/peso validados, nada gravado quando recusa', async () => {
    const files = await filesOnDisk();
    const before = [await prisma.chatSticker.count({ where: { organizationId: w.orgA } }), await prisma.upload.count({ where: { organizationId: w.orgA } })];
    const good = await png(100, 100);
    for (const who of [u.prof1, u.instrutor, u.monitor, u.ana, u.resp]) await uploadSticker(who, good, 'x').expect(403);
    await uploadSticker(u.mestre, null, 'sem arquivo').expect(400);
    assert.equal((await uploadSticker(u.mestre, good, null).expect(400)).body.code, 'CHAT_VALIDATION', 'sem rotulo');
    assert.equal((await uploadSticker(u.mestre, good, '').expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await uploadSticker(u.mestre, good, 'x'.repeat(41)).expect(400)).body.code, 'CHAT_VALIDATION');
    assert.equal((await uploadSticker(u.mestre, Buffer.from('isto nao e imagem'), 'texto', 'a.png', 'image/png').expect(415)).body.code, 'CHAT_FILE_TYPE_NOT_ALLOWED');
    assert.equal((await uploadSticker(u.mestre, Buffer.alloc(5 * 1024 * 1024 + 10, 1), 'grande').expect(413)).body.code, 'CHAT_FILE_TOO_LARGE');
    // peso final: com o teto em 1 KB nem a menor passada cabe (413, nada e gravado)
    const noise = await sharp(randomBytes(300 * 300 * 3), { raw: { width: 300, height: 300, channels: 3 } }).png().toBuffer();
    const heavy = await withEnv({ CHAT_STICKER_MAX_KB: '1' }, () => uploadSticker(u.mestre, noise, 'pesada').expect(413));
    assert.equal(heavy.body.code, 'CHAT_FILE_TOO_LARGE');
    assert.match(heavy.body.message, /1 KB/);
    assert.deepEqual([await prisma.chatSticker.count({ where: { organizationId: w.orgA } }), await prisma.upload.count({ where: { organizationId: w.orgA } })], before);
    assert.deepEqual(await filesOnDisk(), files, 'nenhum arquivo ficou no disco');
    // o teto padrao (150 KB) deixa passar um ruido de 512 px? so confere que o peso final respeita o teto quando passa
    const big = await sharp(randomBytes(900 * 900 * 3), { raw: { width: 900, height: 900, channels: 3 } }).png().toBuffer();
    const res = await uploadSticker(u.mestre, big, 'ruido');
    assert.ok([201, 413].includes(res.status), `status ${res.status}`);
    if (res.status === 201) {
      const size = (await fs.stat(path.join(uploadDir, res.body.url.replace('/api/uploads/', '')))).size;
      assert.ok(size <= 150 * 1024, `peso final ${size}`);
      await w.del(u.mestre.token, `/api/chat/stickers/${res.body.id}`).expect(200);
    }
    // limite de upload por usuario (10/min): lido a cada pedido
    await withEnv({ CHAT_UPLOAD_THROTTLE_LIMIT: '2' }, async () => {
      await uploadSticker(u.mestre2, Buffer.from('x'), 'a').expect(415);
      await uploadSticker(u.mestre2, Buffer.from('x'), 'b').expect(415);
      assert.equal((await uploadSticker(u.mestre2, Buffer.from('x'), 'c').expect(429)).body.code, 'CHAT_TOO_MANY_REQUESTS');
      await uploadSticker(u.mestreB, Buffer.from('x'), 'd').expect(415); // outro usuario, mesmo IP
    });
  });

  it('figurinhas: editar (rotulo, ordem, ativa), ate 40 ativas (409 CHAT_STICKER_LIMIT sem gravar nada), reativar respeita o limite, includeInactive so do MESTRE', async () => {
    const current = await prisma.chatSticker.findMany({ where: { organizationId: w.orgA } });
    // descarta o que os testes anteriores deixaram e comeca de um estado conhecido
    await prisma.chatSticker.deleteMany({ where: { organizationId: w.orgA, id: { in: current.slice(1).map((s) => s.id) } } });
    const keep = current[0];
    const patched = await w.patch(u.mestre.token, `/api/chat/stickers/${keep.id}`, { label: 'Renomeada', sortOrder: 7 }).expect(200);
    assert.deepEqual(patched.body, { id: keep.id, label: 'Renomeada', url: keep.url, sortOrder: 7, active: true });
    for (const body of [{ label: '' }, { label: 'x'.repeat(41) }, { sortOrder: -1 }, { sortOrder: 10_000 }, { active: 'sim' }, { extra: 1 }, { url: 'x' }]) {
      assert.equal((await w.patch(u.mestre.token, `/api/chat/stickers/${keep.id}`, body).expect(400)).body.code, 'CHAT_VALIDATION', JSON.stringify(body));
    }
    for (const who of [u.prof1, u.ana, u.monitor]) await w.patch(who.token, `/api/chat/stickers/${keep.id}`, { label: 'x' }).expect(403);

    // 39 ativas + a que ficou = 40
    await prisma.chatSticker.createMany({
      data: Array.from({ length: 39 }, (_, i) => ({ organizationId: w.orgA, label: `fig ${i}`, url: `/api/uploads/00000000-0000-4000-8000-${String(i).padStart(12, '0')}.webp`, sortOrder: 100 + i, createdById: u.mestre.id })),
    });
    assert.equal(await prisma.chatSticker.count({ where: { organizationId: w.orgA, active: true } }), 40);
    const files = await filesOnDisk();
    const uploads = await prisma.upload.count({ where: { organizationId: w.orgA } });
    const limit = await uploadSticker(u.mestre, await png(50, 50), 'a 41a').expect(409);
    capture('error-sticker-limit', 'POST /api/chat/stickers (40 ativas)', limit);
    assert.equal(limit.body.code, 'CHAT_STICKER_LIMIT');
    assert.equal(await prisma.chatSticker.count({ where: { organizationId: w.orgA } }), 40);
    assert.deepEqual(await filesOnDisk(), files, 'recusada antes de gravar o arquivo');
    assert.equal(await prisma.upload.count({ where: { organizationId: w.orgA } }), uploads);

    // desativar libera vaga; reativar com 40 ativas = 409
    const toggled = await w.patch(u.mestre.token, `/api/chat/stickers/${keep.id}`, { active: false }).expect(200);
    assert.equal(toggled.body.active, false);
    const created = await uploadSticker(u.mestre, await png(50, 50), 'a 40a').expect(201);
    assert.equal(await prisma.chatSticker.count({ where: { organizationId: w.orgA, active: true } }), 40);
    assert.equal((await w.patch(u.mestre.token, `/api/chat/stickers/${keep.id}`, { active: true }).expect(409)).body.code, 'CHAT_STICKER_LIMIT');
    assert.equal((await prisma.chatSticker.findUniqueOrThrow({ where: { id: keep.id } })).active, false);
    // inativa nao pode ser enviada; as antigas mensagens seguem exibindo (outro teste); listas
    assert.equal((await w.post(u.ana.token, '/api/chat/messages', { type: 'STICKER', sticker: `custom:${keep.id}` }).expect(400)).body.code, 'CHAT_VALIDATION');
    const active = (await w.get(u.ana.token, '/api/chat/stickers').expect(200)).body as Array<{ id: number }>;
    assert.equal(active.length, 40);
    assert.ok(!active.some((s) => s.id === keep.id));
    const ordered = await prisma.chatSticker.findMany({ where: { organizationId: w.orgA, active: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true } });
    assert.deepEqual(active.map((s) => s.id), ordered.map((s) => s.id), 'por sortOrder, depois id');
    const all = await w.get(u.mestre.token, '/api/chat/stickers?includeInactive=true').expect(200);
    assert.equal(all.body.length, 41);
    assert.deepEqual(Object.keys(all.body[0]).sort(), ['active', 'id', 'label', 'sortOrder', 'url']);
    assert.equal((await w.get(u.ana.token, '/api/chat/stickers?includeInactive=true').expect(403)).body.code, 'CHAT_FORBIDDEN');
    assert.equal((await w.get(u.mestre.token, '/api/chat/stickers?includeInactive=talvez').expect(400)).body.code, 'CHAT_VALIDATION');
    // outro grupo: 404
    const foreign = await prisma.chatSticker.findFirstOrThrow({ where: { organizationId: w.orgB } });
    assert.equal((await w.patch(u.mestre.token, `/api/chat/stickers/${foreign.id}`, { label: 'x' }).expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await w.del(u.mestre.token, `/api/chat/stickers/${foreign.id}`).expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await w.del(u.mestre.token, '/api/chat/stickers/2147483000').expect(404)).body.code, 'CHAT_NOT_FOUND');
    assert.equal((await w.patch(u.mestre.token, '/api/chat/stickers/abc', { label: 'x' }).expect(400)).body.code, 'CHAT_VALIDATION');
    assert.ok(created.body.id > 0);
  });

  it('excluir figurinha: sem uso = registro e arquivo somem; usada por mensagem = so desativa (mensagens antigas seguem com a imagem); so o MESTRE; auditado', async () => {
    await prisma.chatSticker.deleteMany({ where: { organizationId: w.orgA, url: { startsWith: '/api/uploads/00000000-0000-4000-8000-0000' } } });
    const usedOne = (await uploadSticker(u.mestre, await png(80, 80), 'Usada').expect(201)).body;
    const unused = (await uploadSticker(u.mestre, await png(80, 80), 'Sem uso').expect(201)).body;
    const fileOf = (url: string) => path.join(uploadDir, url.replace('/api/uploads/', ''));
    const exists = (p: string) => fs.stat(p).then(() => true, () => false);
    const msg = await w.post(u.beto.token, '/api/chat/messages', { type: 'STICKER', sticker: `custom:${usedOne.id}` }).expect(201);

    for (const who of [u.prof1, u.ana, u.monitor]) await w.del(who.token, `/api/chat/stickers/${unused.id}`).expect(403);
    assert.ok(await exists(fileOf(unused.url)));
    const gone = await w.del(u.mestre.token, `/api/chat/stickers/${unused.id}`).expect(200);
    assert.deepEqual(gone.body, { ok: true, removed: true });
    assert.equal(await prisma.chatSticker.count({ where: { id: unused.id } }), 0);
    assert.equal(await exists(fileOf(unused.url)), false, 'o arquivo nao referenciado sai do disco');
    assert.equal(await prisma.upload.count({ where: { filename: unused.url.replace('/api/uploads/', '') } }), 0);

    const kept = await w.del(u.mestre.token, `/api/chat/stickers/${usedOne.id}`).expect(200);
    assert.deepEqual(kept.body, { ok: true, removed: false });
    const stored = await prisma.chatSticker.findUniqueOrThrow({ where: { id: usedOne.id } });
    assert.equal(stored.active, false);
    assert.ok(await exists(fileOf(usedOne.url)), 'a imagem fica: a mensagem antiga ainda a usa');
    const view = await viewOf(u.ana, msg.body.id);
    assert.deepEqual(view.sticker, { ref: `custom:${usedOne.id}`, kind: 'custom', url: usedOne.url, label: 'Usada' });
    assert.ok(!(await w.get(u.ana.token, '/api/chat/stickers').expect(200)).body.some((s: { id: number }) => s.id === usedOne.id));
    // defensivo: figurinha do grupo que sumiu do banco (so por acao manual) -> a mensagem antiga mostra url/label nulos
    const gone2 = (await uploadSticker(u.mestre, await png(40, 40), 'Sumida').expect(201)).body;
    const orphanMsg = await w.post(u.caio.token, '/api/chat/messages', { type: 'STICKER', sticker: `custom:${gone2.id}` }).expect(201);
    await prisma.chatSticker.delete({ where: { id: gone2.id } });
    const orphanView = await viewOf(u.ana, orphanMsg.body.id);
    capture('message-sticker-removed', 'GET /api/chat/messages (figurinha do grupo que nao existe mais)', { status: 200, body: orphanView });
    assert.deepEqual(orphanView.sticker, { ref: `custom:${gone2.id}`, kind: 'custom', url: null, label: null });
    const rows = await audits('CHAT_STICKER_DELETE');
    assert.deepEqual(rows.filter((r) => [String(unused.id), String(usedOne.id)].includes(String(r.resourceId))).map((r) => (r.metadata as { removed: boolean }).removed).sort(), [false, true]);
    assert.equal((await w.del(u.mestre.token, `/api/chat/stickers/${unused.id}`).expect(404)).body.code, 'CHAT_NOT_FOUND');
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Correcoes da revisao adversarial
  // ---------------------------------------------------------------------------------------------------------------

  it('auto-ocultar NAO vale para mensagem da EQUIPE (MESTRE/PROFESSOR/INSTRUTOR): 3 denuncias so enchem a fila; MONITOR e aluno ainda somem', async () => {
    const reporters = [u.ana, u.caio, u.dani];
    for (const author of [u.mestre, u.prof1, u.instrutor]) {
      const m = await posted(author);
      for (const who of reporters) await report(who, m.id, { reason: 'OFENSIVO' }).expect(200);
      const stored = await row(m.id);
      assert.deepEqual([stored.status, stored.hiddenReason, stored.hiddenById], ['PUBLISHED', null, null], `${author.role}: continua publicada`);
      assert.equal(await prisma.chatReport.count({ where: { messageId: m.id, status: 'OPEN' } }), 3);
      assert.deepEqual((await viewOf(u.eva, m.id)).status, 'PUBLISHED');
      const audit = (await audits('CHAT_MESSAGE_REPORT')).filter((a) => a.resourceId === String(m.id));
      assert.deepEqual(audit.map((a) => (a.metadata as { autoHidden: boolean }).autoHidden), [false, false, false]);
      const item = ((await w.get(u.mestre.token, '/api/chat/moderation/reports?limit=50').expect(200)).body.items as Array<{ messageId: number; count: number; messageStatus: string }>).find((i) => i.messageId === m.id)!;
      assert.deepEqual([item.count, item.messageStatus], [3, 'PUBLISHED'], 'so entra na fila');
    }
    // quem nao e da equipe que modera segue com o auto-ocultar (MONITOR e aluno)
    for (const author of [u.monitor, u.beto]) {
      const m = await posted(author);
      for (const who of reporters) await report(who, m.id, { reason: 'OFENSIVO' }).expect(200);
      assert.deepEqual([(await row(m.id)).status, (await row(m.id)).hiddenReason], ['HIDDEN', 'REPORTS'], author.role);
    }
  });

  it('silenciado NAO remove reacao (403 CHAT_MUTED, a reacao fica); liberado, remove', async () => {
    const m = await posted(u.beto);
    await w.post(u.eva.token, `/api/chat/messages/${m.id}/reactions`, { emoji: '👍' }).expect(200);
    await w.post(u.prof1.token, '/api/chat/mutes', { userId: u.eva.id, minutes: 30 }).expect(200);
    const blocked = await w.del(u.eva.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('👍')}`).expect(403);
    assert.equal(blocked.body.code, 'CHAT_MUTED');
    assert.equal(await prisma.chatReaction.count({ where: { messageId: m.id, userId: u.eva.id } }), 1, 'a reacao continua');
    await w.del(u.prof1.token, `/api/chat/mutes/${u.eva.id}`).expect(200);
    await w.del(u.eva.token, `/api/chat/messages/${m.id}/reactions/${encodeURIComponent('👍')}`).expect(200);
    assert.equal(await prisma.chatReaction.count({ where: { messageId: m.id, userId: u.eva.id } }), 0);
  });

  it('silenciamentos PARALELOS do mesmo usuario: todos 200 e 1 linha so (sem 500 por corrida de INSERT)', async () => {
    await prisma.chatMute.deleteMany({ where: { userId: u.dani.id } });
    const calls = Array.from({ length: 12 }, (_, i) => w.post([u.prof1, u.prof2, u.instrutor][i % 3].token, '/api/chat/mutes', { userId: u.dani.id, minutes: 5 + i }));
    const results = await Promise.all(calls);
    assert.deepEqual(results.map((r) => r.status), Array(12).fill(200), results.map((r) => `${r.status}:${r.body?.message ?? ''}`).join(' | '));
    assert.equal(await prisma.chatMute.count({ where: { userId: u.dani.id } }), 1);
    assert.equal((await say(u.dani, uniq()).expect(403)).body.code, 'CHAT_MUTED');
    await prisma.chatMute.deleteMany({ where: { userId: u.dani.id } });
  });

  it('UploadReferenceScanner ignora texto de usuario: mensagem, evidencia, nota e snapshot citando /api/uploads/<uuid> nao seguram arquivo; a URL da figurinha segura', async () => {
    const name = (i: number) => `00000000-0000-4000-8000-${String(900000 + i).padStart(12, '0')}.webp`;
    const cited = [1, 2, 3, 4].map(name);
    const stickerFile = name(5);
    const msg = await prisma.chatMessage.create({ data: { organizationId: w.orgA, authorUserId: u.caio.id, type: 'TEXT', body: `olha /api/uploads/${cited[0]}` } });
    await prisma.chatMessage.create({ data: { organizationId: w.orgA, authorUserId: u.caio.id, type: 'TEXT', status: 'DELETED', evidenceBody: `evidencia /api/uploads/${cited[1]}` } });
    await prisma.chatReport.create({
      data: { organizationId: w.orgA, messageId: msg.id, reporterUserId: u.ana.id, messageAuthorId: u.caio.id, snapshotBody: `snapshot /api/uploads/${cited[2]}`, note: `nota /api/uploads/${cited[3]}`, reason: 'SPAM' },
    });
    await prisma.chatSticker.create({ data: { organizationId: w.orgA, label: 'Referenciada', url: `/api/uploads/${stickerFile}`, createdById: u.mestre.id, active: false } });
    const scanner = app.get(UploadReferenceScanner);
    const all = await scanner.referencedFilenames();
    for (const file of cited) assert.ok(!all.has(file), `texto de usuario nao referencia ${file}`);
    assert.ok(all.has(stickerFile), 'a coluna url da figurinha continua sendo referencia');
    assert.deepEqual([...(await scanner.referencedAmong([...cited, stickerFile]))], [stickerFile]);
    await prisma.chatSticker.deleteMany({ where: { url: { contains: stickerFile } } });
  });

  it('exportacao da conta (LGPD): alem das mensagens, reacoes, denuncias FEITAS (sem texto nem autor do denunciado), silencio vigente e "lido ate aqui" - so os do proprio usuario', async () => {
    const target = await posted(u.beto, `${SECRET} mensagem denunciada na exportacao`);
    const other = await posted(u.beto, uniq());
    await w.post(u.eva.token, `/api/chat/messages/${target.id}/reactions`, { emoji: '🔥' }).expect(200);
    await w.post(u.ana.token, `/api/chat/messages/${other.id}/reactions`, { emoji: '👏' }).expect(200);
    await report(u.eva, target.id, { reason: 'CONTATO', note: 'nota da eva na exportacao' }).expect(200);
    await report(u.ana, other.id, { reason: 'SPAM' }).expect(200);
    await w.post(u.eva.token, '/api/chat/read', { lastId: target.id }).expect(200);
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.eva.id, mutedById: u.mestre.id, until: null, reason: 'motivo do silencio exportavel' } });
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.ana.id, mutedById: u.mestre.id, until: new Date(Date.now() - 60_000), reason: 'vencido da ana' } });
    try {
      const res = await w.get(u.eva.token, '/api/auth/me/export').expect(200);
      const reactionsOf = res.body.chatReactions.filter((r: { messageId: number }) => r.messageId === target.id);
      assert.deepEqual(reactionsOf.map((r: { messageId: number; emoji: string; organizationId: number }) => [r.messageId, r.emoji, r.organizationId]), [[target.id, '🔥', w.orgA]]);
      assert.ok(res.body.chatReactions.every((r: { messageId: number }) => r.messageId !== other.id), 'a reacao da Ana nao vem');
      assert.deepEqual(Object.keys(reactionsOf[0]).sort(), ['createdAt', 'emoji', 'messageId', 'organizationId']);
      const madeList = res.body.chatReportsMade.filter((r: { messageId: number }) => r.messageId === target.id);
      assert.equal(madeList.length, 1);
      assert.ok(res.body.chatReportsMade.every((r: { messageId: number }) => r.messageId !== other.id), 'a denuncia da Ana nao vem');
      const made = madeList[0];
      assert.deepEqual([made.messageId, made.reason, made.note, made.status, made.organizationId], [target.id, 'CONTATO', 'nota da eva na exportacao', 'OPEN', w.orgA]);
      assert.deepEqual(Object.keys(made).sort(), ['createdAt', 'id', 'messageId', 'note', 'organizationId', 'reason', 'status']);
      assert.ok(!res.text.includes('mensagem denunciada na exportacao'), 'nem o texto do denunciado nem o dele aparecem aqui');
      assert.ok(!JSON.stringify(res.body).includes(String(u.beto.email)));
      assert.equal(res.body.chatMutes.length, 1);
      assert.deepEqual(Object.keys(res.body.chatMutes[0]).sort(), ['createdAt', 'organizationId', 'reason', 'until']);
      assert.deepEqual([res.body.chatMutes[0].reason, res.body.chatMutes[0].until], ['motivo do silencio exportavel', null]);
      assert.deepEqual(res.body.chatReadStates.map((s: { organizationId: number; lastReadId: number }) => [s.organizationId, s.lastReadId]), [[w.orgA, target.id]]);
      // a Ana (silencio vencido, outra reacao, outra denuncia) nao enxerga nada da Eva e vice-versa
      const ana = await w.get(u.ana.token, '/api/auth/me/export').expect(200);
      assert.ok(ana.body.chatReactions.every((r: { messageId: number }) => r.messageId !== target.id));
      assert.ok(ana.body.chatReportsMade.every((r: { messageId: number }) => r.messageId !== target.id));
      assert.deepEqual(ana.body.chatMutes, [], 'silencio vencido nao e exportado como vigente');
      assert.ok(!ana.text.includes('nota da eva') && !ana.text.includes('motivo do silencio exportavel'));
      assert.ok(!JSON.stringify(ana.body).includes('mutedById') && !JSON.stringify(res.body).includes('mutedById'));
    } finally {
      await prisma.chatMute.deleteMany({ where: { userId: { in: [u.eva.id, u.ana.id] } } });
    }
  });

  it('retencao: figurinha INATIVA sem nenhuma mensagem e apagada (registro + arquivo); a usada, a ativa e a de outro grupo ficam; dry-run so conta', async () => {
    const cron = () => new ChatPurgeCronService(app.get(PrismaService), app.get(AuditService), app.get(UploadReaper));
    const fileOf = (url: string) => path.join(uploadDir, url.replace('/api/uploads/', ''));
    const exists = (p: string) => fs.stat(p).then(() => true, () => false);
    const mk = async (label: string) => (await uploadSticker(u.mestre, await png(60, 60), label).expect(201)).body as { id: number; url: string };
    const unusedInactive = await mk('inativa sem uso');
    const usedInactive = await mk('inativa usada');
    const activeUnused = await mk('ativa sem uso');
    await w.post(u.beto.token, '/api/chat/messages', { type: 'STICKER', sticker: `custom:${usedInactive.id}` }).expect(201);
    for (const s of [unusedInactive, usedInactive]) await w.patch(u.mestre.token, `/api/chat/stickers/${s.id}`, { active: false }).expect(200);
    const foreign = await prisma.chatSticker.create({ data: { organizationId: w.orgB, label: 'B inativa', url: '/api/uploads/00000000-0000-4000-8000-0000000000aa.webp', createdById: u.mestreB.id, active: false } });
    const before = await prisma.chatSticker.count({ where: { organizationId: w.orgA } });
    assert.ok(await exists(fileOf(unusedInactive.url)));
    const now = new Date();

    const dry = await withEnv({ CHAT_PURGE: 'dry-run' }, () => cron().run({ now, organizationId: w.orgA }));
    assert.equal(dry?.dryRun, true);
    assert.ok((dry?.stickers ?? 0) >= 1);
    assert.equal(await prisma.chatSticker.count({ where: { organizationId: w.orgA } }), before, 'dry-run nao apaga');
    assert.ok(await exists(fileOf(unusedInactive.url)));

    const result = await withEnv({ CHAT_PURGE: 'on' }, () => cron().run({ now, organizationId: w.orgA }));
    assert.equal(result?.stickers, dry?.stickers);
    assert.equal(await prisma.chatSticker.count({ where: { id: unusedInactive.id } }), 0, 'registro apagado');
    assert.equal(await exists(fileOf(unusedInactive.url)), false, 'arquivo apagado pelo fluxo de uploads');
    assert.equal(await prisma.upload.count({ where: { filename: unusedInactive.url.replace('/api/uploads/', '') } }), 0);
    assert.equal(await prisma.chatSticker.count({ where: { id: usedInactive.id } }), 1, 'a usada por mensagem fica');
    assert.ok(await exists(fileOf(usedInactive.url)));
    assert.equal(await prisma.chatSticker.count({ where: { id: activeUnused.id } }), 1, 'a ativa fica');
    assert.equal(await prisma.chatSticker.count({ where: { id: foreign.id } }), 1, 'outro grupo intocado (organizationId)');
    assert.equal(await prisma.chatSticker.count({ where: { organizationId: w.orgA } }), before - (result?.stickers ?? 0));
    const audit = (await audits('CHAT_PURGE')).filter((a) => (a.metadata as { stickers?: number }).stickers === result?.stickers);
    assert.ok(audit.length >= 1);
    assert.equal(audit[audit.length - 1].userId, null);
    // segunda rodada: nada a fazer
    assert.equal((await withEnv({ CHAT_PURGE: 'on' }, () => cron().run({ now, organizationId: w.orgA })))?.stickers, 0);
    await prisma.chatSticker.deleteMany({ where: { id: foreign.id } });
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Retencao
  // ---------------------------------------------------------------------------------------------------------------

  it('retencao: dry-run so conta; on apaga as de mais de 90 dias (reacoes em cascata), dispensa denuncias abertas e guarda o snapshot; so o grupo pedido; off = null', async () => {
    const cron = () => new ChatPurgeCronService(app.get(PrismaService), app.get(AuditService), app.get(UploadReaper));
    await prisma.auditLog.deleteMany({ where: { organizationId: w.orgA, action: 'CHAT_PURGE' } }); // o teste das figurinhas ja gerou linhas
    const now = new Date();
    const old = await w.seedMessages(w.orgA, u.caio.id, 4, `${SECRET} velha`, 100);
    // uma delas foi apagada pelo autor: a EVIDENCIA vai embora junto com a mensagem (90 dias)
    await prisma.chatMessage.update({ where: { id: old[3] }, data: { status: 'DELETED', body: null, evidenceBody: `${SECRET} evidencia velha` } });
    const mid = await w.seedMessages(w.orgA, u.caio.id, 2, `${SECRET} media`, 40);
    const fresh = await w.seedMessages(w.orgA, u.caio.id, 2, `${SECRET} nova`, 10);
    const oldB = await w.seedMessages(w.orgB, u.anaB.id, 2, `${SECRET} velha B`, 200);
    await prisma.chatReaction.createMany({ data: [{ messageId: old[0], userId: u.ana.id, emoji: '👍' }, { messageId: old[0], userId: u.beto.id, emoji: '🔥' }, { messageId: fresh[0], userId: u.ana.id, emoji: '👍' }] });
    const openReport = await prisma.chatReport.create({ data: { organizationId: w.orgA, messageId: old[1], reporterUserId: u.ana.id, messageAuthorId: u.caio.id, snapshotBody: `${SECRET} velha 1`, reason: 'SPAM' } });
    const ancientReport = await prisma.chatReport.create({
      data: { organizationId: w.orgA, messageId: fresh[1], reporterUserId: u.beto.id, messageAuthorId: u.caio.id, snapshotBody: 'antiga', reason: 'SPAM', status: 'DISMISSED', createdAt: new Date(now.getTime() - 400 * 86_400_000) },
    });
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.monitor.id, mutedById: u.mestre.id, until: new Date(now.getTime() - 86_400_000) } });
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.eva.id, mutedById: u.mestre.id, until: new Date(now.getTime() + 86_400_000) } });
    const countOld = () => prisma.chatMessage.count({ where: { id: { in: [...old, ...mid, ...fresh, ...oldB] } } });
    assert.equal(await countOld(), 10);

    // off: nada, null
    assert.equal(await withEnv({ CHAT_PURGE: 'false' }, () => cron().run({ now, organizationId: w.orgA })), null);
    assert.equal(await countOld(), 10);

    // dry-run: so conta
    const dry = await withEnv({ CHAT_PURGE: 'dry-run' }, () => cron().run({ now, organizationId: w.orgA }));
    assert.deepEqual(dry, { dryRun: true, organizations: 1, messages: 4, reactions: 2, reportsDismissed: 1, reports: 1, mutes: 1, stickers: 0 });
    assert.equal(await countOld(), 10, 'dry-run nao apaga');
    assert.equal(await prisma.chatReaction.count({ where: { messageId: { in: old } } }), 2);
    assert.equal(await prisma.chatReport.count({ where: { id: { in: [openReport.id, ancientReport.id] } } }), 2);
    assert.equal(await prisma.chatMute.count({ where: { userId: u.monitor.id } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { organizationId: w.orgA, action: 'CHAT_PURGE' } }), 0);

    // on: apaga so o do grupo pedido
    const result = await withEnv({ CHAT_PURGE: 'on' }, () => cron().run({ now, organizationId: w.orgA }));
    assert.deepEqual(result, { dryRun: false, organizations: 1, messages: 4, reactions: 2, reportsDismissed: 1, reports: 1, mutes: 1, stickers: 0 });
    assert.equal(await prisma.chatMessage.count({ where: { id: { in: old } } }), 0, 'as de 100 dias foram');
    assert.equal(await prisma.chatMessage.count({ where: { evidenceBody: { contains: 'evidencia velha' } } }), 0, 'a evidencia sai junto da mensagem');
    assert.equal(await prisma.chatMessage.count({ where: { id: { in: [...mid, ...fresh] } } }), 4, 'as de 40 e 10 dias ficam (retencao de 90)');
    assert.equal(await prisma.chatMessage.count({ where: { id: { in: oldB } } }), 2, 'outro grupo intocado (organizationId)');
    assert.equal(await prisma.chatReaction.count({ where: { messageId: { in: old } } }), 0, 'reacoes em cascata');
    assert.equal(await prisma.chatReaction.count({ where: { messageId: fresh[0] } }), 1);
    const snapshot = await prisma.chatReport.findUniqueOrThrow({ where: { id: openReport.id } });
    assert.deepEqual([snapshot.messageId, snapshot.status, snapshot.snapshotBody, snapshot.messageAuthorId], [null, 'DISMISSED', `${SECRET} velha 1`, u.caio.id], 'a denuncia sobrevive com o snapshot; a aberta foi dispensada');
    assert.ok(snapshot.resolvedAt);
    assert.equal(await prisma.chatReport.count({ where: { id: ancientReport.id } }), 0, 'denuncia com mais de 365 dias sai');
    assert.equal(await prisma.chatMute.count({ where: { userId: u.monitor.id } }), 0, 'silencio vencido sai');
    assert.equal(await prisma.chatMute.count({ where: { userId: u.eva.id } }), 1, 'silencio vigente fica');
    const audit = await prisma.auditLog.findMany({ where: { organizationId: w.orgA, action: 'CHAT_PURGE' } });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].userId, null, 'sem usuario');
    assert.equal(audit[0].ipAddress, null);
    const meta = audit[0].metadata as Record<string, unknown>;
    assert.deepEqual(Object.keys(meta).sort(), ['messages', 'olderThan', 'reactions', 'reportsDismissed', 'retentionDays', 'stickers']);
    assert.equal(meta.messages, 4);
    assert.equal(meta.retentionDays, 90);
    assert.ok(!JSON.stringify(meta).includes(SECRET));
    // o historico do painel nao mostra o que foi purgado
    assert.ok(!(await w.get(u.mestre.token, '/api/chat/moderation/messages?limit=100').expect(200)).text.includes('velha'));
    // a denuncia dispensada continua listavel, sem mensagem (messageId nulo nao entra na fila)
    assert.ok(!(await w.get(u.mestre.token, '/api/chat/moderation/reports?status=DISMISSED&limit=50').expect(200)).body.items.some((i: { id: number }) => i.id === openReport.id));

    // segunda rodada: nada a fazer, nada auditado
    const again = await withEnv({ CHAT_PURGE: 'on' }, () => cron().run({ now, organizationId: w.orgA }));
    assert.deepEqual(again, { dryRun: false, organizations: 0, messages: 0, reactions: 0, reportsDismissed: 0, reports: 0, mutes: 0, stickers: 0 });
    assert.equal(await prisma.auditLog.count({ where: { organizationId: w.orgA, action: 'CHAT_PURGE' } }), 1);

    // CHAT_RETENTION_DAYS ajusta a janela: 30 dias leva as de 40
    const thirty = await withEnv({ CHAT_PURGE: 'on', CHAT_RETENTION_DAYS: '30' }, () => cron().run({ now, organizationId: w.orgA }));
    assert.equal(thirty?.messages, 2);
    assert.equal(await prisma.chatMessage.count({ where: { id: { in: mid } } }), 0);
    assert.equal(await prisma.chatMessage.count({ where: { id: { in: fresh } } }), 2);
    // o grupo B so sai quando pedido
    const other = await withEnv({ CHAT_PURGE: 'on' }, () => cron().run({ now, organizationId: w.orgB }));
    assert.equal(other?.messages, 2);
    assert.equal(await prisma.chatMessage.count({ where: { id: { in: oldB } } }), 0);
    assert.ok((await prisma.chatMessage.count({ where: { organizationId: w.orgB } })) > 0, 'as recentes do grupo B ficam');

    // reentrada: duas execucoes simultaneas, uma ignorada (null)
    const one = cron();
    const [a, b] = await withEnv({ CHAT_PURGE: 'on' }, () => Promise.all([one.run({ now, organizationId: w.orgA }), one.run({ now, organizationId: w.orgA })]));
    assert.equal([a, b].filter((r) => r === null).length, 1, 'a flag running barra a reentrada');
  });

  // ---------------------------------------------------------------------------------------------------------------
  // LGPD
  // ---------------------------------------------------------------------------------------------------------------

  it('LGPD: anonimizar apaga as mensagens e reacoes do titular, silencio e "lido ate aqui"; denuncias perdem texto/denunciante; o polling percebe; a trilha so tem contagens', async () => {
    const own = await posted(u.lgpd, `${SECRET} texto do titular`);
    const ownSticker = await w.post(u.lgpd.token, '/api/chat/messages', { type: 'STICKER', sticker: 'builtin:festa' }).expect(201);
    const others = await posted(u.beto, uniq());
    await w.post(u.lgpd.token, `/api/chat/messages/${others.id}/reactions`, { emoji: '👍' }).expect(200);
    await w.post(u.ana.token, `/api/chat/messages/${own.id}/reactions`, { emoji: '🔥' }).expect(200);
    await report(u.lgpd, others.id, { reason: 'SPAM', note: `nota do titular ${SECRET}` }).expect(200);
    await report(u.ana, own.id, { reason: 'OFENSIVO', note: `nota da ana ${SECRET}` }).expect(200);
    await w.post(u.lgpd.token, '/api/chat/read', { lastId: others.id }).expect(200);
    await prisma.chatMute.create({ data: { organizationId: w.orgA, userId: u.lgpd.id, mutedById: u.mestre.id, until: null } });
    const etag = (await w.get(u.ana.token, '/api/chat/messages').expect(200)).headers.etag as string;
    // uma denuncia JA dispensada sobre outra mensagem dele: sem acao, nao ha o que provar
    const dismissed = await prisma.chatReport.create({
      data: { organizationId: w.orgA, messageId: ownSticker.body.id, reporterUserId: u.caio.id, messageAuthorId: u.lgpd.id, snapshotBody: '[figurinha] builtin:festa', reason: 'SPAM', status: 'DISMISSED' },
    });

    const req = await prisma.dataDeletionRequest.create({ data: { userId: u.lgpd.id, organizationId: w.orgA } });
    await app.get(AnonymizationService).anonymizeRequest(req.id, u.mestre.id);

    const p = prisma;
    assert.equal(await p.chatMessage.count({ where: { authorUserId: u.lgpd.id } }), 0);
    assert.equal(await p.chatMessage.count({ where: { id: { in: [own.id, ownSticker.body.id] } } }), 0);
    assert.equal(await p.chatReaction.count({ where: { userId: u.lgpd.id } }), 0, 'reacoes dadas por ele');
    assert.equal(await p.chatReaction.count({ where: { messageId: own.id } }), 0, 'reacoes nas mensagens dele');
    assert.equal(await p.chatMute.count({ where: { userId: u.lgpd.id } }), 0);
    assert.equal(await p.chatReadState.count({ where: { userId: u.lgpd.id } }), 0);
    // denuncia sobre a mensagem dele: sem autor e sem o texto; a feita por ele: sem denunciante e sem a nota
    const aboutHim = await p.chatReport.findFirstOrThrow({ where: { reporterUserId: u.ana.id, messageAuthorId: null, reason: 'OFENSIVO' }, orderBy: { id: 'desc' } });
    // EVIDENCIA (LGPD art. 16, I e II): so o vinculo com o titular some; o texto da denuncia aberta fica (365 dias) e ela vira ACTIONED (a mensagem foi removida)
    assert.deepEqual([aboutHim.messageAuthorId, aboutHim.snapshotBody, aboutHim.messageId, aboutHim.status], [null, `${SECRET} texto do titular`, null, 'ACTIONED']);
    assert.ok(aboutHim.resolvedAt);
    assert.equal(await p.chatReport.count({ where: { organizationId: w.orgA, status: 'OPEN', messageId: null } }), 0, 'nenhuma denuncia aberta fica orfa');
    assert.deepEqual((await p.chatReport.findUniqueOrThrow({ where: { id: dismissed.id } })).snapshotBody, null, 'a dispensada perde o texto');
    const byHim = await p.chatReport.findMany({ where: { messageId: others.id } });
    assert.equal(byHim.length, 1);
    assert.deepEqual([byHim[0].reporterUserId, byHim[0].note], [null, null]);
    assert.equal(byHim[0].snapshotBody, others.body, 'o texto de OUTRA pessoa na denuncia fica');
    assert.equal((await row(others.id)).status, 'PUBLISHED', 'mensagens dos outros intactas');
    assert.equal(await p.chatReport.count({ where: { organizationId: w.orgA, snapshotBody: { contains: 'texto do titular' } } }), 1, 'so a evidencia da denuncia acionada fica');
    assert.equal(await p.chatReport.count({ where: { organizationId: w.orgA, note: { contains: 'nota do titular' } } }), 0);
    // quem estava de olho no chat percebe a exclusao no proximo poll (a ETag muda)
    const poll = await w.get(u.ana.token, '/api/chat/messages').set('If-None-Match', etag).expect(200);
    assert.notEqual(poll.headers.etag, etag);
    assert.ok(!(poll.body.items as Msg[]).some((m) => [own.id, ownSticker.body.id].includes(m.id)));
    assert.ok(!poll.text.includes('texto do titular'));
    assert.ok(!(await w.get(u.mestre.token, '/api/chat/moderation/reports?limit=50').expect(200)).text.includes('texto do titular'));
    // trilha: so contagens
    const audit = await p.auditLog.findFirstOrThrow({ where: { action: 'PERSON_ANONYMIZE', resourceId: { not: null }, organizationId: w.orgA, userId: u.mestre.id }, orderBy: { id: 'desc' } });
    const meta = audit.metadata as Record<string, unknown>;
    assert.equal(meta.chatMessagesDeleted, 2);
    assert.equal(meta.chatReactionsDeleted, 1);
    assert.ok(!JSON.stringify(meta).includes(SECRET));
  });

  it('exportacao da conta (LGPD): GET /auth/me/export traz as mensagens do PROPRIO usuario (data, tipo, texto/figurinha); nunca as de outros', async () => {
    const mine = await posted(u.ana, `${SECRET} minha mensagem exportada`);
    const sticker = await w.post(u.ana.token, '/api/chat/messages', { type: 'STICKER', sticker: 'builtin:joia' }).expect(201);
    const theirs = await posted(u.beto, `${SECRET} mensagem alheia`);
    const res = await w.get(u.ana.token, '/api/auth/me/export').expect(200);
    const exported = res.body.chatMessages as Array<{ id: number; type: string; body: string | null; stickerRef: string | null; status: string; createdAt: string; organizationId: number }>;
    assert.ok(Array.isArray(exported));
    const byId = new Map(exported.map((m) => [m.id, m]));
    assert.equal(byId.get(mine.id)?.body, `${SECRET} minha mensagem exportada`);
    assert.equal(byId.get(mine.id)?.type, 'TEXT');
    assert.equal(byId.get(sticker.body.id)?.stickerRef, 'builtin:joia');
    assert.equal(byId.get(sticker.body.id)?.type, 'STICKER');
    assert.ok(!byId.has(theirs.id));
    assert.ok(!res.text.includes('mensagem alheia'));
    assert.ok(exported.every((m) => m.organizationId === w.orgA && !Number.isNaN(Date.parse(m.createdAt))));
    assert.deepEqual(Object.keys(exported[0]).sort(), ['body', 'createdAt', 'id', 'organizationId', 'status', 'stickerRef', 'type']);
    const other = await w.get(u.beto.token, '/api/auth/me/export').expect(200);
    assert.ok(!other.text.includes('minha mensagem exportada'));
    assert.ok(other.body.chatMessages.some((m: { id: number }) => m.id === theirs.id));
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Auditoria
  // ---------------------------------------------------------------------------------------------------------------

  it('auditoria: os 10 codigos do contrato existem no catalogo e foram emitidos; nenhum meta traz texto de mensagem, nota, rotulo ou nome', async () => {
    const codes = ['CHAT_SETTINGS_UPDATE', 'CHAT_MESSAGE_HIDE', 'CHAT_MESSAGE_RESTORE', 'CHAT_MESSAGE_REPORT', 'CHAT_REPORT_RESOLVE', 'CHAT_USER_MUTE', 'CHAT_USER_UNMUTE', 'CHAT_STICKER_CREATE', 'CHAT_STICKER_DELETE', 'CHAT_PURGE'];
    for (const code of codes) assert.ok(AUDIT_ACTION_CODES.includes(code), `catalogo: ${code}`);
    await w.put(u.mestre.token, '/api/chat/settings', { slowModeSeconds: 0 }).expect(200);
    const rows = await prisma.auditLog.findMany({ where: { organizationId: w.orgA, action: { startsWith: 'CHAT_' } } });
    const seen = new Set(rows.map((r) => r.action));
    for (const code of codes) assert.ok(seen.has(code), `nenhuma linha de auditoria ${code}`);
    const entities = new Set(rows.map((r) => r.resource));
    for (const e of ['chat_message', 'chat_report', 'chat_mute', 'chat_sticker', 'chat_settings']) assert.ok(entities.has(e), `entidade ${e}`);
    const forbidden = [SECRET, 'texto do titular', 'Axé', 'Aninha', 'Sobrenome', '@e2e-chat'];
    for (const r of rows) {
      const text = JSON.stringify(r.metadata ?? {});
      for (const marker of forbidden) assert.ok(!text.includes(marker), `${r.action} vazou "${marker}": ${text}`);
    }
    for (const r of rows.filter((x) => x.action === 'CHAT_MESSAGE_REPORT')) assert.deepEqual([r.userId, r.ipAddress], [null, null]);
    for (const r of rows.filter((x) => x.action === 'CHAT_PURGE')) assert.equal(r.userId, null);
    const forMine = await w.get(u.mestre.token, '/api/audit-logs/me-group?limit=100').catch(() => null);
    if (forMine && forMine.status === 200) assert.ok(!forMine.text.includes(SECRET), 'a trilha que o Mestre le nao tem texto de mensagem');
  });
});
