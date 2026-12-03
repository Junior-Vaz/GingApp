import { INestApplication } from '@nestjs/common';
import { OrganizationType, OrgRole, PrismaClient, RecordStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { mkdtempSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';

/**
 * Fixture dos e2e de preparação de certificados (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md): 2 grupos próprios (nunca o seed),
 * equipe de todos os papéis, alunos com login, dependente com responsável, graduações/cordas, evento com participantes e
 * um diretório TEMPORÁRIO para os arquivos assinados. Tudo é apagado em `cleanup()`.
 */
const DEFAULT_CERT_TAG = '[e2e-certprep]';
export const CERT_TAG = DEFAULT_CERT_TAG;
const PASSWORD = 'Dev@12345';

export interface CertPrepFixture {
  stamp: string;
  orgA: number;
  orgB: number;
  tokens: Record<'mestre' | 'professor' | 'profUnit' | 'instrutor' | 'monitor' | 'aluno' | 'responsavel' | 'outroAluno' | 'mestreB' | 'alunoB', string>;
  userIds: Record<'mestre' | 'professor' | 'profUnit' | 'instrutor' | 'monitor' | 'aluno' | 'responsavel' | 'outroAluno' | 'mestreB' | 'alunoB', number>;
  /** Níveis do sistema do grupo A em ordem (L1..L4) e o nível do grupo B. */
  levels: { l1: number; l2: number; l3: number; l4: number; b1: number };
  units: { a1: number; a2: number };
  students: {
    /** Aluno com login (Unidade A1, corda L1 -> sugerida L2). */
    aluno: number;
    /** Criança dependente do responsável (A1, corda L2 -> L3). */
    filho: number;
    /** Sem login nem graduação (A2) -> sugerida L1 (um único sistema). */
    novato: number;
    /** Na última corda (A1, L4) -> sem próxima. */
    ultimo: number;
    /** Aluno de outro responsável/login (A1, L1). */
    outro: number;
    /** Participante CANCELADO e participante RECUSADO do evento (A1). */
    cancelado: number;
    recusado: number;
    /** Aluno do grupo B. */
    deB: number;
  };
  eventA: number;
  eventB: number;
  signedDir: string;
  /** Apaga TUDO que o fixture criou (inclusive o diretório temporário). */
  cleanup: () => Promise<void>;
}

/** Cria o diretório dos assinados ANTES do app (o service confere o diretório ao subir). */
export function useFreshSignedDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'certsigned-e2e-'));
  process.env.CERTIFICATE_SIGNED_DIR = dir;
  return dir;
}

/** Marca dos dados da fixture: padrão da preparação em lote; outros specs (ex.: edição em lote) usam a própria para nunca se cruzarem. */
export interface CertPrepFixtureOptions {
  /** Prefixo dos nomes (padrão CERT_TAG). */
  tag?: string;
  /** Prefixo do slug dos grupos (padrão 'e2e-certprep'). */
  slugPrefix?: string;
  /** Domínio dos e-mails (padrão 'e2e-certprep.local'). */
  emailDomain?: string;
}

