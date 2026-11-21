import { BadRequestException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CertificatePurpose, CertificateStatus, ParticipantStatus, Prisma } from '@prisma/client';
import { UnitScopeService, scopeAllows, unitScopeFilter } from '../../../shared/access/unit-scope';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { LEVEL_SELECT, levelView } from '../graduations/rope';
import { nextLevelFor } from '../graduations/next-level';
import { RankingService } from '../ranking/ranking.service';
import { CertificateErrorCode, certificateError } from './certificate-errors';
import { CERT_INCLUDE, OMIT_SNAPSHOT, toCertificateView } from './certificate-view';
import { CertificateTemplatesService } from './certificate-templates.service';
import { BULK_LOCK_NS } from './certificates.service';
import { BulkCreateCertificatesDto, CERTIFICATE_BULK_LIMIT } from './dto/bulk-create-certificates.dto';
import { PrepareCandidatesQueryDto } from './dto/prepare-candidates-query.dto';
import { ReleaseCertificatesDto } from './dto/release-certificates.dto';

const CERTIFICATE_NOT_FOUND = 'Certificado não encontrado.';
const EVENT_NOT_FOUND = 'Evento não encontrado.';


/** Alunos recalculados (ranking) por rodada: o 1º bloco sai na hora; o resto segue em segundo plano, sem estourar o pool do banco. */
const RANKING_CHUNK = 20;

const LEVEL_WITH_SYSTEM = { ...LEVEL_SELECT, graduationSystemId: true } as const;

/**
 * Motivos de `skipped` na criação em lote: vocabulário FIXO de 3 códigos (o painel traduz exatamente estes); `message` é o texto em
 * português. Aluno repetido na lista = ALREADY_EXISTS; corda ou graduação inválida = LEVEL_INVALID.
 */
export const BulkSkipReason = {
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  STUDENT_NOT_FOUND: 'STUDENT_NOT_FOUND',
  LEVEL_INVALID: 'LEVEL_INVALID',
} as const;
export type BulkSkipReasonValue = (typeof BulkSkipReason)[keyof typeof BulkSkipReason];

const SKIP_MESSAGES: Record<BulkSkipReasonValue, string> = {
  ALREADY_EXISTS: 'Já existe certificado deste aluno neste evento.',
  STUDENT_NOT_FOUND: 'Aluno inválido para esta organização.',
  LEVEL_INVALID: 'Corda inválida para esta organização.',
};

/**
 * Preparação de certificados em lote (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5): candidatos (por evento ou alunos soltos), criação
 * em lote (RASCUNHO por padrão), liberação em lote/individual e retirada da liberação. Tudo filtra por `organizationId` do token e
 * respeita o escopo de unidade da equipe; aluno/evento/corda/modelo de outro grupo nunca vaza (vira `skipped` ou 400).
 */
@Injectable()
export class CertificatePreparationService {
  private readonly logger = new Logger(CertificatePreparationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly unitScope: UnitScopeService,
    private readonly audit: AuditService,
    private readonly ranking: RankingService,
    private readonly templates: CertificateTemplatesService,
  ) {}

  // ------------------------------------------------------------------------------------------------------------
  // Candidatos
  // ------------------------------------------------------------------------------------------------------------

