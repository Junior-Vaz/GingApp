import { INestApplication } from '@nestjs/common';
import { OrgRole, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import request from 'supertest';
import { StudentRosterService } from '../src/interface/http/students/student-roster.service';
import { slugify } from '../src/interface/http/certificates/certificate-zip';
import { createSecondOrg, DEV_PASSWORD, loginAs, SecondOrg, todaySaoPaulo } from './utils/list-helpers';
import { pdfMediaBox, pdfPageCount, pdfText } from './utils/pdf-text';
import { createReportOrg, ReportOrg } from './utils/report-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * Relação de alunos em PDF (GET /students/roster.pdf; docs/CONTRATO_RELACAO_ALUNOS_PDF.md §4). Grupo próprio (createReportOrg) —
 * não toca o seed. Segunda via independente = Prisma direto (contagens, auditoria). A fonte é trocada por uma inexistente (Helvetica) só
 * para o `pdfText` conseguir ler o texto; o teto de alunos é rebaixado por `settings` para não criar 1001 alunos.
 */
const FAKE_DOC = '529.982.247-25';
const FAKE_DOC_DIGITS = '52998224725';

function binary(res: unknown, cb: (err: Error | null, body?: Buffer) => void): void {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('Relação de alunos em PDF (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let org: ReportOrg;
  let orgB: SecondOrg;
  let roster: StudentRosterService;
  let uploadsDir: string;
  let instrutor: { userId: number; token: string };
  let monitor: { userId: number; token: string };
  let responsavel: { userId: number; token: string };
  let throttled: { userId: number; token: string };
  const extraUserIds: number[] = [];
  const ids: Record<string, number> = {};
  const photoFiles: string[] = [];

  const get = (query = '', token: string | undefined = org.mestre.token, route = '/students/roster.pdf') => {
    const req = request(app.getHttpServer()).get(`/api${route}${query ? `?${query}` : ''}`).buffer(true).parse(binary as never);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const text = async (query = '', token = org.mestre.token) => pdfText((await get(query, token).expect(200)).body as Buffer);
  const rosterAudits = () => prisma.auditLog.findMany({ where: { organizationId: org.organizationId, action: 'STUDENT_ROSTER_PDF' }, orderBy: { id: 'asc' } });
  const images = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;

  async function makeUser(kind: string, role: OrgRole): Promise<{ userId: number; token: string }> {
    const email = `${kind}-roster-${Date.now()}${Math.floor(Math.random() * 1000)}@e2e-roster.local`;
    const user = await prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(DEV_PASSWORD, 4), name: `E2E roster ${kind}`, userType: 'MEMBER', status: 'ACTIVE' },
    });
    extraUserIds.push(user.id);
    await prisma.organizationUser.create({ data: { organizationId: org.organizationId, userId: user.id, role, status: 'ACTIVE' } });
    return { userId: user.id, token: (await loginAs(app, email)).token };
  }

  before(async () => {
    app = await createTestApp();
    roster = app.get(StudentRosterService);
    uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'roster-e2e-'));
    roster.settings.uploadsDir = uploadsDir;
    roster.settings.fontsDir = '/nao/existe/fontes'; // Helvetica: o texto do PDF fica legível para o teste

    org = await createReportOrg(app, prisma, 'roster');
    orgB = await createSecondOrg(app, prisma, 'rosterb');
    instrutor = await makeUser('instrutor', OrgRole.INSTRUTOR);
    monitor = await makeUser('monitor', OrgRole.MONITOR);
    responsavel = await makeUser('responsavel', OrgRole.RESPONSAVEL);
    throttled = await makeUser('throttled', OrgRole.PROFESSOR);

    // fotos: uma WebP válida (local), uma "JPEG" corrompida (magic bytes certos, lixo depois) e uma PNG que não existe em disco
    const valid = `${randomUUID()}.webp`;
    await fs.writeFile(path.join(uploadsDir, valid), await sharp({ create: { width: 300, height: 200, channels: 3, background: '#C0392B' } }).webp().toBuffer());
    const corrupt = `${randomUUID()}.jpg`;
    await fs.writeFile(path.join(uploadsDir, corrupt), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]));
    photoFiles.push(valid, corrupt);

    const mk = async (key: string, data: Record<string, unknown>) => {
      const s = await prisma.student.create({ data: { organizationId: org.organizationId, name: key, ...data } as never });
      ids[key] = s.id;
      return s;
    };
    await mk('Ana Zebra', {
      unitId: org.unitA.id,
      status: 'ACTIVE',
      nickname: 'Aninha',
      birthDate: new Date(Date.UTC(2014, 4, 10)),
      phone: '(11) 91234-5678',
      email: 'ana@e2e.local',
      document: FAKE_DOC,
      photo: `/api/uploads/${valid}`,
    });
    await mk('Álvaro Acento', { unitId: org.unitB.id, status: 'ACTIVE', birthDate: new Date(Date.UTC(1980, 0, 2)), photo: 'https://example.com/foto-externa.jpg' });
    await mk('Beto Sem Foto', { unitId: org.unitA.id, status: 'SUSPENDED' });
    await mk('Carla Corrompida', { unitId: org.unitA.id, status: 'ACTIVE', photo: `/api/uploads/${corrupt}` });
    await mk('Davi Ausente', { unitId: org.unitA.id, status: 'ACTIVE', photo: `/api/uploads/${randomUUID()}.png` });
    await mk('Elis Anonimizada', { unitId: org.unitA.id, status: 'ACTIVE', anonymizedAt: new Date() });
    await mk('Fabio Inativo', { unitId: org.unitA.id, status: 'INACTIVE', document: '111.444.777-35' });
    await prisma.student.create({ data: { organizationId: orgB.organizationId, name: 'Intruso Outra Org', status: 'ACTIVE' } });

    // turmas (só a ATIVA com matrícula ATIVA sai), responsável da menor e cordas (vale a graduação mais recente)
    const turma = await prisma.class.create({ data: { organizationId: org.organizationId, name: 'Turma Infantil', status: 'ACTIVE' } });
    const antiga = await prisma.class.create({ data: { organizationId: org.organizationId, name: 'Turma Antiga', status: 'INACTIVE' } });
    await prisma.classStudent.createMany({
      data: [
        { organizationId: org.organizationId, classId: turma.id, studentId: ids['Ana Zebra']!, status: 'ACTIVE' },
        { organizationId: org.organizationId, classId: antiga.id, studentId: ids['Ana Zebra']!, status: 'ACTIVE' },
      ],
    });
    await prisma.studentGuardian.create({
      data: { organizationId: org.organizationId, studentId: ids['Ana Zebra']!, name: 'Mae Da Ana', phone: '(11) 95555-4444' },
    });
    const system = await prisma.graduationSystem.create({ data: { organizationId: org.organizationId, name: 'Cordas roster' } });
    const [crua, azul] = await Promise.all([
      prisma.graduationLevel.create({ data: { organizationId: org.organizationId, graduationSystemId: system.id, name: 'Crua', order: 1, color: '#F5F1E6', colors: ['#F5F1E6'] } }),
      prisma.graduationLevel.create({
        data: { organizationId: org.organizationId, graduationSystemId: system.id, name: 'Azul-Amarela', order: 2, style: 'SPLIT', color: '#FACC15', colors: ['#FACC15', '#2563EB'], tipStart: '#DC2626', tipEnd: '#111111' },
      }),
    ]);
    await prisma.studentGraduation.createMany({
      data: [
        { organizationId: org.organizationId, studentId: ids['Ana Zebra']!, graduationLevelId: crua.id, graduatedAt: new Date(Date.UTC(2024, 0, 10)) },
        { organizationId: org.organizationId, studentId: ids['Ana Zebra']!, graduationLevelId: azul.id, graduatedAt: new Date(Date.UTC(2025, 5, 10)) },
      ],
    });
    // escopo de unidade do PROFESSOR: só a unidade A
    await prisma.userUnitAccess.create({ data: { organizationId: org.organizationId, userId: org.professor.userId, unitId: org.unitA.id } });
  });

  after(async () => {
    roster.settings.maxStudents = 1000;
    roster.settings.fontsDir = undefined;
    roster.settings.uploadsDir = undefined;
    process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '1000';
    await prisma.studentGuardian.deleteMany({ where: { organizationId: org.organizationId } });
    await prisma.student.deleteMany({ where: { organizationId: orgB.organizationId } });
    await orgB.cleanup();
    await org.cleanup(); // apaga o grupo (alunos, turmas, graduações, auditoria, vínculos) e os 3 usuários do fixture
    await prisma.organizationUser.deleteMany({ where: { userId: { in: extraUserIds } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: extraUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    await fs.rm(uploadsDir, { recursive: true, force: true });
    await prisma.$disconnect();
    await app.close();
  });

  it('MESTRE baixa o PDF: A4 retrato, cabeçalhos do contrato (nome do arquivo, no-store, X-Roster-Total) e ordem das rotas (não cai em /:id)', async () => {
    const before = (await rosterAudits()).length;
    const res = await get().expect(200);
    assert.match(res.headers['content-type'], /application\/pdf/);
    const slug = slugify((await prisma.organization.findUniqueOrThrow({ where: { id: org.organizationId } })).slug, 40, 'grupo');
    assert.equal(res.headers['content-disposition'], `attachment; filename="relacao-de-alunos-${slug}-${todaySaoPaulo()}.pdf"`);
    assert.doesNotMatch(res.headers['content-disposition'], /[\r\n]/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    // 7 alunos do grupo - 1 anonimizado = 6 (a segunda via é a contagem direta no banco)
    const expected = await prisma.student.count({ where: { organizationId: org.organizationId, anonymizedAt: null } });
    assert.equal(expected, 6);
    assert.equal(res.headers['x-roster-total'], String(expected));
    const body = res.body as Buffer;
    assert.equal(body.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(body.subarray(-16).toString('latin1').includes('%%EOF'));
    assert.deepEqual(pdfMediaBox(body)?.map(Math.round), [595, 842]);
    assert.equal(pdfPageCount(body), 1);
    assert.equal((await rosterAudits()).length, before + 1, 'uma auditoria por PDF gerado');

    // a rota /:id continua valendo para o que não é estático (id inválido = 400 do ParseIntPipe, nunca o PDF)
    await get('', org.mestre.token, '/students/roster').expect(400);
    await get('', org.mestre.token, `/students/${ids['Ana Zebra']}`).expect(200);
  });

  it('permissão: sem token 401; ALUNO e RESPONSAVEL 403; INSTRUTOR/MONITOR seguem a mesma matriz do CSV de alunos', async () => {
    // sem NENHUM cabeçalho Authorization (passar `undefined` ao helper cairia no token padrão do MESTRE)
    await request(app.getHttpServer()).get('/api/students/roster.pdf').expect(401);
    await request(app.getHttpServer()).get('/api/students/roster.pdf').set('Authorization', 'Bearer token-invalido').expect(401);
    await get('', org.aluno.token).expect(403);
    await get('', responsavel.token).expect(403);
    for (const user of [instrutor, monitor]) {
      const csv = await request(app.getHttpServer()).get('/api/students/export.csv').set('Authorization', `Bearer ${user.token}`);
      const pdf = await get('', user.token);
      assert.equal(pdf.status, csv.status, `mesma permissão que o CSV (${csv.status})`);
    }
    assert.equal((await rosterAudits()).length >= 1, true);
  });

  it('multi-tenant: outro grupo nunca aparece; o MESTRE do outro grupo só vê o dele', async () => {
    const mine = await text();
    assert.ok(mine.includes('Ana Zebra') && !mine.includes('Intruso'));
    const other = await text('', orgB.token);
    assert.ok(other.includes('Intruso Outra Org'));
    for (const name of ['Ana Zebra', 'Alvaro', 'Beto', 'Carla', 'Davi', 'Fabio']) assert.ok(!other.includes(name), `${name} é de outro grupo`);
  });

  it('escopo de unidade: PROFESSOR restrito à unidade A não vê a unidade B (e ?unitId= da B não amplia o escopo)', async () => {
    const prof = await get('', org.professor.token).expect(200);
    const t = pdfText(prof.body as Buffer);
    assert.ok(t.includes('Ana Zebra') && t.includes('Beto Sem Foto'));
    assert.ok(!t.includes('lvaro'), 'Álvaro é da unidade B');
    assert.equal(prof.headers['x-roster-total'], '5');
    // pedir a unidade B explicitamente = lista vazia (404 ROSTER_EMPTY), nunca vaza
    const empty = await get(`unitId=${org.unitB.id}`, org.professor.token).expect(404);
    assert.equal(JSON.parse((empty.body as Buffer).toString()).code, 'ROSTER_EMPTY');
  });

  it('filtros da lista valem: status, unitId, q (nome e também por e-mail/documento sem imprimir o que foi buscado)', async () => {
    const ativos = await get('status=ACTIVE').expect(200);
    assert.equal(ativos.headers['x-roster-total'], '4');
    const t = pdfText(ativos.body as Buffer);
    assert.ok(t.includes('Ana Zebra') && !t.includes('Beto Sem Foto') && !t.includes('Fabio Inativo'));
    assert.ok(t.includes('Situa') && t.includes('Ativos'), 'subtítulo com o filtro em português');

    const unidadeB = await text(`unitId=${org.unitB.id}`);
    assert.ok(unidadeB.includes('lvaro') && !unidadeB.includes('Ana Zebra'));
    assert.ok(unidadeB.includes('Unidade:'));

    const busca = await get('q=beto').expect(200);
    assert.equal(busca.headers['x-roster-total'], '1');
    assert.ok(pdfText(busca.body as Buffer).includes('Busca: beto'));

    // a lista busca também por documento: a relação respeita o filtro, mas o número NUNCA é impresso
    const porDoc = await get(`q=${encodeURIComponent('529.982')}`).expect(200);
    assert.equal(porDoc.headers['x-roster-total'], '1');
    const docText = pdfText(porDoc.body as Buffer);
    assert.ok(docText.includes('Ana Zebra') && !docText.includes('529.982'), 'busca numérica não é impressa');
    assert.ok(docText.includes('omitido'), 'o subtítulo diz que o número foi omitido');

    // mesmos filtros que a lista: o total bate com GET /students
    const list = await request(app.getHttpServer()).get('/api/students?status=ACTIVE&limit=200').set('Authorization', `Bearer ${org.mestre.token}`).expect(200);
    const nonAnon = (list.body as { name: string }[]).filter((s) => s.name !== 'Elis Anonimizada').length;
    assert.equal(nonAnon, 4);
  });

  it('ordem alfabética sem acento/caixa: Álvaro antes de Ana; anonimizado fora (nome, contagem e 404 se só sobrar ele)', async () => {
    const t = await text();
    const order = ['lvaro Acento', 'Ana Zebra', 'Beto Sem Foto', 'Carla Corrompida', 'Davi Ausente', 'Fabio Inativo'].map((n) => t.indexOf(n));
    assert.ok(order.every((i) => i >= 0), `todos presentes (${order})`);
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'ordem alfabética');
    assert.ok(!t.includes('Elis'), 'anonimizado fora');
    const only = await get('q=Elis').expect(404);
    assert.equal(JSON.parse((only.body as Buffer).toString()).code, 'ROSTER_EMPTY');
  });

  it('404 ROSTER_EMPTY (lista vazia) e 409 ROSTER_LIMIT com a contagem, sem gerar nem auditar nada', async () => {
    const before = (await rosterAudits()).length;
    const empty = await get('q=zzzz-ninguem-chama-assim').expect(404);
    const emptyBody = JSON.parse((empty.body as Buffer).toString());
    assert.equal(emptyBody.code, 'ROSTER_EMPTY');
    assert.equal(emptyBody.statusCode, 404);

    roster.settings.maxStudents = 3;
    try {
      const limit = await get().expect(409);
      const body = JSON.parse((limit.body as Buffer).toString());
      assert.equal(body.code, 'ROSTER_LIMIT');
      assert.equal(body.total, 6);
      assert.equal(body.max, 3);
      assert.match(body.message, /6/);
      assert.equal(limit.headers['x-roster-total'], undefined);
      await get('status=SUSPENDED').expect(200); // dentro do teto
    } finally {
      roster.settings.maxStudents = 1000;
    }
    assert.equal((await rosterAudits()).length, before + 1, 'só o PDF de SUSPENDED gerou auditoria');
  });

  it('parâmetros inválidos = 400 (fields desconhecido/documento, layout, foto, titulo vazio/81, paginação) e nada é auditado', async () => {
    const before = (await rosterAudits()).length;
    for (const q of [
      'fields=apelido,cpf',
      'fields=documento',
      'fields=apelido;corda',
      'layout=grade',
      'foto=talvez',
      'titulo=',
      `titulo=${'x'.repeat(81)}`,
      'status=NAOEXISTE',
      'unitId=abc',
      'limit=10',
      'order=name',
      'fields=a&fields=b',
    ]) {
      await get(q).expect(400);
    }
    assert.equal((await rosterAudits()).length, before);
    // limites exatos que valem
    await get(`titulo=${'x'.repeat(80)}`).expect(200);
    await get('fields=&layout=lista&foto=true').expect(200);
  });

  it('campos opcionais só quando pedidos; telefone do responsável só com telefone; NUNCA CPF/documento', async () => {
    const def = await text();
    for (const shown of ['Ana Zebra', 'Aninha', 'Azul-Amarela', 'Turma Infantil', 'Ativo']) assert.ok(def.includes(shown), `padrão mostra ${shown}`);
    for (const hidden of ['Turma Antiga', 'Crua', '91234-5678', 'ana@e2e.local', '10/05/2014', 'Mae Da Ana', 'Unidade A', ' anos']) {
      assert.ok(!def.includes(hidden), `por padrão não sai ${hidden}`);
    }

    // todos os campos no layout de cartões (largura sobrando: nada é truncado); a lista com tudo ligado trunca de propósito
    const all = await text('layout=cartoes&fields=apelido,corda,turma,unidade,situacao,idade,nascimento,telefone,email,responsavel');
    for (const shown of ['91234-5678', 'ana@e2e.local', '10/05/2014', 'Mae Da Ana', '95555-4444', 'Unidade A', ' anos', 'Azul-Amarela']) assert.ok(all.includes(shown), `pedido: ${shown}`);
    assert.ok(!all.includes('Turma Antiga'), 'turma inativa nunca sai');
    assert.ok(!all.includes('Crua'), 'vale a graduação mais recente (Azul-Amarela)');
    const listAll = await text('fields=apelido,corda,turma,unidade,situacao,idade,nascimento,telefone,email,responsavel');
    for (const shown of ['10/05/2014', 'Mae Da Ana', '95555-4444', ' anos']) assert.ok(listAll.includes(shown), `lista com tudo: ${shown}`);
    // responsável só de menor: o adulto Álvaro (nascido em 1980) não tem
    const semTelefone = await text('fields=responsavel');
    assert.ok(semTelefone.includes('Mae Da Ana') && !semTelefone.includes('95555-4444'));

    const nenhum = await text('fields=');
    assert.ok(nenhum.includes('Ana Zebra'));
    for (const hidden of ['Aninha', 'Azul-Amarela', 'Turma Infantil', 'Ativo']) assert.ok(!nenhum.includes(hidden), hidden);

    // nenhum CPF em nenhum layout/combinação (inclusive o do aluno que tem documento cadastrado)
    for (const q of ['', 'fields=email,telefone', 'layout=cartoes&fields=apelido,corda,turma,unidade,situacao,idade,nascimento,telefone,email,responsavel', 'foto=false&fields=nascimento']) {
      const t = await text(q);
      assert.ok(!t.includes(FAKE_DOC) && !t.includes(FAKE_DOC_DIGITS) && !t.includes('111.444.777'), `sem CPF (${q})`);
      assert.ok(!/\d{3}\.\d{3}\.\d{3}-\d{2}/.test(t), `sem padrão de CPF (${q})`);
    }
  });

  it('layout cartões e título personalizado; título só com emoji volta ao padrão', async () => {
    const cards = await get('layout=cartoes&titulo=Turma%20de%20Teste').expect(200);
    const t = pdfText(cards.body as Buffer);
    assert.ok(t.includes('Turma de Teste') && !t.includes('Rela'));
    assert.ok(t.includes('Ana Zebra') && t.includes('Beto Sem Foto'));
    assert.ok(t.includes('P') && /P.gina 1 de \d/.test(t), 'rodapé Página X de Y');
    const emoji = await text(`titulo=${encodeURIComponent('🥋🥋')}`);
    assert.ok(emoji.includes('Rela'), 'título padrão');
  });

  it('foto: válida (WebP local) vira imagem; externa/ausente/corrompida = iniciais, sem derrubar; foto=false = nenhuma imagem; logo local entra', async () => {
    const withPhoto = (await get('layout=cartoes').expect(200)).body as Buffer;
    assert.equal(images(withPhoto), 1, 'só a foto válida da Ana é embutida');
    const t = pdfText(withPhoto);
    for (const initials of ['ÁA', 'BF', 'CC', 'DA']) assert.ok(t.includes(initials), `iniciais ${initials} no lugar da foto`);
    const noPhoto = (await get('foto=false').expect(200)).body as Buffer;
    assert.equal(images(noPhoto), 0);
    assert.ok(!pdfText(noPhoto).includes('BF'), 'sem foto não há círculo de iniciais');

    // logo do grupo: só upload local do grupo
    const logoFile = `${randomUUID()}.png`;
    await fs.writeFile(path.join(uploadsDir, logoFile), await sharp({ create: { width: 120, height: 80, channels: 3, background: '#2563EB' } }).png().toBuffer());
    await prisma.organization.update({ where: { id: org.organizationId }, data: { logo: `/api/uploads/${logoFile}` } });
    assert.equal(images((await get().expect(200)).body as Buffer), 2, 'foto + logo');
    await prisma.organization.update({ where: { id: org.organizationId }, data: { logo: 'https://example.com/logo.png' } });
    assert.equal(images((await get().expect(200)).body as Buffer), 1, 'logo externo é ignorado (o nome do grupo vira o destaque)');
    await prisma.organization.update({ where: { id: org.organizationId }, data: { logo: null } });
  });

  it('foto que escapa do diretório de uploads nunca é lida (traversal, URL externa com o mesmo nome)', async () => {
    const outside = path.join(os.tmpdir(), `${randomUUID()}.webp`);
    await fs.writeFile(outside, await sharp({ create: { width: 50, height: 50, channels: 3, background: '#00FF00' } }).webp().toBuffer());
    try {
      const s = await prisma.student.create({
        data: { organizationId: org.organizationId, name: 'Hugo Traversal', status: 'ACTIVE', photo: `/api/uploads/../${path.basename(outside)}` },
      });
      const t = (await get(`q=Hugo`).expect(200)).body as Buffer;
      assert.equal(images(t), 0, 'nada foi lido fora de UPLOADS_DIR');
      assert.ok(pdfText(t).includes('HT'));
      await prisma.student.delete({ where: { id: s.id } });
    } finally {
      await fs.rm(outside, { force: true });
    }
  });

  it('auditoria STUDENT_ROSTER_PDF: só contagem, filtros e campos — nunca nomes, busca ou título', async () => {
    const before = (await rosterAudits()).length;
    await get(`status=ACTIVE&unitId=${org.unitA.id}&q=Ana&layout=cartoes&fields=apelido,corda&titulo=Segredo%20Total&foto=false`).expect(200);
    const rows = await rosterAudits();
    assert.equal(rows.length, before + 1);
    const last = rows[rows.length - 1]!;
    assert.equal(last.userId, org.mestre.userId);
    assert.equal(last.resource, 'student');
    const meta = last.metadata as Record<string, unknown>;
    assert.equal(meta.total, 1);
    assert.equal(meta.layout, 'cartoes');
    assert.deepEqual(meta.fields, ['apelido', 'corda']);
    assert.equal(meta.foto, false);
    assert.equal(meta.status, 'ACTIVE');
    assert.equal(meta.unitId, org.unitA.id);
    assert.equal(meta.hasSearch, true);
    assert.equal(meta.customTitle, true);
    const dump = JSON.stringify(rows.map((r) => r.metadata));
    for (const secret of ['Ana', 'Zebra', 'Aninha', 'Segredo', 'Beto', 'ana@e2e', 'Mae Da Ana', FAKE_DOC]) assert.ok(!dump.includes(secret), `a auditoria não guarda ${secret}`);
  });

  it('limite por usuário (STUDENT_ROSTER_THROTTLE_LIMIT) responde 429 depois do teto, e cada usuário conta separado', async () => {
    process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '2';
    try {
      await get('', throttled.token).expect(200);
      await get('', throttled.token).expect(200);
      await get('', throttled.token).expect(429);
      // outro usuário (mesmo IP) não é bloqueado pelo limite do primeiro (o MESTRE do grupo A já gastou o contador dele
      // nos testes anteriores; o do grupo B só pediu 1 PDF até aqui)
      await get('', orgB.token).expect(200);
    } finally {
      process.env.STUDENT_ROSTER_THROTTLE_LIMIT = '1000';
    }
  });
});