export async function createCertPrepFixture(
  app: INestApplication,
  prisma: PrismaClient,
  signedDir: string,
  options: CertPrepFixtureOptions = {},
): Promise<CertPrepFixture> {
  const CERT_TAG = options.tag ?? DEFAULT_CERT_TAG;
  const slugPrefix = options.slugPrefix ?? 'e2e-certprep';
  const emailDomain = options.emailDomain ?? 'e2e-certprep.local';
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const server = app.getHttpServer();
  const orgIds: number[] = [];
  const userIds: number[] = [];

  const mkOrg = async (label: string) => {
    const org = await prisma.organization.create({
      data: { name: `${CERT_TAG} Grupo ${label} ${stamp}`, slug: `${slugPrefix}-${label}-${stamp}`, type: OrganizationType.GROUP, status: RecordStatus.ACTIVE },
    });
    orgIds.push(org.id);
    return org.id;
  };
  const mkUser = async (orgId: number, role: OrgRole, label: string): Promise<{ id: number; token: string }> => {
    const email = `${label}-${stamp}@${emailDomain}`;
    const user = await prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(PASSWORD, 4), name: `${CERT_TAG} ${label}`, userType: 'MEMBER', status: 'ACTIVE' },
    });
    userIds.push(user.id);
    await prisma.organizationUser.create({ data: { organizationId: orgId, userId: user.id, role, status: 'ACTIVE' } });
    const res = await request(server).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    return { id: user.id, token: res.body.accessToken as string };
  };

  const orgA = await mkOrg('a');
  const orgB = await mkOrg('b');

  const mestre = await mkUser(orgA, OrgRole.MESTRE, 'mestre');
  const professor = await mkUser(orgA, OrgRole.PROFESSOR, 'prof');
  const profUnit = await mkUser(orgA, OrgRole.PROFESSOR, 'prof-unit');
  const instrutor = await mkUser(orgA, OrgRole.INSTRUTOR, 'instrutor');
  const monitor = await mkUser(orgA, OrgRole.MONITOR, 'monitor');
  const aluno = await mkUser(orgA, OrgRole.ALUNO, 'aluno');
  const responsavel = await mkUser(orgA, OrgRole.RESPONSAVEL, 'responsavel');
  const outroAluno = await mkUser(orgA, OrgRole.ALUNO, 'outro-aluno');
  const mestreB = await mkUser(orgB, OrgRole.MESTRE, 'mestre-b');
  const alunoB = await mkUser(orgB, OrgRole.ALUNO, 'aluno-b');

  const a1 = await prisma.unit.create({ data: { organizationId: orgA, name: `${CERT_TAG} Unidade 1`, isMain: true } });
  const a2 = await prisma.unit.create({ data: { organizationId: orgA, name: `${CERT_TAG} Unidade 2` } });
  // O professor "profUnit" só enxerga a unidade 1 (escopo de unidade).
  await prisma.userUnitAccess.create({ data: { organizationId: orgA, userId: profUnit.id, unitId: a1.id } });

  const system = await prisma.graduationSystem.create({ data: { organizationId: orgA, name: `${CERT_TAG} Cordas` } });
  const mkLevel = (order: number, name: string, color: string) =>
    prisma.graduationLevel.create({ data: { organizationId: orgA, graduationSystemId: system.id, name, order, color, style: 'SOLID', colors: [color] } });
  const l1 = await mkLevel(1, 'Corda Verde', '#00AA00');
  const l2 = await mkLevel(2, 'Corda Amarela', '#DDDD00');
  const l3 = await mkLevel(3, 'Corda Azul', '#0000CC');
  const l4 = await mkLevel(4, 'Corda Preta', '#111111');
  const systemB = await prisma.graduationSystem.create({ data: { organizationId: orgB, name: `${CERT_TAG} Cordas B` } });
  const b1 = await prisma.graduationLevel.create({
    data: { organizationId: orgB, graduationSystemId: systemB.id, name: 'Corda B', order: 1, color: '#FF00FF', style: 'SOLID', colors: ['#FF00FF'] },
  });

  const mkStudent = (orgId: number, name: string, extra: Record<string, unknown> = {}) =>
    prisma.student.create({ data: { organizationId: orgId, name: `${CERT_TAG} ${name}`, ...extra } });
  const sAluno = await mkStudent(orgA, 'Ana Aluna', { userId: aluno.id, unitId: a1.id, nickname: 'Aninha', fullName: 'Ana Maria da Aluna Silva' });
  const sFilho = await mkStudent(orgA, 'Caio Filho', { unitId: a1.id });
  const sNovato = await mkStudent(orgA, 'Bia Novata', { unitId: a2.id });
  const sUltimo = await mkStudent(orgA, 'Dani Ultima', { unitId: a1.id });
  const sOutro = await mkStudent(orgA, 'Edu Outro', { userId: outroAluno.id, unitId: a1.id });
  const sCancelado = await mkStudent(orgA, 'Fabi Cancelada', { unitId: a1.id });
  const sRecusado = await mkStudent(orgA, 'Gui Recusado', { unitId: a1.id });
  const sDeB = await mkStudent(orgB, 'Hugo Grupo B', { userId: alunoB.id });
  await prisma.studentGuardian.create({ data: { organizationId: orgA, studentId: sFilho.id, userId: responsavel.id, name: `${CERT_TAG} Responsável` } });

  const mkGrad = (orgId: number, studentId: number, levelId: number, when: string) =>
    prisma.studentGraduation.create({ data: { organizationId: orgId, studentId, graduationLevelId: levelId, graduatedAt: new Date(when) } });
  await mkGrad(orgA, sAluno.id, l1.id, '2025-01-10');
  await mkGrad(orgA, sFilho.id, l1.id, '2024-01-10'); // a MAIS RECENTE (L2) é a atual
  await mkGrad(orgA, sFilho.id, l2.id, '2025-06-10');
  await mkGrad(orgA, sUltimo.id, l4.id, '2025-03-01');
  await mkGrad(orgA, sOutro.id, l1.id, '2025-01-10');
  await mkGrad(orgB, sDeB.id, b1.id, '2025-01-10');

  const eventA = await prisma.event.create({
    data: { organizationId: orgA, title: `${CERT_TAG} Batizado de Verão ${stamp}`, type: 'BATIZADO', date: new Date('2026-12-05T15:00:00.000Z'), status: 'PUBLISHED' },
  });
  const eventB = await prisma.event.create({
    data: { organizationId: orgB, title: `${CERT_TAG} Batizado B ${stamp}`, type: 'BATIZADO', date: new Date('2026-12-06T15:00:00.000Z'), status: 'PUBLISHED' },
  });
  const part = (eventId: number, orgId: number, studentId: number | null, status: 'CONFIRMED' | 'INVITED' | 'ATTENDED' | 'CANCELLED' | 'DECLINED' | 'WAITLIST', guestName?: string) =>
    prisma.eventParticipant.create({ data: { eventId, organizationId: orgId, studentId, status, guestName } });
  await part(eventA.id, orgA, sAluno.id, 'CONFIRMED');
  await part(eventA.id, orgA, sFilho.id, 'INVITED');
  await part(eventA.id, orgA, sNovato.id, 'ATTENDED');
  await part(eventA.id, orgA, sUltimo.id, 'WAITLIST');
  await part(eventA.id, orgA, sOutro.id, 'CONFIRMED');
  await part(eventA.id, orgA, sCancelado.id, 'CANCELLED');
  await part(eventA.id, orgA, sRecusado.id, 'DECLINED');
  await part(eventA.id, orgA, null, 'CONFIRMED', 'Convidado sem aluno');
  await part(eventB.id, orgB, sDeB.id, 'CONFIRMED');

  const cleanup = async () => {
    const studentIds = (await prisma.student.findMany({ where: { organizationId: { in: orgIds } }, select: { id: true } })).map((s) => s.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ organizationId: { in: orgIds } }, { userId: { in: userIds } }] } });
    await prisma.notification.deleteMany({ where: { OR: [{ organizationId: { in: orgIds } }, { userId: { in: userIds } }] } });
    await prisma.pointEvent.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.achievement.deleteMany({ where: { studentId: { in: studentIds } } });
    await prisma.certificate.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.certificateTemplate.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.eventParticipant.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.event.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.studentGraduation.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.graduationLevel.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.graduationSystem.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.enrollmentShare.deleteMany({ where: { OR: [{ fromOrganizationId: { in: orgIds } }, { toOrganizationId: { in: orgIds } }] } });
    await prisma.transferRequest.deleteMany({ where: { OR: [{ fromOrganizationId: { in: orgIds } }, { toOrganizationId: { in: orgIds } }] } });
    await prisma.studentGuardian.deleteMany({ where: { organizationId: { in: orgIds } } });
    const people = (await prisma.student.findMany({ where: { id: { in: studentIds }, personId: { not: null } }, select: { personId: true } })).map((s) => s.personId as number);
    await prisma.dataDeletionRequest.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.student.deleteMany({ where: { organizationId: { in: orgIds } } });
    if (people.length > 0) await prisma.person.deleteMany({ where: { id: { in: people } } });
    await prisma.userUnitAccess.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.unit.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organizationUser.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.person.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    rmSync(signedDir, { recursive: true, force: true });
  };

  return {
    stamp,
    orgA,
    orgB,
    tokens: {
      mestre: mestre.token,
      professor: professor.token,
      profUnit: profUnit.token,
      instrutor: instrutor.token,
      monitor: monitor.token,
      aluno: aluno.token,
      responsavel: responsavel.token,
      outroAluno: outroAluno.token,
      mestreB: mestreB.token,
      alunoB: alunoB.token,
    },
    userIds: {
      mestre: mestre.id,
      professor: professor.id,
      profUnit: profUnit.id,
      instrutor: instrutor.id,
      monitor: monitor.id,
      aluno: aluno.id,
      responsavel: responsavel.id,
      outroAluno: outroAluno.id,
      mestreB: mestreB.id,
      alunoB: alunoB.id,
    },
    levels: { l1: l1.id, l2: l2.id, l3: l3.id, l4: l4.id, b1: b1.id },
    units: { a1: a1.id, a2: a2.id },
    students: {
      aluno: sAluno.id,
      filho: sFilho.id,
      novato: sNovato.id,
      ultimo: sUltimo.id,
      outro: sOutro.id,
      cancelado: sCancelado.id,
      recusado: sRecusado.id,
      deB: sDeB.id,
    },
    eventA: eventA.id,
    eventB: eventB.id,
    signedDir,
    cleanup,
  };
}
