import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { AnonymizationService } from '../src/interface/http/data-deletion-requests/anonymization.service';
import { CertificatesService } from '../src/interface/http/certificates/certificates.service';
import { RankingService } from '../src/interface/http/ranking/ranking.service';
import { CERT_TAG, CertPrepFixture, createCertPrepFixture, useFreshSignedDir } from './utils/cert-prep-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * REVISAO ADVERSARIAL (seguranca/LGPD/dados) da preparacao de certificados. Cada `it` tenta provar UMA suspeita; o teste FALHA
 * quando o bug existe (assert com a expectativa correta).
 */
const MB = 1024 * 1024;

describe('Certificados — revisão adversarial (e2e)', () => {
  let app: INestApplication;
  let fx: CertPrepFixture;
  let signedDir: string;
  const prisma = new PrismaClient();

  const server = () => app.getHttpServer();
  type Who = keyof CertPrepFixture['tokens'];
  const auth = (who: Who) => ({ Authorization: `Bearer ${fx.tokens[who]}` });
  const as = (who: Who) => ({
    get: (p: string) => request(server()).get(`/api${p}`).set(auth(who)),
    post: (p: string, body?: object) => request(server()).post(`/api${p}`).set(auth(who)).send(body ?? {}),
    patch: (p: string, body: object) => request(server()).patch(`/api${p}`).set(auth(who)).send(body),
    del: (p: string) => request(server()).delete(`/api${p}`).set(auth(who)),
    upload: (p: string, buf: Buffer) => request(server()).post(`/api${p}`).set(auth(who)).attach('file', buf, { filename: 'a.pdf', contentType: 'application/pdf' }),
  });
  const pdfOf = (bytes: number, tag = 'x') => {
    const head = Buffer.from(`%PDF-1.4\n% ${tag}\n`, 'latin1');
    // conteúdo pseudo-aleatório (não comprime) para o ZIP ficar grande de verdade
    const body = Buffer.alloc(Math.max(0, bytes - head.length));
    for (let i = 0; i < body.length; i++) body[i] = (i * 2654435761) >>> 24;
    return Buffer.concat([head, body]);
  };
  const filesInSigned = (): string[] =>
    fs.existsSync(signedDir)
      ? fs.readdirSync(signedDir).flatMap((d) => (fs.statSync(path.join(signedDir, d)).isDirectory() ? fs.readdirSync(path.join(signedDir, d)).map((f) => `${d}/${f}`) : [d]))
      : [];
  const mkCert = async (studentId: number, status?: 'DRAFT' | 'RELEASED') =>
    (await as('mestre').post('/certificates', { studentId, title: `${CERT_TAG} review`, ...(status ? { status } : {}) }).expect(201)).body as { id: number };
  const tmpZips = () => new Set(fs.readdirSync(os.tmpdir()).filter((n) => /^gingapp-cert-.*\.zip$/.test(n)));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Troca `service.prisma` por um proxy que SEGURA `certificate.<method>` até `release()` (corrida determinística). */
  function gate(service: object, method: string) {
    const holder = service as { prisma: any };
    const real = holder.prisma;
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    let reached!: () => void;
    const arrived = new Promise<void>((r) => (reached = r));
    holder.prisma = new Proxy(real, {
      get(t, p) {
        if (p === 'certificate') {
          const delegate = t.certificate;
          return new Proxy(delegate, {
            get(c, q) {
              if (q === method) {
                return async (args: unknown) => {
                  reached();
                  await opened;
                  return c[q](args);
                };
              }
              const v = c[q];
              return typeof v === 'function' ? v.bind(c) : v;
            },
          });
        }
        const v = t[p];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    return {
      arrived,
      release: () => open(),
      restore: () => {
        holder.prisma = real;
      },
    };
  }

  before(async () => {
    signedDir = useFreshSignedDir();
    app = await createTestApp();
    fx = await createCertPrepFixture(app, prisma, signedDir);
  });

  after(async () => {
    await app.get(RankingService).idle().catch(() => undefined);
    await app.close();
    await fx.cleanup();
    await prisma.$disconnect();
  });

  it('S1 ZIP: cliente desiste no meio do download -> o arquivo temporário (dados de alunos) NÃO pode ficar no tmp', { timeout: 120_000 }, async () => {
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      const c = await mkCert(fx.students.filho, 'DRAFT');
      ids.push(c.id);
      await as('mestre').upload(`/certificates/${c.id}/signed`, pdfOf(9 * MB, `zip-${i}`)).expect(200);
    }
    // controle positivo: download completo apaga o temporário
    const beforeFull = tmpZips();
    await as('mestre').get(`/certificates/export?versao=assinado&ids=${ids.join(',')}`).buffer(true).parse((r: any, cb: any) => {
      r.on('data', () => undefined);
      r.on('end', () => cb(null, null));
    }).expect(200);
    await sleep(500);
    assert.deepEqual([...tmpZips()].filter((n) => !beforeFull.has(n)), [], 'controle: download completo não deixa temporário');

    const srv = server() as http.Server;
    if (!srv.listening) await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as AddressInfo).port;
    const beforeAbort = tmpZips();
    await new Promise<void>((resolve, reject) => {
      const req = http.get(
        { host: '127.0.0.1', port, path: `/api/certificates/export?versao=assinado&ids=${ids.join(',')}`, headers: auth('mestre') },
        (res) => {
          assert.equal(res.statusCode, 200);
          res.once('data', () => {
            req.destroy(); // o cliente desiste depois do 1º pedaço
            resolve();
          });
        },
      );
      req.on('error', (e) => ((e as NodeJS.ErrnoException).code === 'ECONNRESET' ? resolve() : reject(e)));
    });
    await sleep(3000);
    const leaked = [...tmpZips()].filter((n) => !beforeAbort.has(n));
    for (const n of leaked) fs.rmSync(path.join(os.tmpdir(), n), { force: true });
    assert.deepEqual(leaked, [], `ZIP temporário ficou no disco após o abort: ${leaked.join(', ')}`);
    for (const id of ids) await as('mestre').del(`/certificates/${id}/signed`).expect(204);
  });

  it('S2 corrida: excluir o certificado enquanto um envio substitui o assinado -> nenhum arquivo órfão no disco', async () => {
    const c = await mkCert(fx.students.filho, 'DRAFT');
    await as('mestre').upload(`/certificates/${c.id}/signed`, pdfOf(1000, 'velho')).expect(200);
    const svc = app.get(CertificatesService);
    const g = gate(svc, 'delete'); // o DELETE leu a chave velha e espera para apagar a linha
    try {
      const del = as('mestre').del(`/certificates/${c.id}`).then((r) => r);
      await g.arrived;
      await as('mestre').upload(`/certificates/${c.id}/signed`, pdfOf(1200, 'novo')).expect(200); // substitui (apaga o velho)
      g.release();
      assert.equal((await del).status, 200);
    } finally {
      g.restore();
    }
    assert.equal(await prisma.certificate.count({ where: { id: c.id } }), 0);
    const known = new Set((await prisma.certificate.findMany({ where: { signedStorageKey: { not: null } }, select: { signedStorageKey: true } })).map((r) => r.signedStorageKey));
    const orphans = filesInSigned().filter((k) => !known.has(k));
    for (const k of orphans) fs.rmSync(path.join(signedDir, ...k.split('/')), { force: true });
    assert.deepEqual(orphans, [], 'arquivo assinado órfão (certificado excluído, arquivo ficou)');
  });

  it('S3 corrida: PATCH toLevelId em rascunho enquanto alguém LIBERA -> certificado liberado não pode ter a corda trocada', async () => {
    const bulk = await as('mestre').post('/certificates/bulk', { title: `${CERT_TAG} toctou`, items: [{ studentId: fx.students.filho }] }).expect(201);
    const id = bulk.body.created[0].id as number;
    const before = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    const svc = app.get(CertificatesService);
    const g = gate(svc, 'update');
    try {
      const patch = as('mestre').patch(`/certificates/${id}`, { toLevelId: fx.levels.l4 }).then((r) => r);
      await g.arrived; // já checou "é rascunho"
      await as('mestre').post(`/certificates/${id}/release`).expect(200);
      g.release();
      await patch;
    } finally {
      g.restore();
    }
    const after = await prisma.certificate.findUniqueOrThrow({ where: { id } });
    assert.equal(after.status, 'RELEASED');
    assert.equal(after.toLevelId, before.toLevelId, 'corda do certificado JÁ LIBERADO foi alterada (TOCTOU no PATCH)');
  });

  it('S4 PATCH eventId burla a deduplicação (evento+aluno) do lote', async () => {
    await as('mestre').post('/certificates/bulk', { title: `${CERT_TAG} dup`, eventId: fx.eventA, items: [{ studentId: fx.students.ultimo }] }).expect(201);
    const loose = await mkCert(fx.students.ultimo, 'DRAFT');
    const res = await as('mestre').patch(`/certificates/${loose.id}`, { eventId: fx.eventA });
    const n = await prisma.certificate.count({ where: { eventId: fx.eventA, studentId: fx.students.ultimo } });
    assert.ok(res.status >= 400 || n <= 1, `PATCH ${res.status}: ${n} certificados do mesmo aluno no mesmo evento`);
  });

  it('S5 LGPD: depois de anonimizar o aluno, a equipe consegue subir de novo um scan assinado (dados pessoais) para o certificado dele', async () => {
    const c = await mkCert(fx.students.outro, 'RELEASED');
    const req = await prisma.dataDeletionRequest.create({ data: { userId: fx.userIds.outroAluno, organizationId: fx.orgA } });
    await app.get(AnonymizationService, { strict: false }).anonymizeRequest(req.id, fx.userIds.mestre);
    const st = await prisma.student.findUniqueOrThrow({ where: { id: fx.students.outro } });
    assert.ok(st.anonymizedAt);
    const res = await as('mestre').upload(`/certificates/${c.id}/signed`, pdfOf(800, 'nome-real-e-assinatura'));
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
    if (row.signedStorageKey) await as('mestre').del(`/certificates/${c.id}/signed`);
    assert.ok(res.status >= 400, `envio aceito (${res.status}) para aluno anonimizado`);
  });
});
