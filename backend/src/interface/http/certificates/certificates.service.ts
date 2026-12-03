import { BadRequestException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CertificatePurpose, CertificateStatus, Prisma } from '@prisma/client';
import { Page, pageArgs } from '../../../shared/pagination/pagination';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { UnitScopeService, scopeAllows, unitScopeFilter } from '../../../shared/access/unit-scope';
import { PermissionsService } from '../../../shared/access/permissions.service';
import { frontendBaseUrl } from '../../../shared/mail/mail.config';
import { renderCertificatePdf } from './certificate-pdf';
import { CertificateLayout, validateCertificateLayout } from './certificate-layout';
import { CertificateTemplatesService } from './certificate-templates.service';
import { ListCertificatesQueryDto } from './dto/list-certificates-query.dto';
import { StudentsService } from '../students/students.service';
import { CreateCertificateDto } from './dto/create-certificate.dto';
import { UpdateCertificateDto } from './dto/update-certificate.dto';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { RankingService } from '../ranking/ranking.service';
import { CertificateErrorCode, certificateError } from './certificate-errors';
import { currentLevels } from './certificate-levels';
import { deleteSignedFiles, readSignedFile } from './certificate-signed-storage';
import { CERT_INCLUDE, OMIT_SNAPSHOT, toCertificateView } from './certificate-view';

const CERTIFICATE_NOT_FOUND = 'Certificado não encontrado.';
const RELEASED_MESSAGE = 'Este certificado já foi liberado: a corda, o evento e o modelo só podem ser alterados em rascunho.';
/** Advisory lock do lote por grupo (o mesmo de CertificatePreparationService): lote e PATCH de evento não furam a regra aluno+evento. */
export const BULK_LOCK_NS = 0x6362; // "cb"

/** Tudo que o PDF precisa (e o ZIP reaproveita): nomes (aluno/apelido/nome completo), graduação, cordas, evento e o arquivo assinado. */
export const CERT_PDF_INCLUDE = {
  student: { select: { name: true, nickname: true, fullName: true, person: { select: { nickname: true } } } },
  organization: { select: { name: true } },
  studentGraduation: { select: { graduationLevel: { select: { name: true } } } },
  fromLevel: { select: { name: true } },
  toLevel: { select: { name: true } },
  event: { select: { title: true, date: true } },
} satisfies Prisma.CertificateInclude;

export type CertificatePdfRow = Prisma.CertificateGetPayload<{ include: typeof CERT_PDF_INCLUDE }>;

/** Resultado de um PDF/arquivo pronto para responder (o `contentType` muda quando o aluno recebe o assinado). */
export interface CertificateFile {
  filename: string;
  buffer: Buffer;
  contentType: string;
}

const SIGNED_EXTENSIONS: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Extensão do arquivo assinado pelo mime gravado (nome de download; nunca vem do cliente). */
export function signedExtensionOf(mime: string | null | undefined): string {
  return (mime && SIGNED_EXTENSIONS[mime]) || 'pdf';
}

/**
 * Certificados (projeto.txt §52, Jornada do Capoeirista — PLANO_PROJETO.md §10.15). Cada
 * certificado carrega um `verificationCode` público e não-sequencial (gerado pelo Prisma via
 * `cuid()` no schema) — é esse código, não o `id`, que vai no QR Code e na URL pública de
 * verificação (`PublicCertificatesController`).
 *
 * Situação (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §4): `DRAFT` (rascunho) é invisível a quem não é equipe do grupo — aluno
 * (/me, /pdf, /signed), QR público, ranking, passaporte, ficha compartilhada e exportação de conta só veem `RELEASED`. "Remover"
 * apaga de verdade (e o arquivo assinado junto): não faz sentido manter um certificado cancelado "vivo" com um QR Code que valida.
 */
@Injectable()
export class CertificatesService {
  private readonly logger = new Logger(CertificatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly studentsService: StudentsService,
    private readonly unitScope: UnitScopeService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly ranking: RankingService,
    private readonly templates: CertificateTemplatesService,
  ) {}