  async candidates(organizationId: number, query: PrepareCandidatesQueryDto, user: AuthenticatedUser) {
    const hasEvent = query.eventId !== undefined;
    const hasStudents = query.studentIds !== undefined && query.studentIds.length > 0;
    if (hasEvent === hasStudents) {
      throw new BadRequestException('Informe eventId OU studentIds (um dos dois, não ambos).');
    }
    const scope = await this.unitScope.resolve(user, organizationId);

    let event: { id: number; title: string; date: Date; type: string } | null = null;
    const rows: Array<{
      student: { id: number; name: string; nickname: string | null; fullName: string | null; photo: string | null; person: { nickname: string | null } | null };
      participantStatus: ParticipantStatus | null;
    }> = [];
    const studentSelect = { id: true, name: true, nickname: true, fullName: true, photo: true, person: { select: { nickname: true } } } as const;

    if (hasEvent) {
      const found = await this.prisma.event.findFirst({
        where: { id: query.eventId, organizationId },
        select: { id: true, title: true, date: true, type: true, unitId: true },
      });
      if (!found || !scopeAllows(scope, found.unitId)) throw new NotFoundException(EVENT_NOT_FOUND);
      event = { id: found.id, title: found.title, date: found.date, type: found.type };
      const participants = await this.prisma.eventParticipant.findMany({
        where: {
          eventId: found.id,
          organizationId,
          studentId: { not: null },
          status: { notIn: [ParticipantStatus.CANCELLED, ParticipantStatus.DECLINED] },
          student: { is: unitScopeFilter(scope) },
        },
        select: { id: true, status: true, student: { select: studentSelect } },
        orderBy: [{ student: { name: 'asc' } }, { id: 'asc' }],
      });
      const seen = new Set<number>();
      for (const p of participants) {
        if (!p.student || seen.has(p.student.id)) continue;
        seen.add(p.student.id);
        rows.push({ student: p.student, participantStatus: p.status });
      }
    } else {
      const students = await this.prisma.student.findMany({
        where: { id: { in: query.studentIds }, organizationId, ...unitScopeFilter(scope) },
        select: studentSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      for (const student of students) rows.push({ student, participantStatus: null });
    }

    const ids = rows.map((r) => r.student.id);
    const [levels, currentByStudent, existing] = await Promise.all([
      this.loadLevels(organizationId),
      this.currentLevels(organizationId, ids),
      event && ids.length > 0
        ? this.prisma.certificate.findMany({
            where: { organizationId, eventId: event.id, studentId: { in: ids } },
            select: { id: true, studentId: true },
            orderBy: { id: 'asc' },
          })
        : Promise.resolve([] as Array<{ id: number; studentId: number }>),
    ]);
    const existingByStudent = new Map<number, number>();
    for (const c of existing) if (!existingByStudent.has(c.studentId)) existingByStudent.set(c.studentId, c.id);
    const activeLevels = levels.filter((l) => l.systemActive);

    return {
      event: event ? { id: event.id, title: event.title, date: event.date, type: event.type } : null,
      items: rows.map(({ student, participantStatus }) => {
        const current = currentByStudent.get(student.id) ?? null;
        const suggested = nextLevelFor(current, current ? levels : activeLevels);
        return {
          studentId: student.id,
          name: student.name,
          nickname: student.nickname ?? student.person?.nickname ?? null,
          fullName: student.fullName,
          photo: student.photo,
          participantStatus,
          currentLevel: current ? { ...levelView(current), graduationSystemId: current.graduationSystemId } : null,
          suggestedNextLevel: suggested ? { ...levelView(suggested), graduationSystemId: suggested.graduationSystemId } : null,
          existingCertificateId: existingByStudent.get(student.id) ?? null,
        };
      }),
      levels: levels.map((l) => ({ ...levelView(l), graduationSystemId: l.graduationSystemId })),
    };
  }

  /** Níveis do grupo (todos os sistemas), ordenados por sistema e `order`; `systemActive` só serve ao critério "um único sistema". */
  private async loadLevels(organizationId: number) {
    const rows = await this.prisma.graduationLevel.findMany({
      where: { organizationId },
      select: { ...LEVEL_WITH_SYSTEM, graduationSystem: { select: { isActive: true } } },
      orderBy: [{ graduationSystemId: 'asc' }, { order: 'asc' }],
    });
    return rows.map(({ graduationSystem, ...level }) => ({ ...level, systemActive: graduationSystem.isActive }));
  }

  /** Corda atual de cada aluno = graduação mais recente (`graduatedAt desc, id desc`). */
  private async currentLevels(organizationId: number, studentIds: number[]) {
    const out = new Map<number, Prisma.GraduationLevelGetPayload<{ select: typeof LEVEL_WITH_SYSTEM }>>();
    if (studentIds.length === 0) return out;
    const rows = await this.prisma.studentGraduation.findMany({
      where: { organizationId, studentId: { in: studentIds } },
      orderBy: [{ graduatedAt: 'desc' }, { id: 'desc' }],
      distinct: ['studentId'],
      select: { studentId: true, graduationLevel: { select: LEVEL_WITH_SYSTEM } },
    });
    for (const r of rows) out.set(r.studentId, r.graduationLevel);
    return out;
  }

  // ------------------------------------------------------------------------------------------------------------
  // Criação em lote
  // ------------------------------------------------------------------------------------------------------------

  async bulkCreate(organizationId: number, dto: BulkCreateCertificatesDto, user: AuthenticatedUser) {
    if (dto.items.length > CERTIFICATE_BULK_LIMIT) {
      throw certificateError(
        HttpStatus.CONFLICT,
        CertificateErrorCode.BULK_LIMIT,
        `Um lote aceita no máximo ${CERTIFICATE_BULK_LIMIT} certificados; divida em mais de um lote.`,
      );
    }
    const scope = await this.unitScope.resolve(user, organizationId);

    let event: { id: number; type: string } | null = null;
    if (dto.eventId !== undefined) {
      const found = await this.prisma.event.findFirst({ where: { id: dto.eventId, organizationId }, select: { id: true, type: true, unitId: true } });
      if (!found || !scopeAllows(scope, found.unitId)) throw new BadRequestException('Evento inválido para esta organização.');
      event = { id: found.id, type: found.type };
    }
    // Modelo (contrato dos modelos, secao 7): informado (do grupo, senão 400) -> padrão do uso -> clássico. Resolvido UMA vez: o
    // desenho é o mesmo para o lote inteiro (cada certificado guarda a sua cópia).
    const purpose = event ? (event.type === 'BATIZADO' ? CertificatePurpose.BATIZADO : CertificatePurpose.EVENTO) : CertificatePurpose.OUTRO;
    const { templateId, layoutSnapshot } = await this.templates.resolveForIssue(organizationId, dto.templateId, purpose);
    const status = dto.status ?? CertificateStatus.DRAFT;
    const issuedAt = dto.issuedAt ? new Date(dto.issuedAt) : new Date();

    const skipped: Array<{ studentId: number; reason: BulkSkipReasonValue; message: string }> = [];
    const skip = (studentId: number, reason: BulkSkipReasonValue, message?: string) => skipped.push({ studentId, reason, message: message ?? SKIP_MESSAGES[reason] });

    // Repetidos na lista: o primeiro vence.
    const seen = new Set<number>();
    const unique: typeof dto.items = [];
    for (const item of dto.items) {
      if (seen.has(item.studentId)) skip(item.studentId, BulkSkipReason.ALREADY_EXISTS, 'Aluno repetido na lista.');
      else {
        seen.add(item.studentId);
        unique.push(item);
      }
    }
    const studentIds = unique.map((i) => i.studentId);
    const students = await this.prisma.student.findMany({
      where: { id: { in: studentIds }, organizationId, anonymizedAt: null, ...unitScopeFilter(scope) },
      select: { id: true },
    });
    const validStudents = new Set(students.map((s) => s.id));
    const [levels, currentByStudent, graduations] = await Promise.all([
      this.loadLevels(organizationId),
      this.currentLevels(organizationId, [...validStudents]),
      unique.some((i) => i.studentGraduationId !== undefined)
        ? this.prisma.studentGraduation.findMany({
            where: { organizationId, id: { in: unique.map((i) => i.studentGraduationId).filter((v): v is number => v !== undefined) } },
            select: { id: true, studentId: true },
          })
        : Promise.resolve([] as Array<{ id: number; studentId: number }>),
    ]);
    const validLevels = new Set(levels.map((l) => l.id));
    const systemOfLevel = new Map(levels.map((l) => [l.id, l.graduationSystemId]));
    const graduationOwner = new Map(graduations.map((g) => [g.id, g.studentId]));
    const activeLevels = levels.filter((l) => l.systemActive);

    interface Prepared {
      studentId: number;
      studentGraduationId: number | null;
      fromLevelId: number | null;
      toLevelId: number | null;
    }
    const prepared: Prepared[] = [];
    for (const item of unique) {
      if (!validStudents.has(item.studentId)) {
        skip(item.studentId, BulkSkipReason.STUDENT_NOT_FOUND);
        continue;
      }
      if (item.toLevelId !== undefined && !validLevels.has(item.toLevelId)) {
        skip(item.studentId, BulkSkipReason.LEVEL_INVALID);
        continue;
      }
      // A corda que vai receber precisa ser do MESMO sistema da corda atual do aluno (sem graduação: qualquer corda do grupo).
      const currentOfStudent = currentByStudent.get(item.studentId);
      if (item.toLevelId !== undefined && currentOfStudent && systemOfLevel.get(item.toLevelId) !== currentOfStudent.graduationSystemId) {
        skip(item.studentId, BulkSkipReason.LEVEL_INVALID, 'A corda precisa ser do mesmo sistema de graduação da corda atual do aluno.');
        continue;
      }
      if (item.studentGraduationId !== undefined && graduationOwner.get(item.studentGraduationId) !== item.studentId) {
        skip(item.studentId, BulkSkipReason.LEVEL_INVALID, 'Graduação inválida para este aluno.');
        continue;
      }
      const current = currentByStudent.get(item.studentId) ?? null;
      const toLevelId = item.toLevelId ?? nextLevelFor(current, current ? levels : activeLevels)?.id ?? null;
      prepared.push({ studentId: item.studentId, studentGraduationId: item.studentGraduationId ?? null, fromLevelId: current?.id ?? null, toLevelId });
    }

    const created = await this.prisma.$transaction(
      async (tx) => {
        // Trava por grupo: dois lotes simultâneos (duplo clique) não criam o mesmo aluno duas vezes no mesmo evento.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BULK_LOCK_NS}::int, ${organizationId}::int)`;
        let todo = prepared;
        // Aluno removido/anonimizado em paralelo desde a leitura acima: vira skipped, nunca 500 por violação de chave estrangeira.
        if (todo.length > 0) {
          // FOR SHARE: o aluno não pode ser removido/anonimizado entre esta leitura e a gravação dos certificados.
          const rows = await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "Student" WHERE "id" IN (${Prisma.join(todo.map((p) => p.studentId))}) AND "organizationId" = ${organizationId} AND "anonymizedAt" IS NULL FOR SHARE`;
          const still = new Set(rows.map((r) => r.id));
          todo = todo.filter((p) => {
            if (still.has(p.studentId)) return true;
            skip(p.studentId, BulkSkipReason.STUDENT_NOT_FOUND);
            return false;
          });
        }
        if (event && todo.length > 0) {
          const existing = await tx.certificate.findMany({
            where: { organizationId, eventId: event.id, studentId: { in: todo.map((p) => p.studentId) } },
            select: { studentId: true },
          });
          const already = new Set(existing.map((e) => e.studentId));
          todo = todo.filter((p) => {
            if (!already.has(p.studentId)) return true;
            skip(p.studentId, BulkSkipReason.ALREADY_EXISTS);
            return false;
          });
        }
        if (todo.length === 0) return [] as Array<{ id: number; studentId: number }>;
        const releasedAt = status === CertificateStatus.RELEASED ? new Date() : null;
        return tx.certificate.createManyAndReturn({
          data: todo.map((p) => ({
            organizationId,
            studentId: p.studentId,
            studentGraduationId: p.studentGraduationId,
            title: dto.title,
            issuedAt,
            templateId,
            layoutSnapshot: layoutSnapshot as unknown as Prisma.InputJsonValue,
            status,
            releasedAt,
            eventId: event?.id ?? null,
            fromLevelId: p.fromLevelId,
            toLevelId: p.toLevelId,
          })),
          select: { id: true, studentId: true },
        });
      },
      { timeout: 60_000, maxWait: 10_000 },
    );

    if (created.length > 0) {
      await this.audit.record({
        organizationId,
        action: AuditAction.CERTIFICATE_BULK_CREATE,
        entity: AuditEntity.CERTIFICATE,
        entityId: created[0].id,
        meta: { created: created.length, skipped: skipped.length, eventId: event?.id ?? null, status, templateId },
      });
      if (status === CertificateStatus.RELEASED) this.queueRanking(created.map((c) => c.studentId));
    }
    return { created, skipped };
  }

  // ------------------------------------------------------------------------------------------------------------
  // Liberar / retirar a liberação
  // ------------------------------------------------------------------------------------------------------------

  /** `{ ids }` OU `{ eventId }` (exatamente um): libera só rascunhos (idempotente) — certificados já liberados contam em `skipped`. */
  async release(organizationId: number, dto: ReleaseCertificatesDto, user: AuthenticatedUser): Promise<{ released: number; skipped: number }> {
    const hasIds = dto.ids !== undefined;
    const hasEvent = dto.eventId !== undefined;
    if (hasIds === hasEvent) throw new BadRequestException('Informe ids OU eventId (um dos dois, não ambos).');
    const scope = await this.unitScope.resolve(user, organizationId);
    if (hasEvent) {
      const event = await this.prisma.event.findFirst({ where: { id: dto.eventId, organizationId }, select: { unitId: true } });
      if (!event || !scopeAllows(scope, event.unitId)) throw new NotFoundException(EVENT_NOT_FOUND);
    }
    const base: Prisma.CertificateWhereInput = {
      organizationId,
      student: unitScopeFilter(scope),
      ...(hasIds ? { id: { in: [...new Set(dto.ids)] } } : { eventId: dto.eventId }),
    };
    const total = await this.prisma.certificate.count({ where: base });
    const drafts = await this.prisma.certificate.findMany({
      where: { ...base, status: CertificateStatus.DRAFT },
      select: { id: true, studentId: true },
    });
    const now = new Date();
    // updateMany com o filtro de rascunho DE NOVO: uma liberação concorrente não conta duas vezes.
    const result = drafts.length
      ? await this.prisma.certificate.updateMany({
          where: { id: { in: drafts.map((d) => d.id) }, organizationId, status: CertificateStatus.DRAFT },
          data: { status: CertificateStatus.RELEASED, releasedAt: now },
        })
      : { count: 0 };
    if (result.count > 0) {
      await this.audit.record({
        organizationId,
        action: AuditAction.CERTIFICATE_RELEASE,
        entity: AuditEntity.CERTIFICATE,
        entityId: drafts[0].id,
        meta: { released: result.count, eventId: dto.eventId ?? null, ids: hasIds ? [...new Set(dto.ids)].slice(0, 50) : undefined },
      });
      this.queueRanking(drafts.map((d) => d.studentId));
    }
    const requested = hasIds ? new Set(dto.ids).size : total;
    return { released: result.count, skipped: Math.max(0, requested - result.count) };
  }

  async releaseOne(organizationId: number, id: number, user: AuthenticatedUser) {
    const current = await this.findScoped(organizationId, id, user);
    if (current.status === CertificateStatus.DRAFT) {
      const result = await this.prisma.certificate.updateMany({
        where: { id, organizationId, status: CertificateStatus.DRAFT },
        data: { status: CertificateStatus.RELEASED, releasedAt: new Date() },
      });
      if (result.count > 0) {
        await this.audit.record({
          organizationId,
          action: AuditAction.CERTIFICATE_RELEASE,
          entity: AuditEntity.CERTIFICATE,
          entityId: id,
          meta: { released: 1, ids: [id] },
        });
        this.queueRanking([current.studentId]);
      }
    }
    return this.readView(organizationId, id);
  }

  async unreleaseOne(organizationId: number, id: number, user: AuthenticatedUser) {
    const current = await this.findScoped(organizationId, id, user);
    if (current.status === CertificateStatus.RELEASED) {
      const result = await this.prisma.certificate.updateMany({
        where: { id, organizationId, status: CertificateStatus.RELEASED },
        data: { status: CertificateStatus.DRAFT, releasedAt: null },
      });
      if (result.count > 0) {
        await this.audit.record({
          organizationId,
          action: AuditAction.CERTIFICATE_UNRELEASE,
          entity: AuditEntity.CERTIFICATE,
          entityId: id,
          meta: { studentId: current.studentId },
        });
        this.queueRanking([current.studentId]);
      }
    }
    return this.readView(organizationId, id);
  }

  private async findScoped(organizationId: number, id: number, user: AuthenticatedUser) {
    const scope = await this.unitScope.resolve(user, organizationId);
    const row = await this.prisma.certificate.findFirst({
      where: { id, organizationId, student: unitScopeFilter(scope) },
      select: { id: true, studentId: true, status: true },
    });
    if (!row) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    return row;
  }

  private async readView(organizationId: number, id: number) {
    const row = await this.prisma.certificate.findFirstOrThrow({ where: { id, organizationId }, include: CERT_INCLUDE, omit: OMIT_SNAPSHOT });
    return toCertificateView(row);
  }

  /**
   * Recalcula o ranking (liberar/retirar muda os +20 por certificado). O 1º bloco é agendado na hora (fire-and-forget); o resto segue em
   * segundo plano, um bloco por vez, para um lote de 300 não abrir 300 recálculos simultâneos no banco. Nunca lança.
   */
  private queueRanking(studentIds: number[]): void {
    const ids = [...new Set(studentIds)];
    this.ranking.queueSync(ids.slice(0, RANKING_CHUNK));
    if (ids.length <= RANKING_CHUNK) return;
    void (async () => {
      for (let i = RANKING_CHUNK; i < ids.length; i += RANKING_CHUNK) {
        await this.ranking.idle();
        this.ranking.queueSync(ids.slice(i, i + RANKING_CHUNK));
      }
    })().catch((error) => this.logger.error(`Falha ao agendar o ranking do lote: ${error instanceof Error ? error.message : String(error)}`));
  }
}
