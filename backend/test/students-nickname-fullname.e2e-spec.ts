import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { CertPrepFixture, createCertPrepFixture, useFreshSignedDir } from './utils/cert-prep-fixtures';
import { createTestApp } from './utils/test-app';

/**
 * Ficha do aluno: Apelido e Nome completo POR GRUPO (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md secao 9): POST/PATCH /students,
 * respostas, importação (colunas Apelido e Nome completo), exportação CSV e isolamento entre grupos. A anonimização zerar os dois
 * campos é conferida em certificates-preparation.e2e-spec.ts.
 */
describe('Aluno: apelido e nome completo (e2e)', () => {
  let app: INestApplication;
  let fx: CertPrepFixture;
  const prisma = new PrismaClient();
  const auth = (who: keyof CertPrepFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[who]}` });
  const api = (who: keyof CertPrepFixture['tokens']) => ({
    post: (p: string, body: object) => request(app.getHttpServer()).post(`/api${p}`).set(auth(who)).send(body),
    patch: (p: string, body: object) => request(app.getHttpServer()).patch(`/api${p}`).set(auth(who)).send(body),
    get: (p: string) => request(app.getHttpServer()).get(`/api${p}`).set(auth(who)),
  });

  before(async () => {
    app = await createTestApp();
    fx = await createCertPrepFixture(app, prisma, useFreshSignedDir());
  });
  after(async () => {
    await app.close();
    await fx.cleanup();
    await prisma.$disconnect();
  });

  it('POST /students grava e devolve apelido/nome completo normalizados; "" vira null; limites 40/120', async () => {
    const created = await api('mestre').post('/students', { name: 'Zeca Pagodinho Teste', nickname: '  Zé   Pequeno ', fullName: '' }).expect(201);
    assert.equal(created.body.nickname, 'Zé Pequeno');
    assert.equal(created.body.fullName, null);
    const withFull = await api('mestre').post('/students', { name: 'Lia Teste Cadastro', fullName: ' Lia  Maria\tda Silva ' }).expect(201);
    assert.equal(withFull.body.fullName, 'Lia Maria da Silva');
    assert.equal(withFull.body.nickname, null);
    const got = await api('mestre').get(`/students/${created.body.id}`).expect(200);
    assert.deepEqual([got.body.nickname, got.body.fullName], ['Zé Pequeno', null]);
    const list = (await api('mestre').get('/students?limit=200').expect(200)).body as Array<{ id: number; nickname: string | null }>;
    assert.equal(list.find((s) => s.id === created.body.id)?.nickname, 'Zé Pequeno');

    await api('mestre').post('/students', { name: 'Apelido Grande', nickname: 'a'.repeat(41) }).expect(400);
    await api('mestre').post('/students', { name: 'Nome Grande Teste', fullName: 'a'.repeat(121) }).expect(400);
    await api('mestre').post('/students', { name: 'Tipo Errado', nickname: 5 }).expect(400);
    const edge = await api('mestre').post('/students', { name: 'No Limite Teste', nickname: 'a'.repeat(40), fullName: 'b'.repeat(120) }).expect(201);
    assert.equal(edge.body.nickname.length, 40);
    assert.equal(edge.body.fullName.length, 120);
    // Controle e quebras de linha saem; texto puro (nada é interpretado).
    const ctl = await api('mestre').post('/students', { name: 'Controle Teste', nickname: 'Ze\u0000‮\nBr<b>x</b>' }).expect(201);
    assert.equal(ctl.body.nickname, 'Ze Br<b>x</b>');
  });

  it('PATCH: ausente = não mexe; null e "" limpam; valor novo troca; só da própria equipe do grupo (outro grupo = 404)', async () => {
    const created = (await api('mestre').post('/students', { name: 'Patch Apelido Teste', nickname: 'Pat', fullName: 'Patricia Nome Completo' }).expect(201)).body;
    const untouched = await api('mestre').patch(`/students/${created.id}`, { phone: '11999990000' }).expect(200);
    assert.deepEqual([untouched.body.nickname, untouched.body.fullName], ['Pat', 'Patricia Nome Completo']);
    const cleared = await api('mestre').patch(`/students/${created.id}`, { nickname: null, fullName: '' }).expect(200);
    assert.deepEqual([cleared.body.nickname, cleared.body.fullName], [null, null]);
    const changed = await api('mestre').patch(`/students/${created.id}`, { nickname: ' Nova ', fullName: 'Outro Nome Inteiro' }).expect(200);
    assert.deepEqual([changed.body.nickname, changed.body.fullName], ['Nova', 'Outro Nome Inteiro']);
    await api('mestre').patch(`/students/${created.id}`, { nickname: 'x'.repeat(41) }).expect(400);
    await api('mestreB').patch(`/students/${created.id}`, { nickname: 'invadido' }).expect(404);
    assert.equal((await prisma.student.findUniqueOrThrow({ where: { id: created.id } })).nickname, 'Nova');
    // É por GRUPO: o apelido não vaza para o aluno homônimo do outro grupo.
    assert.equal((await prisma.student.findUniqueOrThrow({ where: { id: fx.students.deB } })).nickname, null);
    // Aluno não edita o próprio (rota de equipe).
    await api('aluno').patch(`/students/${created.id}`, { nickname: 'invadido' }).expect(403);
  });

  it('importação: colunas Apelido e Nome completo (validadas por linha), dry-run não grava; exportação CSV devolve as duas colunas', async () => {
    const rows = [
      { name: 'Import Apelido Um', nickname: ' Mano ', fullName: 'Manoel Importado Silva' },
      { name: 'Import Apelido Dois', nickname: 'x'.repeat(41) },
      { name: 'Import Apelido Tres', fullName: 'y'.repeat(121) },
      { name: 'Import Sem Campos' },
    ];
    const dry = await api('mestre').post('/students/import', { dryRun: true, rows }).expect(200);
    assert.equal(dry.body.created, 2);
    assert.equal(dry.body.failed, 2);
    assert.match(dry.body.items[1].messages.join(' '), /Apelido deve ter no máximo 40/);
    assert.match(dry.body.items[2].messages.join(' '), /Nome completo deve ter no máximo 120/);
    assert.equal(await prisma.student.count({ where: { organizationId: fx.orgA, name: { startsWith: 'Import Apelido' } } }), 0);

    const real = await api('mestre').post('/students/import', { rows }).expect(200);
    assert.equal(real.body.created, 2);
    const one = await prisma.student.findFirstOrThrow({ where: { organizationId: fx.orgA, name: 'Import Apelido Um' } });
    assert.deepEqual([one.nickname, one.fullName], ['Mano', 'Manoel Importado Silva']);
    const none = await prisma.student.findFirstOrThrow({ where: { organizationId: fx.orgA, name: 'Import Sem Campos' } });
    assert.deepEqual([none.nickname, none.fullName], [null, null]);

    const csv = await api('mestre').get('/students/export.csv?q=Import').expect(200);
    const lines = csv.text.slice(1).split('\r\n');
    assert.equal(lines[0], 'Nome;Data de nascimento;E-mail;Telefone;CPF;Unidade;Situação;Data de ingresso;Apelido;Nome completo');
    assert.ok(lines.some((l) => l.startsWith('Import Apelido Um;') && l.endsWith(';Mano;Manoel Importado Silva')), lines.join('\n'));
  });
});
