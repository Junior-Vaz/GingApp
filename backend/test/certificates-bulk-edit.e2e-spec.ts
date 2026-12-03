import { BadRequestException, INestApplication } from '@nestjs/common';
import { CertificatePurpose, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import request from 'supertest';
import { CertificatePreparationService } from '../src/interface/http/certificates/certificate-preparation.service';
import { CertificateTemplatesService } from '../src/interface/http/certificates/certificate-templates.service';
import { BULK_LOCK_NS } from '../src/interface/http/certificates/certificates.service';
import { AuthenticatedUser } from '../src/shared/interfaces/jwt-payload.interface';
import { RankingService } from '../src/interface/http/ranking/ranking.service';
import { CertPrepFixture, createCertPrepFixture, useFreshSignedDir } from './utils/cert-prep-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * Certificados: editar, regenerar e excluir RASCUNHOS em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md), HTTP real contra o Postgres de
 * dev e um diretório temporário de assinados. Grupos/usuários próprios (@e2e-certedit.local), nunca o seed; tudo apagado no fim.
 *
 * Com CERT_EDIT_CAPTURE_DIR grava os JSONs REAIS ({ request, status, headers, body }) que o painel usa de fixture.
 */
const TAG = '[e2e-certedit]';
const UNKNOWN_ID = 999_999_999;
const PASSWORD = 'Dev@12345';

describe('Certificados — editar, regenerar e excluir rascunhos em lote (e2e)', () => {
  let app: INestApplication;
  let fx: CertPrepFixture;
  let signedDir: string;
  const prisma = new PrismaClient();
  const extraUserIds: number[] = [];
  const envBackup = { ...process.env };

  const CAPTURE = process.env.CERT_EDIT_CAPTURE_DIR;
  const server = () => app.getHttpServer();
  type Who = keyof CertPrepFixture['tokens'];
  const tokenOf = (who: Who | string) => (who in fx.tokens ? fx.tokens[who as Who] : who);
  const auth = (who: Who | string) => ({ Authorization: `Bearer ${tokenOf(who)}` });
  const as = (who: Who | string) => ({
    get: (p: string) => request(server()).get(`/api${p}`).set(auth(who)),
    post: (p: string, body?: object) => request(server()).post(`/api${p}`).set(auth(who)).send(body ?? {}),
    patch: (p: string, body: object) => request(server()).patch(`/api${p}`).set(auth(who)).send(body),
    put: (p: string, body: object) => request(server()).put(`/api${p}`).set(auth(who)).send(body),
    del: (p: string) => request(server()).delete(`/api${p}`).set(auth(who)),
    upload: (p: string, buf: Buffer) => request(server()).post(`/api${p}`).set(auth(who)).attach('file', buf, { filename: 'assinado.pdf', contentType: 'application/pdf' }),
  });

  /** Grava a resposta REAL (pedido + status + cabeçalhos + corpo) quando CERT_EDIT_CAPTURE_DIR está ligada; devolve a própria resposta. */
  const cap = <R extends { status: number; headers: unknown; body: unknown }>(name: string, method: string, p: string, body: unknown, res: R): R => {
    if (!CAPTURE) return res;
    fs.mkdirSync(CAPTURE, { recursive: true });
    fs.writeFileSync(
      path.join(CAPTURE, `${name}.json`),
      JSON.stringify({ request: { method, path: `/api${p}`, body: body ?? null }, status: res.status, headers: res.headers, body: res.body }, null, 2),
      'utf8',
    );
    return res;
  };

  const rankingIdle = () => app.get(RankingService).idle();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const FAKE_PDF = (tag: string) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
  const filesInSigned = (): string[] =>
    fs.existsSync(signedDir)
      ? fs.readdirSync(signedDir).flatMap((d) => (fs.statSync(path.join(signedDir, d)).isDirectory() ? fs.readdirSync(path.join(signedDir, d)).map((f) => `${d}/${f}`) : []))
      : [];

  // ---------------------------------------------------------------------------------------------------------------
  // Fábricas (dados próprios de cada teste, para um não depender do outro)
  // ---------------------------------------------------------------------------------------------------------------
  let seq = 0;
  const mkStudent = async (label: string, opts: { unitId?: number; orgId?: number; grads?: Array<[number, string]> } = {}) => {
    const orgId = opts.orgId ?? fx.orgA;
    const student = await prisma.student.create({ data: { organizationId: orgId, name: `${TAG} ${label} ${++seq}`, unitId: opts.unitId ?? fx.units.a1 } });
    for (const [levelId, when] of opts.grads ?? []) {
      await prisma.studentGraduation.create({ data: { organizationId: orgId, studentId: student.id, graduationLevelId: levelId, graduatedAt: new Date(when) } });
    }
    return student.id;
  };
  const mkEvent = async (type: 'BATIZADO' | 'OUTRO' = 'BATIZADO', opts: { orgId?: number; unitId?: number } = {}) =>
    (
      await prisma.event.create({
        data: {
          organizationId: opts.orgId ?? fx.orgA,
          title: `${TAG} Evento ${++seq} ${fx.stamp}`,
          type,
          date: new Date('2026-12-20T15:00:00.000Z'),
          status: 'PUBLISHED',
          ...(opts.unitId ? { unitId: opts.unitId } : {}),
        },
      })
    ).id;
  /** Certificado criado pela rota de sempre (nasce com cópia do desenho) e ajustado direto no banco (evento/cordas). */
  const mk = async (
    studentId: number,
    o: { status?: 'DRAFT' | 'RELEASED'; title?: string; eventId?: number; fromLevelId?: number | null; toLevelId?: number | null; templateId?: number } = {},
  ): Promise<number> => {
    const res = await as('mestre')
      .post('/certificates', { studentId, title: o.title ?? `${TAG} cert ${++seq}`, status: o.status ?? 'DRAFT', ...(o.templateId ? { templateId: o.templateId } : {}) })
      .expect(201);
    const id = res.body.id as number;
    if (o.eventId !== undefined || o.fromLevelId !== undefined || o.toLevelId !== undefined) {
      await prisma.certificate.update({ where: { id }, data: { eventId: o.eventId, fromLevelId: o.fromLevelId, toLevelId: o.toLevelId } });
    }
    return id;
  };
  const row = (id: number) => prisma.certificate.findUniqueOrThrow({ where: { id } });
  const exists = async (id: number) => (await prisma.certificate.count({ where: { id } })) === 1;
  const snap = (value: unknown) => JSON.stringify(value);

  const textEl = (id: string, y: number, body: string) => ({
    id, type: 'text', x: 5, y, w: 90, h: 6, text: body, fontKey: 'helvetica', size: 11, color: '#000000', align: 'left', vAlign: 'top',
    bold: false, italic: false, uppercase: false, letterSpacing: 0, lineHeight: 1.2,
  });
  const layoutWith = (marker: string) => ({
    version: 1,
    page: { orientation: 'landscape', background: { color: '#FFFFFF' } },
    elements: [textEl('t-marca', 5, `Marca=${marker} {aluno}`), textEl('t-codigo', 88, 'Codigo: {codigo}'), { id: 'qr', type: 'qr', x: 80, y: 62, size: 90, fg: '#111111' }],
  });
  const mkTemplate = async (name: string, purpose: CertificatePurpose, marker: string, who: Who = 'mestre') => {
    const res = await as(who).post('/certificate-templates', { name: `${TAG} ${name}`.slice(0, 60), purpose, layout: layoutWith(marker) });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };

  const auditRows = (action: string) => prisma.auditLog.findMany({ where: { organizationId: fx.orgA, action }, orderBy: { id: 'asc' } });

  /** Usuário novo (contador de limite de uso zerado) com papel no grupo A, logado. */
  const freshUser = async (role: 'MESTRE' | 'PROFESSOR', label: string) => {
    const email = `${label}-${fx.stamp}@e2e-certedit.local`;
    const user = await prisma.user.create({ data: { email, passwordHash: await bcrypt.hash(PASSWORD, 4), name: `${TAG} ${label}`, userType: 'MEMBER', status: 'ACTIVE' } });
    extraUserIds.push(user.id);
    await prisma.organizationUser.create({ data: { organizationId: fx.orgA, userId: user.id, role, status: 'ACTIVE' } });
    const res = await request(server()).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    return res.body.accessToken as string;
  };

  before(async () => {
    signedDir = useFreshSignedDir();
    app = await createTestApp();
    fx = await createCertPrepFixture(app, prisma, signedDir, { tag: TAG, slugPrefix: 'e2e-certedit', emailDomain: 'e2e-certedit.local' });
  });

  afterEach(() => {
    for (const k of ['CERT_BULK_EDIT_THROTTLE_LIMIT', 'CERT_BULK_EDIT_IP_THROTTLE_LIMIT']) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  after(async () => {
    await rankingIdle().catch(() => undefined);
    await app.close();
    await fx.cleanup();
    if (extraUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: extraUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    }
    await prisma.$disconnect();
  });

  // =================================================================================================================
  describe('corpo, limites e permissões', () => {
    const ROUTES: Array<[string, string, object]> = [
      ['bulk-delete', '/certificates/bulk-delete', {}],
      ['bulk-update', '/certificates/bulk-update', { changes: { title: 'Título novo' } }],
      ['regenerate', '/certificates/regenerate', {}],
    ];

    it('lista vazia, ids inválidos e chave desconhecida = 400 nas três rotas (nada muda)', async () => {
      const id = await mk(fx.students.aluno);
      const before = await row(id);
      for (const [, url, extra] of ROUTES) {
        for (const ids of [[], [0], [-3], [1.5], ['1'], 'x', null]) {
          await as('mestre').post(url, { ids, ...extra }).expect(400);
        }
        await as('mestre').post(url, { ids: [id], ...extra, intruso: 1 }).expect(400);
        await as('mestre').post(url, { ...extra }).expect(400); // sem ids
      }
      assert.deepEqual(snap(await row(id)), snap(before));
    });

    it('mais de 300 ids = 409 BULK_LIMIT (código estável) nas três rotas, sem mexer em nada; exatamente 300 passam', async () => {
      const id = await mk(fx.students.aluno);
      const before = await row(id);
      const many = Array.from({ length: 301 }, (_, i) => id + i * 0); // 301 (repetidos também contam: o tamanho recebido é o que vale)
      for (const [name, url, extra] of ROUTES) {
        const res = cap(`error-bulk-limit-${name}`, 'POST', url, { ids: '[301 ids]', ...extra }, await as('mestre').post(url, { ids: many, ...extra }));
        assert.equal(res.status, 409);
        assert.equal(res.body.code, 'BULK_LIMIT');
        assert.equal(typeof res.body.message, 'string');
      }
      assert.deepEqual(snap(await row(id)), snap(before));
      // 300 ids que não existem: 200, todos NOT_FOUND (o limite é por quantidade, não por existência).
      const unknown = Array.from({ length: 300 }, (_, i) => UNKNOWN_ID + i);
      const res = await as('mestre').post('/certificates/bulk-update', { ids: unknown, changes: { title: 'Título novo' } }).expect(200);
      assert.equal(res.body.updated, 0);
      assert.equal(res.body.skipped.length, 300);
      assert.ok(res.body.skipped.every((s: any) => s.reason === 'NOT_FOUND'));
    });

    it('`changes` vazio/ausente/estranho e valores fora da regra = 400 (o corpo estrito não deixa passar status, aluno, arquivo)', async () => {
      const id = await mk(fx.students.aluno);
      const before = snap(await row(id));
      const emptyRes = cap('error-changes-empty', 'POST', '/certificates/bulk-update', { ids: [id], changes: {} }, await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: {} }));
      assert.equal(emptyRes.status, 400);
      assert.equal(typeof emptyRes.body.message === 'string' || Array.isArray(emptyRes.body.message), true);
      const bad: object[] = [
        { changes: null }, { changes: 'x' }, { changes: [] }, {},
        { changes: { status: 'RELEASED' } }, { changes: { studentId: 1 } }, { changes: { fileUrl: 'https://x.test' } }, { changes: { verificationCode: 'abc' } },
        { changes: { title: 'a' } }, { changes: { title: 'x'.repeat(121) } }, { changes: { title: null } }, { changes: { issuedAt: 'ontem' } },
        { changes: { eventId: 0 } }, { changes: { toLevelId: -1 } }, { changes: { templateId: null } }, { changes: { templateId: 0 } },
        { changes: { title: 'Certo', intruso: true } },
      ];
      for (const body of bad) await as('mestre').post('/certificates/bulk-update', { ids: [id], ...body }).expect(400);
      for (const body of [{ templateId: 0 }, { templateId: null }, { templateId: 'a' }, { recalculateLevels: 'sim' }, { recalculateLevels: null }]) {
        await as('mestre').post('/certificates/regenerate', { ids: [id], ...body }).expect(400);
      }
      assert.equal(snap(await row(id)), before);
    });

    it('papéis: ALUNO, RESPONSAVEL, MONITOR e INSTRUTOR = 403; PROFESSOR edita/regenera mas NÃO exclui em lote (igual à exclusão de um por vez); MESTRE faz tudo', async () => {
      const id = await mk(fx.students.aluno);
      for (const who of ['aluno', 'responsavel', 'monitor', 'instrutor', 'outroAluno'] as const) {
        for (const [, url, extra] of ROUTES) await as(who).post(url, { ids: [id], ...extra }).expect(403);
      }
      assert.equal(await exists(id), true);
      await as('professor').post('/certificates/bulk-delete', { ids: [id] }).expect(403);
      assert.equal(await exists(id), true, 'professor não apagou');
      await as('professor').post('/certificates/bulk-update', { ids: [id], changes: { title: 'Pelo professor' } }).expect(200);
      await as('professor').post('/certificates/regenerate', { ids: [id] }).expect(200);
      assert.equal((await row(id)).title, 'Pelo professor');
      await as('mestre').post('/certificates/bulk-delete', { ids: [id] }).expect(200);
      assert.equal(await exists(id), false);
      // Sem token = 401.
      await request(server()).post('/api/certificates/bulk-delete').send({ ids: [1] }).expect(401);
    });

    it('limite de uso: 429 acima do limite por usuário em cada rota (padrão 20/min; aqui rebaixado a 2)', async () => {
      process.env.CERT_BULK_EDIT_THROTTLE_LIMIT = '2';
      const prof = await freshUser('PROFESSOR', 'thr-prof');
      const mestre = await freshUser('MESTRE', 'thr-mestre');
      const id = await mk(fx.students.aluno);
      const codes = async (who: string, url: string, body: object) => {
        const out: number[] = [];
        for (let i = 0; i < 4; i++) out.push((await as(who).post(url, body)).status);
        return out;
      };
      assert.deepEqual(await codes(prof, '/certificates/bulk-update', { ids: [id], changes: { title: 'Limite de uso' } }), [200, 200, 429, 429]);
      assert.deepEqual(await codes(prof, '/certificates/regenerate', { ids: [id] }), [200, 200, 429, 429]);
      assert.deepEqual(await codes(mestre, '/certificates/bulk-delete', { ids: [UNKNOWN_ID] }), [200, 200, 429, 429]);
      assert.equal(await exists(id), true);
    });
  });

  // =================================================================================================================
  describe('isolamento entre grupos e escopo de unidade', () => {
    it('ids de OUTRO grupo e ids inexistentes dão o MESMO NOT_FOUND (não enumerável) nas três rotas; nada muda no grupo A', async () => {
      const a = await mk(fx.students.aluno, { title: 'Intocável A' });
      const before = snap(await row(a));
      for (const [url, body] of [
        ['/certificates/bulk-delete', {}],
        ['/certificates/bulk-update', { changes: { title: 'Invadido' } }],
        ['/certificates/regenerate', {}],
      ] as Array<[string, object]>) {
        const other = await as('mestreB').post(url, { ids: [a], ...body }).expect(200);
        const none = await as('mestreB').post(url, { ids: [UNKNOWN_ID], ...body }).expect(200);
        const count = other.body.deleted ?? other.body.updated ?? other.body.regenerated;
        assert.equal(count, 0, url);
        assert.deepEqual(
          other.body.skipped.map(({ reason, message }: any) => ({ reason, message })),
          none.body.skipped.map(({ reason, message }: any) => ({ reason, message })),
          `${url}: mesma resposta de um id inexistente`,
        );
        assert.equal(other.body.skipped[0].reason, 'NOT_FOUND');
        assert.equal(other.body.skipped[0].id, a);
      }
      assert.equal(snap(await row(a)), before);
    });

    it('evento, modelo e corda de OUTRO grupo no corpo: evento/modelo = 400 (lote inteiro); corda = skipped LEVEL_INVALID; nada muda', async () => {
      const id = await mk(fx.students.aluno);
      const before = snap(await row(id));
      const eventB = fx.eventB;
      const templateB = await mkTemplate('do grupo B', 'OUTRO', 'MB', 'mestreB');
      await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { eventId: eventB } }).expect(400);
      await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { templateId: templateB } }).expect(400);
      await as('mestre').post('/certificates/regenerate', { ids: [id], templateId: templateB }).expect(400);
      await as('mestre').patch(`/certificates/${id}`, { templateId: templateB }).expect(400);
      const level = await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { toLevelId: fx.levels.b1 } }).expect(200);
      assert.equal(level.body.updated, 0);
      assert.deepEqual(level.body.skipped.map((s: any) => [s.id, s.reason]), [[id, 'LEVEL_INVALID']]);
      assert.equal(snap(await row(id)), before);
    });

    it('escopo de unidade: professor da unidade 1 não mexe em aluno da unidade 2 (NOT_FOUND) nem usa evento de outra unidade (400); aluno da sua unidade é editado', async () => {
      const inside = await mk(fx.students.aluno, { title: 'Dentro do escopo' });
      const outside = await mk(fx.students.novato, { title: 'Fora do escopo' });
      const outsideBefore = snap(await row(outside));
      const eventOther = await mkEvent('BATIZADO', { unitId: fx.units.a2 });

      const upd = await as('profUnit').post('/certificates/bulk-update', { ids: [inside, outside], changes: { title: 'Editado pelo escopo' } }).expect(200);
      assert.equal(upd.body.updated, 1);
      assert.deepEqual(upd.body.skipped.map((s: any) => [s.id, s.reason]), [[outside, 'NOT_FOUND']]);
      assert.equal((await row(inside)).title, 'Editado pelo escopo');
      assert.equal(snap(await row(outside)), outsideBefore);

      const reg = await as('profUnit').post('/certificates/regenerate', { ids: [inside, outside] }).expect(200);
      assert.equal(reg.body.regenerated, 1);
      assert.deepEqual(reg.body.skipped.map((s: any) => [s.id, s.reason]), [[outside, 'NOT_FOUND']]);
      assert.equal(snap(await row(outside)), outsideBefore);

      await as('profUnit').post('/certificates/bulk-update', { ids: [inside], changes: { eventId: eventOther } }).expect(400);
      assert.equal((await row(inside)).eventId, null);
      // O mestre (escopo total) enxerga os dois.
      const all = await as('mestre').post('/certificates/bulk-update', { ids: [inside, outside], changes: { title: 'Mestre vê tudo' } }).expect(200);
      assert.equal(all.body.updated, 2);
    });

    it('escopo de unidade na EXCLUSÃO em lote (service com o professor da unidade 1, que não tem a permissão de excluir por HTTP): fora do escopo = NOT_FOUND e continua no banco', async () => {
      const inside = await mk(fx.students.aluno);
      const outside = await mk(fx.students.novato);
      const professor: AuthenticatedUser = { id: fx.userIds.profUnit, email: 'prof-unit@e2e-certedit.local', userType: 'MEMBER', isSuperAdmin: false, organizationId: fx.orgA, role: 'PROFESSOR' };
      const result = await app.get(CertificatePreparationService).bulkDelete(fx.orgA, { ids: [inside, outside] }, professor);
      assert.equal(result.deleted, 1);
      assert.deepEqual(result.skipped.map((s) => [s.id, s.reason]), [[outside, 'NOT_FOUND']]);
      assert.equal(await exists(inside), false);
      assert.equal(await exists(outside), true);
    });
  });

  // =================================================================================================================
  describe('excluir rascunhos em lote (bulk-delete)', () => {
    it('apaga só rascunhos: liberado e inexistente viram skipped (RELEASED / NOT_FOUND); repetidos são deduplicados; resposta 200', async () => {
      const d1 = await mk(fx.students.aluno);
      const d2 = await mk(fx.students.filho);
      const released = await mk(fx.students.outro, { status: 'RELEASED', title: 'Já entregue' });
      const releasedBefore = snap(await row(released));

      const clean = cap('bulk-delete-ok', 'POST', '/certificates/bulk-delete', { ids: [d1, d1, d2] }, await as('mestre').post('/certificates/bulk-delete', { ids: [d1, d1, d2] }));
      assert.equal(clean.status, 200);
      assert.deepEqual(clean.body, { deleted: 2, skipped: [] });
      assert.equal(await exists(d1) || await exists(d2), false);

      const d3 = await mk(fx.students.aluno);
      const body = { ids: [d3, released, UNKNOWN_ID] };
      const mixed = cap('bulk-delete-skipped', 'POST', '/certificates/bulk-delete', body, await as('mestre').post('/certificates/bulk-delete', body));
      assert.equal(mixed.status, 200);
      assert.deepEqual(Object.keys(mixed.body).sort(), ['deleted', 'skipped']);
      assert.equal(mixed.body.deleted, 1);
      assert.deepEqual(mixed.body.skipped.map((s: any) => [s.id, s.reason]), [[released, 'RELEASED'], [UNKNOWN_ID, 'NOT_FOUND']]);
      for (const s of mixed.body.skipped) {
        assert.deepEqual(Object.keys(s).sort(), ['id', 'message', 'reason']);
        assert.ok(s.message.length > 0);
      }
      assert.equal(await exists(d3), false);
      assert.equal(snap(await row(released)), releasedBefore, 'o liberado não foi tocado');
    });

    it('o arquivo ASSINADO do rascunho sai do disco junto; o do liberado e o de rascunho não selecionado ficam', async () => {
      const draft = await mk(fx.students.aluno);
      const keep = await mk(fx.students.filho);
      const released = await mk(fx.students.outro, { status: 'RELEASED' });
      for (const [id, tag] of [[draft, 'rascunho-apagado'], [keep, 'rascunho-mantido'], [released, 'liberado']] as Array<[number, string]>) {
        await as('mestre').upload(`/certificates/${id}/signed`, FAKE_PDF(tag)).expect(200);
      }
      const keys = Object.fromEntries(await Promise.all([draft, keep, released].map(async (id) => [id, (await row(id)).signedStorageKey as string])));
      const start = filesInSigned().length;
      assert.ok(keys[draft] && keys[keep] && keys[released]);
      assert.ok(filesInSigned().includes(keys[draft]));

      const res = await as('mestre').post('/certificates/bulk-delete', { ids: [draft, released] }).expect(200);
      assert.equal(res.body.deleted, 1);
      assert.deepEqual(res.body.skipped.map((s: any) => [s.id, s.reason]), [[released, 'RELEASED']]);
      const left = filesInSigned();
      assert.equal(left.length, start - 1, 'exatamente um arquivo saiu do disco');
      assert.ok(!left.includes(keys[draft]), 'o assinado do rascunho apagado saiu');
      assert.ok(left.includes(keys[keep]), 'o do rascunho não selecionado ficou');
      assert.ok(left.includes(keys[released]), 'o do liberado ficou');
      await as('mestre').post('/certificates/bulk-delete', { ids: [keep] }).expect(200);
      assert.ok(!filesInSigned().includes(keys[keep]));
    });

    it('liberar e apagar EM PARALELO: o liberado nunca é apagado e o apagado nunca é dado como liberado (8 corridas)', async () => {
      const ids: number[] = [];
      for (let i = 0; i < 8; i++) {
        const id = await mk(await mkStudent('corrida'), { title: `${TAG} corrida ${i}` });
        await as('mestre').upload(`/certificates/${id}/signed`, FAKE_PDF(`corrida-${i}`)).expect(200);
        ids.push(id);
      }
      const keys = new Map<number, string>(await Promise.all(ids.map(async (id) => [id, (await row(id)).signedStorageKey as string] as [number, string])));
      const results = await Promise.all(
        ids.flatMap((id) => [as('mestre').post('/certificates/release', { ids: [id] }), as('mestre').post('/certificates/bulk-delete', { ids: [id] })]),
      );
      await rankingIdle();
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const released = results[i * 2].body.released as number;
        const deleted = results[i * 2 + 1].body.deleted as number;
        assert.equal(results[i * 2].status, 200);
        assert.equal(results[i * 2 + 1].status, 200);
        assert.equal(released + deleted, 1, `corrida ${id}: um (e só um) venceu (liberou=${released}, apagou=${deleted})`);
        if (released === 1) {
          assert.equal((await row(id)).status, 'RELEASED', `corrida ${id}: liberado continua existindo`);
          assert.ok(filesInSigned().includes(keys.get(id)!), `corrida ${id}: o assinado do liberado ficou no disco`);
          assert.deepEqual(results[i * 2 + 1].body.skipped.map((s: any) => s.reason), ['RELEASED']);
        } else {
          assert.equal(await exists(id), false, `corrida ${id}: apagado de verdade`);
          assert.ok(!filesInSigned().includes(keys.get(id)!), `corrida ${id}: o assinado saiu do disco`);
        }
      }
    });

    it('auditoria CERTIFICATE_BULK_DELETE: só contagens e ids (nada de título/nome); nada apagado = nenhuma linha nova', async () => {
      const before = (await auditRows('CERTIFICATE_BULK_DELETE')).length;
      const secret = `Titulo-Secreto-Exclusao-${fx.stamp}`;
      const a = await mk(fx.students.aluno, { title: secret });
      const b = await mk(fx.students.filho, { title: secret });
      const released = await mk(fx.students.outro, { status: 'RELEASED', title: secret });
      await as('mestre').post('/certificates/bulk-delete', { ids: [a, b, released] }).expect(200);
      const rows = (await auditRows('CERTIFICATE_BULK_DELETE')).slice(before);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].resource, 'certificate');
      assert.equal(rows[0].userId, fx.userIds.mestre);
      assert.deepEqual(rows[0].metadata, { deleted: 2, skipped: 1, ids: [a, b] });
      const text = JSON.stringify(rows[0]);
      assert.ok(!text.includes(secret) && !text.includes('Ana Aluna') && !text.includes(TAG), 'sem título nem nomes');
      await as('mestre').post('/certificates/bulk-delete', { ids: [released, UNKNOWN_ID] }).expect(200);
      assert.equal((await auditRows('CERTIFICATE_BULK_DELETE')).length, before + 1, 'nada apagado = sem linha');
    });
  });

  // =================================================================================================================
  describe('editar rascunhos em lote (bulk-update)', () => {
    it('cada chave sozinha: title, issuedAt, eventId, toLevelId, templateId; só o pedido muda e a resposta traz as contagens', async () => {
      const student = await mkStudent('chaves', { grads: [[fx.levels.l1, '2025-01-10']] });
      const id = await mk(student, { title: 'Título antigo', fromLevelId: fx.levels.l1, toLevelId: fx.levels.l2 });
      const original = await row(id);
      const event = await mkEvent('BATIZADO');
      const template = await mkTemplate('chaves', 'OUTRO', 'MARCA_CHAVES');
      const call = (changes: object) => as('mestre').post('/certificates/bulk-update', { ids: [id], changes }).expect(200);

      let res = await call({ title: '  Título Novo  ' });
      assert.deepEqual(res.body, { updated: 1, skipped: [] });
      let now = await row(id);
      assert.equal(now.title, 'Título Novo', 'aparado');
      assert.equal(snap(now.layoutSnapshot), snap(original.layoutSnapshot), 'só o título: o desenho não muda');
      assert.equal(now.status, 'DRAFT');

      await call({ issuedAt: '2026-11-30' });
      now = await row(id);
      assert.equal(now.issuedAt?.toISOString().slice(0, 10), '2026-11-30');
      assert.equal(now.title, 'Título Novo');

      await call({ eventId: event });
      assert.equal((await row(id)).eventId, event);
      await call({ eventId: null });
      assert.equal((await row(id)).eventId, null, 'null = sem evento');

      await call({ toLevelId: fx.levels.l3 });
      assert.equal((await row(id)).toLevelId, fx.levels.l3);
      await call({ toLevelId: null });
      now = await row(id);
      assert.equal(now.toLevelId, null, 'null = sem corda destino');
      assert.equal(now.fromLevelId, fx.levels.l1, 'a corda atual congelada não muda');

      await call({ templateId: template });
      now = await row(id);
      assert.equal(now.templateId, template);
      assert.ok(snap(now.layoutSnapshot).includes('MARCA_CHAVES'), 'a cópia do desenho foi refeita com o modelo novo');
      assert.notEqual(snap(now.layoutSnapshot), snap(original.layoutSnapshot));
      assert.equal(now.verificationCode, original.verificationCode);
      assert.equal(now.studentId, original.studentId);
    });

    it('várias chaves de uma vez em vários rascunhos; liberado vira skipped RELEASED e NADA nele muda', async () => {
      const s1 = await mkStudent('multi');
      const s2 = await mkStudent('multi');
      const d1 = await mk(s1);
      const d2 = await mk(s2);
      const released = await mk(await mkStudent('multi'), { status: 'RELEASED', title: 'Liberado intocável', eventId: undefined });
      const releasedBefore = snap(await row(released));
      const event = await mkEvent('BATIZADO');
      const template = await mkTemplate('multi', 'OUTRO', 'MARCA_MULTI');
      const body = { ids: [d1, d2, released], changes: { title: 'Lote novo', issuedAt: '2026-12-01', eventId: event, toLevelId: fx.levels.l2, templateId: template } };
      const res = cap('bulk-update-ok', 'POST', '/certificates/bulk-update', body, await as('mestre').post('/certificates/bulk-update', body));
      assert.equal(res.status, 200);
      assert.deepEqual(Object.keys(res.body).sort(), ['skipped', 'updated']);
      assert.equal(res.body.updated, 2);
      assert.deepEqual(res.body.skipped.map((s: any) => [s.id, s.reason]), [[released, 'RELEASED']]);
      for (const id of [d1, d2]) {
        const r = await row(id);
        assert.equal(r.title, 'Lote novo');
        assert.equal(r.eventId, event);
        assert.equal(r.toLevelId, fx.levels.l2);
        assert.equal(r.templateId, template);
        assert.equal(r.status, 'DRAFT');
        assert.ok(snap(r.layoutSnapshot).includes('MARCA_MULTI'));
      }
      assert.equal(snap(await row(released)), releasedBefore);
      // Repetidos na lista contam uma vez.
      const dup = await as('mestre').post('/certificates/bulk-update', { ids: [d1, d1, d1], changes: { title: 'Repetido' } }).expect(200);
      assert.deepEqual(dup.body, { updated: 1, skipped: [] });
    });

    it('LEVEL_INVALID: corda de outro sistema de graduação (aluno com graduação) = skipped; aluno SEM graduação aceita qualquer corda do grupo; corda do mesmo sistema passa', async () => {
      const system2 = await prisma.graduationSystem.create({ data: { organizationId: fx.orgA, name: `${TAG} Sistema 2 ${fx.stamp}` } });
      const level2 = await prisma.graduationLevel.create({
        data: { organizationId: fx.orgA, graduationSystemId: system2.id, name: 'Faixa S2', order: 1, color: '#FF0000', style: 'SOLID', colors: ['#FF0000'] },
      });
      try {
        const withGrad = await mk(await mkStudent('com graduacao', { grads: [[fx.levels.l1, '2025-01-10']] }));
        const sameSystem = await mk(await mkStudent('mesmo sistema', { grads: [[fx.levels.l1, '2025-01-10']] }));
        const noGrad = await mk(await mkStudent('sem graduacao'));
        const body = { ids: [withGrad, noGrad], changes: { toLevelId: level2.id } };
        const res = cap('bulk-update-level-invalid', 'POST', '/certificates/bulk-update', body, await as('mestre').post('/certificates/bulk-update', body));
        assert.equal(res.status, 200);
        assert.equal(res.body.updated, 1);
        assert.deepEqual(res.body.skipped.map((s: any) => [s.id, s.reason]), [[withGrad, 'LEVEL_INVALID']]);
        assert.ok(res.body.skipped[0].message.length > 0);
        assert.equal((await row(withGrad)).toLevelId, null, 'o inválido não foi gravado');
        assert.equal((await row(noGrad)).toLevelId, level2.id, 'sem graduação: qualquer corda do grupo');
        const ok = await as('mestre').post('/certificates/bulk-update', { ids: [sameSystem], changes: { toLevelId: fx.levels.l3 } }).expect(200);
        assert.deepEqual(ok.body, { updated: 1, skipped: [] });
        assert.equal((await row(sameSystem)).toLevelId, fx.levels.l3);
        // Corda inexistente também é LEVEL_INVALID (200), nunca 500.
        const ghost = await as('mestre').post('/certificates/bulk-update', { ids: [withGrad], changes: { toLevelId: UNKNOWN_ID } }).expect(200);
        assert.deepEqual(ghost.body.skipped.map((s: any) => s.reason), ['LEVEL_INVALID']);
      } finally {
        await prisma.certificate.updateMany({ where: { OR: [{ toLevelId: level2.id }, { fromLevelId: level2.id }] }, data: { toLevelId: null, fromLevelId: null } });
        await prisma.graduationLevel.delete({ where: { id: level2.id } });
        await prisma.graduationSystem.delete({ where: { id: system2.id } });
      }
    });

    it('DUPLICATE_EVENT: aluno que já tem certificado no evento é pulado; dois rascunhos do MESMO aluno no mesmo pedido = só o primeiro entra; mover para o evento onde já está não é duplicado', async () => {
      const event = await mkEvent('BATIZADO');
      const student = await mkStudent('duplicado');
      const holder = await mk(student, { eventId: event, title: 'Já está no evento' });
      const other = await mk(student, { title: 'Segundo do mesmo aluno' });
      const body = { ids: [other], changes: { eventId: event } };
      const dup = cap('bulk-update-duplicate-event', 'POST', '/certificates/bulk-update', body, await as('mestre').post('/certificates/bulk-update', body));
      assert.equal(dup.status, 200);
      assert.equal(dup.body.updated, 0);
      assert.deepEqual(dup.body.skipped.map((s: any) => [s.id, s.reason]), [[other, 'DUPLICATE_EVENT']]);
      assert.equal((await row(other)).eventId, null);
      // O dono do evento se "move" para o mesmo evento: não é duplicado de si mesmo.
      const self = await as('mestre').post('/certificates/bulk-update', { ids: [holder], changes: { eventId: event, title: 'Mesmo evento' } }).expect(200);
      assert.deepEqual(self.body, { updated: 1, skipped: [] });

      // Dois rascunhos do mesmo aluno movidos juntos para um evento livre: um entra, o outro é duplicado.
      const event2 = await mkEvent('BATIZADO');
      const s2 = await mkStudent('duplicado dois');
      const x = await mk(s2);
      const y = await mk(s2);
      const both = await as('mestre').post('/certificates/bulk-update', { ids: [x, y], changes: { eventId: event2 } }).expect(200);
      assert.equal(both.body.updated, 1);
      assert.deepEqual(both.body.skipped.map((s: any) => [s.id, s.reason]), [[y, 'DUPLICATE_EVENT']]);
      assert.equal(await prisma.certificate.count({ where: { organizationId: fx.orgA, eventId: event2, studentId: s2 } }), 1);
    });

    it('DUPLICATE_EVENT com pedidos SIMULTÂNEOS: dois pedidos movendo rascunhos do mesmo aluno ao mesmo evento = um certificado só (6 pares)', async () => {
      const event = await mkEvent('BATIZADO');
      const pairs: Array<[number, number, number]> = [];
      for (let i = 0; i < 6; i++) {
        const student = await mkStudent('simultaneo');
        pairs.push([student, await mk(student), await mk(student)]);
      }
      const results = await Promise.all(
        pairs.flatMap(([, a, b]) => [
          as('mestre').post('/certificates/bulk-update', { ids: [a], changes: { eventId: event } }),
          as('mestre').post('/certificates/bulk-update', { ids: [b], changes: { eventId: event } }),
        ]),
      );
      for (let i = 0; i < pairs.length; i++) {
        const [student] = pairs[i];
        const [r1, r2] = [results[i * 2], results[i * 2 + 1]];
        assert.equal(r1.status, 200);
        assert.equal(r2.status, 200);
        assert.equal(r1.body.updated + r2.body.updated, 1, `par ${i}: exatamente um entrou`);
        assert.equal(await prisma.certificate.count({ where: { organizationId: fx.orgA, eventId: event, studentId: student } }), 1, `par ${i}: um certificado por aluno e evento`);
        const loser = r1.body.updated === 0 ? r1 : r2;
        assert.deepEqual(loser.body.skipped.map((s: any) => s.reason), ['DUPLICATE_EVENT']);
      }
    });

    it('trava por grupo: mudar o evento ESPERA o advisory lock do lote; mudar só o título não espera', async () => {
      const event = await mkEvent('BATIZADO');
      const id = await mk(await mkStudent('trava'));
      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      let ready!: () => void;
      const locked = new Promise<void>((resolve) => (ready = resolve));
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BULK_LOCK_NS}::int, ${fx.orgA}::int)`;
          ready();
          await hold;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
      await locked;
      try {
        let eventDone = false;
        const eventCall = as('mestre')
          .post('/certificates/bulk-update', { ids: [id], changes: { eventId: event } })
          .then((r) => {
            eventDone = true;
            return r;
          });
        // Só o título: não toma a trava, então termina com o lock do grupo preso.
        const titleOnly = await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { title: 'Sem trava' } }).expect(200);
        assert.equal(titleOnly.body.updated, 1);
        await sleep(800);
        assert.equal(eventDone, false, 'o pedido que mexe em evento ficou esperando a trava do grupo');
        assert.equal((await row(id)).eventId, null);
        release();
        await holder;
        const res = await eventCall;
        assert.equal(res.status, 200);
        assert.equal(res.body.updated, 1);
        assert.equal((await row(id)).eventId, event);
      } finally {
        release();
        await holder.catch(() => undefined);
      }
    });

    it('modelo: troca a cópia do desenho (layoutSnapshot muda de fato) e a finalidade do modelo não importa; modelo de outro grupo = 400', async () => {
      const id = await mk(await mkStudent('modelo'));
      const original = await row(id);
      const tBatizado = await mkTemplate('batizado', 'BATIZADO', 'MARCA_BATIZADO');
      const res = await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { templateId: tBatizado } }).expect(200);
      assert.deepEqual(res.body, { updated: 1, skipped: [] });
      const now = await row(id);
      assert.equal(now.templateId, tBatizado);
      assert.notEqual(snap(now.layoutSnapshot), snap(original.layoutSnapshot));
      assert.ok(snap(now.layoutSnapshot).includes('MARCA_BATIZADO'));
      // O PDF do rascunho já sai com o desenho novo.
      const pdf = await request(server()).get(`/api/certificates/${id}/pdf`).set(auth('mestre')).expect(200);
      assert.ok(pdf.headers['content-type'].includes('application/pdf'));
    });

    it('TEMPLATE_INVALID: modelo que deixa de valer para um item no meio do pedido = só esse item é pulado (200), os demais entram', async () => {
      const outro = await mk(await mkStudent('tpl outro'));
      const batizadoEvent = await mkEvent('BATIZADO');
      const batizado = await mk(await mkStudent('tpl batizado'), { eventId: batizadoEvent });
      const batizadoBefore = snap(await row(batizado));
      const template = await mkTemplate('invalido', 'OUTRO', 'MARCA_INVALIDA');
      const templates = app.get(CertificateTemplatesService);
      const original = templates.resolveForIssue.bind(templates);
      // A 1ª resolução (finalidade OUTRO) valida o corpo; depois, a finalidade BATIZADO "falha" como se o modelo tivesse sumido.
      templates.resolveForIssue = async (orgId, templateId, purpose) => {
        if (purpose === CertificatePurpose.BATIZADO) throw new BadRequestException('Modelo de certificado inválido para esta organização.');
        return original(orgId, templateId, purpose);
      };
      try {
        const body = { ids: [outro, batizado], changes: { title: 'Com modelo', templateId: template } };
        const res = cap('bulk-update-template-invalid', 'POST', '/certificates/bulk-update', body, await as('mestre').post('/certificates/bulk-update', body));
        assert.equal(res.status, 200);
        assert.equal(res.body.updated, 1);
        assert.deepEqual(res.body.skipped.map((s: any) => [s.id, s.reason]), [[batizado, 'TEMPLATE_INVALID']]);
      } finally {
        templates.resolveForIssue = original;
      }
      assert.equal((await row(outro)).templateId, template);
      assert.equal(snap(await row(batizado)), batizadoBefore, 'o item pulado não mudou nada (nem o título)');
    });

    it('CORRIDA: liberado entre a leitura e a gravação NUNCA é alterado (o WHERE da gravação leva status = DRAFT); apagado no meio = NOT_FOUND', async () => {
      const event = await mkEvent('BATIZADO');
      const victim = await mk(await mkStudent('corrida edicao'), { eventId: event, title: 'Antes da corrida' });
      const ghost = await mk(await mkStudent('corrida apagada'), { eventId: event, title: 'Vai sumir' });
      const survivor = await mk(await mkStudent('corrida ok'), { eventId: event, title: 'Sobrevive' });
      const template = await mkTemplate('corrida', 'OUTRO', 'MARCA_CORRIDA');
      const templates = app.get(CertificateTemplatesService);
      const original = templates.resolveForIssue.bind(templates);
      // A resolução da finalidade BATIZADO acontece DEPOIS de o service ler os certificados e ANTES de gravar: aqui entra a "liberação concorrente".
      templates.resolveForIssue = async (orgId, templateId, purpose) => {
        const out = await original(orgId, templateId, purpose);
        if (purpose === CertificatePurpose.BATIZADO) {
          await prisma.certificate.update({ where: { id: victim }, data: { status: 'RELEASED', releasedAt: new Date() } });
          await prisma.certificate.delete({ where: { id: ghost } });
        }
        return out;
      };
      let res;
      try {
        res = await as('mestre').post('/certificates/bulk-update', { ids: [victim, ghost, survivor], changes: { title: 'Depois da corrida', templateId: template } }).expect(200);
      } finally {
        templates.resolveForIssue = original;
      }
      assert.equal(res.body.updated, 1);
      assert.deepEqual(res.body.skipped.map((s: any) => [s.id, s.reason]).sort(), [[victim, 'RELEASED'], [ghost, 'NOT_FOUND']].sort());
      const v = await row(victim);
      assert.equal(v.status, 'RELEASED');
      assert.equal(v.title, 'Antes da corrida', 'o liberado não foi alterado');
      assert.notEqual(v.templateId, template);
      assert.equal(await exists(ghost), false);
      assert.equal((await row(survivor)).title, 'Depois da corrida');
    });

    it('liberar e editar EM PARALELO (8 corridas): o resultado é coerente e o título do liberado só muda se a edição venceu', async () => {
      const ids: number[] = [];
      for (let i = 0; i < 8; i++) ids.push(await mk(await mkStudent('par edicao'), { title: 'Título original' }));
      const results = await Promise.all(
        ids.flatMap((id) => [as('mestre').post('/certificates/release', { ids: [id] }), as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { title: 'Título editado' } })]),
      );
      await rankingIdle();
      for (let i = 0; i < ids.length; i++) {
        const update = results[i * 2 + 1];
        assert.equal(update.status, 200);
        const now = await row(ids[i]);
        assert.equal(now.status, 'RELEASED');
        if (update.body.updated === 1) assert.equal(now.title, 'Título editado');
        else {
          assert.deepEqual(update.body.skipped.map((s: any) => s.reason), ['RELEASED']);
          assert.equal(now.title, 'Título original', `corrida ${ids[i]}: liberado antes da edição = não alterado`);
        }
      }
    });

    it('auditoria CERTIFICATE_BULK_UPDATE: contagens, nomes dos CAMPOS e ids de evento/corda/modelo; nunca o título nem nomes; sem alteração = sem linha', async () => {
      const before = (await auditRows('CERTIFICATE_BULK_UPDATE')).length;
      const secret = `Titulo-Secreto-Edicao-${fx.stamp}`;
      const a = await mk(await mkStudent('auditoria'));
      const b = await mk(await mkStudent('auditoria'));
      const event = await mkEvent('BATIZADO');
      await as('mestre').post('/certificates/bulk-update', { ids: [a, b, UNKNOWN_ID], changes: { title: secret, eventId: event, toLevelId: null } }).expect(200);
      const rows = (await auditRows('CERTIFICATE_BULK_UPDATE')).slice(before);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].userId, fx.userIds.mestre);
      assert.deepEqual(rows[0].metadata, { updated: 2, skipped: 1, fields: ['title', 'eventId', 'toLevelId'], eventId: event, toLevelId: null, ids: [a, b] });
      assert.ok(!JSON.stringify(rows[0]).includes(secret) && !JSON.stringify(rows[0]).includes(TAG));
      await as('mestre').post('/certificates/bulk-update', { ids: [UNKNOWN_ID], changes: { title: secret } }).expect(200);
      assert.equal((await auditRows('CERTIFICATE_BULK_UPDATE')).length, before + 1, 'nada alterado = sem linha');
    });

    it('rascunho editado/excluído não mexe no ranking (sem pontos de certificado) e continua invisível ao aluno', async () => {
      const id = await mk(fx.students.aluno);
      await rankingIdle();
      const points = await prisma.pointEvent.count({ where: { studentId: fx.students.aluno, type: 'CERTIFICATE' } });
      await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { title: 'Rascunho editado' } }).expect(200);
      await as('mestre').post('/certificates/regenerate', { ids: [id] }).expect(200);
      const mine = await as('aluno').get('/certificates/me').expect(200);
      assert.ok(!mine.body.some((c: any) => c.id === id), 'rascunho nunca aparece ao aluno');
      await as('mestre').post('/certificates/bulk-delete', { ids: [id] }).expect(200);
      await rankingIdle();
      assert.equal(await prisma.pointEvent.count({ where: { studentId: fx.students.aluno, type: 'CERTIFICATE' } }), points);
    });
  });

  // =================================================================================================================
  describe('regenerar rascunhos (regenerate)', () => {
    it('refaz o desenho após EDITAR o modelo e mantém título, data, evento, aluno, código e criação', async () => {
      const event = await mkEvent('BATIZADO');
      const template = await mkTemplate('editavel', 'BATIZADO', 'VERSAO_UM');
      const student = await mkStudent('regen desenho');
      const id = await mk(student, { eventId: event, templateId: template, title: 'Título fixo' });
      await prisma.certificate.update({ where: { id }, data: { issuedAt: new Date('2026-03-04T00:00:00.000Z') } });
      const before = await row(id);
      assert.ok(snap(before.layoutSnapshot).includes('VERSAO_UM'));
      // Editar o modelo NÃO muda o certificado emitido (cópia) ...
      await as('mestre').patch(`/certificate-templates/${template}`, { layout: layoutWith('VERSAO_DOIS') }).expect(200);
      assert.ok(snap((await row(id)).layoutSnapshot).includes('VERSAO_UM'), 'o certificado ainda tem a cópia antiga');
      // ... e regenerar traz o desenho de hoje.
      const body = { ids: [id] };
      const res = cap('regenerate-ok', 'POST', '/certificates/regenerate', body, await as('mestre').post('/certificates/regenerate', body));
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { regenerated: 1, skipped: [] });
      const after = await row(id);
      assert.ok(snap(after.layoutSnapshot).includes('VERSAO_DOIS'));
      assert.ok(!snap(after.layoutSnapshot).includes('VERSAO_UM'));
      assert.equal(after.templateId, template);
      for (const key of ['title', 'eventId', 'studentId', 'verificationCode', 'status', 'organizationId'] as const) assert.equal(after[key], before[key], key);
      assert.equal(after.issuedAt?.toISOString(), before.issuedAt?.toISOString());
      assert.equal(after.createdAt.toISOString(), before.createdAt.toISOString());
    });

    it('cordas: fromLevelId acompanha a graduação mais recente; recalculateLevels (padrão true) refaz a próxima corda; false mantém a corda destino; sem próxima = null; sem graduação = primeira do sistema', async () => {
      // aluno que subiu de L1 para L2 depois de o rascunho ser criado
      const subiu = await mkStudent('subiu', { grads: [[fx.levels.l1, '2025-01-10'], [fx.levels.l2, '2026-01-10']] });
      const idSubiu = await mk(subiu, { fromLevelId: fx.levels.l1, toLevelId: fx.levels.l2 });
      // na última corda: sem próxima
      const topo = await mkStudent('topo', { grads: [[fx.levels.l4, '2025-03-01']] });
      const idTopo = await mk(topo, { fromLevelId: fx.levels.l3, toLevelId: fx.levels.l4 });
      // sem graduação (um único sistema): a primeira corda
      const novo = await mkStudent('novo');
      const idNovo = await mk(novo, { fromLevelId: null, toLevelId: fx.levels.l3 });
      // recalculateLevels = false: só a corda atual é atualizada
      const fixo = await mkStudent('fixo', { grads: [[fx.levels.l2, '2025-06-10']] });
      const idFixo = await mk(fixo, { fromLevelId: fx.levels.l1, toLevelId: fx.levels.l4 });

      const on = await as('mestre').post('/certificates/regenerate', { ids: [idSubiu, idTopo, idNovo] }).expect(200);
      assert.deepEqual(on.body, { regenerated: 3, skipped: [] });
      const pair = async (id: number) => {
        const r = await row(id);
        return [r.fromLevelId, r.toLevelId];
      };
      assert.deepEqual(await pair(idSubiu), [fx.levels.l2, fx.levels.l3], 'corda atual de hoje e a próxima');
      assert.deepEqual(await pair(idTopo), [fx.levels.l4, null], 'última corda: sem próxima');
      assert.deepEqual(await pair(idNovo), [null, fx.levels.l1], 'sem graduação, um sistema: a primeira');

      const off = await as('mestre').post('/certificates/regenerate', { ids: [idFixo], recalculateLevels: false }).expect(200);
      assert.deepEqual(off.body, { regenerated: 1, skipped: [] });
      assert.deepEqual(await pair(idFixo), [fx.levels.l2, fx.levels.l4], 'só fromLevelId mudou; toLevelId mantido');
      // true explícito = padrão
      const exp = await as('mestre').post('/certificates/regenerate', { ids: [idFixo], recalculateLevels: true }).expect(200);
      assert.equal(exp.body.regenerated, 1);
      assert.deepEqual(await pair(idFixo), [fx.levels.l2, fx.levels.l3]);
    });

    it('modelo: o do corpo vale para todos; sem corpo mantém o de cada um; modelo EXCLUÍDO cai no padrão da finalidade; modelo de outro grupo = 400', async () => {
      const event = await mkEvent('BATIZADO');
      const defaultBatizado = await mkTemplate('padrao batizado', 'BATIZADO', 'PADRAO_BATIZADO');
      await as('mestre').post(`/certificate-templates/${defaultBatizado}/default`).expect(200);
      const own = await mkTemplate('proprio', 'BATIZADO', 'PROPRIO');
      const doomed = await mkTemplate('vai sumir', 'BATIZADO', 'VAI_SUMIR');
      const chosen = await mkTemplate('escolhido', 'OUTRO', 'ESCOLHIDO');

      const withOwn = await mk(await mkStudent('regen modelo'), { eventId: event, templateId: own });
      const withDoomed = await mk(await mkStudent('regen modelo'), { eventId: event, templateId: doomed });
      assert.ok(snap((await row(withDoomed)).layoutSnapshot).includes('VAI_SUMIR'));
      await as('mestre').del(`/certificate-templates/${doomed}`).expect(204);
      assert.equal((await row(withDoomed)).templateId, null, 'o modelo excluído solta o vínculo, a cópia fica');

      const keep = await as('mestre').post('/certificates/regenerate', { ids: [withOwn, withDoomed] }).expect(200);
      assert.deepEqual(keep.body, { regenerated: 2, skipped: [] });
      const own1 = await row(withOwn);
      const doomed1 = await row(withDoomed);
      assert.equal(own1.templateId, own);
      assert.ok(snap(own1.layoutSnapshot).includes('PROPRIO'));
      assert.equal(doomed1.templateId, defaultBatizado, 'modelo excluído: cai no padrão da finalidade (BATIZADO)');
      assert.ok(snap(doomed1.layoutSnapshot).includes('PADRAO_BATIZADO'));

      const forced = await as('mestre').post('/certificates/regenerate', { ids: [withOwn, withDoomed], templateId: chosen }).expect(200);
      assert.equal(forced.body.regenerated, 2);
      for (const id of [withOwn, withDoomed]) {
        const r = await row(id);
        assert.equal(r.templateId, chosen);
        assert.ok(snap(r.layoutSnapshot).includes('ESCOLHIDO'));
      }
    });

    it('liberado vira skipped RELEASED (e nada nele muda); corrida: liberado/apagado no meio nunca é alterado; modelo que some = TEMPLATE_INVALID', async () => {
      const released = await mk(await mkStudent('regen liberado'), { status: 'RELEASED' });
      const releasedBefore = snap(await row(released));
      const res = await as('mestre').post('/certificates/regenerate', { ids: [released, UNKNOWN_ID] }).expect(200);
      assert.equal(res.body.regenerated, 0);
      assert.deepEqual(res.body.skipped.map((s: any) => [s.id, s.reason]), [[released, 'RELEASED'], [UNKNOWN_ID, 'NOT_FOUND']]);
      assert.equal(snap(await row(released)), releasedBefore);

      const template = await mkTemplate('regen corrida', 'OUTRO', 'MARCA_REGEN');
      const victim = await mk(await mkStudent('regen corrida'), { templateId: template, fromLevelId: fx.levels.l4, toLevelId: fx.levels.l1 });
      const ghost = await mk(await mkStudent('regen apagado'), { templateId: template });
      const fine = await mk(await mkStudent('regen ok'), { templateId: template });
      const victimLayout = snap((await row(victim)).layoutSnapshot);
      const templates = app.get(CertificateTemplatesService);
      const original = templates.resolveForIssue.bind(templates);
      let calls = 0;
      templates.resolveForIssue = async (orgId, templateId, purpose) => {
        const out = await original(orgId, templateId, purpose);
        if (++calls === 1) {
          await prisma.certificate.update({ where: { id: victim }, data: { status: 'RELEASED', releasedAt: new Date() } });
          await prisma.certificate.delete({ where: { id: ghost } });
        }
        return out;
      };
      let race;
      try {
        race = await as('mestre').post('/certificates/regenerate', { ids: [victim, ghost, fine] }).expect(200);
      } finally {
        templates.resolveForIssue = original;
      }
      assert.equal(race.body.regenerated, 1);
      assert.deepEqual(race.body.skipped.map((s: any) => [s.id, s.reason]).sort(), [[victim, 'RELEASED'], [ghost, 'NOT_FOUND']].sort());
      const v = await row(victim);
      assert.equal(v.status, 'RELEASED');
      assert.equal(v.fromLevelId, fx.levels.l4, 'o liberado não foi alterado');
      assert.equal(v.toLevelId, fx.levels.l1);
      assert.equal(snap(v.layoutSnapshot), victimLayout, 'nem o desenho do liberado mudou');

      // TEMPLATE_INVALID: o modelo "some" no meio do pedido para um item.
      const a = await mk(await mkStudent('regen invalido'), { templateId: template });
      const b = await mk(await mkStudent('regen invalido'), { templateId: template });
      const bLayout = snap((await row(b)).layoutSnapshot);
      let n = 0;
      templates.resolveForIssue = async (orgId, templateId, purpose) => {
        if (++n === 2) throw new BadRequestException('Modelo de certificado inválido para esta organização.');
        return original(orgId, templateId, purpose);
      };
      let invalid;
      try {
        // Duas resoluções distintas (modelo explícito + finalidade): força chaves diferentes no cache via evento num deles.
        const ev = await mkEvent('BATIZADO');
        await prisma.certificate.update({ where: { id: b }, data: { eventId: ev } });
        invalid = await as('mestre').post('/certificates/regenerate', { ids: [a, b] }).expect(200);
      } finally {
        templates.resolveForIssue = original;
      }
      assert.equal(invalid.body.regenerated, 1);
      assert.equal(invalid.body.skipped.length, 1);
      assert.equal(invalid.body.skipped[0].reason, 'TEMPLATE_INVALID');
      assert.equal(invalid.body.skipped[0].id, b);
      assert.equal(snap((await row(b)).layoutSnapshot), bLayout, 'o item pulado manteve o desenho');
    });

    it('auditoria CERTIFICATE_REGENERATE: contagens, modelo e flag; nunca texto/nomes', async () => {
      const before = (await auditRows('CERTIFICATE_REGENERATE')).length;
      const template = await mkTemplate('auditoria regen', 'OUTRO', 'MARCA_AUDIT');
      const a = await mk(await mkStudent('regen auditoria'), { title: `Titulo-Secreto-Regen-${fx.stamp}` });
      await as('mestre').post('/certificates/regenerate', { ids: [a, UNKNOWN_ID], templateId: template, recalculateLevels: false }).expect(200);
      const rows = (await auditRows('CERTIFICATE_REGENERATE')).slice(before);
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0].metadata, { regenerated: 1, skipped: 1, templateId: template, recalculateLevels: false, ids: [a] });
      assert.ok(!JSON.stringify(rows[0]).includes('Titulo-Secreto') && !JSON.stringify(rows[0]).includes(TAG));
      await as('mestre').post('/certificates/regenerate', { ids: [UNKNOWN_ID] }).expect(200);
      assert.equal((await auditRows('CERTIFICATE_REGENERATE')).length, before + 1, 'nada regenerado = sem linha');
    });
  });

  // =================================================================================================================
  describe('PATCH /certificates/:id com templateId (editar um rascunho)', () => {
    it('em rascunho troca o modelo e refaz a cópia do desenho; a resposta nunca devolve o desenho', async () => {
      const id = await mk(await mkStudent('patch modelo'));
      const before = await row(id);
      const template = await mkTemplate('patch', 'OUTRO', 'MARCA_PATCH');
      const body = { templateId: template, title: 'Título pelo PATCH' };
      const res = cap('patch-template', 'PATCH', `/certificates/${id}`, body, await as('mestre').patch(`/certificates/${id}`, body));
      assert.equal(res.status, 200);
      assert.equal(res.body.id, id);
      assert.equal(res.body.title, 'Título pelo PATCH');
      assert.equal(res.body.templateId, template);
      assert.ok(!('layoutSnapshot' in res.body), 'cópia do desenho nunca sai na leitura');
      const now = await row(id);
      assert.equal(now.templateId, template);
      assert.ok(snap(now.layoutSnapshot).includes('MARCA_PATCH'));
      assert.notEqual(snap(now.layoutSnapshot), snap(before.layoutSnapshot));
    });

    it('liberado = 409 CERTIFICATE_RELEASED e nada muda; modelo de outro grupo / 0 / null = 400', async () => {
      const released = await mk(await mkStudent('patch liberado'), { status: 'RELEASED' });
      const before = snap(await row(released));
      const template = await mkTemplate('patch liberado', 'OUTRO', 'MARCA_PATCH2');
      const body = { templateId: template };
      const res = cap('error-certificate-released', 'PATCH', `/certificates/${released}`, body, await as('mestre').patch(`/certificates/${released}`, body));
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'CERTIFICATE_RELEASED');
      assert.equal(snap(await row(released)), before);

      const draft = await mk(await mkStudent('patch invalido'));
      const draftBefore = snap(await row(draft));
      const templateB = await mkTemplate('patch do B', 'OUTRO', 'MB2', 'mestreB');
      await as('mestre').patch(`/certificates/${draft}`, { templateId: templateB }).expect(400);
      await as('mestre').patch(`/certificates/${draft}`, { templateId: 0 }).expect(400);
      await as('mestre').patch(`/certificates/${draft}`, { templateId: null } as object).expect(400);
      await as('mestre').patch(`/certificates/${draft}`, { templateId: UNKNOWN_ID }).expect(400);
      assert.equal(snap(await row(draft)), draftBefore);
      // Só o título num liberado continua permitido (comportamento de sempre).
      await as('mestre').patch(`/certificates/${released}`, { title: 'Corrigir título do liberado' }).expect(200);
    });

    it('toLevelId no PATCH passa a exigir o MESMO sistema de graduação da corda atual do aluno (400); sem graduação aceita qualquer corda do grupo', async () => {
      const system2 = await prisma.graduationSystem.create({ data: { organizationId: fx.orgA, name: `${TAG} Sistema PATCH ${fx.stamp}` } });
      const level2 = await prisma.graduationLevel.create({
        data: { organizationId: fx.orgA, graduationSystemId: system2.id, name: 'Faixa PATCH', order: 1, color: '#0000FF', style: 'SOLID', colors: ['#0000FF'] },
      });
      try {
        const withGrad = await mk(await mkStudent('patch corda', { grads: [[fx.levels.l1, '2025-01-10']] }));
        const noGrad = await mk(await mkStudent('patch sem graduacao'));
        await as('mestre').patch(`/certificates/${withGrad}`, { toLevelId: level2.id }).expect(400);
        assert.equal((await row(withGrad)).toLevelId, null);
        await as('mestre').patch(`/certificates/${withGrad}`, { toLevelId: fx.levels.l2 }).expect(200);
        assert.equal((await row(withGrad)).toLevelId, fx.levels.l2);
        await as('mestre').patch(`/certificates/${noGrad}`, { toLevelId: level2.id }).expect(200);
        assert.equal((await row(noGrad)).toLevelId, level2.id);
        await as('mestre').patch(`/certificates/${withGrad}`, { toLevelId: null }).expect(200);
        assert.equal((await row(withGrad)).toLevelId, null, 'null continua limpando');
      } finally {
        await prisma.certificate.updateMany({ where: { toLevelId: level2.id }, data: { toLevelId: null } });
        await prisma.graduationLevel.delete({ where: { id: level2.id } });
        await prisma.graduationSystem.delete({ where: { id: system2.id } });
      }
    });
  });

  // =================================================================================================================
  describe('robustez: lotes simultâneos, datas e inteiros inválidos (nunca 500)', () => {
    it('lote × lote com os MESMOS ids em ordem inversa (regenerate/update/delete): nenhum 500, só 200/409, o liberado fica intocado (4 rodadas)', { timeout: 300_000 }, async () => {
      const students = [await mkStudent('lote a'), await mkStudent('lote b'), await mkStudent('lote c')];
      const drafts: number[] = [];
      for (let i = 0; i < 60; i++) drafts.push(await mk(students[i % 3], { title: `Original ${i}` }));
      const released = await mk(await mkStudent('lote liberado'), { status: 'RELEASED', title: 'Liberado do lote' });
      const releasedBefore = snap(await row(released));
      const ids = [released, ...drafts];
      const reversed = [...ids].reverse();
      const codes: number[] = [];
      const bad: string[] = [];
      for (let round = 0; round < 4; round++) {
        const calls = [
          as('mestre').post('/certificates/regenerate', { ids }),
          as('mestre').post('/certificates/regenerate', { ids: reversed }),
          as('mestre').post('/certificates/bulk-update', { ids, changes: { title: `Rodada ${round} A` } }),
          as('mestre').post('/certificates/bulk-update', { ids: reversed, changes: { title: `Rodada ${round} B` } }),
          as('mestre').post('/certificates/regenerate', { ids }),
          as('mestre').post('/certificates/bulk-update', { ids: reversed, changes: { title: `Rodada ${round} C` } }),
        ];
        for (const res of await Promise.all(calls)) {
          codes.push(res.status);
          if (res.status === 409) {
            if (res.body.code !== 'BULK_CONFLICT') bad.push(JSON.stringify(res.body));
          } else if (res.status === 200) {
            if (!res.body.skipped.some((s: any) => s.id === released && s.reason === 'RELEASED')) bad.push(`liberado não veio em skipped: ${JSON.stringify(res.body).slice(0, 200)}`);
          } else bad.push(`status ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
        }
      }
      assert.deepEqual(bad, [], `status vistos: ${codes.join(',')}`);
      assert.ok(codes.includes(200));
      assert.equal(snap(await row(released)), releasedBefore, 'o liberado não foi tocado');
      assert.equal(await prisma.certificate.count({ where: { id: { in: drafts } } }), 60, 'nenhum rascunho sumiu');

      // Exclusão × exclusão em ordem inversa: cada rascunho é apagado uma vez só (soma = 60) e o liberado fica.
      const del = await Promise.all([
        as('mestre').post('/certificates/bulk-delete', { ids }),
        as('mestre').post('/certificates/bulk-delete', { ids: reversed }),
        as('mestre').post('/certificates/regenerate', { ids: reversed }),
      ]);
      for (const res of del) assert.ok([200, 409].includes(res.status), `status ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
      const deleted = del.slice(0, 2).reduce((sum, res) => sum + (res.status === 200 ? (res.body.deleted as number) : 0), 0);
      const left = await prisma.certificate.count({ where: { id: { in: drafts } } });
      assert.equal(deleted + left, 60, 'cada rascunho foi apagado uma única vez (ou ainda existe, se o pedido deu 409)');
      assert.equal(snap(await row(released)), releasedBefore);
      await as('mestre').post('/certificates/bulk-delete', { ids: drafts }).expect(200);
    });

    it('ordem de travas: mesmo com `ids` em ordem inversa o lote grava em ordem CRESCENTE de id (trava os menores e espera o maior) — update e regenerate', { timeout: 60_000 }, async () => {
      const probeLocked = async (id: number) =>
        prisma
          .$transaction(async (tx) => {
            await tx.$queryRaw`SELECT "id" FROM "Certificate" WHERE "id" = ${id} FOR UPDATE NOWAIT`;
            return false;
          })
          .catch(() => true);
      const waitingBackends = async () =>
        Number((await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0].n);
      const cases: Array<[string, string, (ids: number[]) => object]> = [
        ['bulk-update', '/certificates/bulk-update', (ids) => ({ ids, changes: { title: 'Ordem crescente' } })],
        ['regenerate', '/certificates/regenerate', (ids) => ({ ids })],
      ];
      for (const [name, url, body] of cases) {
        const student = await mkStudent(`ordem ${name}`);
        const [c1, c2, c3] = [await mk(student), await mk(student), await mk(student)];
        let finish!: () => void;
        const hold = new Promise<void>((resolve) => (finish = resolve));
        let locked!: () => void;
        const gotLock = new Promise<void>((resolve) => (locked = resolve));
        const holder = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT "id" FROM "Certificate" WHERE "id" = ${c3} FOR UPDATE`; // segura o MAIOR id
            locked();
            await hold;
          },
          { timeout: 30_000, maxWait: 10_000 },
        );
        await gotLock;
        try {
          const batch = as('mestre').post(url, body([c3, c2, c1])).then((r) => r); // pedido em ordem INVERSA
          let waiting = 0;
          for (let i = 0; i < 100 && waiting === 0; i++) {
            await sleep(50);
            waiting = await waitingBackends();
          }
          assert.ok(waiting > 0, `${name}: o lote ficou esperando o maior id`);
          assert.equal(await probeLocked(c1), true, `${name}: o menor id já está travado pelo lote (gravou em ordem crescente)`);
          assert.equal(await probeLocked(c2), true, `${name}: o id do meio já está travado pelo lote`);
          finish();
          const res = await batch;
          assert.equal(res.status, 200, JSON.stringify(res.body));
          assert.equal(res.body.updated ?? res.body.regenerated, 3);
        } finally {
          finish();
          await holder.catch(() => undefined);
        }
      }
    });

    it('deadlock REAL entre o lote e outra transação = 409 BULK_CONFLICT em português (nunca 500) e nada fica gravado', { timeout: 60_000 }, async () => {
      const c1 = await mk(await mkStudent('deadlock'), { title: 'Deadlock 1' });
      const c2 = await mk(await mkStudent('deadlock'), { title: 'Deadlock 2' });
      assert.ok(c1 < c2);
      let finish!: () => void;
      const hold = new Promise<void>((resolve) => (finish = resolve));
      let locked!: () => void;
      const gotLock = new Promise<void>((resolve) => (locked = resolve));
      const other = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Certificate" WHERE "id" = ${c2} FOR UPDATE`; // a outra transação segura c2
          locked();
          await hold;
          // ... e depois quer c1, que o lote já travou (ele grava c1 e fica esperando c2): ciclo = deadlock.
          await tx.$queryRaw`SELECT "id" FROM "Certificate" WHERE "id" = ${c1} FOR UPDATE`;
        },
        { timeout: 30_000, maxWait: 10_000 },
      ).catch(() => 'abortada');
      await gotLock;
      const batch = as('mestre').post('/certificates/bulk-update', { ids: [c1, c2], changes: { title: 'Nunca gravado' } }).then((r) => r);
      // Espera o lote estar PARADO esperando a trava (c1 já gravado na transação dele) antes de fechar o ciclo.
      let waiting = 0;
      for (let i = 0; i < 100 && waiting === 0; i++) {
        await sleep(50);
        waiting = Number((await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0].n);
      }
      assert.ok(waiting > 0, 'o lote ficou esperando a trava de c2');
      finish();
      const res = await batch;
      await other;
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, 'BULK_CONFLICT');
      assert.equal(res.body.message, 'Outro lote mexeu nos mesmos certificados ao mesmo tempo. Tente de novo.');
      assert.equal((await row(c1)).title, 'Deadlock 1', 'a transação do lote foi desfeita');
      assert.equal((await row(c2)).title, 'Deadlock 2');
      // Tentar de novo funciona.
      const again = await as('mestre').post('/certificates/bulk-update', { ids: [c1, c2], changes: { title: 'Gravado agora' } }).expect(200);
      assert.equal(again.body.updated, 2);
    });

    it('datas inválidas (2026-W01-1, 2026-123, 20261231, 2026-02-30, 2026-13-01) = 400 em TODAS as rotas, sem gravar nada; datas válidas passam', async () => {
      const student = await mkStudent('datas');
      const id = await mk(student, { title: 'Data intacta' });
      await prisma.certificate.update({ where: { id }, data: { issuedAt: new Date('2026-05-05T00:00:00.000Z') } });
      const before = snap(await row(id));
      const count = () => prisma.certificate.count({ where: { studentId: student } });
      for (const bad of ['2026-W01-1', '2026-123', '20261231', '2026-02-30', '2026-13-01']) {
        const q = encodeURIComponent(bad);
        const results = [
          await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { issuedAt: bad } }),
          await as('mestre').patch(`/certificates/${id}`, { issuedAt: bad }),
          await as('mestre').post('/certificates', { studentId: student, title: 'Com data ruim', issuedAt: bad }),
          await as('mestre').post('/certificates/bulk', { title: 'Com data ruim', issuedAt: bad, items: [{ studentId: student }] }),
          await as('mestre').get(`/certificates?from=${q}`),
          await as('mestre').get(`/certificates?to=${q}`),
        ];
        results.forEach((res, i) => assert.equal(res.status, 400, `rota ${i} com ${bad}: ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`));
        assert.equal(snap(await row(id)), before, `${bad}: nada mudou`);
        assert.equal(await count(), 1, `${bad}: nada foi criado`);
      }
      await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { issuedAt: '2026-12-31' } }).expect(200);
      assert.equal((await row(id)).issuedAt?.toISOString().slice(0, 10), '2026-12-31');
      await as('mestre').patch(`/certificates/${id}`, { issuedAt: '2026-01-02T10:00:00.000Z' }).expect(200);
      await as('mestre').get('/certificates?from=2026-01-01&to=2026-12-31').expect(200);
    });

    it('inteiro gigante (1e308, 2^31, 99999999999) em ids/chaves = 400 nas rotas de lote, PATCH, release e na rota por id (filtro de range)', async () => {
      const id = await mk(await mkStudent('gigante'));
      const before = snap(await row(id));
      for (const big of [1e308, 2_147_483_648, 99_999_999_999]) {
        for (const url of ['/certificates/bulk-delete', '/certificates/regenerate']) await as('mestre').post(url, { ids: [big] }).expect(400);
        await as('mestre').post('/certificates/bulk-update', { ids: [big], changes: { title: 'Titulo' } }).expect(400);
        await as('mestre').post('/certificates/release', { ids: [big] }).expect(400);
        for (const key of ['eventId', 'toLevelId', 'templateId']) {
          await as('mestre').post('/certificates/bulk-update', { ids: [id], changes: { [key]: big } }).expect(400);
          await as('mestre').patch(`/certificates/${id}`, { [key]: big }).expect(400);
        }
        await as('mestre').post('/certificates/regenerate', { ids: [id], templateId: big }).expect(400);
      }
      assert.equal(snap(await row(id)), before);
      // Caminho que só o PrismaRangeFilter protege (o DTO da consulta não tem @Max): 1e308 chega ao Prisma como "64-bit signed integer"
      // (PrismaClientValidationError) e vira 400, nunca 500.
      const huge = await as('mestre').get('/certificates/prepare/candidates?eventId=1e308');
      assert.equal(huge.status, 400, JSON.stringify(huge.body));
      assert.equal(huge.body.message, 'Valor numérico fora do intervalo permitido.');
      await as('mestre').get(`/certificates/prepare/candidates?eventId=${UNKNOWN_ID}`).expect(404);
    });
  });
});
