import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { unzipSync } from 'fflate';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import request from 'supertest';
import { AnonymizationService } from '../src/interface/http/data-deletion-requests/anonymization.service';
import { RankingService } from '../src/interface/http/ranking/ranking.service';
import { CERT_TAG, CertPrepFixture, createCertPrepFixture, useFreshSignedDir } from './utils/cert-prep-fixtures';
import { pdfText } from './utils/pdf-text';
import { createTestApp } from './utils/test-app';

/**
 * Certificados — preparação em lote, liberação, ZIP e arquivo assinado: FLUXO COMPLETO (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md),
 * HTTP real contra o Postgres de dev e um diretório temporário de assinados. Grupos próprios (nunca o seed).
 *
 * criar lote RASCUNHO por evento -> aluno NÃO vê (/me, /pdf, /signed, QR público), ranking sem +20 -> liberar -> aluno vê, ranking
 * +20 -> subir assinado -> /pdf do aluno devolve o assinado, o da equipe o gerado, o QR público nunca expõe -> ZIP gerado e assinado
 * (conteúdo conferido com fflate) -> excluir/anonimizar apaga o arquivo.
 *
 * Com CERT_CAPTURE_DIR grava os JSONs REAIS (lista, /me, candidatos, lote, liberar, cabeçalhos do ZIP, envio do assinado).
 */
