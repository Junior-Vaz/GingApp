import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { unzipSync } from 'fflate';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import sharp from 'sharp';
import request from 'supertest';
import { setSharpForTests } from '../src/interface/http/registration-forms/private-storage';
import { RankingService } from '../src/interface/http/ranking/ranking.service';
import { CERT_TAG, CertPrepFixture, createCertPrepFixture, useFreshSignedDir } from './utils/cert-prep-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * Certificados em lote — ADVERSARIAL (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md secoes 4, 5, 6, 7 e 8): outro grupo, aluno de outro
 * responsavel, rascunho vazando por QUALQUER consulta (lista do mapa do contrato), id inexistente, arquivo mentiroso, .exe
 * renomeado .pdf, 11 MB, path traversal em nomes (arquivo e ZIP), 301 itens, professor fora do escopo de unidade, INSTRUTOR so le,
 * ALUNO/RESPONSAVEL/MONITOR 403 nas rotas de equipe, ordem das rotas, cota, concorrencia e limite de uso.
 */
const MB = 1024 * 1024;
const UNKNOWN_ID = 999_999_999;

describe('Certificados em lote — adversarial (e2e)', () => {
  let app: INestApplication;
  let fx: CertPrepFixture;
  let signedDir: string;
  const prisma = new PrismaClient();
  const envBackup = { ...process.env };

  const server = () => app.getHttpServer();
  type Who = keyof CertPrepFixture['tokens'];
  const auth = (who: Who) => ({ Authorization: `Bearer ${fx.tokens[who]}` });
  const as = (who: Who) => ({
    get: (p: string) => request(server()).get(`/api${p}`).set(auth(who)),
    post: (p: string, body?: object) => request(server()).post(`/api${p}`).set(auth(who)).send(body ?? {}),
    patch: (p: string, body: object) => request(server()).patch(`/api${p}`).set(auth(who)).send(body),
    put: (p: string, body: object) => request(server()).put(`/api${p}`).set(auth(who)).send(body),
    del: (p: string) => request(server()).delete(`/api${p}`).set(auth(who)),
    bin: (p: string) =>
      request(server())
        .get(`/api${p}`)
        .set(auth(who))
        .buffer(true)
        .parse((res: any, cb: (err: Error | null, body: Buffer) => void) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }),
    upload: (p: string, buf: Buffer, filename = 'assinado.pdf', mime = 'application/pdf', field = 'file') =>
      request(server()).post(`/api${p}`).set(auth(who)).attach(field, buf, { filename, contentType: mime }),
  });
  const anon = (p: string) => request(server()).get(`/api${p}`);
  const rankingIdle = () => app.get(RankingService).idle();

  const pdfOf = (bytes: number, tag = 'x') => {
    const head = Buffer.from(`%PDF-1.4\n% ${tag}\n`, 'latin1');
    return Buffer.concat([head, Buffer.alloc(Math.max(0, bytes - head.length), 0x20)]);
  };
  const filesInSigned = (): string[] =>
    fs.existsSync(signedDir)
      ? fs.readdirSync(signedDir).flatMap((d) => (fs.statSync(path.join(signedDir, d)).isDirectory() ? fs.readdirSync(path.join(signedDir, d)).map((f) => `${d}/${f}`) : [path.join(d)]))
      : [];
  /** Cria um certificado (status opcional) pela rota de sempre. */
  const mkCert = async (studentId: number, status?: 'DRAFT' | 'RELEASED', title = `${CERT_TAG} cert`) =>
    (await as('mestre').post('/certificates', { studentId, title, ...(status ? { status } : {}) }).expect(201)).body as { id: number; status: string };
  const codeOf = async (id: number) => (await prisma.certificate.findUniqueOrThrow({ where: { id } })).verificationCode;
  const certIds: number[] = [];

  before(async () => {
    signedDir = useFreshSignedDir();
    app = await createTestApp();
    fx = await createCertPrepFixture(app, prisma, signedDir);
  });

  afterEach(() => {
    setSharpForTests(undefined);
    for (const k of ['CERT_SIGNED_QUOTA_MB', 'CERT_SIGNED_MAX_MB', 'CERT_EXPORT_THROTTLE_LIMIT', 'CERT_SIGNED_THROTTLE_LIMIT']) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  after(async () => {
    await rankingIdle().catch(() => undefined);
    await app.close();
    await fx.cleanup();
    await prisma.$disconnect();
  });

  // =================================================================================================================
  describe('outro grupo e outro responsável: nada vaza (404 igual ao inexistente)', () => {
    let draftA: number;
    let releasedA: number;
    before(async () => {
      draftA = (await mkCert(fx.students.aluno, 'DRAFT')).id;
      releasedA = (await mkCert(fx.students.aluno, 'RELEASED')).id;
      certIds.push(draftA, releasedA);
      await as('mestre').upload(`/certificates/${releasedA}/signed`, pdfOf(2000, 'segredo-do-grupo-a')).expect(200);
    });

    it('MESTRE de outro grupo: 404 em tudo que toca certificados do grupo A; sem eco do id', async () => {
      for (const id of [draftA, releasedA]) {
        await as('mestreB').get(`/certificates/${id}`).expect(404);
        await as('mestreB').get(`/certificates/${id}/pdf`).expect(404);
        await as('mestreB').get(`/certificates/${id}/signed`).expect(404);
        await as('mestreB').patch(`/certificates/${id}`, { title: 'invadido' }).expect(404);
        await as('mestreB').del(`/certificates/${id}`).expect(404);
        await as('mestreB').post(`/certificates/${id}/release`).expect(404);
        await as('mestreB').post(`/certificates/${id}/unrelease`).expect(404);
        await as('mestreB').upload(`/certificates/${id}/signed`, pdfOf(100)).expect(404);
        await as('mestreB').del(`/certificates/${id}/signed`).expect(404);
      }
      // O corpo do 404 é o MESMO de um id inexistente (não distingue "existe em outro grupo").
      const other = await as('mestreB').get(`/certificates/${releasedA}`).expect(404);
      const none = await as('mestreB').get(`/certificates/${UNKNOWN_ID}`).expect(404);
      assert.deepEqual(other.body, none.body);
      const cert = await prisma.certificate.findUniqueOrThrow({ where: { id: releasedA } });
      assert.equal(cert.status, 'RELEASED');
      assert.equal(cert.title, `${CERT_TAG} cert`);
      assert.ok(cert.signedStorageKey, 'o assinado do grupo A continua lá');
      // Listas e candidatos de B não trazem nada de A; evento/alunos de A em B = 404/skipped.
      assert.equal((await as('mestreB').get(`/certificates?eventId=${fx.eventA}`).expect(200)).body.length, 0);
      assert.ok(!(await as('mestreB').get('/certificates?limit=200').expect(200)).body.some((c: any) => [draftA, releasedA].includes(c.id)));
      await as('mestreB').get(`/certificates/prepare/candidates?eventId=${fx.eventA}`).expect(404);
      const loose = await as('mestreB').get(`/certificates/prepare/candidates?studentIds=${fx.students.aluno},${fx.students.deB}`).expect(200);
      assert.deepEqual(loose.body.items.map((i: any) => i.studentId), [fx.students.deB]);
    });

    it('lote, liberar e ZIP de B apontando para evento/aluno/corda/modelo/graduação de A: 400/404/skipped, nunca criam nada em A', async () => {
      await as('mestreB').post('/certificates/bulk', { title: 'x x', eventId: fx.eventA, items: [{ studentId: fx.students.deB }] }).expect(400);
      const aluno = await as('mestreB').post('/certificates/bulk', { title: 'x x', items: [{ studentId: fx.students.aluno }] }).expect(201);
      assert.deepEqual([aluno.body.created.length, aluno.body.skipped[0].reason], [0, 'STUDENT_NOT_FOUND']);
      const level = await as('mestreB').post('/certificates/bulk', { title: 'x x', items: [{ studentId: fx.students.deB, toLevelId: fx.levels.l3 }] }).expect(201);
      assert.deepEqual([level.body.created.length, level.body.skipped[0].reason], [0, 'LEVEL_INVALID']);
      const graduation = await prisma.studentGraduation.findFirstOrThrow({ where: { studentId: fx.students.aluno } });
      const grad = await as('mestreB').post('/certificates/bulk', { title: 'x x', items: [{ studentId: fx.students.deB, studentGraduationId: graduation.id }] }).expect(201);
      assert.deepEqual([grad.body.created.length, grad.body.skipped[0].reason], [0, 'LEVEL_INVALID']);
      const tpl = await as('mestre').post('/certificate-templates', { name: `${CERT_TAG} so A`, purpose: 'OUTRO', presetKey: 'classico' }).expect(201);
      await as('mestreB').post('/certificates/bulk', { title: 'x x', templateId: tpl.body.id, items: [{ studentId: fx.students.deB }] }).expect(400);
      await as('mestreB').post('/certificates', { studentId: fx.students.aluno, title: 'invasao' }).expect(400);
      await as('mestreB').post('/certificates', { studentId: fx.students.deB, title: 'invasao', templateId: tpl.body.id }).expect(400);

      assert.deepEqual((await as('mestreB').post('/certificates/release', { ids: [draftA, releasedA] }).expect(200)).body, { released: 0, skipped: 2 });
      await as('mestreB').post('/certificates/release', { eventId: fx.eventA }).expect(404);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: draftA } })).status, 'DRAFT', 'rascunho de A segue rascunho');
      await as('mestreB').get(`/certificates/export?ids=${draftA},${releasedA}`).expect(404).expect((r) => assert.equal(r.body.code, 'EXPORT_EMPTY'));
      await as('mestreB').get(`/certificates/export?eventId=${fx.eventA}`).expect(404);
      // PATCH de B com corda/evento de A no PRÓPRIO certificado: 400, sem efeito.
      const own = (await as('mestreB').post('/certificates', { studentId: fx.students.deB, title: 'proprio B', status: 'DRAFT' }).expect(201)).body.id as number;
      await as('mestreB').patch(`/certificates/${own}`, { toLevelId: fx.levels.l1 }).expect(400);
      await as('mestreB').patch(`/certificates/${own}`, { eventId: fx.eventA }).expect(400);
      assert.equal(await prisma.certificate.count({ where: { organizationId: fx.orgA, title: { in: ['x x', 'invasao'] } } }), 0);
    });

    it('aluno de OUTRO grupo e aluno/responsável de OUTRO vínculo: 404 mesmo com o certificado liberado e assinado', async () => {
      for (const who of ['alunoB', 'outroAluno'] as const) {
        await as(who).get(`/certificates/${releasedA}/pdf`).expect(404);
        await as(who).get(`/certificates/${releasedA}/signed`).expect(404);
        await as(who).get(`/certificates/${draftA}/pdf`).expect(404);
        assert.ok(!(await as(who).get('/certificates/me').expect(200)).body.some((c: any) => [draftA, releasedA].includes(c.id)));
      }
      // O responsável do Caio não é responsável da Ana.
      await as('responsavel').get(`/certificates/${releasedA}/pdf`).expect(404);
      await as('responsavel').get(`/certificates/${releasedA}/signed`).expect(404);
      assert.ok(!(await as('responsavel').get('/certificates/me').expect(200)).body.some((c: any) => c.studentId === fx.students.aluno));
      // A própria dona acessa o dela (e só o liberado).
      assert.equal((await as('aluno').bin(`/certificates/${releasedA}/pdf`).expect(200)).body.subarray(0, 5).toString(), '%PDF-');
      await as('aluno').get(`/certificates/${draftA}/pdf`).expect(404);
    });

    it('o arquivo assinado NUNCA sai por /api/uploads nem pela URL pública (nem com a chave real)', async () => {
      const row = await prisma.certificate.findUniqueOrThrow({ where: { id: releasedA } });
      const file = row.signedStorageKey!.split('/')[1];
      await anon(`/uploads/${file}`).expect(404);
      await anon(`/uploads/${row.signedStorageKey}`).expect(404);
      await anon(`/uploads/..%2f${file}`).expect((r) => assert.ok(r.status >= 400));
      const code = await codeOf(releasedA);
      for (const p of [`/public/certificates/${code}/signed`, `/public/certificates/${code}/pdf?file=${file}`]) {
        const res = await anon(p).buffer(true).parse((r: any, cb: any) => { const c: Buffer[] = []; r.on('data', (x: Buffer) => c.push(x)); r.on('end', () => cb(null, Buffer.concat(c))); });
        assert.ok(!(res.body as Buffer).includes(Buffer.from('segredo-do-grupo-a')), p);
      }
      assert.ok(!JSON.stringify((await anon(`/public/certificates/${code}`).expect(200)).body).includes('segredo'));
    });
  });

  // =================================================================================================================
  describe('rascunho NÃO vaza por nenhuma consulta de certificado do mapa do contrato', () => {
    it('lista do aluno, pdf, signed, QR, ranking, passaporte, ficha própria, ficha da equipe, ficha compartilhada, exportação de conta; graduação continua bloqueada', async () => {
      const marker = `${CERT_TAG} rascunho-secreto-${fx.stamp}`;
      const d1 = (await mkCert(fx.students.filho, 'DRAFT', marker)).id;
      const r1 = (await mkCert(fx.students.filho, 'RELEASED', `${CERT_TAG} liberado ${fx.stamp}`)).id;
      certIds.push(d1, r1);
      const code = await codeOf(d1);
      await as('mestre').upload(`/certificates/${d1}/signed`, pdfOf(900, 'segredo-rascunho')).expect(200);
      await rankingIdle();

      // /me (aluno e responsável) e rotas por id
      for (const who of ['responsavel'] as const) {
        const me = (await as(who).get('/certificates/me').expect(200)).body as Array<{ id: number }>;
        assert.ok(!JSON.stringify(me).includes(marker));
        assert.ok(me.some((c) => c.id === r1) && !me.some((c) => c.id === d1));
        await as(who).get(`/certificates/${d1}/pdf`).expect(404);
        await as(who).get(`/certificates/${d1}/signed`).expect(404);
        await as(who).get(`/certificates/${d1}`).expect(403); // sem permissão de equipe
      }
      // QR público
      await anon(`/public/certificates/${code}`).expect(404);
      await anon(`/public/certificates/${code}/pdf`).expect(404);
      // Ranking: o certificado em rascunho não gera ponto (recálculo forçado)
      await app.get(RankingService).syncStudent(fx.students.filho);
      assert.equal(await prisma.pointEvent.count({ where: { studentId: fx.students.filho, type: 'CERTIFICATE' } }), 1, 'só o liberado pontua');
      const certRef = await prisma.pointEvent.findFirstOrThrow({ where: { studentId: fx.students.filho, type: 'CERTIFICATE' } });
      assert.equal(certRef.refId, String(r1));
      const statement = JSON.stringify((await as('responsavel').get(`/ranking/me/points?studentId=${fx.students.filho}`).expect(200)).body);
      assert.ok(!statement.includes(marker), 'extrato do ranking não cita o rascunho');
      // Passaporte (contagem) e ficha própria
      assert.equal((await as('responsavel').get(`/passport/me?studentId=${fx.students.filho}`).expect(200)).body.stats.certificados, 1);
      const own = (await as('responsavel').get(`/people/me/ficha?studentId=${fx.students.filho}`).expect(200)).body;
      assert.ok(!JSON.stringify(own).includes(marker));
      assert.equal(own.certificates.length, 1);
      // Ficha vista pela equipe
      const staff = (await as('mestre').get(`/students/${fx.students.filho}/ficha`).expect(200)).body;
      assert.ok(!JSON.stringify(staff).includes(marker));
      assert.equal(staff.certificates.length, 1);

      // Ficha COMPARTILHADA com outro grupo (segunda consulta de ficha): o grupo B só vê o liberado do grupo A.
      const personId = (await prisma.student.findUniqueOrThrow({ where: { id: fx.students.filho } })).personId!;
      assert.ok(personId, 'a ficha foi criada ao abrir a ficha da equipe');
      const filhoB = await prisma.student.create({ data: { organizationId: fx.orgB, name: `${CERT_TAG} Caio no B`, personId } });
      const transfer = await prisma.transferRequest.create({
        data: {
          personId, fromOrganizationId: fx.orgA, fromStudentId: fx.students.filho, toOrganizationId: fx.orgB, toStudentId: filhoB.id,
          requestedByUserId: fx.userIds.mestreB, status: 'COMPLETED', expiresAt: new Date(Date.now() + 86_400_000), contestUntil: new Date(Date.now() + 86_400_000),
        },
      });
      await prisma.enrollmentShare.create({
        data: { personId, fromStudentId: fx.students.filho, fromOrganizationId: fx.orgA, toOrganizationId: fx.orgB, requestId: transfer.id },
      });
      const sharedView = (await as('mestreB').get(`/students/${filhoB.id}/ficha`).expect(200)).body;
      const shared = sharedView.sharedFromOtherGroups as Array<{ certificates: Array<{ id: number }> }>;
      assert.equal(shared.length, 1, 'o compartilhamento existe');
      assert.deepEqual(shared[0].certificates.map((c) => c.id), [r1]);
      assert.ok(!JSON.stringify(sharedView).includes(marker));

      // Exportação de conta (LGPD): só liberados, sem desenho nem chave do assinado.
      const exported = JSON.stringify((await as('responsavel').get('/auth/me/export').expect(200)).body);
      assert.ok(!exported.includes(marker), 'exportação não traz o rascunho');
      assert.ok(exported.includes(`${CERT_TAG} liberado ${fx.stamp}`), 'traz o liberado');
      for (const forbidden of ['layoutSnapshot', 'signedStorageKey', 'signedSha256', 'signedByUserId']) assert.ok(!exported.includes(forbidden), `exportação vazou ${forbidden}`);

      // O bloqueio de exclusão de graduação CONTINUA contando todos os certificados (rascunho inclusive).
      const graduation = await prisma.studentGraduation.findFirstOrThrow({ where: { studentId: fx.students.filho }, orderBy: { graduatedAt: 'desc' } });
      const linked = (await as('mestre').post('/certificates', { studentId: fx.students.filho, title: `${CERT_TAG} vinculado`, studentGraduationId: graduation.id, status: 'DRAFT' }).expect(201)).body.id;
      certIds.push(linked);
      const blocked = await as('mestre').del(`/graduations/students/${fx.students.filho}/${graduation.id}`);
      assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
      assert.match(JSON.stringify(blocked.body), /certificado/i);
    });

    it('liberar -> o mesmo conteúdo passa a aparecer em todas as consultas; retirar -> some de novo', async () => {
      const id = (await mkCert(fx.students.ultimo, 'DRAFT', `${CERT_TAG} vai-e-volta ${fx.stamp}`)).id;
      certIds.push(id);
      const code = await codeOf(id);
      await anon(`/public/certificates/${code}`).expect(404);
      await as('mestre').post(`/certificates/${id}/release`).expect(200);
      await anon(`/public/certificates/${code}`).expect(200);
      await anon(`/public/certificates/${code}/pdf`).expect(200);
      await as('mestre').post(`/certificates/${id}/unrelease`).expect(200);
      await anon(`/public/certificates/${code}`).expect(404);
      await anon(`/public/certificates/${code}/pdf`).expect(404);
    });

    it('POST /certificates: sem status nasce LIBERADO (como sempre); status DRAFT = rascunho; status inválido = 400', async () => {
      const rel = await mkCert(fx.students.novato);
      const dr = await mkCert(fx.students.novato, 'DRAFT');
      certIds.push(rel.id, dr.id);
      assert.equal(rel.status, 'RELEASED');
      assert.equal(dr.status, 'DRAFT');
      assert.ok((await prisma.certificate.findUniqueOrThrow({ where: { id: rel.id } })).releasedAt);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: dr.id } })).releasedAt, null);
      await as('mestre').post('/certificates', { studentId: fx.students.novato, title: 'xx', status: 'PUBLISHED' }).expect(400);
    });
  });

  // =================================================================================================================
  describe('ids inexistentes, ids malformados e corpos hostis', () => {
    it('id inexistente = 404 em todas as rotas por id; id não numérico = 400; negativo = 404', async () => {
      const calls: Array<[string, string, object?]> = [
        ['get', `/certificates/${UNKNOWN_ID}`], ['get', `/certificates/${UNKNOWN_ID}/pdf`], ['get', `/certificates/${UNKNOWN_ID}/signed`],
        ['patch', `/certificates/${UNKNOWN_ID}`, { title: 'xx' }], ['del', `/certificates/${UNKNOWN_ID}`],
        ['post', `/certificates/${UNKNOWN_ID}/release`], ['post', `/certificates/${UNKNOWN_ID}/unrelease`], ['del', `/certificates/${UNKNOWN_ID}/signed`],
        ['get', '/certificates/-1'], ['get', '/certificates/0'],
      ];
      for (const [method, url, body] of calls) {
        const res = await (as('mestre') as any)[method](url, body);
        assert.equal(res.status, 404, `${method} ${url} -> ${res.status}`);
      }
      assert.equal((await as('mestre').upload(`/certificates/${UNKNOWN_ID}/signed`, pdfOf(100)).expect(404)).status, 404);
      for (const url of ['/certificates/abc', '/certificates/abc/pdf', '/certificates/abc/signed', '/certificates/1.5']) {
        const res = await as('mestre').get(url);
        assert.equal(res.status, 400, `${url} -> ${res.status}`);
      }
      const rel = await as('mestre').post('/certificates/abc/release');
      assert.equal(rel.status, 400, JSON.stringify(rel.body));
    });

    it('DTOs: campo desconhecido, tipos errados, ids <= 0, ids misturados com eventId, vazio — tudo 400 com mensagem', async () => {
      const bad = async (method: 'post' | 'get', url: string, body?: object) => {
        const res = await (as('mestre') as any)[method](url, body);
        assert.equal(res.status, 400, `${method} ${url} ${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.body)}`);
        assert.ok(res.body.message, 'tem mensagem');
      };
      const ok = { studentId: fx.students.novato };
      await bad('post', '/certificates/bulk', { title: 'xx', items: [ok], extra: 1 });
      await bad('post', '/certificates/bulk', { title: 'xx', items: [{ ...ok, organizationId: 1 }] });
      await bad('post', '/certificates/bulk', { title: 'xx', items: [{ studentId: '5' }] });
      await bad('post', '/certificates/bulk', { title: 'xx', items: [{ studentId: -1 }] });
      await bad('post', '/certificates/bulk', { title: 'xx', items: [{ studentId: 1.5 }] });
      await bad('post', '/certificates/bulk', { title: 'xx', items: [] });
      await bad('post', '/certificates/bulk', { title: 'xx' });
      await bad('post', '/certificates/bulk', { title: 'x', items: [ok] });
      await bad('post', '/certificates/bulk', { items: [ok] });
      await bad('post', '/certificates/bulk', { title: 'xx', items: 'todos' });
      await bad('post', '/certificates/bulk', { title: 'xx', status: 'OUTRO', items: [ok] });
      await bad('post', '/certificates/bulk', { title: 'xx', eventId: 0, items: [ok] });
      await bad('post', '/certificates/bulk', { title: 'xx', issuedAt: 'ontem', items: [ok] });
      await bad('post', '/certificates/release', {});
      await bad('post', '/certificates/release', { ids: [1], eventId: 1 });
      await bad('post', '/certificates/release', { ids: [] });
      await bad('post', '/certificates/release', { ids: ['a'] });
      await bad('post', '/certificates/release', { ids: [0] });
      await bad('post', '/certificates/release', { eventId: 'x' });
      await bad('post', '/certificates/release', { ids: [1], status: 'DRAFT' });
      await bad('get', '/certificates/prepare/candidates');
      await bad('get', `/certificates/prepare/candidates?eventId=${fx.eventA}&studentIds=1`);
      await bad('get', '/certificates/prepare/candidates?studentIds=1,abc');
      await bad('get', '/certificates/prepare/candidates?studentIds=0');
      await bad('get', `/certificates/prepare/candidates?studentIds=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`);
      await bad('get', '/certificates/prepare/candidates?eventId=abc');
      await bad('get', '/certificates/export?versao=zip');
      await bad('get', '/certificates/export?status=OUTRO');
      await bad('get', '/certificates/export?ids=1,a');
      await bad('get', '/certificates/export?eventId=0');
      await bad('get', '/certificates?status=NOPE');
      await bad('get', '/certificates?signed=maybe');
      await bad('get', '/certificates?eventId=abc');
      const id = (await mkCert(fx.students.novato, 'DRAFT')).id;
      certIds.push(id);
      for (const body of [{ toLevelId: 'x' }, { toLevelId: 0 }, { eventId: 'x' }, { fromLevelId: 1 }, { status: 'RELEASED' }, { signedStorageKey: 'org-1/x.pdf' }, { layoutSnapshot: {} }]) {
        const res = await as('mestre').patch(`/certificates/${id}`, body);
        assert.equal(res.status, 400, `${JSON.stringify(body)} -> ${res.status}`);
      }
      const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
      assert.equal(row.status, 'DRAFT');
      assert.equal(row.signedStorageKey, null);
    });

    it('PATCH: corda/evento de outro grupo = 400; liberado = 409 CERTIFICATE_RELEASED; título/data seguem editáveis', async () => {
      const id = (await mkCert(fx.students.novato, 'DRAFT')).id;
      certIds.push(id);
      await as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.b1 }).expect(400);
      await as('mestre').patch(`/certificates/${id}`, { eventId: fx.eventB }).expect(400);
      await as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.l2, eventId: fx.eventA }).expect(200);
      await as('mestre').post(`/certificates/${id}/release`).expect(200);
      const res = await as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.l3 }).expect(409);
      assert.deepEqual(res.body, { statusCode: 409, error: 'Conflict', code: 'CERTIFICATE_RELEASED', message: res.body.message });
      await as('mestre').patch(`/certificates/${id}`, { title: 'Título novo', issuedAt: '2026-01-02' }).expect(200);
    });
  });

  // =================================================================================================================
  describe('arquivo assinado hostil', () => {
    let target: number;
    before(async () => {
      target = (await mkCert(fx.students.outro, 'DRAFT')).id;
      certIds.push(target);
    });
    const before0 = () => filesInSigned().length;

    it('mimetype mentiroso, .exe renomeado .pdf, HTML/SVG/GIF/ZIP/texto, vazio e sem campo: 415/400 e NADA é gravado', async () => {
      const start = before0();
      const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 0x90)]);
      const html = Buffer.from('<!doctype html><script>alert(1)</script>'.padEnd(64, ' '));
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'.padEnd(64, ' '));
      const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(64)]);
      const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
      const text = Buffer.from('isto nao e um pdf, so diz que e'.padEnd(64, '.'));
      const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(64)]);
      const almostPdf = Buffer.from(' %PDF-1.4 com espaco na frente e bytes depois'.padEnd(64, ' '));
      const cases: Array<[string, Buffer, string, string]> = [
        ['exe como pdf', exe, 'contrato.pdf', 'application/pdf'],
        ['exe como imagem', exe, 'foto.png', 'image/png'],
        ['html como pdf', html, 'a.pdf', 'application/pdf'],
        ['html como png', html, 'a.png', 'image/png'],
        ['svg como png', svg, 'a.png', 'image/png'],
        ['svg com mimetype svg', svg, 'a.svg', 'image/svg+xml'],
        ['gif', gif, 'a.gif', 'image/gif'],
        ['zip como pdf', zip, 'a.pdf', 'application/pdf'],
        ['texto como pdf', text, 'a.pdf', 'application/pdf'],
        ['elf como jpg', elf, 'a.jpg', 'image/jpeg'],
        ['pdf com lixo na frente', almostPdf, 'a.pdf', 'application/pdf'],
      ];
      for (const [label, buf, name, mime] of cases) {
        const res = await as('mestre').upload(`/certificates/${target}/signed`, buf, name, mime);
        assert.equal(res.status, 415, `${label} -> ${res.status} ${JSON.stringify(res.body)}`);
        assert.deepEqual([res.body.statusCode, res.body.error, res.body.code], [415, 'Unsupported Media Type', 'SIGNED_FILE_UNSUPPORTED'], label);
        assert.equal(typeof res.body.message, 'string');
      }
      const empty = await as('mestre').upload(`/certificates/${target}/signed`, Buffer.alloc(0), 'vazio.pdf');
      assert.equal(empty.status, 400, JSON.stringify(empty.body));
      assert.equal(empty.body.code, 'SIGNED_FILE_REQUIRED');
      const noFile = await as('mestre').post(`/certificates/${target}/signed`, {});
      assert.equal(noFile.status, 400);
      assert.equal(noFile.body.code, 'SIGNED_FILE_REQUIRED');
      const wrongField = await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(100), 'a.pdf', 'application/pdf', 'arquivo');
      assert.equal(wrongField.status, 400, JSON.stringify(wrongField.body));
      assert.equal(filesInSigned().length, start, 'nada foi gravado');
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: target } })).signedStorageKey, null);
    });

    it('imagem corrompida e bomba de pixels: 415 (não 500) e nada gravado; PDF válido com extensão/mimetype de imagem é aceito pelo CONTEÚDO', async () => {
      const start = before0();
      const truncated = (await sharp({ create: { width: 800, height: 600, channels: 3, background: '#abc' } }).jpeg().toBuffer()).subarray(0, 300);
      const garbageJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 0x41)]);
      for (const [label, buf] of [['jpeg truncado', truncated], ['jpeg de lixo', garbageJpeg]] as const) {
        const res = await as('mestre').upload(`/certificates/${target}/signed`, buf, 'a.jpg', 'image/jpeg');
        assert.equal(res.status, 415, `${label} -> ${res.status} ${JSON.stringify(res.body)}`);
        assert.equal(res.body.code, 'SIGNED_FILE_UNSUPPORTED');
      }
      // PNG de 9000x9000 (81 MP) liso: poucos KB no arquivo, mas acima do limite de pixels do sharp (40 MP).
      const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
      assert.ok(bomb.length < 2 * MB, `o PNG da bomba tem ${bomb.length} bytes`);
      const bombRes = await as('mestre').upload(`/certificates/${target}/signed`, bomb, 'a.png', 'image/png');
      assert.equal(bombRes.status, 415, JSON.stringify(bombRes.body));
      assert.equal(filesInSigned().length, start);
      // PDF válido mandado com nome/mimetype de imagem: vale o conteúdo.
      const ok = await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(600, 'pdf-com-nome-de-imagem'), 'scan.png', 'image/png').expect(200);
      assert.equal(ok.body.signedKind, 'pdf');
      await as('mestre').del(`/certificates/${target}/signed`).expect(204);
      assert.equal(filesInSigned().length, start);
    });

    it('11 MB = 413 SIGNED_FILE_TOO_LARGE (nada gravado); exatamente 10 MB passa', async () => {
      const start = before0();
      const res = await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(11 * MB), 'grande.pdf');
      assert.equal(res.status, 413, JSON.stringify(res.body).slice(0, 300));
      assert.deepEqual([res.body.statusCode, res.body.error, res.body.code], [413, 'Payload Too Large', 'SIGNED_FILE_TOO_LARGE']);
      assert.match(res.body.message, /10 MB/);
      assert.equal(filesInSigned().length, start);
      const exact = await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(10 * MB), 'justo.pdf').expect(200);
      assert.equal(exact.body.hasSigned, true);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: target } })).signedBytes, 10 * MB);
      await as('mestre').del(`/certificates/${target}/signed`).expect(204);
      // Limite menor por env (lido a cada pedido pelo service): 1 MB.
      process.env.CERT_SIGNED_MAX_MB = '1';
      const small = await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(2 * MB), 'dois.pdf');
      assert.equal(small.status, 413);
      assert.equal(small.body.code, 'SIGNED_FILE_TOO_LARGE');
      assert.match(small.body.message, /1 MB/);
      assert.equal(filesInSigned().length, start);
    });

    it('path traversal no NOME do arquivo (e na chave): o servidor ignora o nome; só org-<n>/<uuid>.<ext> existe e nada é criado fora do diretório', async () => {
      const parent = path.dirname(signedDir);
      const before = fs.readdirSync(parent).sort();
      for (const name of ['../../../etc/passwd.pdf', '..\\..\\windows\\system32\\x.pdf', '/etc/cron.d/x.pdf', 'a/b/c.pdf', '....//....//x.pdf', '%2e%2e%2fx.pdf']) {
        const res = await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(300, name.slice(0, 10)), name);
        assert.equal(res.status, 200, `${JSON.stringify(name)} -> ${res.status} ${JSON.stringify(res.body)}`);
        const row = await prisma.certificate.findUniqueOrThrow({ where: { id: target } });
        assert.match(row.signedStorageKey!, new RegExp(`^org-${fx.orgA}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.pdf$`));
        assert.ok(!JSON.stringify(res.body).includes('passwd') && !JSON.stringify(res.body).includes('system32'));
      }
      assert.deepEqual(fs.readdirSync(parent).sort(), before, 'nada novo ao lado do diretório dos assinados');
      const finalKey = (await prisma.certificate.findUniqueOrThrow({ where: { id: target } })).signedStorageKey!;
      assert.ok(filesInSigned().every((f) => /^org-\d+\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/.test(f)), filesInSigned().join(','));
      assert.equal(filesInSigned().filter((f) => f === finalKey).length, 1);
      await as('mestre').del(`/certificates/${target}/signed`).expect(204);
    });

    it('sharp indisponível: imagem = 503 SIGNED_PROCESSING_UNAVAILABLE sem gravar nada (nunca o original com EXIF); PDF segue funcionando', async () => {
      const start = before0();
      setSharpForTests(null);
      const jpeg = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#123' } }).jpeg().toBuffer();
      const res = await as('mestre').upload(`/certificates/${target}/signed`, jpeg, 'a.jpg', 'image/jpeg');
      assert.equal(res.status, 503, JSON.stringify(res.body));
      assert.deepEqual([res.body.statusCode, res.body.error, res.body.code], [503, 'Service Unavailable', 'SIGNED_PROCESSING_UNAVAILABLE']);
      assert.equal(filesInSigned().length, start);
      await as('mestre').upload(`/certificates/${target}/signed`, pdfOf(300), 'a.pdf').expect(200);
      await as('mestre').del(`/certificates/${target}/signed`).expect(204);
    });

    it('cota por grupo (409 SIGNED_QUOTA_EXCEEDED): substituir usa só o delta, remover libera, e a corrida entre dois envios deixa no máximo um', async () => {
      const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(async () => (await mkCert(fx.students.outro, 'DRAFT')).id));
      certIds.push(a, b, c, d);
      // limpa o grupo de assinados para a conta ficar determinística
      for (const row of await prisma.certificate.findMany({ where: { organizationId: fx.orgA, signedStorageKey: { not: null } }, select: { id: true } })) {
        await as('mestre').del(`/certificates/${row.id}/signed`).expect(204);
      }
      process.env.CERT_SIGNED_QUOTA_MB = '1';
      await as('mestre').upload(`/certificates/${a}/signed`, pdfOf(600 * 1024), 'a.pdf').expect(200);
      const over = await as('mestre').upload(`/certificates/${b}/signed`, pdfOf(600 * 1024), 'b.pdf');
      assert.equal(over.status, 409, JSON.stringify(over.body));
      assert.deepEqual([over.body.statusCode, over.body.error, over.body.code], [409, 'Conflict', 'SIGNED_QUOTA_EXCEEDED']);
      assert.equal(filesInSigned().length, 1, 'o arquivo recusado não fica no disco');
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: b } })).signedStorageKey, null);
      // Substituir o próprio arquivo por um maior que ainda cabe (delta) funciona; um que estoura não, e o antigo FICA.
      await as('mestre').upload(`/certificates/${a}/signed`, pdfOf(900 * 1024), 'a2.pdf').expect(200);
      const before = (await prisma.certificate.findUniqueOrThrow({ where: { id: a } })).signedStorageKey;
      await as('mestre').upload(`/certificates/${a}/signed`, pdfOf(2 * MB), 'a3.pdf').expect(409);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: a } })).signedStorageKey, before, 'o antigo continua valendo');
      assert.equal(filesInSigned().length, 1);
      // Remover libera cota.
      await as('mestre').del(`/certificates/${a}/signed`).expect(204);
      await as('mestre').upload(`/certificates/${b}/signed`, pdfOf(600 * 1024), 'b.pdf').expect(200);
      await as('mestre').del(`/certificates/${b}/signed`).expect(204);
      // Corrida: dois envios de 600 KB ao mesmo tempo com cota de 1 MB => exatamente um passa.
      const results = await Promise.all([c, d].map((id) => as('mestre').upload(`/certificates/${id}/signed`, pdfOf(600 * 1024), 'x.pdf')));
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal(filesInSigned().length, 1);
      const total = await prisma.certificate.aggregate({ where: { organizationId: fx.orgA }, _sum: { signedBytes: true } });
      assert.ok((total._sum.signedBytes ?? 0) <= MB);
      for (const id of [c, d]) await as('mestre').del(`/certificates/${id}/signed`).expect(204);
      assert.equal(filesInSigned().length, 0);
    });

    it('substituições simultâneas do mesmo certificado: sobra UM arquivo (nenhum órfão) e é o que o banco aponta', async () => {
      const id = (await mkCert(fx.students.outro, 'DRAFT')).id;
      certIds.push(id);
      const start = before0();
      const results = await Promise.all(Array.from({ length: 6 }, (_, i) => as('mestre').upload(`/certificates/${id}/signed`, pdfOf(400 + i, `v${i}`), `v${i}.pdf`)));
      assert.ok(results.every((r) => r.status === 200), results.map((r) => r.status).join(','));
      const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
      assert.equal(filesInSigned().length, start + 1);
      assert.ok(filesInSigned().includes(row.signedStorageKey!));
      await as('mestre').del(`/certificates/${id}/signed`).expect(204);
      assert.equal(filesInSigned().length, start);
    });

    it('limite de uso do envio do assinado: 429 acima do limite por usuário', async () => {
      process.env.CERT_SIGNED_THROTTLE_LIMIT = '2';
      const id = (await mkCert(fx.students.outro, 'DRAFT')).id;
      certIds.push(id);
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) codes.push((await as('professor').upload(`/certificates/${id}/signed`, pdfOf(200 + i), 'a.pdf')).status);
      assert.deepEqual(codes, [200, 200, 429, 429]);
      await as('professor').del(`/certificates/${id}/signed`).expect(204);
    });
  });

  // =================================================================================================================
  describe('ZIP: limite de 300, nomes hostis, limite de uso e ordem das rotas', () => {
    it('301 itens no lote = 409 BULK_LIMIT sem criar nada; 300 itens passam; exportar 301 = 409 sem gerar; exportar 300 = ZIP com 300 PDFs únicos', { timeout: 600_000 }, async () => {
      const stamp = fx.stamp;
      await prisma.student.createMany({ data: Array.from({ length: 301 }, (_, i) => ({ organizationId: fx.orgA, name: `${CERT_TAG} Massa ${String(i).padStart(3, '0')} ${stamp}`, unitId: fx.units.a1 })) });
      const massa = (await prisma.student.findMany({ where: { organizationId: fx.orgA, name: { startsWith: `${CERT_TAG} Massa` } }, select: { id: true }, orderBy: { id: 'asc' } })).map((s) => s.id);
      assert.equal(massa.length, 301);
      const before = await prisma.certificate.count({ where: { organizationId: fx.orgA } });

      const tooMany = await as('mestre').post('/certificates/bulk', { title: 'Lote grande', items: massa.map((studentId) => ({ studentId })) });
      assert.equal(tooMany.status, 409, JSON.stringify(tooMany.body).slice(0, 300));
      assert.deepEqual([tooMany.body.statusCode, tooMany.body.error, tooMany.body.code], [409, 'Conflict', 'BULK_LIMIT']);
      assert.equal(await prisma.certificate.count({ where: { organizationId: fx.orgA } }), before, 'nada criado');
      // Absurdo (> 2000 itens) é barrado pelo DTO (400), sem processar a lista.
      await as('mestre').post('/certificates/bulk', { title: 'Lote grande', items: Array.from({ length: 2001 }, () => ({ studentId: massa[0] })) }).expect(400);

      const ok = await as('mestre').post('/certificates/bulk', { title: 'Lote de 300', items: massa.slice(0, 300).map((studentId) => ({ studentId })) });
      assert.equal(ok.status, 201, JSON.stringify(ok.body).slice(0, 300));
      assert.equal(ok.body.created.length, 300);
      assert.deepEqual(ok.body.skipped, []);
      assert.equal(await prisma.certificate.count({ where: { organizationId: fx.orgA, title: 'Lote de 300', status: 'DRAFT' } }), 300);
      assert.equal(new Set((await prisma.certificate.findMany({ where: { title: 'Lote de 300' }, select: { verificationCode: true } })).map((c) => c.verificationCode)).size, 300, 'códigos únicos');

      const ids300 = ok.body.created.map((c: any) => c.id) as number[];
      const zip = await as('mestre').bin(`/certificates/export?ids=${ids300.join(',')}`).expect(200);
      assert.equal(zip.headers['x-certificates-included'], '300');
      assert.equal(zip.headers['x-certificates-skipped'], '0');
      const entries = Object.keys(unzipSync(new Uint8Array(zip.body)));
      assert.equal(entries.length, 300);
      assert.equal(new Set(entries).size, 300, 'nomes únicos (homônimos incluídos)');
      assert.ok(entries.every((n) => /^\d{3}-massa-\d{3}-[a-z0-9-]*-?[a-z0-9]{6}\.pdf$/.test(n) || /^\d{3}-[a-z0-9-]+-[a-z0-9]{6}\.pdf$/.test(n)), entries.slice(0, 3).join(','));

      // 301 certificados selecionados = 409 antes de gerar qualquer PDF.
      const extra = (await as('mestre').post('/certificates', { studentId: massa[300], title: 'o 301', status: 'DRAFT' }).expect(201)).body.id as number;
      const all = await as('mestre').get(`/certificates/export?ids=${[...ids300, extra].join(',')}`);
      assert.equal(all.status, 409);
      assert.deepEqual([all.body.statusCode, all.body.error, all.body.code], [409, 'Conflict', 'BULK_LIMIT']);
      const byFilter = await as('mestre').get('/certificates/export?status=DRAFT&versao=gerado');
      assert.equal(byFilter.status, 409, 'o filtro que alcança mais de 300 também é recusado');
      assert.equal(byFilter.body.code, 'BULK_LIMIT');
      // E a lista aceita paginação sem estourar.
      assert.equal((await as('mestre').get('/certificates?limit=200').expect(200)).body.length, 200);
    });

    it('nome do aluno hostil (../, barras, aspas, HTML) nunca vira caminho no ZIP: só [a-z0-9-] e extensão fixa', async () => {
      const evil = await prisma.student.create({ data: { organizationId: fx.orgA, name: `../../Evil\\Nome "<img src=x onerror=alert(1)>" ${fx.stamp}`, unitId: fx.units.a1 } });
      const id = (await mkCert(evil.id, 'DRAFT')).id;
      certIds.push(id);
      const zip = await as('mestre').bin(`/certificates/export?ids=${id}`).expect(200);
      const names = Object.keys(unzipSync(new Uint8Array(zip.body)));
      assert.equal(names.length, 1);
      assert.match(names[0], /^001-[a-z0-9-]+-[a-z0-9]{6}\.pdf$/);
      assert.ok(!names[0].includes('..') && !names[0].includes('/') && !names[0].includes('\\') && !names[0].includes('<'));
      assert.match(zip.headers['content-disposition'], /^attachment; filename="certificados-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.zip"$/);
    });

    it('limite de uso do ZIP: 429 acima do limite por usuário; os headers de erro seguem o formato', async () => {
      process.env.CERT_EXPORT_THROTTLE_LIMIT = '2';
      const id = (await mkCert(fx.students.novato, 'DRAFT')).id;
      certIds.push(id);
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) codes.push((await as('professor').get(`/certificates/export?ids=${id}`)).status);
      assert.deepEqual(codes, [200, 200, 429, 429]);
    });

    it('ZIP não vaza: ids de rascunho de outro grupo, status RELEASED não traz rascunho, versão assinado sem arquivos = 404', async () => {
      const d = (await mkCert(fx.students.novato, 'DRAFT')).id;
      const r = (await mkCert(fx.students.novato, 'RELEASED')).id;
      certIds.push(d, r);
      const onlyReleased = await as('mestre').bin(`/certificates/export?ids=${d},${r}&status=RELEASED`).expect(200);
      assert.equal(onlyReleased.headers['x-certificates-included'], '1');
      const none = await as('mestre').get(`/certificates/export?ids=${d},${r}&versao=assinado`).expect(404);
      assert.equal(none.body.code, 'EXPORT_EMPTY');
    });
  });

  // =================================================================================================================
  describe('papéis e escopo de unidade', () => {
    let draft: number;
    let draftA2: number;
    before(async () => {
      draft = (await mkCert(fx.students.aluno, 'DRAFT')).id; // unidade A1
      draftA2 = (await mkCert(fx.students.novato, 'DRAFT')).id; // unidade A2
      certIds.push(draft, draftA2);
    });

    it('INSTRUTOR só LÊ: lista, detalhe, candidatos, PDF e ZIP = 200; criar, lote, liberar, retirar, editar, excluir, assinado = 403', async () => {
      await as('instrutor').get(`/certificates?eventId=${fx.eventA}`).expect(200);
      await as('instrutor').get(`/certificates/${draft}`).expect(200);
      await as('instrutor').get(`/certificates/prepare/candidates?eventId=${fx.eventA}`).expect(200);
      assert.equal((await as('instrutor').bin(`/certificates/${draft}/pdf`).expect(200)).body.subarray(0, 5).toString(), '%PDF-');
      await as('instrutor').bin(`/certificates/export?ids=${draft}`).expect(200);
      await as('instrutor').get(`/certificates/${draft}/signed`).expect(404); // lê, mas não há arquivo
      await as('instrutor').post('/certificates', { studentId: fx.students.aluno, title: 'xx' }).expect(403);
      await as('instrutor').post('/certificates/bulk', { title: 'xx', items: [{ studentId: fx.students.aluno }] }).expect(403);
      await as('instrutor').post('/certificates/release', { ids: [draft] }).expect(403);
      await as('instrutor').post(`/certificates/${draft}/release`).expect(403);
      await as('instrutor').post(`/certificates/${draft}/unrelease`).expect(403);
      await as('instrutor').patch(`/certificates/${draft}`, { title: 'invadido' }).expect(403);
      await as('instrutor').del(`/certificates/${draft}`).expect(403);
      await as('instrutor').upload(`/certificates/${draft}/signed`, pdfOf(100)).expect(403);
      await as('instrutor').del(`/certificates/${draft}/signed`).expect(403);
      const row = await prisma.certificate.findUniqueOrThrow({ where: { id: draft } });
      assert.equal(row.status, 'DRAFT');
      assert.notEqual(row.title, 'invadido');
    });

    it('ALUNO, RESPONSAVEL e MONITOR: 403 em TODAS as rotas de equipe (lista, detalhe, candidatos, lote, liberar, ZIP, assinado)', async () => {
      for (const who of ['aluno', 'responsavel', 'monitor', 'outroAluno'] as const) {
        const rotas: Array<[string, string, object?]> = [
          ['get', '/certificates'], ['get', `/certificates/${draft}`], ['get', `/certificates/prepare/candidates?eventId=${fx.eventA}`],
          ['get', `/certificates/export?ids=${draft}`], ['post', '/certificates', { studentId: fx.students.aluno, title: 'xx' }],
          ['post', '/certificates/bulk', { title: 'xx', items: [{ studentId: fx.students.aluno }] }], ['post', '/certificates/release', { ids: [draft] }],
          ['post', `/certificates/${draft}/release`], ['post', `/certificates/${draft}/unrelease`], ['patch', `/certificates/${draft}`, { title: 'xx' }],
          ['del', `/certificates/${draft}`], ['del', `/certificates/${draft}/signed`],
        ];
        for (const [method, url, body] of rotas) {
          const res = await (as(who) as any)[method](url, body);
          assert.equal(res.status, 403, `${who} ${method} ${url} -> ${res.status}`);
        }
        assert.equal((await as(who).upload(`/certificates/${draft}/signed`, pdfOf(100))).status, 403, `${who} upload`);
      }
      // MONITOR nem lê o PDF nem o assinado (sem vínculo de aluno e sem `view`).
      await as('monitor').get(`/certificates/${draft}/pdf`).expect(404);
      await as('monitor').get(`/certificates/${draft}/signed`).expect(404);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: draft } })).status, 'DRAFT');
    });

    it('sem token = 401 em todas as rotas novas; público não tem nenhuma rota de equipe', async () => {
      for (const url of ['/certificates', '/certificates/export', '/certificates/prepare/candidates?eventId=1', `/certificates/${draft}/signed`, `/certificates/${draft}/pdf`, '/certificates/me']) {
        assert.equal((await request(server()).get(`/api${url}`)).status, 401, url);
      }
      for (const url of ['/certificates/bulk', '/certificates/release', `/certificates/${draft}/release`, `/certificates/${draft}/signed`]) {
        assert.equal((await request(server()).post(`/api${url}`).send({})).status, 401, url);
      }
    });

    it('PROFESSOR com escopo de unidade (A1): não vê, não lota, não libera, não exporta nem assina o aluno da unidade A2 — 404/skipped igual ao inexistente', async () => {
      const cand = await as('profUnit').get(`/certificates/prepare/candidates?eventId=${fx.eventA}`).expect(200);
      const seen = cand.body.items.map((i: any) => i.studentId);
      assert.ok(seen.includes(fx.students.aluno));
      assert.ok(!seen.includes(fx.students.novato), 'aluno da unidade A2 fora do escopo');
      const loose = await as('profUnit').get(`/certificates/prepare/candidates?studentIds=${fx.students.aluno},${fx.students.novato}`).expect(200);
      assert.deepEqual(loose.body.items.map((i: any) => i.studentId), [fx.students.aluno]);

      const list = (await as('profUnit').get('/certificates?limit=200').expect(200)).body as Array<{ id: number; studentId: number }>;
      assert.ok(list.some((c) => c.id === draft));
      assert.ok(!list.some((c) => c.id === draftA2 || c.studentId === fx.students.novato), 'lista sem a unidade A2');
      await as('profUnit').get(`/certificates/${draftA2}`).expect(404);
      await as('profUnit').get(`/certificates/${draftA2}/pdf`).expect(404);
      await as('profUnit').patch(`/certificates/${draftA2}`, { title: 'invadido' }).expect(404);
      await as('profUnit').del(`/certificates/${draftA2}`).expect(403); // PROFESSOR não tem `delete` em certificados (matriz), com ou sem escopo
      await as('profUnit').post(`/certificates/${draftA2}/release`).expect(404);
      await as('profUnit').post(`/certificates/${draftA2}/unrelease`).expect(404);
      await as('profUnit').upload(`/certificates/${draftA2}/signed`, pdfOf(100)).expect(404);
      await as('profUnit').get(`/certificates/${draftA2}/signed`).expect(404);
      await as('profUnit').del(`/certificates/${draftA2}/signed`).expect(404);

      const bulk = await as('profUnit').post('/certificates/bulk', { title: 'Lote da unidade', eventId: fx.eventA, items: [{ studentId: fx.students.novato }, { studentId: fx.students.ultimo }] }).expect(201);
      assert.deepEqual(bulk.body.created.map((c: any) => c.studentId), [fx.students.ultimo]);
      assert.deepEqual(bulk.body.skipped.map((s: any) => [s.studentId, s.reason]), [[fx.students.novato, 'STUDENT_NOT_FOUND']]);
      certIds.push(...bulk.body.created.map((c: any) => c.id));

      const rel = await as('profUnit').post('/certificates/release', { ids: [draft, draftA2] }).expect(200);
      assert.deepEqual(rel.body, { released: 1, skipped: 1 });
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: draftA2 } })).status, 'DRAFT', 'o de A2 não foi liberado');
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: draft } })).status, 'RELEASED');
      await as('mestre').post(`/certificates/${draft}/unrelease`).expect(200);

      await as('profUnit').get(`/certificates/export?ids=${draftA2}`).expect(404);
      const zip = await as('profUnit').bin(`/certificates/export?ids=${draft},${draftA2}`).expect(200);
      assert.equal(zip.headers['x-certificates-included'], '1');
      assert.equal(Object.keys(unzipSync(new Uint8Array(zip.body))).length, 1);
      // criar para aluno de A2 também é recusado
      await as('profUnit').post('/certificates', { studentId: fx.students.novato, title: 'invasao' }).expect(400);
      // O professor sem restrição (e o mestre) seguem enxergando A2.
      await as('professor').get(`/certificates/${draftA2}`).expect(200);
      await as('mestre').get(`/certificates/${draftA2}`).expect(200);
    });

    it('ordem das rotas: /export, /me, /bulk, /release e /prepare/candidates não caem em /:id (nenhum 400 de ParseInt)', async () => {
      const routes: Array<[string, string, number]> = [
        ['get', '/certificates/export?ids=' + draft, 200], ['get', '/certificates/me', 200], ['get', `/certificates/prepare/candidates?eventId=${fx.eventA}`, 200],
      ];
      for (const [, url, expected] of routes) {
        const res = await as('mestre').get(url.replace('/api', ''));
        assert.equal(res.status, expected, url);
        assert.ok(!/numeric string is expected/i.test(JSON.stringify(res.body)), `${url} caiu em /:id`);
      }
      const post = await as('mestre').post('/certificates/release', { ids: [draft] });
      assert.equal(post.status, 200);
      assert.ok(!/numeric string/i.test(JSON.stringify(post.body)));
      await as('mestre').post(`/certificates/${draft}/unrelease`).expect(200);
    });
  });

  // =================================================================================================================
  describe('consertos da revisão: evento duplicado, liberado travado, aluno anonimizado, corda de outro sistema', () => {
    it('PATCH eventId aplica a regra do lote (um certificado por aluno e evento): 409 CERTIFICATE_DUPLICATE_EVENT; o próprio certificado e outro aluno passam', async () => {
      await as('mestre').post('/certificates/bulk', { title: 'Lote dup', eventId: fx.eventA, items: [{ studentId: fx.students.cancelado }] }).expect(201);
      const loose = (await mkCert(fx.students.cancelado, 'DRAFT')).id;
      const other = (await mkCert(fx.students.recusado, 'DRAFT')).id;
      certIds.push(loose, other);
      const dup = await as('mestre').patch(`/certificates/${loose}`, { eventId: fx.eventA }).expect(409);
      assert.deepEqual([dup.body.statusCode, dup.body.error, dup.body.code], [409, 'Conflict', 'CERTIFICATE_DUPLICATE_EVENT']);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: loose } })).eventId, null);
      await as('mestre').patch(`/certificates/${other}`, { eventId: fx.eventA }).expect(200);
      await as('mestre').patch(`/certificates/${other}`, { eventId: fx.eventA, title: 'mesmo evento de novo' }).expect(200); // ele mesmo não conta
      // dois PATCH simultâneos para o mesmo aluno/evento: só um vence
      const [x, y] = await Promise.all([mkCert(fx.students.recusado, 'DRAFT'), mkCert(fx.students.recusado, 'DRAFT')]);
      certIds.push(x.id, y.id);
      await as('mestre').patch(`/certificates/${other}`, { eventId: null }).expect(200);
      const results = await Promise.all([x.id, y.id].map((id) => as('mestre').patch(`/certificates/${id}`, { eventId: fx.eventA })));
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal(await prisma.certificate.count({ where: { eventId: fx.eventA, studentId: fx.students.recusado } }), 1);
    });

    it('corda do lote precisa ser do mesmo sistema da corda atual do aluno (LEVEL_INVALID); sem graduação, qualquer corda do grupo', async () => {
      const system2 = await prisma.graduationSystem.create({ data: { organizationId: fx.orgA, name: `${CERT_TAG} outro sistema` } });
      const foreign = await prisma.graduationLevel.create({
        data: { organizationId: fx.orgA, graduationSystemId: system2.id, name: 'Corda de outro sistema', order: 1, color: '#FF0000', style: 'SOLID', colors: ['#FF0000'] },
      });
      const res = await as('mestre').post('/certificates/bulk', {
        title: 'Lote de sistemas',
        items: [{ studentId: fx.students.aluno, toLevelId: foreign.id }, { studentId: fx.students.novato, toLevelId: foreign.id }],
      }).expect(201);
      assert.deepEqual(res.body.skipped.map((x: any) => [x.studentId, x.reason]), [[fx.students.aluno, 'LEVEL_INVALID']]);
      assert.deepEqual(res.body.created.map((c: any) => c.studentId), [fx.students.novato]);
      certIds.push(...res.body.created.map((c: any) => c.id));
    });

    it('aluno ANONIMIZADO: envio do assinado = 409 STUDENT_ANONYMIZED (nada gravado); lote o trata como inexistente; liberar/retirar seguem permitidos', async () => {
      const cert = (await mkCert(fx.students.outro, 'DRAFT')).id;
      certIds.push(cert);
      await as('mestre').upload(`/certificates/${cert}/signed`, pdfOf(300, 'antes')).expect(200);
      const req = await prisma.dataDeletionRequest.create({ data: { userId: fx.userIds.outroAluno, organizationId: fx.orgA } });
      const { AnonymizationService } = await import('../src/interface/http/data-deletion-requests/anonymization.service');
      await app.get(AnonymizationService, { strict: false }).anonymizeRequest(req.id, fx.userIds.mestre);
      assert.equal((await prisma.certificate.findUniqueOrThrow({ where: { id: cert } })).signedStorageKey, null, 'o assinado anterior foi apagado');
      const start = filesInSigned().length;
      const res = await as('mestre').upload(`/certificates/${cert}/signed`, pdfOf(300, 'depois'));
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.deepEqual([res.body.statusCode, res.body.error, res.body.code], [409, 'Conflict', 'STUDENT_ANONYMIZED']);
      assert.match(res.body.message, /anonimizado/);
      assert.equal(filesInSigned().length, start, 'nada gravado');
      const bulk = await as('mestre').post('/certificates/bulk', { title: 'Lote anon', items: [{ studentId: fx.students.outro }] }).expect(201);
      assert.deepEqual(bulk.body.skipped.map((x: any) => x.reason), ['STUDENT_NOT_FOUND']);
      await as('mestre').post(`/certificates/${cert}/release`).expect(200);
      await as('mestre').post(`/certificates/${cert}/unrelease`).expect(200);
    });
  });
});
