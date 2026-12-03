import { BadRequestException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CertificatePurpose, CertificateStatus, ParticipantStatus, Prisma } from '@prisma/client';
import { UnitScope, UnitScopeService, scopeAllows, unitScopeFilter } from '../../../shared/access/unit-scope';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { levelView } from '../graduations/rope';
import { nextLevelFor } from '../graduations/next-level';
import { RankingService } from '../ranking/ranking.service';
import { CertificateErrorCode, batchConflictOf, certificateError } from './certificate-errors';
import { currentLevels, loadLevels } from './certificate-levels';
import { deleteSignedFiles } from './certificate-signed-storage';
import { CERT_INCLUDE, OMIT_SNAPSHOT, toCertificateView } from './certificate-view';
import { CertificateTemplatesService } from './certificate-templates.service';
import { BULK_LOCK_NS } from './certificates.service';
import { BulkCreateCertificatesDto, CERTIFICATE_BULK_LIMIT } from './dto/bulk-create-certificates.dto';
import { BulkDeleteCertificatesDto, BulkUpdateCertificatesDto, RegenerateCertificatesDto } from './dto/bulk-certificate-edit.dto';
import { PrepareCandidatesQueryDto } from './dto/prepare-candidates-query.dto';
import { ReleaseCertificatesDto } from './dto/release-certificates.dto';

const CERTIFICATE_NOT_FOUND = 'Certificado não encontrado.';
const EVENT_NOT_FOUND = 'Evento não encontrado.';


/** Alunos recalculados (ranking) por rodada: o 1º bloco sai na hora; o resto segue em segundo plano, sem estourar o pool do banco. */
const RANKING_CHUNK = 20;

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
 * Motivos de `skipped` ao editar/regenerar/excluir RASCUNHOS em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md §1): vocabulário FIXO de
 * 5 códigos (o painel traduz exatamente estes); `message` é o texto em português. `skipped` NUNCA é erro HTTP (a resposta é 200).
 */
export const EditSkipReason = {
  RELEASED: 'RELEASED',
  NOT_FOUND: 'NOT_FOUND',
  LEVEL_INVALID: 'LEVEL_INVALID',
  DUPLICATE_EVENT: 'DUPLICATE_EVENT',
  TEMPLATE_INVALID: 'TEMPLATE_INVALID',
} as const;
export type EditSkipReasonValue = (typeof EditSkipReason)[keyof typeof EditSkipReason];

const EDIT_SKIP_MESSAGES: Record<EditSkipReasonValue, string> = {
  RELEASED: 'Este certificado já foi liberado e não pode ser alterado nem excluído em lote.',
  NOT_FOUND: 'Certificado não encontrado.',
  LEVEL_INVALID: 'Corda inválida para este certificado.',
  DUPLICATE_EVENT: 'Este aluno já tem certificado neste evento.',
  TEMPLATE_INVALID: 'Modelo de certificado inválido para este certificado.',
};

export interface EditSkip {
  id: number;
  reason: EditSkipReasonValue;
  message: string;
}

function editSkip(id: number, reason: EditSkipReasonValue, message?: string): EditSkip {
  return { id, reason, message: message ?? EDIT_SKIP_MESSAGES[reason] };
}

/** Chaves de `changes` do `bulk-update` (na ordem em que saem na auditoria). */
const BULK_UPDATE_FIELDS = ['title', 'issuedAt', 'eventId', 'toLevelId', 'templateId'] as const;

