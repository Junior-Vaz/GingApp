import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { StudentRosterService } from '../src/interface/http/students/student-roster.service';
import { pdfText } from './utils/pdf-text';
import { createReportOrg, ReportOrg } from './utils/report-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * Revisão adversarial da relação de alunos em PDF (GET /students/roster.pdf). Documenta o comportamento atual nos pontos de
 * fronteira (busca numérica curta, texto Unicode hostil, slug com CRLF, ordem/rota, throttle por IP x por usuário).
 */
function binary(res: unknown, cb: (err: Error | null, body?: Buffer) => void): void {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('Relação de alunos em PDF — revisão adversarial (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let org: ReportOrg;
  let roster: StudentRosterService;
  let uploadsDir: string;
  const prevUser = process.env.STUDENT_ROSTER_THROTTLE_LIMIT;
  const prevIp = process.env.STUDENT_ROSTER_IP_THROTTLE_LIMIT;

  const get = (query = '', token: string | null = org.mestre.token, route = '/students/roster.pdf') => {
    const req = request(app.getHttpServer()).get(`/api${route}${query ? `?${query}` : ''}`).buffer(true).parse(binary as never);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  before(async () => {
    process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '1000';
    process.env.STUDENT_ROSTER_IP_THROTTLE_LIMIT = '1000';
    app = await createTestApp();
    roster = app.get(StudentRosterService);
    uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'roster-review-'));
    roster.settings.uploadsDir = uploadsDir;
    roster.settings.fontsDir = '/nao/existe/fontes';
    org = await createReportOrg(app, prisma, 'rosterrev');
    await prisma.student.create({
      data: { organizationId: org.organizationId, name: 'Ana Documento', status: 'ACTIVE', document: '529.982.247-25', unitId: org.unitA.id },
    });
    await prisma.student.create({
      data: {
        organizationId: org.organizationId,
        name: `Bruno‮ovilaf​‍\u0007 Hostil 😀 {x} <b>`,
        nickname: 'z'.repeat(5000),
        status: 'ACTIVE',
        unitId: org.unitA.id,
      },
    });
  });

  after(async () => {
    process.env.STUDENT_ROSTER_THROTTLE_LIMIT = prevUser;
    process.env.STUDENT_ROSTER_IP_THROTTLE_LIMIT = prevIp;
    roster.settings.fontsDir = undefined;
    roster.settings.uploadsDir = undefined;
    await org.cleanup();
    await fs.rm(uploadsDir, { recursive: true, force: true });
    await prisma.$disconnect();
    await app.close();
  });

  it('busca por trecho do CPF (5 dígitos) filtra pelo documento mas o subtítulo NÃO imprime o trecho (corte em 3+ dígitos)', async () => {
    // o documento é gravado formatado (529.982.247-25): o `contains` casa por trecho; a revisão provou que o trecho saía impresso
    const res = await get(`q=${encodeURIComponent('982.24')}`).expect(200);
    assert.equal(res.headers['x-roster-total'], '1');
    const t = pdfText(res.body as Buffer);
    assert.ok(t.includes('Ana Documento'));
    assert.ok(t.includes('Busca: (número omitido)'), 'busca numérica sai omitida');
    assert.ok(!t.includes('982.24'), 'nenhum trecho do CPF no texto do PDF');
    assert.ok(!t.includes('529.982.247-25'));
    // metadados do PDF não levam a busca
    assert.ok(!(res.body as Buffer).toString('latin1').includes('982.24)'), 'busca fora de /Info');
  });

  it('texto Unicode hostil (RLO, ZWSP/ZWJ, BEL, emoji, apelido de 5000 chars) não derruba e sai limpo', async () => {
    const res = await get('q=Bruno&fields=apelido').expect(200);
    const t = pdfText(res.body as Buffer);
    assert.ok(t.includes('Bruno'), 'nome presente');
    assert.ok(!t.includes('‮') && !t.includes('​') && !t.includes('�'));
    assert.ok(t.includes('{x}'), 'chaves literais');
  });

  it('slug do grupo com aspas/CRLF/unicode não injeta no Content-Disposition', async () => {
    const original = (await prisma.organization.findUniqueOrThrow({ where: { id: org.organizationId } })).slug;
    await prisma.organization.update({ where: { id: org.organizationId }, data: { slug: `x"\r\nSet-Cookie: a=b; ção/../${Date.now()}` } });
    try {
      const res = await get().expect(200);
      const cd = res.headers['content-disposition'] as string;
      assert.match(cd, /^attachment; filename="relacao-de-alunos-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.pdf"$/);
      assert.equal(res.headers['set-cookie'], undefined);
    } finally {
      await prisma.organization.update({ where: { id: org.organizationId }, data: { slug: original } });
    }
  });

  it('variações de rota: barra final e caixa alta ainda são a relação (Express não diferencia), com os mesmos guards', async () => {
    await get('', org.mestre.token, '/students/roster.pdf/').expect(200);
    await get('', org.mestre.token, '/students/ROSTER.PDF').expect(200);
    await get('', org.aluno.token, '/students/ROSTER.PDF').expect(403);
    await get('', org.mestre.token, '/students/roster%2epdf').expect((r) => assert.ok([200, 400].includes(r.status)));
  });

  it('throttle: pedidos SEM token não gastam o limite POR USUÁRIO', async () => {
    process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '2';
    try {
      for (let i = 0; i < 4; i++) await get('', null).expect(401);
      await get('', org.professor.token).expect(200);
      await get('', org.professor.token).expect(200);
      await get('', org.professor.token).expect(429);
    } finally {
      process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '1000';
    }
  });

  // por último: deixa o balde do IP cheio por 60 s nesta instância
  it('throttle por IP: pedidos anônimos do MESMO IP esgotam o teto e bloqueiam um usuário autenticado (desenho: teto por IP vale para todos)', async () => {
    process.env.STUDENT_ROSTER_IP_THROTTLE_LIMIT = '3';
    try {
      // o balde do IP desta instância já tem pedidos dos testes anteriores (>= 3): anônimo recebe 429 antes do 401
      const anon = await get('', null);
      assert.equal(anon.status, 429, 'o guard global (IP) roda antes do JWT');
      const auth = await get('', org.mestre.token);
      assert.equal(auth.status, 429, 'o MESTRE no mesmo IP também é bloqueado pelo teto por IP');
    } finally {
      process.env.STUDENT_ROSTER_IP_THROTTLE_LIMIT = '1000';
    }
  });
});