  /** Antes SEM limite; agora paginado (padrão 50, igual aos demais módulos) — `limit`/`offset` e
   * o header X-Total-Count dão acesso ao resto. */
  async findAll(organizationId: number, query: ListCertificatesQueryDto = {}, user?: AuthenticatedUser): Promise<Page<unknown>> {
    const and: Prisma.CertificateWhereInput[] = [];
    // Escopo por unidade (E08): o PROFESSOR com unidades atribuídas só vê certificados de alunos das suas unidades.
    and.push({ student: unitScopeFilter(await this.unitScope.resolve(user, organizationId)) });
    // from/to: data de emissão, datas civis (UTC) inclusivas.
    if (query.from) and.push({ issuedAt: { gte: new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`) } });
    if (query.to) {
      and.push({
        issuedAt: { lt: new Date(new Date(`${query.to.slice(0, 10)}T00:00:00.000Z`).getTime() + 86_400_000) },
      });
    }
    const q = query.q?.trim();
    if (q) {
      and.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { verificationCode: { contains: q, mode: 'insensitive' } },
          { student: { name: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    const where: Prisma.CertificateWhereInput = {
      organizationId,
      ...(query.studentId !== undefined ? { studentId: query.studentId } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.eventId !== undefined ? { eventId: query.eventId } : {}),
      ...(query.signed === 'true' ? { signedStorageKey: { not: null } } : query.signed === 'false' ? { signedStorageKey: null } : {}),
      AND: and,
    };

    const [items, total] = await Promise.all([
      this.prisma.certificate.findMany({
        where,
        include: CERT_INCLUDE,
        omit: OMIT_SNAPSHOT,
        orderBy: { id: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.certificate.count({ where }),
    ]);
    return { items: items.map(toCertificateView), total };
  }

  async findOne(organizationId: number, id: number, user?: AuthenticatedUser) {
    const scope = await this.unitScope.resolve(user, organizationId);
    const certificate = await this.prisma.certificate.findFirst({
      where: { id, organizationId, student: unitScopeFilter(scope) },
      include: CERT_INCLUDE,
      omit: OMIT_SNAPSHOT,
    });
    if (!certificate) {
      throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    }
    return toCertificateView(certificate);
  }

  /** Certificados LIBERADOS do usuário autenticado ou de seus dependentes — mesmo padrão de
   * StudentsService.findMine/FinanceService.findMine. Rascunho nunca aparece. */
  async findMine(organizationId: number, userId: number) {
    const myStudents = await this.studentsService.findMine(organizationId, userId);
    const studentIds = myStudents.map((s) => s.id);
    if (studentIds.length === 0) return [];

    const rows = await this.prisma.certificate.findMany({
      where: { organizationId, studentId: { in: studentIds }, status: CertificateStatus.RELEASED },
      include: CERT_INCLUDE,
      omit: OMIT_SNAPSHOT,
      orderBy: { id: 'desc' },
    });
    return rows.map(toCertificateView);
  }

  /**
   * Certificado (com tudo do PDF) visível a este usuário: quem tem `certificates:view` na matriz (Mestre/Professor/Instrutor)
   * enxerga os do grupo (rascunho inclusive, com o escopo de unidade); ALUNO/RESPONSAVEL só os LIBERADOS dos próprios/dependentes.
   * Qualquer outro caso (inclusive certificado de outro grupo ou rascunho para o aluno) = null.
   */
  async loadVisible(organizationId: number, id: number, user: AuthenticatedUser): Promise<{ row: CertificatePdfRow; staff: boolean } | null> {
    if (await this.permissions.can(user, 'certificates', 'view')) {
      const scope = await this.unitScope.resolve(user, organizationId);
      const row = await this.prisma.certificate.findFirst({
        where: { id, organizationId, student: unitScopeFilter(scope) },
        include: CERT_PDF_INCLUDE,
      });
      return row ? { row, staff: true } : null;
    }
    const myStudents = await this.studentsService.findMine(organizationId, user.id);
    const row = await this.prisma.certificate.findFirst({
      where: { id, organizationId, studentId: { in: myStudents.map((s) => s.id) }, status: CertificateStatus.RELEASED },
      include: CERT_PDF_INCLUDE,
    });
    return row ? { row, staff: false } : null;
  }

  /**
   * Arquivo do certificado (GET /certificates/:id/pdf). Equipe: SEMPRE o PDF gerado (rascunho inclusive, sem marca d'água, para
   * imprimir e assinar). ALUNO/RESPONSAVEL: só LIBERADO, e se houver arquivo ASSINADO ele substitui o gerado (Content-Type do
   * arquivo). Qualquer outro caso = 404.
   */
  async buildPdf(organizationId: number, id: number, user: AuthenticatedUser): Promise<CertificateFile> {
    const found = await this.loadVisible(organizationId, id, user);
    if (!found) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    const { row, staff } = found;
    let file: CertificateFile | null = null;
    if (!staff && row.signedStorageKey) file = await this.signedFileOf(row);
    const servedSigned = file !== null;
    if (!file) {
      const rendered = await this.render(row, true);
      file = { ...rendered, contentType: 'application/pdf' };
    }
    await this.audit.record({
      organizationId,
      action: AuditAction.CERTIFICATE_DOWNLOAD,
      entity: AuditEntity.CERTIFICATE,
      entityId: id,
      meta: { studentId: row.studentId, signed: servedSigned },
    });
    return file;
  }

  /** Arquivo assinado gravado (null se o arquivo sumiu do disco: o chamador cai no gerado / 404). */
  async signedFileOf(row: { id: number; verificationCode: string; signedStorageKey: string | null; signedMime: string | null }): Promise<CertificateFile | null> {
    if (!row.signedStorageKey) return null;
    const buffer = await readSignedFile(row.signedStorageKey);
    if (!buffer) {
      this.logger.warn(`Certificado ${row.id}: arquivo assinado ausente no disco.`);
      return null;
    }
    const mime = row.signedMime ?? 'application/pdf';
    return { filename: `certificado-assinado-${row.verificationCode}.${signedExtensionOf(mime)}`, buffer, contentType: mime };
  }

  /** PDF público pelo código de verificação (QR). Só LIBERADO; só o que a verificação pública já expõe (sem graduação/cordas). */
  async buildPublicPdf(verificationCode: string): Promise<{ filename: string; buffer: Buffer }> {
    const certificate = await this.prisma.certificate.findFirst({
      where: { verificationCode, status: CertificateStatus.RELEASED },
      include: CERT_PDF_INCLUDE,
    });
    if (!certificate) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    return this.render(certificate, false);
  }

  /** Renderiza o PDF GERADO (nunca o assinado). `withGraduation=false` (QR público) esconde graduação e cordas. */
  async render(certificate: CertificatePdfRow, withGraduation: boolean): Promise<{ filename: string; buffer: Buffer }> {
    const appUrl = frontendBaseUrl('APP');
    const buffer = await renderCertificatePdf(
      {
        organizationName: certificate.organization.name,
        studentName: certificate.student.name,
        studentNickname: certificate.student.nickname ?? certificate.student.person?.nickname ?? null,
        studentFullName: certificate.student.fullName,
        title: certificate.title,
        graduationName: withGraduation ? (certificate.studentGraduation?.graduationLevel.name ?? null) : null,
        currentRopeName: withGraduation ? (certificate.fromLevel?.name ?? null) : null,
        nextRopeName: withGraduation ? (certificate.toLevel?.name ?? null) : null,
        eventTitle: certificate.event?.title ?? null,
        eventDate: certificate.event?.date ?? null,
        issuedAt: certificate.issuedAt ?? certificate.createdAt,
        verificationCode: certificate.verificationCode,
        verificationUrl: appUrl ? `${appUrl}/verificar/${certificate.verificationCode}` : null,
      },
      this.snapshotOf(certificate),
    );
    return { filename: `certificado-${certificate.verificationCode}.pdf`, buffer };
  }

  /**
   * Desenho gravado na emissão (contrato secao 7, item 4). Sem snapshot (certificado antigo) = null -> clássico embutido.
   * Revalidado por defesa: snapshot corrompido também cai no clássico (o PDF nunca deixa de sair).
   */
  private snapshotOf(certificate: { id: number; layoutSnapshot: Prisma.JsonValue | null }): CertificateLayout | null {
    if (certificate.layoutSnapshot === null || certificate.layoutSnapshot === undefined) return null;
    try {
      return validateCertificateLayout(certificate.layoutSnapshot);
    } catch (error) {
      this.logger.warn(`Certificado ${certificate.id}: layoutSnapshot inválido (${(error as Error).message}); usando o clássico.`);
      return null;
    }
  }

  /** Verificação pública (sem autenticação) pelo código do QR Code — retorna só o mínimo
   * necessário para confirmar autenticidade, nunca dados sensíveis do aluno (documento,
   * contato) nem o organizationId/studentId internos. Rascunho = 404 (igual ao inexistente). */
  async findByVerificationCode(verificationCode: string) {
    const certificate = await this.prisma.certificate.findFirst({
      where: { verificationCode, status: CertificateStatus.RELEASED },
      include: { student: { select: { name: true } }, organization: { select: { name: true } } },
    });
    if (!certificate) {
      throw new NotFoundException('Certificado não encontrado — código de verificação inválido.');
    }

    return {
      title: certificate.title,
      studentName: certificate.student.name,
      organizationName: certificate.organization.name,
      issuedAt: certificate.issuedAt,
    };
  }

  async create(organizationId: number, dto: CreateCertificateDto, user?: AuthenticatedUser) {
    const scope = await this.unitScope.resolve(user, organizationId);
    const student = await this.prisma.student.findFirst({
      where: { id: dto.studentId, organizationId, ...unitScopeFilter(scope) },
    });
    if (!student) {
      throw new BadRequestException('Aluno inválido para esta organização.');
    }

    if (dto.studentGraduationId) {
      const graduation = await this.prisma.studentGraduation.findFirst({
        where: { id: dto.studentGraduationId, organizationId, studentId: dto.studentId },
      });
      if (!graduation) {
        throw new BadRequestException('Graduação inválida para este aluno.');
      }
    }

    // Modelo (contrato secao 7): informado -> padrão do uso (GRADUACAO com graduação vinculada, senão OUTRO) -> clássico.
    // O certificado guarda a CÓPIA do desenho: editar/excluir o modelo depois não muda este certificado.
    const { templateId, layoutSnapshot } = await this.templates.resolveForIssue(
      organizationId,
      dto.templateId,
      dto.studentGraduationId ? CertificatePurpose.GRADUACAO : CertificatePurpose.OUTRO,
    );

    const status = dto.status ?? CertificateStatus.RELEASED;
    const created = await this.prisma.certificate.create({
      data: {
        organizationId,
        studentId: dto.studentId,
        studentGraduationId: dto.studentGraduationId,
        title: dto.title,
        issuedAt: dto.issuedAt ? new Date(dto.issuedAt) : new Date(),
        fileUrl: dto.fileUrl,
        templateId,
        layoutSnapshot: layoutSnapshot as unknown as Prisma.InputJsonValue,
        status,
        releasedAt: status === CertificateStatus.RELEASED ? new Date() : null,
      },
      include: CERT_INCLUDE,
      omit: OMIT_SNAPSHOT,
    });
    await this.audit.record({
      organizationId,
      action: AuditAction.CERTIFICATE_ISSUE,
      entity: AuditEntity.CERTIFICATE,
      entityId: created.id,
      meta: { studentId: dto.studentId, studentGraduationId: dto.studentGraduationId ?? null, templateId, status },
    });
    if (status === CertificateStatus.RELEASED) this.ranking.queueSync(dto.studentId); // Ginga Rank (fire-and-forget): +20 por certificado
    return toCertificateView(created);
  }

  async update(organizationId: number, id: number, dto: UpdateCertificateDto, user?: AuthenticatedUser) {
    const scope = await this.unitScope.resolve(user, organizationId);
    const current = await this.prisma.certificate.findFirst({
      where: { id, organizationId, student: unitScopeFilter(scope) },
      select: { id: true, status: true, studentId: true },
    });
    if (!current) throw new NotFoundException(CERTIFICATE_NOT_FOUND);

    // Corda que vai receber, evento e modelo só mudam em RASCUNHO (liberado = documento já entregue).
    const touchesDraftOnly = dto.toLevelId !== undefined || dto.eventId !== undefined || dto.templateId !== undefined;
    if (touchesDraftOnly && current.status !== CertificateStatus.DRAFT) {
      throw certificateError(
        HttpStatus.CONFLICT,
        CertificateErrorCode.CERTIFICATE_RELEASED,
        RELEASED_MESSAGE,
      );
    }
    if (typeof dto.toLevelId === 'number') {
      const level = await this.prisma.graduationLevel.findFirst({ where: { id: dto.toLevelId, organizationId }, select: { id: true, graduationSystemId: true } });
      if (!level) throw new BadRequestException('Corda inválida para esta organização.');
      // Mesma regra do lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md §2.4): do MESMO sistema de graduação da corda atual do aluno.
      const currentLevel = (await currentLevels(this.prisma, organizationId, [current.studentId])).get(current.studentId);
      if (currentLevel && currentLevel.graduationSystemId !== level.graduationSystemId) {
        throw new BadRequestException('A corda precisa ser do mesmo sistema de graduação da corda atual do aluno.');
      }
    }
    if (typeof dto.eventId === 'number') {
      const event = await this.prisma.event.findFirst({ where: { id: dto.eventId, organizationId }, select: { id: true, unitId: true } });
      if (!event || !scopeAllows(scope, event.unitId)) throw new BadRequestException('Evento inválido para esta organização.');
    }
    // Troca de modelo (só rascunho): refaz a CÓPIA do desenho, como no emitir (modelo de outro grupo = 400). Com `templateId` explícito
    // a finalidade não escolhe nada (só serviria ao padrão).
    const resolvedTemplate =
      dto.templateId !== undefined ? await this.templates.resolveForIssue(organizationId, dto.templateId, CertificatePurpose.OUTRO) : null;

    // Campo só-de-rascunho: o UPDATE leva `status: DRAFT` no WHERE (uma liberação concorrente entre a checagem acima e a gravação
    // vira 409, nunca altera um certificado já liberado).
    const where: Prisma.CertificateWhereUniqueInput = touchesDraftOnly ? { id, status: CertificateStatus.DRAFT } : { id };
    const data: Prisma.CertificateUncheckedUpdateInput = {
      title: dto.title,
      issuedAt: dto.issuedAt ? new Date(dto.issuedAt) : undefined,
      fileUrl: dto.fileUrl,
      toLevelId: dto.toLevelId,
      eventId: dto.eventId,
      // templateId/layoutSnapshot só mudam em RASCUNHO e só por `dto.templateId` (contrato dos modelos secao 7, item 3 + exceção do
      // contrato de edição em lote §2.4); certificado liberado nunca (409 acima).
      ...(resolvedTemplate ? { templateId: resolvedTemplate.templateId, layoutSnapshot: resolvedTemplate.layoutSnapshot as unknown as Prisma.InputJsonValue } : {}),
    };
    try {
      let updated;
      if (typeof dto.eventId === 'number') {
        // Mesma regra do lote (um certificado por aluno e evento), sob o MESMO advisory lock do lote: dois PATCH/lotes simultâneos não furam.
        updated = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BULK_LOCK_NS}::int, ${organizationId}::int)`;
          const duplicate = await tx.certificate.findFirst({
            where: { organizationId, eventId: dto.eventId as number, studentId: current.studentId, id: { not: id } },
            select: { id: true },
          });
          if (duplicate) {
            throw certificateError(
              HttpStatus.CONFLICT,
              CertificateErrorCode.CERTIFICATE_DUPLICATE_EVENT,
              'Este aluno já tem certificado neste evento.',
            );
          }
          return tx.certificate.update({ where, data, include: CERT_INCLUDE, omit: OMIT_SNAPSHOT });
        });
      } else {
        updated = await this.prisma.certificate.update({ where, data, include: CERT_INCLUDE, omit: OMIT_SNAPSHOT });
      }
      return toCertificateView(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        // Sumiu (excluído em paralelo) ou deixou de ser rascunho entre a checagem e a gravação.
        if (touchesDraftOnly && (await this.prisma.certificate.count({ where: { id, organizationId } })) > 0) {
          throw certificateError(HttpStatus.CONFLICT, CertificateErrorCode.CERTIFICATE_RELEASED, RELEASED_MESSAGE);
        }
        throw new NotFoundException(CERTIFICATE_NOT_FOUND);
      }
      throw error;
    }
  }

  async remove(organizationId: number, id: number, user?: AuthenticatedUser): Promise<void> {
    const scope = await this.unitScope.resolve(user, organizationId);
    const certificate = await this.prisma.certificate.findFirst({
      where: { id, organizationId, student: unitScopeFilter(scope) },
      select: { id: true },
    });
    if (!certificate) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    // DELETE ... RETURNING: a chave apagada do disco é a que a PRÓPRIA exclusão removeu (um envio que substituiu o assinado no meio
    // da corrida não deixa arquivo órfão).
    let deleted: { studentId: number; signedStorageKey: string | null };
    try {
      deleted = await this.prisma.certificate.delete({ where: { id }, select: { studentId: true, signedStorageKey: true } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException(CERTIFICATE_NOT_FOUND);
      throw error;
    }
    // O arquivo assinado sai do disco DEPOIS do commit (falha de disco = log; nunca desfaz a exclusão).
    await deleteSignedFiles([deleted.signedStorageKey], this.logger);
    this.ranking.queueSync(deleted.studentId); // Ginga Rank (remove os pontos do certificado)
  }
}