describe('Certificados — preparação em lote: fluxo completo (e2e)', () => {
  let app: INestApplication;
  let fx: CertPrepFixture;
  let signedDir: string;
  const prisma = new PrismaClient();

  const CAPTURE = process.env.CERT_CAPTURE_DIR;
  const capture = (name: string, value: unknown) => {
    if (!CAPTURE) return;
    fs.mkdirSync(CAPTURE, { recursive: true });
    fs.writeFileSync(path.join(CAPTURE, `${name}.json`), JSON.stringify(value, null, 2), 'utf8');
  };

  const server = () => app.getHttpServer();
  const auth = (who: keyof CertPrepFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[who]}` });
  const as = (who: keyof CertPrepFixture['tokens']) => ({
    get: (p: string) => request(server()).get(`/api${p}`).set(auth(who)),
    post: (p: string, body?: object) => request(server()).post(`/api${p}`).set(auth(who)).send(body ?? {}),
    patch: (p: string, body: object) => request(server()).patch(`/api${p}`).set(auth(who)).send(body),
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
    upload: (p: string, buf: Buffer, filename = 'assinado.pdf', mime = 'application/pdf') =>
      request(server()).post(`/api${p}`).set(auth(who)).attach('file', buf, { filename, contentType: mime }),
  });
  const rankingIdle = () => app.get(RankingService).idle();
  /**
   * Total de pontos em /ranking/me/points. Espera o recálculo disparado pelos gatilhos (queueSync) terminar; `forceSync` recalcula
   * na mão (como o job noturno) — só para o ponto de partida: depois, quem recalcula é o gatilho de liberar/retirar/excluir.
   */
  const allTimePoints = async (who: 'aluno' | 'responsavel', studentId?: number, forceSync = false) => {
    await rankingIdle();
    if (forceSync) await app.get(RankingService).syncStudent(studentId ?? fx.students.aluno);
    const res = await as(who).get(`/ranking/me/points${studentId ? `?studentId=${studentId}` : ''}`).expect(200);
    return res.body.allTimePoints as number;
  };
  const certPoints = (studentId: number) => prisma.pointEvent.count({ where: { studentId, type: 'CERTIFICATE' } });
  const filesInSigned = () =>
    fs.existsSync(signedDir)
      ? fs.readdirSync(signedDir).flatMap((d) => (fs.statSync(path.join(signedDir, d)).isDirectory() ? fs.readdirSync(path.join(signedDir, d)).map((f) => `${d}/${f}`) : []))
      : [];
  const FAKE_PDF = (tag: string) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');

  // Estado compartilhado entre os passos (a ordem dos `it` é o fluxo).
  const flow: { templateId: number; byStudent: Record<string, number>; codes: Record<string, string>; jpegCertId: number; base: { aluno: number; filho: number } } = {
    templateId: 0,
    byStudent: {},
    codes: {},
    jpegCertId: 0,
    base: { aluno: 0, filho: 0 },
  };

  before(async () => {
    signedDir = useFreshSignedDir();
    app = await createTestApp();
    fx = await createCertPrepFixture(app, prisma, signedDir);
  });

  after(async () => {
    await rankingIdle().catch(() => undefined);
    await app.close();
    await fx.cleanup();
    await prisma.$disconnect();
  });

  it('modelo com as variáveis novas (Helvetica, para ler o texto do PDF)', async () => {
    const text = (id: string, y: number, body: string) => ({
      id, type: 'text', x: 5, y, w: 90, h: 6, text: body, fontKey: 'helvetica', size: 11, color: '#000000', align: 'left', vAlign: 'top',
      bold: false, italic: false, uppercase: false, letterSpacing: 0, lineHeight: 1.2,
    });
    const layout = {
      version: 1,
      page: { orientation: 'landscape', background: { color: '#FFFFFF' } },
      elements: [
        text('t-aluno', 5, 'Aluno=[{aluno}]'),
        text('t-apelido', 12, 'Apelido=[{apelido}]'),
        text('t-completo', 19, 'Completo=[{nomeCompleto}]'),
        text('t-atual', 26, 'Atual=[{cordaAtual}]'),
        text('t-proxima', 33, 'Proxima=[{proximaCorda}]'),
        text('t-evento', 40, 'Evento=[{evento}]'),
        text('t-dataevento', 47, 'DataEvento=[{dataEvento}]'),
        text('t-grad', 54, 'Graduacao=[{graduacao}]'),
        text('t-codigo', 88, 'Codigo: {codigo}'),
        { id: 'qr', type: 'qr', x: 80, y: 62, size: 90, fg: '#111111' },
      ],
    };
    const res = await as('mestre').post('/certificate-templates', { name: `${CERT_TAG} variaveis`, purpose: 'BATIZADO', layout }).expect(201);
    flow.templateId = res.body.id;
  });

  it('candidatos do evento: só alunos de participantes ativos, cordas atual/sugerida, ordem por nome, sem vazar outro grupo', async () => {
    const res = await as('mestre').get(`/certificates/prepare/candidates?eventId=${fx.eventA}`).expect(200);
    capture('candidates', res.body);
    assert.equal(res.body.event.id, fx.eventA);
    assert.equal(res.body.event.type, 'BATIZADO');
    assert.deepEqual(Object.keys(res.body).sort(), ['event', 'items', 'levels']);

    const items = res.body.items as Array<Record<string, any>>;
    // Cancelado, recusado e convidado sem aluno ficam de fora; ordenado por nome (Ana, Bia, Caio, Dani, Edu).
    assert.deepEqual(
      items.map((i) => i.studentId),
      [fx.students.aluno, fx.students.novato, fx.students.filho, fx.students.ultimo, fx.students.outro],
    );
    assert.equal(items.length, 5);
    assert.ok(!items.some((i) => [fx.students.cancelado, fx.students.recusado, fx.students.deB].includes(i.studentId)));
    for (const item of items) {
      assert.deepEqual(Object.keys(item).sort(), [
        'currentLevel', 'existingCertificateId', 'fullName', 'name', 'nickname', 'participantStatus', 'photo', 'studentId', 'suggestedNextLevel',
      ]);
      assert.equal(item.existingCertificateId, null);
    }
    const byId = (id: number) => items.find((i) => i.studentId === id)!;
    assert.equal(byId(fx.students.aluno).nickname, 'Aninha');
    assert.equal(byId(fx.students.aluno).fullName, 'Ana Maria da Aluna Silva');
    assert.equal(byId(fx.students.aluno).participantStatus, 'CONFIRMED');
    assert.equal(byId(fx.students.aluno).currentLevel.id, fx.levels.l1);
    assert.equal(byId(fx.students.aluno).suggestedNextLevel.id, fx.levels.l2);
    assert.equal(byId(fx.students.filho).currentLevel.id, fx.levels.l2, 'a graduação MAIS RECENTE é a atual');
    assert.equal(byId(fx.students.filho).suggestedNextLevel.id, fx.levels.l3);
    assert.equal(byId(fx.students.ultimo).currentLevel.id, fx.levels.l4);
    assert.equal(byId(fx.students.ultimo).suggestedNextLevel, null, 'última corda = sem próxima');
    assert.equal(byId(fx.students.novato).currentLevel, null);
    assert.equal(byId(fx.students.novato).suggestedNextLevel.id, fx.levels.l1, 'sem graduação + um único sistema = o primeiro nível');
    assert.deepEqual(Object.keys(byId(fx.students.aluno).currentLevel).sort(), ['color', 'colors', 'graduationSystemId', 'id', 'name', 'order', 'style', 'tipEnd', 'tipStart']);

    // Níveis: só do grupo A, com graduationSystemId.
    const levels = res.body.levels as Array<Record<string, any>>;
    assert.deepEqual(levels.map((l) => l.id), [fx.levels.l1, fx.levels.l2, fx.levels.l3, fx.levels.l4]);
    assert.ok(levels.every((l) => typeof l.graduationSystemId === 'number'));

    // Alunos soltos (sem evento): event null, ordem por nome; aluno de OUTRO grupo é simplesmente omitido.
    const loose = await as('mestre').get(`/certificates/prepare/candidates?studentIds=${fx.students.aluno},${fx.students.deB},${fx.students.cancelado}`).expect(200);
    assert.equal(loose.body.event, null);
    assert.deepEqual(loose.body.items.map((i: any) => i.studentId).sort(), [fx.students.aluno, fx.students.cancelado].sort());
    assert.ok(loose.body.items.every((i: any) => i.participantStatus === null && i.existingCertificateId === null));
  });

  it('criar lote por evento: nasce RASCUNHO, congela corda atual/próxima, grava evento e cópia do desenho; outro grupo vira skipped', async () => {
    const body = {
      title: 'Batizado e troca de corda',
      eventId: fx.eventA,
      templateId: flow.templateId,
      items: [
        { studentId: fx.students.aluno },
        { studentId: fx.students.filho },
        { studentId: fx.students.novato },
        { studentId: fx.students.ultimo },
        { studentId: fx.students.outro, toLevelId: fx.levels.l3 },
        { studentId: fx.students.deB }, // outro grupo
        { studentId: fx.students.aluno }, // repetido
      ],
    };
    const res = await as('mestre').post('/certificates/bulk', body).expect(201);
    capture('bulk', res.body);
    assert.equal(res.body.created.length, 5);
    assert.deepEqual(
      res.body.skipped.map((s: any) => [s.studentId, s.reason]),
      [[fx.students.aluno, 'ALREADY_EXISTS'], [fx.students.deB, 'STUDENT_NOT_FOUND']],
    );
    assert.ok(res.body.skipped.every((s: any) => typeof s.message === 'string' && s.message.length > 0));
    for (const c of res.body.created) flow.byStudent[String(c.studentId)] = c.id;

    const rows = await prisma.certificate.findMany({ where: { id: { in: res.body.created.map((c: any) => c.id) } } });
    assert.equal(rows.length, 5);
    for (const row of rows) {
      assert.equal(row.status, 'DRAFT');
      assert.equal(row.releasedAt, null);
      assert.equal(row.eventId, fx.eventA);
      assert.equal(row.organizationId, fx.orgA);
      assert.equal(row.templateId, flow.templateId);
      assert.ok(row.layoutSnapshot, 'cópia do desenho');
      assert.equal(row.signedStorageKey, null);
      flow.codes[String(row.studentId)] = row.verificationCode;
    }
    const of = (id: number) => rows.find((r) => r.studentId === id)!;
    assert.deepEqual([of(fx.students.aluno).fromLevelId, of(fx.students.aluno).toLevelId], [fx.levels.l1, fx.levels.l2]);
    assert.deepEqual([of(fx.students.filho).fromLevelId, of(fx.students.filho).toLevelId], [fx.levels.l2, fx.levels.l3]);
    assert.deepEqual([of(fx.students.novato).fromLevelId, of(fx.students.novato).toLevelId], [null, fx.levels.l1]);
    assert.deepEqual([of(fx.students.ultimo).fromLevelId, of(fx.students.ultimo).toLevelId], [fx.levels.l4, null]);
    assert.deepEqual([of(fx.students.outro).fromLevelId, of(fx.students.outro).toLevelId], [fx.levels.l1, fx.levels.l3], 'toLevelId informado vence a sugerida');

    // Auditoria: contagens, sem nomes.
    const audit = await prisma.auditLog.findMany({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_BULK_CREATE' } });
    assert.equal(audit.length, 1);
    const meta = JSON.stringify(audit[0].metadata);
    assert.ok(meta.includes('"created":5') && !meta.includes('Ana'), meta);

    // De novo: nada se duplica (ALREADY_EXISTS) — o lote anterior não é recriado.
    const again = await as('mestre').post('/certificates/bulk', { title: 'x2', eventId: fx.eventA, items: [{ studentId: fx.students.aluno }, { studentId: fx.students.filho }] }).expect(201);
    assert.deepEqual(again.body.created, []);
    assert.deepEqual(again.body.skipped.map((s: any) => s.reason), ['ALREADY_EXISTS', 'ALREADY_EXISTS']);
    assert.equal(await prisma.certificate.count({ where: { organizationId: fx.orgA, eventId: fx.eventA } }), 5);

    // Candidatos agora marcam "já existe".
    const cand = await as('mestre').get(`/certificates/prepare/candidates?eventId=${fx.eventA}`).expect(200);
    for (const item of cand.body.items) assert.equal(item.existingCertificateId, flow.byStudent[String(item.studentId)]);
  });

  it('lista da equipe: rascunho com os campos novos, sem vazar chave/hash/snapshot; filtros status/eventId/signed', async () => {
    const res = await as('mestre').get(`/certificates?eventId=${fx.eventA}&status=DRAFT`).expect(200);
    assert.equal(res.headers['x-total-count'], '5');
    assert.equal(res.body.length, 5);
    const first = res.body.find((c: any) => c.studentId === fx.students.aluno);
    assert.equal(first.status, 'DRAFT');
    assert.equal(first.releasedAt, null);
    assert.equal(first.eventId, fx.eventA);
    assert.deepEqual(Object.keys(first.event).sort(), ['date', 'id', 'title']);
    assert.equal(first.fromLevel.id, fx.levels.l1);
    assert.equal(first.toLevel.id, fx.levels.l2);
    assert.deepEqual(Object.keys(first.toLevel).sort(), ['color', 'colors', 'id', 'name', 'order', 'style', 'tipEnd', 'tipStart']);
    assert.equal(first.hasSigned, false);
    assert.equal(first.signedAt, null);
    assert.equal(first.signedKind, null);
    assert.equal(first.templateId, flow.templateId);
    const json = JSON.stringify(res.body);
    for (const forbidden of ['layoutSnapshot', 'signedStorageKey', 'signedSha256', 'signedByUserId', 'signedMime', 'signedBytes']) {
      assert.ok(!json.includes(forbidden), `vazou ${forbidden}`);
    }
    assert.equal((await as('mestre').get(`/certificates?status=RELEASED&eventId=${fx.eventA}`).expect(200)).body.length, 0);
    assert.equal((await as('mestre').get(`/certificates?signed=true&eventId=${fx.eventA}`).expect(200)).body.length, 0);
    assert.equal((await as('mestre').get(`/certificates?signed=false&eventId=${fx.eventA}`).expect(200)).body.length, 5);
    const one = await as('mestre').get(`/certificates/${flow.byStudent[String(fx.students.aluno)]}`).expect(200);
    assert.equal(one.body.status, 'DRAFT');
  });

  it('RASCUNHO é invisível ao aluno e ao responsável: /me, /pdf, /signed, QR público (verificação e PDF), ranking e passaporte', async () => {
    const certId = flow.byStudent[String(fx.students.aluno)];
    const code = flow.codes[String(fx.students.aluno)];
    assert.deepEqual((await as('aluno').get('/certificates/me').expect(200)).body, []);
    assert.deepEqual((await as('responsavel').get('/certificates/me').expect(200)).body, []);
    await as('aluno').get(`/certificates/${certId}/pdf`).expect(404);
    await as('aluno').get(`/certificates/${certId}/signed`).expect(404);
    await as('responsavel').get(`/certificates/${flow.byStudent[String(fx.students.filho)]}/pdf`).expect(404);
    await request(server()).get(`/api/public/certificates/${code}`).expect(404);
    await request(server()).get(`/api/public/certificates/${code}/pdf`).expect(404);
    // Ranking recalculado COM o rascunho já criado: só a graduação (100) pontua; nenhum ponto de certificado.
    flow.base.aluno = await allTimePoints('aluno', undefined, true);
    flow.base.filho = await allTimePoints('responsavel', fx.students.filho, true);
    assert.equal(flow.base.aluno, 100, 'só a graduação: o rascunho NÃO pontua');
    assert.equal(await certPoints(fx.students.aluno), 0, 'nenhum ponto CERTIFICATE em rascunho');
    assert.equal(await certPoints(fx.students.filho), 0);
    assert.equal((await as('aluno').get('/passport/me').expect(200)).body.stats.certificados, 0);
    const ficha = await as('mestre').get(`/students/${fx.students.aluno}/ficha`).expect(200);
    assert.deepEqual(ficha.body.certificates, [], 'ficha compartilhada não mostra rascunho');

    // A equipe baixa o PDF GERADO do rascunho (para imprimir e assinar) — sem marca d'água, com as variáveis novas.
    const pdf = await as('mestre').bin(`/certificates/${certId}/pdf`).expect(200);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    assert.match(pdf.headers['content-disposition'], /^attachment; filename="certificado-[a-z0-9]+\.pdf"$/);
    assert.equal(pdf.headers['cache-control'], 'private, no-store');
    assert.equal(pdf.headers['x-content-type-options'], 'nosniff');
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    const text = pdfText(pdf.body);
    assert.ok(text.includes('Aluno=[[e2e-certprep] Ana Aluna]'), text);
    assert.ok(text.includes('Apelido=[Aninha]'), text);
    assert.ok(text.includes('Completo=[Ana Maria da Aluna Silva]'), text);
    assert.ok(text.includes('Atual=[Corda Verde]'), text);
    assert.ok(text.includes('Proxima=[Corda Amarela]'), text);
    assert.ok(text.includes('Evento=[[e2e-certprep] Batizado de Ver'), text);
    assert.ok(text.includes('DataEvento=[05/12/2026]'), text);
    assert.ok(!/marca|rascunho|draft/i.test(text), 'sem marca d\'água');
    // Dependente sem nome completo/apelido: nomeCompleto cai no nome; apelido vazio.
    const filhoPdf = pdfText((await as('mestre').bin(`/certificates/${flow.byStudent[String(fx.students.filho)]}/pdf`).expect(200)).body);
    assert.ok(filhoPdf.includes('Apelido=[]') && filhoPdf.includes('Completo=[[e2e-certprep] Caio Filho]'), filhoPdf);
    // Última corda: proximaCorda vazia; novato: cordaAtual vazia.
    assert.ok(pdfText((await as('mestre').bin(`/certificates/${flow.byStudent[String(fx.students.ultimo)]}/pdf`).expect(200)).body).includes('Proxima=[]'));
    assert.ok(pdfText((await as('mestre').bin(`/certificates/${flow.byStudent[String(fx.students.novato)]}/pdf`).expect(200)).body).includes('Atual=[]'));
  });

  it('PATCH toLevelId/eventId só em rascunho; liberar individual é idempotente e retirar a liberação volta a rascunho', async () => {
    const id = flow.byStudent[String(fx.students.outro)];
    const patched = await as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.l4 }).expect(200);
    assert.equal(patched.body.toLevel.id, fx.levels.l4);
    await as('mestre').patch(`/certificates/${id}`, { toLevelId: null, eventId: null }).expect(200);
    assert.deepEqual([(await prisma.certificate.findUniqueOrThrow({ where: { id } })).toLevelId, (await prisma.certificate.findUniqueOrThrow({ where: { id } })).eventId], [null, null]);
    await as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.l3, eventId: fx.eventA }).expect(200);

    const released = await as('mestre').post(`/certificates/${id}/release`).expect(200);
    assert.equal(released.body.status, 'RELEASED');
    assert.ok(released.body.releasedAt);
    const again = await as('mestre').post(`/certificates/${id}/release`).expect(200);
    assert.equal(again.body.releasedAt, released.body.releasedAt, 'idempotente: a data de liberação não muda');
    assert.equal((await prisma.auditLog.count({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_RELEASE', resourceId: String(id) } })), 1);

    // Liberado: corda e evento travam (409 CERTIFICATE_RELEASED); título segue editável.
    for (const body of [{ toLevelId: fx.levels.l2 }, { eventId: fx.eventA }, { toLevelId: null }]) {
      const res = await as('mestre').patch(`/certificates/${id}`, body).expect(409);
      assert.deepEqual([res.body.statusCode, res.body.error, res.body.code], [409, 'Conflict', 'CERTIFICATE_RELEASED']);
      assert.equal(typeof res.body.message, 'string');
    }
    await as('mestre').patch(`/certificates/${id}`, { title: 'Título corrigido do lote' }).expect(200);
    // Aluno de outro login (Edu) já vê o liberado.
    assert.equal((await as('outroAluno').get('/certificates/me').expect(200)).body.length, 1);

    const back = await as('mestre').post(`/certificates/${id}/unrelease`).expect(200);
    assert.equal(back.body.status, 'DRAFT');
    assert.equal(back.body.releasedAt, null);
    assert.deepEqual((await as('outroAluno').get('/certificates/me').expect(200)).body, []);
    await as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.l3 }).expect(200);
    assert.equal((await prisma.auditLog.count({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_UNRELEASE', resourceId: String(id) } })), 1);
  });

  it('liberar o evento inteiro: só rascunhos (idempotente); aluno e responsável passam a ver; ranking +20; QR público abre', async () => {
    assert.equal(await allTimePoints('aluno'), flow.base.aluno);
    const res = await as('mestre').post('/certificates/release', { eventId: fx.eventA }).expect(200);
    capture('release', res.body);
    assert.deepEqual(res.body, { released: 5, skipped: 0 });
    const again = await as('mestre').post('/certificates/release', { eventId: fx.eventA }).expect(200);
    assert.deepEqual(again.body, { released: 0, skipped: 5 }, 'já liberados = skipped, nada muda');
    for (const row of await prisma.certificate.findMany({ where: { eventId: fx.eventA } })) {
      assert.equal(row.status, 'RELEASED');
      assert.ok(row.releasedAt);
    }
    const ids = (await as('mestre').post('/certificates/release', { ids: Object.values(flow.byStudent).concat([999999999]) }).expect(200)).body;
    assert.deepEqual(ids, { released: 0, skipped: 6 });

    const me = await as('aluno').get('/certificates/me').expect(200);
    capture('me', me.body);
    assert.equal(me.body.length, 1);
    assert.equal(me.body[0].id, flow.byStudent[String(fx.students.aluno)]);
    assert.equal(me.body[0].status, 'RELEASED');
    assert.equal(me.body[0].hasSigned, false);
    assert.equal(me.body[0].signedKind, null);
    assert.equal(me.body[0].toLevel.id, fx.levels.l2);
    assert.ok(!JSON.stringify(me.body).includes('layoutSnapshot'));
    assert.equal((await as('responsavel').get('/certificates/me').expect(200)).body.length, 1, 'o responsável vê o do dependente');

    const pdf = await as('aluno').bin(`/certificates/${flow.byStudent[String(fx.students.aluno)]}/pdf`).expect(200);
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.equal(await allTimePoints('aluno'), flow.base.aluno + 20, 'ranking +20 depois de liberar');
    assert.equal(await certPoints(fx.students.aluno), 1);
    assert.equal(await allTimePoints('responsavel', fx.students.filho), flow.base.filho + 20);
    assert.equal((await as('aluno').get('/passport/me').expect(200)).body.stats.certificados, 1);
    assert.equal((await as('mestre').get(`/students/${fx.students.aluno}/ficha`).expect(200)).body.certificates.length, 1);

    // QR público: verificação abre; o PDF público ESCONDE graduação e cordas (mesmo no modelo que as usa).
    const code = flow.codes[String(fx.students.aluno)];
    const verify = await request(server()).get(`/api/public/certificates/${code}`).expect(200);
    assert.deepEqual(Object.keys(verify.body).sort(), ['issuedAt', 'organizationName', 'studentName', 'title']);
    const pub = await request(server()).get(`/api/public/certificates/${code}/pdf`).buffer(true).parse((res: any, cb: any) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const pubText = pdfText(pub.body);
    assert.ok(pubText.includes('Atual=[]') && pubText.includes('Proxima=[]') && pubText.includes('Graduacao=[]'), pubText);
    assert.ok(pubText.includes('Apelido=[Aninha]') && pubText.includes('DataEvento=[05/12/2026]'), pubText);

    // Retirar a liberação tira o +20 de novo (ranking recalculado) e some do app.
    const id = flow.byStudent[String(fx.students.aluno)];
    await as('mestre').post(`/certificates/${id}/unrelease`).expect(200);
    assert.equal(await allTimePoints('aluno'), flow.base.aluno, 'o +20 sai de novo (o ranking recalcula sozinho ao retirar)');
    assert.equal(await certPoints(fx.students.aluno), 0);
    assert.deepEqual((await as('aluno').get('/certificates/me').expect(200)).body, []);
    await as('mestre').post(`/certificates/${id}/release`).expect(200);
    assert.equal(await allTimePoints('aluno'), flow.base.aluno + 20);
  });

  it('enviar o ASSINADO (PDF): metadados, arquivo privado 0600, GET da equipe, /pdf do aluno devolve o assinado e o da equipe o gerado; público nunca expõe', async () => {
    const id = flow.byStudent[String(fx.students.aluno)];
    const code = flow.codes[String(fx.students.aluno)];
    const pdfBytes = FAKE_PDF('assinado-ana');
    const up = await as('mestre').upload(`/certificates/${id}/signed`, pdfBytes).expect(200);
    capture('signed-upload', up.body);
    assert.equal(up.body.hasSigned, true);
    assert.equal(up.body.signedKind, 'pdf');
    assert.ok(up.body.signedAt);
    const json = JSON.stringify(up.body);
    for (const forbidden of ['layoutSnapshot', 'signedStorageKey', 'signedSha256', 'signedByUserId', 'signedMime', 'signedBytes']) assert.ok(!json.includes(forbidden), forbidden);

    const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.match(row.signedStorageKey!, new RegExp(`^org-${fx.orgA}/[0-9a-f-]{36}\\.pdf$`));
    assert.equal(row.signedMime, 'application/pdf');
    assert.equal(row.signedBytes, pdfBytes.length);
    assert.equal(row.signedByUserId, fx.userIds.mestre);
    assert.equal(row.signedSha256!.length, 64);
    const onDisk = path.join(signedDir, ...row.signedStorageKey!.split('/'));
    assert.deepEqual(fs.readFileSync(onDisk), pdfBytes, 'PDF não é alterado');
    if (process.platform !== 'win32') assert.equal(fs.statSync(onDisk).mode & 0o777, 0o600);
    assert.deepEqual(filesInSigned(), [row.signedStorageKey]);

    // equipe lê o assinado
    const staff = await as('mestre').bin(`/certificates/${id}/signed`).expect(200);
    assert.deepEqual(staff.body, pdfBytes);
    assert.equal(staff.headers['content-type'], 'application/pdf');
    assert.match(staff.headers['content-disposition'], /^attachment; filename="certificado-assinado-[a-z0-9]+\.pdf"$/);
    assert.equal(staff.headers['x-content-type-options'], 'nosniff');
    assert.equal(staff.headers['cache-control'], 'private, no-store');
    assert.equal(staff.headers['content-security-policy'], "default-src 'none'; sandbox");
    // aluno: /signed e /pdf devolvem o ASSINADO; a equipe no /pdf continua recebendo o GERADO
    assert.deepEqual((await as('aluno').bin(`/certificates/${id}/signed`).expect(200)).body, pdfBytes);
    assert.deepEqual((await as('aluno').bin(`/certificates/${id}/pdf`).expect(200)).body, pdfBytes);
    const generated = await as('mestre').bin(`/certificates/${id}/pdf`).expect(200);
    assert.notDeepEqual(generated.body, pdfBytes);
    assert.ok(pdfText(generated.body).includes('Aluno=['));
    // listas
    assert.equal((await as('aluno').get('/certificates/me').expect(200)).body[0].hasSigned, true);
    assert.equal((await as('aluno').get('/certificates/me').expect(200)).body[0].signedKind, 'pdf');
    assert.equal((await as('mestre').get(`/certificates?signed=true&eventId=${fx.eventA}`).expect(200)).body.length, 1);
    // público: nem o JSON nem o PDF expõem o assinado
    const verify = await request(server()).get(`/api/public/certificates/${code}`).expect(200);
    assert.ok(!JSON.stringify(verify.body).toLowerCase().includes('signed'));
    const pub = await request(server()).get(`/api/public/certificates/${code}/pdf`).buffer(true).parse((res: any, cb: any) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    assert.notDeepEqual(pub.body, pdfBytes);
    assert.ok(!pub.body.includes(Buffer.from('assinado-ana')));
    await request(server()).get(`/api/public/certificates/${code}/signed`).expect(404);

    // auditoria sem conteúdo
    const audit = await prisma.auditLog.findMany({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_SIGNED_UPLOAD', resourceId: String(id) } });
    assert.equal(audit.length, 1);
    assert.ok(!JSON.stringify(audit[0].metadata).includes(row.signedStorageKey!));
  });

  it('assinado em IMAGEM: reprocessado (sem EXIF), tipo pelos magic bytes (mimetype mentiroso ignorado); /pdf do aluno devolve a imagem', async () => {
    const id = flow.byStudent[String(fx.students.filho)];
    const withExif = await sharp({ create: { width: 3200, height: 2000, channels: 3, background: '#336699' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'SENTINELA-EXIF-GPS' } })
      .toBuffer();
    // mimetype e nome MENTEM (dizem PDF): vale a assinatura do conteúdo (JPEG)
    const up = await as('mestre').upload(`/certificates/${id}/signed`, withExif, 'scan.pdf', 'application/pdf').expect(200);
    assert.equal(up.body.signedKind, 'image');
    flow.jpegCertId = id;
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.equal(row.signedMime, 'image/jpeg');
    assert.match(row.signedStorageKey!, /\.jpg$/);
    const stored = fs.readFileSync(path.join(signedDir, ...row.signedStorageKey!.split('/')));
    const meta = await sharp(stored).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(Math.max(meta.width!, meta.height!), 2400, 'lado maior limitado a 2400');
    assert.equal(meta.exif, undefined);
    assert.ok(!stored.includes(Buffer.from('SENTINELA-EXIF-GPS')));
    assert.equal(row.signedBytes, stored.length);

    const asResp = await as('responsavel').bin(`/certificates/${id}/pdf`).expect(200);
    assert.equal(asResp.headers['content-type'], 'image/jpeg');
    assert.match(asResp.headers['content-disposition'], /filename="certificado-assinado-[a-z0-9]+\.jpg"/);
    assert.deepEqual(asResp.body, stored);
    // A equipe continua recebendo o PDF gerado.
    assert.equal((await as('mestre').bin(`/certificates/${id}/pdf`).expect(200)).headers['content-type'], 'application/pdf');
  });

  it('substituir apaga o arquivo antigo DEPOIS do commit (e só ele); a cota usa só os bytes vigentes', async () => {
    const id = flow.byStudent[String(fx.students.aluno)];
    const before = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    const filesBefore = filesInSigned();
    assert.equal(filesBefore.length, 2);
    const next = FAKE_PDF('assinado-ana-v2-com-bastante-conteudo-extra '.repeat(10));
    await as('mestre').upload(`/certificates/${id}/signed`, next).expect(200);
    const after = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.notEqual(after.signedStorageKey, before.signedStorageKey);
    assert.equal(after.signedBytes, next.length);
    assert.ok(!fs.existsSync(path.join(signedDir, ...before.signedStorageKey!.split('/'))), 'antigo apagado');
    assert.equal(filesInSigned().length, 2, 'continua 1 arquivo por certificado');
    assert.deepEqual((await as('aluno').bin(`/certificates/${id}/pdf`).expect(200)).body, next);
  });

  it('lista real com os três estados (rascunho, liberado, liberado com assinado) — captura do contrato', async () => {
    await as('mestre').post(`/certificates/${flow.byStudent[String(fx.students.outro)]}/unrelease`).expect(200);
    const list = await as('mestre').get(`/certificates?eventId=${fx.eventA}`).expect(200);
    capture('list', list.body);
    const states = list.body.map((c: any) => [c.status, c.hasSigned]);
    assert.ok(states.some(([st, signed]: [string, boolean]) => st === 'DRAFT' && !signed), 'um rascunho');
    assert.ok(states.some(([st, signed]: [string, boolean]) => st === 'RELEASED' && !signed), 'um liberado sem assinado');
    assert.ok(states.some(([st, signed]: [string, boolean]) => st === 'RELEASED' && signed), 'um liberado com assinado');
    assert.ok(list.body.some((c: any) => c.signedKind === 'pdf') && list.body.some((c: any) => c.signedKind === 'image'));
  });

  it('ZIP dos gerados: cabeçalhos do contrato, 1 PDF por certificado, nomes seguros e únicos, conteúdo conferido com fflate', async () => {
    const res = await as('mestre').bin(`/certificates/export?eventId=${fx.eventA}`).expect(200);
    const headers = {
      'content-type': res.headers['content-type'],
      'content-disposition': res.headers['content-disposition'],
      'cache-control': res.headers['cache-control'],
      'x-certificates-included': res.headers['x-certificates-included'],
      'x-certificates-skipped': res.headers['x-certificates-skipped'],
    };
    capture('export-headers', headers);
    assert.equal(res.headers['content-type'], 'application/zip');
    assert.match(res.headers['content-disposition'], /^attachment; filename="certificados-e2e-certprep-batizado-de-verao-\d+-\d{4}-\d{2}-\d{2}\.zip"$/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-certificates-included'], '5');
    assert.equal(res.headers['x-certificates-skipped'], '0');

    const files = unzipSync(new Uint8Array(res.body));
    const names = Object.keys(files);
    assert.equal(names.length, 5);
    assert.equal(new Set(names).size, 5);
    for (const name of names) {
      assert.match(name, /^\d{3}-[a-z0-9-]+-[a-z0-9]{6}\.pdf$/, name);
      assert.equal(Buffer.from(files[name].subarray(0, 5)).toString(), '%PDF-', name);
    }
    // cada código (últimos 6) de cada certificado do evento aparece em exatamente uma entrada
    for (const [studentId, code] of Object.entries(flow.codes)) {
      void studentId;
      const tail = code.slice(-6);
      assert.equal(names.filter((n) => n.includes(`-${tail}.`)).length, 1, `código ${tail}`);
    }
    // O PDF do Ana dentro do ZIP é o gerado (variáveis do modelo), não o assinado.
    const ana = names.find((n) => n.includes(flow.codes[String(fx.students.aluno)].slice(-6)))!;
    assert.ok(pdfText(Buffer.from(files[ana])).includes('Apelido=[Aninha]'));

    // seleção por ids + status; ids de outro grupo/inexistentes ficam de fora (nada vaza)
    const some = await as('mestre').bin(`/certificates/export?ids=${flow.byStudent[String(fx.students.aluno)]},${flow.byStudent[String(fx.students.filho)]},999999999&status=RELEASED`).expect(200);
    assert.equal(some.headers['x-certificates-included'], '2');
    assert.equal(Object.keys(unzipSync(new Uint8Array(some.body))).length, 2);
    assert.equal((await prisma.auditLog.count({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_EXPORT' } })) >= 2, true);
    const audit = JSON.stringify((await prisma.auditLog.findMany({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_EXPORT' } })).map((a) => a.metadata));
    assert.ok(!audit.includes('Ana') && !audit.includes('Aluna'), 'auditoria do ZIP sem nomes');
  });

  it('ZIP dos assinados: só os que têm assinado (os demais em X-Certificates-Skipped); conteúdo idêntico ao arquivo guardado', async () => {
    const res = await as('mestre').bin(`/certificates/export?eventId=${fx.eventA}&versao=assinado`).expect(200);
    assert.equal(res.headers['x-certificates-included'], '2');
    assert.equal(res.headers['x-certificates-skipped'], '3');
    const files = unzipSync(new Uint8Array(res.body));
    const names = Object.keys(files).sort();
    assert.equal(names.length, 2);
    const ana = await prisma.certificate.findUniqueOrThrow({ where: { id: flow.byStudent[String(fx.students.aluno)] } });
    const caio = await prisma.certificate.findUniqueOrThrow({ where: { id: flow.byStudent[String(fx.students.filho)] } });
    const anaEntry = names.find((n) => n.endsWith('.pdf'))!;
    const caioEntry = names.find((n) => n.endsWith('.jpg'))!;
    assert.ok(anaEntry.includes(ana.verificationCode.slice(-6)));
    assert.ok(caioEntry.includes(caio.verificationCode.slice(-6)));
    assert.deepEqual(Buffer.from(files[anaEntry]), fs.readFileSync(path.join(signedDir, ...ana.signedStorageKey!.split('/'))));
    assert.deepEqual(Buffer.from(files[caioEntry]), fs.readFileSync(path.join(signedDir, ...caio.signedStorageKey!.split('/'))));
    // nenhum assinado no filtro => 404 EXPORT_EMPTY (sem ZIP vazio)
    const none = await as('mestre').get(`/certificates/export?ids=${flow.byStudent[String(fx.students.ultimo)]}&versao=assinado`).expect(404);
    assert.equal(none.body.code, 'EXPORT_EMPTY');
  });

  it('/certificates/export e demais rotas estáticas NÃO caem em /:id (ordem das rotas)', async () => {
    // Se caíssem em :id o ParseIntPipe responderia 400 "Validation failed (numeric string is expected)".
    const exp = await as('mestre').get(`/certificates/export?eventId=${fx.eventA}`);
    assert.equal(exp.status, 200);
    const cand = await as('mestre').get(`/certificates/prepare/candidates?eventId=${fx.eventA}`);
    assert.equal(cand.status, 200);
    const me = await as('aluno').get('/certificates/me');
    assert.equal(me.status, 200);
    assert.equal((await as('mestre').post('/certificates/release', { eventId: fx.eventA })).status, 200);
    assert.equal((await as('mestre').post('/certificates/bulk', { title: 'ordem', items: [] })).status, 400);
    assert.equal((await as('mestre').get('/certificates/abc')).status, 400);
  });

  it('remover o assinado (DELETE 204) apaga o arquivo e os metadados; sem arquivo é idempotente; aluno volta a receber o gerado', async () => {
    const id = flow.byStudent[String(fx.students.filho)];
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    const full = path.join(signedDir, ...row.signedStorageKey!.split('/'));
    assert.ok(fs.existsSync(full));
    await as('mestre').del(`/certificates/${id}/signed`).expect(204);
    assert.ok(!fs.existsSync(full));
    const after = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.deepEqual([after.signedStorageKey, after.signedMime, after.signedBytes, after.signedSha256, after.signedAt, after.signedByUserId], [null, null, null, null, null, null]);
    await as('mestre').del(`/certificates/${id}/signed`).expect(204);
    await as('responsavel').get(`/certificates/${id}/signed`).expect(404);
    assert.equal((await as('responsavel').bin(`/certificates/${id}/pdf`).expect(200)).headers['content-type'], 'application/pdf');
    assert.equal((await prisma.auditLog.count({ where: { organizationId: fx.orgA, action: 'CERTIFICATE_SIGNED_DELETE', resourceId: String(id) } })), 1);
  });

  it('excluir o certificado apaga o arquivo assinado do disco (e o +20 do ranking some)', async () => {
    const id = flow.byStudent[String(fx.students.outro)];
    await as('mestre').post(`/certificates/${id}/release`).expect(200);
    await rankingIdle();
    assert.equal(await certPoints(fx.students.outro), 1);
    await as('mestre').upload(`/certificates/${id}/signed`, FAKE_PDF('assinado-edu')).expect(200);
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    const full = path.join(signedDir, ...row.signedStorageKey!.split('/'));
    assert.ok(fs.existsSync(full));
    await as('mestre').del(`/certificates/${id}`).expect(200);
    assert.ok(!fs.existsSync(full), 'arquivo apagado junto com o certificado');
    assert.equal(await prisma.certificate.count({ where: { id } }), 0);
    await rankingIdle();
    assert.equal(await certPoints(fx.students.outro), 0, 'o +20 sai com a exclusão');
  });

  it('anonimizar o aluno zera apelido/nome completo e apaga o arquivo assinado (o certificado em si é preservado)', async () => {
    const id = flow.byStudent[String(fx.students.aluno)];
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.ok(row.signedStorageKey);
    const full = path.join(signedDir, ...row.signedStorageKey!.split('/'));
    assert.ok(fs.existsSync(full));
    const student = await prisma.student.findUniqueOrThrow({ where: { id: fx.students.aluno } });
    assert.equal(student.nickname, 'Aninha');
    const req = await prisma.dataDeletionRequest.create({ data: { userId: fx.userIds.aluno, organizationId: fx.orgA } });
    await app.get(AnonymizationService, { strict: false }).anonymizeRequest(req.id, fx.userIds.mestre);

    assert.ok(!fs.existsSync(full), 'arquivo assinado apagado');
    const after = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.deepEqual([after.signedStorageKey, after.signedMime, after.signedBytes, after.signedSha256, after.signedAt, after.signedByUserId], [null, null, null, null, null, null]);
    assert.equal(after.title.length > 0, true, 'certificado preservado');
    const anon = await prisma.student.findUniqueOrThrow({ where: { id: fx.students.aluno } });
    assert.deepEqual([anon.nickname, anon.fullName], [null, null]);
    assert.equal(anon.name, 'Pessoa removida');
    assert.equal(filesInSigned().length, 0, 'nenhum arquivo sobrou no diretório');
  });
});