/** Finalidade do modelo padrão pelo evento do certificado (igual ao `bulkCreate`): batizado, outro evento ou avulso. */
function purposeOf(eventType: string | null): CertificatePurpose {
  if (!eventType) return CertificatePurpose.OUTRO;
  return eventType === 'BATIZADO' ? CertificatePurpose.BATIZADO : CertificatePurpose.EVENTO;
}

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

  /** Níveis do grupo (todos os sistemas) — SSOT em `certificate-levels.ts`. */
  private loadLevels(organizationId: number) {
    return loadLevels(this.prisma, organizationId);
  }

  /** Corda atual de cada aluno = graduação mais recente — SSOT em `certificate-levels.ts`. */
  private currentLevels(organizationId: number, studentIds: number[]) {
    return currentLevels(this.prisma, organizationId, studentIds);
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
    const purpose = purposeOf(event?.type ?? null);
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

  // ------------------------------------------------------------------------------------------------------------
  // Excluir / editar / regenerar RASCUNHOS em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md)
  // ------------------------------------------------------------------------------------------------------------

  /**
   * POST /certificates/bulk-delete: apaga SÓ rascunhos, com UM comando atômico (`DELETE ... WHERE status = 'DRAFT' RETURNING`): uma
   * liberação concorrente nunca perde o certificado. O arquivo assinado do rascunho sai do disco DEPOIS do commit (falha de disco = log).
   * Rascunho é invisível ao aluno/QR/ranking: sem recálculo de ranking.
   */
  async bulkDelete(organizationId: number, dto: BulkDeleteCertificatesDto, user: AuthenticatedUser): Promise<{ deleted: number; skipped: EditSkip[] }> {
    const ids = this.uniqueEditIds(dto.ids);
    const scope = await this.unitScope.resolve(user, organizationId);
    const inScope = await this.prisma.certificate.findMany({
      where: { id: { in: ids }, organizationId, student: unitScopeFilter(scope) },
      select: { id: true },
    });
    let removed: Array<{ id: number; signedStorageKey: string | null }> = [];
    if (inScope.length > 0) {
      const scoped = inScope.map((r) => r.id);
      removed = await this.inBatchTransaction(async (tx) => {
        // Trava as linhas em ordem crescente de id ANTES de apagar: dois lotes com os mesmos ids em ordem diferente não dão deadlock.
        await tx.$queryRaw`SELECT "id" FROM "Certificate" WHERE "id" IN (${Prisma.join(scoped)}) AND "organizationId" = ${organizationId} AND "status" = 'DRAFT' ORDER BY "id" FOR UPDATE`;
        return tx.$queryRaw<Array<{ id: number; signedStorageKey: string | null }>>`DELETE FROM "Certificate" WHERE "id" IN (${Prisma.join(scoped)}) AND "organizationId" = ${organizationId} AND "status" = 'DRAFT' RETURNING "id", "signedStorageKey"`;
      });
    }
    removed.sort((a, b) => a.id - b.id); // RETURNING não garante ordem: auditoria e resposta saem estáveis
    const deletedIds = new Set(removed.map((r) => r.id));
    const skipped: EditSkip[] = [];
    const left = ids.filter((id) => !deletedIds.has(id));
    if (left.length > 0) {
      // Motivo verdadeiro APÓS a exclusão: ainda existe (no escopo) = liberado; senão inexistente/fora do escopo/outro grupo.
      const still = new Set(
        (await this.prisma.certificate.findMany({ where: { id: { in: left }, organizationId, student: unitScopeFilter(scope) }, select: { id: true } })).map((r) => r.id),
      );
      for (const id of left) skipped.push(editSkip(id, still.has(id) ? EditSkipReason.RELEASED : EditSkipReason.NOT_FOUND));
    }
    // Só depois do commit: o arquivo assinado é o da PRÓPRIA exclusão (RETURNING), nunca o de outro certificado.
    await deleteSignedFiles(removed.map((r) => r.signedStorageKey), this.logger);
    if (removed.length > 0) {
      await this.audit.record({
        organizationId,
        action: AuditAction.CERTIFICATE_BULK_DELETE,
        entity: AuditEntity.CERTIFICATE,
        entityId: removed[0].id,
        meta: { deleted: removed.length, skipped: skipped.length, ids: removed.slice(0, 50).map((r) => r.id) },
      });
    }
    return { deleted: removed.length, skipped };
  }

  /**
   * POST /certificates/bulk-update: aplica `changes` (título, data, evento, corda destino, modelo) nos RASCUNHOS pedidos. Cada gravação
   * leva `status = DRAFT` no WHERE (liberação concorrente = `skipped RELEASED`, o liberado nunca é alterado); quem mexe em `eventId` roda
   * sob o MESMO advisory lock do lote (um certificado por aluno e evento).
   */
  async bulkUpdate(organizationId: number, dto: BulkUpdateCertificatesDto, user: AuthenticatedUser): Promise<{ updated: number; skipped: EditSkip[] }> {
    const changes = dto.changes;
    const fields = BULK_UPDATE_FIELDS.filter((key) => changes[key] !== undefined);
    if (fields.length === 0) throw new BadRequestException('Informe ao menos uma alteração em changes.');
    const ids = this.uniqueEditIds(dto.ids);
    const scope = await this.unitScope.resolve(user, organizationId);

    // Evento e modelo inválidos (de outro grupo/fora do escopo) = 400 para o lote inteiro, como no PATCH.
    let targetEventType: string | null = null;
    if (typeof changes.eventId === 'number') {
      const event = await this.prisma.event.findFirst({ where: { id: changes.eventId, organizationId }, select: { id: true, type: true, unitId: true } });
      if (!event || !scopeAllows(scope, event.unitId)) throw new BadRequestException('Evento inválido para esta organização.');
      targetEventType = event.type;
    }
    const resolveTemplate = this.templateResolver(organizationId);
    if (changes.templateId !== undefined) await resolveTemplate(changes.templateId, CertificatePurpose.OUTRO, true);

    const rows = await this.loadEditable(organizationId, scope, ids);
    const skipped: EditSkip[] = [];
    const skip = (id: number, reason: EditSkipReasonValue, message?: string) => skipped.push(editSkip(id, reason, message));
    const drafts = this.draftsOf(ids, rows, skip);

    // Corda destino: do grupo e do MESMO sistema de graduação da corda atual do aluno (sem graduação: qualquer corda do grupo).
    const levels = typeof changes.toLevelId === 'number' && drafts.length > 0 ? await loadLevels(this.prisma, organizationId) : [];
    const targetLevel = typeof changes.toLevelId === 'number' ? levels.find((l) => l.id === changes.toLevelId) : undefined;
    const currentByStudent = targetLevel ? await currentLevels(this.prisma, organizationId, drafts.map((d) => d.studentId)) : new Map<number, { graduationSystemId: number }>();

    interface Todo {
      id: number;
      studentId: number;
      layoutSnapshot?: Prisma.InputJsonValue;
      templateId?: number | null;
    }
    const todo: Todo[] = [];
    for (const row of drafts) {
      if (typeof changes.toLevelId === 'number') {
        if (!targetLevel) {
          skip(row.id, EditSkipReason.LEVEL_INVALID, 'Corda inválida para esta organização.');
          continue;
        }
        const current = currentByStudent.get(row.studentId);
        if (current && current.graduationSystemId !== targetLevel.graduationSystemId) {
          skip(row.id, EditSkipReason.LEVEL_INVALID, 'A corda precisa ser do mesmo sistema de graduação da corda atual do aluno.');
          continue;
        }
      }
      const item: Todo = { id: row.id, studentId: row.studentId };
      if (changes.templateId !== undefined) {
        // Mesma resolução do emitir: o desenho é copiado de novo (uma resolução por finalidade distinta, em cache).
        const eventType = changes.eventId === undefined ? (row.event?.type ?? null) : changes.eventId === null ? null : targetEventType;
        const resolved = await resolveTemplate(changes.templateId, purposeOf(eventType));
        if (!resolved) {
          skip(row.id, EditSkipReason.TEMPLATE_INVALID);
          continue;
        }
        item.templateId = resolved.templateId;
        item.layoutSnapshot = resolved.layoutSnapshot as unknown as Prisma.InputJsonValue;
      }
      todo.push(item);
    }

    const updatedIds: number[] = [];
    if (todo.length > 0) {
      await this.inBatchTransaction(
        async (tx) => {
          // Mexe em evento: mesma trava por grupo do lote/PATCH (dois pedidos simultâneos não furam "um certificado por aluno e evento").
          if (changes.eventId !== undefined) await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BULK_LOCK_NS}::int, ${organizationId}::int)`;
          const holders = new Map<number, number[]>();
          if (typeof changes.eventId === 'number') {
            const existing = await tx.certificate.findMany({
              where: { organizationId, eventId: changes.eventId, studentId: { in: todo.map((t) => t.studentId) } },
              select: { id: true, studentId: true },
            });
            for (const e of existing) holders.set(e.studentId, [...(holders.get(e.studentId) ?? []), e.id]);
          }
          // `DUPLICATE_EVENT` é decidido NA ordem pedida em `ids` (o primeiro do aluno entra) ...
          const claimed = new Set<number>();
          const writes: Todo[] = [];
          for (const item of todo) {
            if (typeof changes.eventId === 'number') {
              const otherHolds = (holders.get(item.studentId) ?? []).some((id) => id !== item.id);
              if (otherHolds || claimed.has(item.studentId)) {
                skip(item.id, EditSkipReason.DUPLICATE_EVENT);
                continue;
              }
              claimed.add(item.studentId);
            }
            writes.push(item);
          }
          // ... mas a GRAVAÇÃO é em ordem crescente de id: todo lote trava as linhas na mesma ordem (lotes simultâneos com os mesmos ids
          // em ordem diferente não se enroscam em deadlock).
          writes.sort((a, b) => a.id - b.id);
          for (const item of writes) {
            const data: Prisma.CertificateUncheckedUpdateManyInput = {
              ...(changes.title !== undefined ? { title: changes.title } : {}),
              ...(changes.issuedAt !== undefined ? { issuedAt: new Date(changes.issuedAt) } : {}),
              ...(changes.eventId !== undefined ? { eventId: changes.eventId } : {}),
              ...(changes.toLevelId !== undefined ? { toLevelId: changes.toLevelId } : {}),
              ...(item.layoutSnapshot !== undefined ? { templateId: item.templateId, layoutSnapshot: item.layoutSnapshot } : {}),
            };
            // `status = DRAFT` de NOVO no WHERE: uma liberação concorrente desde a leitura acima nunca é alterada.
            const result = await tx.certificate.updateMany({ where: { id: item.id, organizationId, status: CertificateStatus.DRAFT }, data });
            if (result.count > 0) {
              updatedIds.push(item.id);
              continue;
            }
            const stillThere = await tx.certificate.findFirst({ where: { id: item.id, organizationId }, select: { id: true } });
            skip(item.id, stillThere ? EditSkipReason.RELEASED : EditSkipReason.NOT_FOUND);
          }
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    }

    if (updatedIds.length > 0) {
      await this.audit.record({
        organizationId,
        action: AuditAction.CERTIFICATE_BULK_UPDATE,
        entity: AuditEntity.CERTIFICATE,
        entityId: updatedIds[0],
        meta: {
          updated: updatedIds.length,
          skipped: skipped.length,
          fields,
          ...(changes.eventId !== undefined ? { eventId: changes.eventId } : {}),
          ...(changes.toLevelId !== undefined ? { toLevelId: changes.toLevelId } : {}),
          ...(changes.templateId !== undefined ? { templateId: changes.templateId } : {}),
          ids: updatedIds.slice(0, 50),
        },
      });
    }
    return { updated: updatedIds.length, skipped };
  }

  /**
   * POST /certificates/regenerate: refaz o que é CONGELADO no rascunho (cópia do desenho e cordas atual/próxima) pelos dados de hoje.
   * Título, data, evento, aluno e código de verificação ficam. Modelo: o do corpo, senão o do próprio certificado, senão o padrão da
   * finalidade (igual ao emitir). `recalculateLevels = false` mantém a corda destino.
   */
  async regenerate(organizationId: number, dto: RegenerateCertificatesDto, user: AuthenticatedUser): Promise<{ regenerated: number; skipped: EditSkip[] }> {
    const ids = this.uniqueEditIds(dto.ids);
    const recalculate = dto.recalculateLevels ?? true;
    const scope = await this.unitScope.resolve(user, organizationId);
    const resolveTemplate = this.templateResolver(organizationId);
    if (dto.templateId !== undefined) await resolveTemplate(dto.templateId, CertificatePurpose.OUTRO, true);

    const rows = await this.loadEditable(organizationId, scope, ids);
    const skipped: EditSkip[] = [];
    const skip = (id: number, reason: EditSkipReasonValue, message?: string) => skipped.push(editSkip(id, reason, message));
    const drafts = this.draftsOf(ids, rows, skip);

    const [levels, currentByStudent] = drafts.length > 0
      ? await Promise.all([loadLevels(this.prisma, organizationId), currentLevels(this.prisma, organizationId, drafts.map((d) => d.studentId))])
      : [[], new Map()];
    const activeLevels = levels.filter((l) => l.systemActive);

    interface Todo {
      id: number;
      templateId: number | null;
      layoutSnapshot: Prisma.InputJsonValue;
      fromLevelId: number | null;
      toLevelId: number | null;
    }
    const todo: Todo[] = [];
    for (const row of drafts) {
      const resolved = await resolveTemplate(dto.templateId ?? row.templateId ?? undefined, purposeOf(row.event?.type ?? null));
      if (!resolved) {
        skip(row.id, EditSkipReason.TEMPLATE_INVALID);
        continue;
      }
      const current = currentByStudent.get(row.studentId) ?? null;
      todo.push({
        id: row.id,
        templateId: resolved.templateId,
        layoutSnapshot: resolved.layoutSnapshot as unknown as Prisma.InputJsonValue,
        fromLevelId: current?.id ?? null,
        toLevelId: recalculate ? (nextLevelFor(current, current ? levels : activeLevels)?.id ?? null) : row.toLevelId,
      });
    }

    const regeneratedIds: number[] = [];
    if (todo.length > 0) {
      await this.inBatchTransaction(
        async (tx) => {
          // Em ordem crescente de id: lotes simultâneos travam as linhas na mesma ordem (sem deadlock).
          for (const item of [...todo].sort((a, b) => a.id - b.id)) {
            // `status = DRAFT` de NOVO no WHERE (liberação concorrente nunca é alterada).
            const result = await tx.certificate.updateMany({
              where: { id: item.id, organizationId, status: CertificateStatus.DRAFT },
              data: { templateId: item.templateId, layoutSnapshot: item.layoutSnapshot, fromLevelId: item.fromLevelId, toLevelId: item.toLevelId },
            });
            if (result.count > 0) {
              regeneratedIds.push(item.id);
              continue;
            }
            const stillThere = await tx.certificate.findFirst({ where: { id: item.id, organizationId }, select: { id: true } });
            skip(item.id, stillThere ? EditSkipReason.RELEASED : EditSkipReason.NOT_FOUND);
          }
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    }

    if (regeneratedIds.length > 0) {
      await this.audit.record({
        organizationId,
        action: AuditAction.CERTIFICATE_REGENERATE,
        entity: AuditEntity.CERTIFICATE,
        entityId: regeneratedIds[0],
        meta: {
          regenerated: regeneratedIds.length,
          skipped: skipped.length,
          templateId: dto.templateId ?? null,
          recalculateLevels: recalculate,
          ids: regeneratedIds.slice(0, 50),
        },
      });
    }
    return { regenerated: regeneratedIds.length, skipped };
  }

  /**
   * Transação dos lotes de edição. Um deadlock/conflito residual (40P01/40001; ex.: outro lote ou uma liberação em paralelo mexendo nos
   * mesmos certificados) vira 409 BULK_CONFLICT em português — nunca 500 — e nada da transação fica gravado.
   */
  private async inBatchTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options: { timeout?: number; maxWait?: number } = { timeout: 60_000, maxWait: 10_000 }): Promise<T> {
    try {
      return await this.prisma.$transaction(fn, options);
    } catch (error) {
      throw batchConflictOf(error) ?? error;
    }
  }

  /** `ids` do lote: acima de 300 = 409 BULK_LIMIT (conferido no tamanho recebido, antes de deduplicar); repetidos saem. */
  private uniqueEditIds(ids: number[]): number[] {
    if (ids.length > CERTIFICATE_BULK_LIMIT) {
      throw certificateError(
        HttpStatus.CONFLICT,
        CertificateErrorCode.BULK_LIMIT,
        `Um lote aceita no máximo ${CERTIFICATE_BULK_LIMIT} certificados; divida em mais de um lote.`,
      );
    }
    return [...new Set(ids)];
  }

  /** Certificados pedidos que existem NO grupo e NO escopo de unidade do usuário (o resto é `NOT_FOUND`, indistinguível). */
  private loadEditable(organizationId: number, scope: UnitScope, ids: number[]) {
    return this.prisma.certificate.findMany({
      where: { id: { in: ids }, organizationId, student: unitScopeFilter(scope) },
      select: { id: true, studentId: true, status: true, templateId: true, toLevelId: true, event: { select: { type: true } } },
    });
  }

  /** Separa os rascunhos (na ordem pedida); inexistente/fora do escopo = NOT_FOUND, liberado = RELEASED. */
  private draftsOf<T extends { id: number; status: CertificateStatus }>(ids: number[], rows: T[], skip: (id: number, reason: EditSkipReasonValue) => void): T[] {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const drafts: T[] = [];
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) skip(id, EditSkipReason.NOT_FOUND);
      else if (row.status !== CertificateStatus.DRAFT) skip(id, EditSkipReason.RELEASED);
      else drafts.push(row);
    }
    return drafts;
  }

  /**
   * Resolve o modelo (`resolveForIssue`, igual ao emitir) UMA vez por modelo+finalidade. `strict` (validação do corpo): modelo de outro
   * grupo = 400 para o lote inteiro. Sem `strict`, falha de modelo vira `null` (o item é pulado como TEMPLATE_INVALID).
   */
  private templateResolver(organizationId: number) {
    type Resolved = Awaited<ReturnType<CertificateTemplatesService['resolveForIssue']>>;
    const cache = new Map<string, Resolved | null>();
    return async (templateId: number | undefined, purpose: CertificatePurpose, strict = false): Promise<Resolved | null> => {
      const key = `${templateId ?? 'padrao'}:${purpose}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      try {
        const resolved = await this.templates.resolveForIssue(organizationId, templateId, purpose);
        cache.set(key, resolved);
        return resolved;
      } catch (error) {
        if (strict || !(error instanceof BadRequestException)) throw error;
        cache.set(key, null);
        return null;
      }
    };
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
