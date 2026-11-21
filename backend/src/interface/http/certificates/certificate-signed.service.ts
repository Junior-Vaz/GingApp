import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { UnitScopeService, unitScopeFilter } from '../../../shared/access/unit-scope';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { CertificateErrorCode, certificateError } from './certificate-errors';
import {
  assertCertificateSignedDirSafe,
  certificateSignedMaxBytes,
  certificateSignedQuotaBytes,
  deleteSignedFiles,
  processSignedFile,
  signedKindOf,
  storeSignedFile,
} from './certificate-signed-storage';
import { CertificateFile, CertificatesService } from './certificates.service';
import { CERT_INCLUDE, OMIT_SNAPSHOT, toCertificateView } from './certificate-view';

const CERTIFICATE_NOT_FOUND = 'Certificado não encontrado.';
const SIGNED_NOT_FOUND = 'Este certificado não tem arquivo assinado.';

/** Namespace do advisory lock da cota de assinados por grupo (pg_advisory_xact_lock(ns, organizationId)). */
const SIGNED_QUOTA_LOCK_NS = 0x6373; // "cs"

/** Arquivo recebido do multer (memória). */
export interface SignedUpload {
  buffer: Buffer;
  size: number;
}

/**
 * Certificado ASSINADO (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §7): PDF/JPEG/PNG/WebP até 10 MB (CERT_SIGNED_MAX_MB), tipo pelos
 * magic bytes, imagem reprocessada pelo sharp (sem EXIF), armazenamento privado próprio, cota por grupo sob advisory lock,
 * substituição apaga o antigo DEPOIS do commit. Escopo de unidade da equipe vale em tudo; certificado de outro grupo = 404.
 */
@Injectable()
export class CertificateSignedService {
  private readonly logger = new Logger(CertificateSignedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly unitScope: UnitScopeService,
    private readonly audit: AuditService,
    private readonly certificates: CertificatesService,
  ) {
    assertCertificateSignedDirSafe();
  }

  /** Envia/substitui o arquivo assinado. Devolve o certificado (leitura do §5.1). */
  async upload(organizationId: number, id: number, user: AuthenticatedUser, file: SignedUpload | undefined) {
    const certificate = await this.findStaffScoped(organizationId, id, user);
    if (!file || !file.buffer || file.size === 0) {
      throw certificateError(HttpStatus.BAD_REQUEST, CertificateErrorCode.SIGNED_FILE_REQUIRED, 'Envie o arquivo assinado no campo "file" (multipart/form-data).');
    }
    const maxBytes = certificateSignedMaxBytes();
    if (file.size > maxBytes) throw tooLarge(maxBytes);

    const processed = await processSignedFile(file.buffer);
    if (!processed.ok) {
      if (processed.reason === 'UNAVAILABLE') {
        throw certificateError(
          HttpStatus.SERVICE_UNAVAILABLE,
          CertificateErrorCode.SIGNED_PROCESSING_UNAVAILABLE,
          'O processamento de imagens está indisponível no momento. Envie o arquivo em PDF ou tente mais tarde.',
        );
      }
      throw certificateError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        CertificateErrorCode.SIGNED_FILE_UNSUPPORTED,
        processed.reason === 'DECODE'
          ? 'Não foi possível ler essa imagem. Tente outro arquivo.'
          : 'Formato não suportado: envie um PDF, JPEG, PNG ou WebP.',
      );
    }

    const stored = await storeSignedFile(organizationId, processed.buffer, processed.type);
    let previousKey: string | null = null;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SIGNED_QUOTA_LOCK_NS}::int, ${organizationId}::int)`;
          const current = await tx.certificate.findFirst({
            where: { id, organizationId },
            select: { signedStorageKey: true, signedBytes: true },
          });
          if (!current) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
          // LGPD: aluno ANONIMIZADO não recebe scan assinado (nome real/assinatura). FOR SHARE: a anonimização (que precisa do lock
          // exclusivo da linha do aluno) espera este envio terminar e então apaga o arquivo; ou já terminou e este envio é recusado.
          const student = await tx.$queryRaw<Array<{ anonymizedAt: Date | null }>>`SELECT "anonymizedAt" FROM "Student" WHERE "id" = ${certificate.studentId} FOR SHARE`;
          if (student[0]?.anonymizedAt) {
            throw certificateError(
              HttpStatus.CONFLICT,
              CertificateErrorCode.STUDENT_ANONYMIZED,
              'O aluno deste certificado foi anonimizado (LGPD): não é possível anexar arquivo assinado.',
            );
          }
          const delta = stored.sizeBytes - (current.signedBytes ?? 0);
          if (delta > 0) {
            const used = await tx.certificate.aggregate({ where: { organizationId }, _sum: { signedBytes: true } });
            if ((used._sum.signedBytes ?? 0) + delta > certificateSignedQuotaBytes()) {
              throw certificateError(
                HttpStatus.CONFLICT,
                CertificateErrorCode.SIGNED_QUOTA_EXCEEDED,
                'O limite de armazenamento de certificados assinados do grupo foi atingido. Remova arquivos antigos.',
              );
            }
          }
          previousKey = current.signedStorageKey;
          await tx.certificate.update({
            where: { id },
            data: {
              signedStorageKey: stored.storageKey,
              signedMime: stored.mime,
              signedBytes: stored.sizeBytes,
              signedSha256: stored.sha256,
              signedAt: new Date(),
              signedByUserId: user.id,
            },
          });
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    } catch (error) {
      await deleteSignedFiles([stored.storageKey], this.logger); // o arquivo novo nunca fica órfão
      // Certificado excluído em paralelo entre a leitura e a gravação.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException(CERTIFICATE_NOT_FOUND);
      throw error;
    }
    // O arquivo ANTIGO só sai do disco depois do commit (falha = log; nunca desfaz o envio).
    await deleteSignedFiles([previousKey], this.logger);
    await this.audit.record({
      organizationId,
      action: AuditAction.CERTIFICATE_SIGNED_UPLOAD,
      entity: AuditEntity.CERTIFICATE,
      entityId: id,
      meta: { studentId: certificate.studentId, kind: signedKindOf(stored.mime), bytes: stored.sizeBytes, replaced: previousKey !== null },
    });
    return this.readView(organizationId, id);
  }

  /** Remove o arquivo assinado (idempotente: sem arquivo = nada a fazer). O arquivo sai do disco DEPOIS do commit. */
  async remove(organizationId: number, id: number, user: AuthenticatedUser): Promise<void> {
    const certificate = await this.findStaffScoped(organizationId, id, user);
    const previousKey = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SIGNED_QUOTA_LOCK_NS}::int, ${organizationId}::int)`;
      const current = await tx.certificate.findFirst({ where: { id, organizationId }, select: { signedStorageKey: true } });
      if (!current?.signedStorageKey) return null;
      await tx.certificate.update({
        where: { id },
        data: { signedStorageKey: null, signedMime: null, signedBytes: null, signedSha256: null, signedAt: null, signedByUserId: null },
      });
      return current.signedStorageKey;
    });
    if (!previousKey) return;
    await deleteSignedFiles([previousKey], this.logger);
    await this.audit.record({
      organizationId,
      action: AuditAction.CERTIFICATE_SIGNED_DELETE,
      entity: AuditEntity.CERTIFICATE,
      entityId: id,
      meta: { studentId: certificate.studentId },
    });
  }

  /** O arquivo assinado: equipe com `certificates:view` (escopo de unidade) ou aluno/responsável só se LIBERADO; sem arquivo = 404. */
  async read(organizationId: number, id: number, user: AuthenticatedUser): Promise<CertificateFile> {
    const found = await this.certificates.loadVisible(organizationId, id, user);
    if (!found) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    const file = await this.certificates.signedFileOf(found.row);
    if (!file) throw new NotFoundException(SIGNED_NOT_FOUND);
    return file;
  }

  private async findStaffScoped(organizationId: number, id: number, user: AuthenticatedUser) {
    const scope = await this.unitScope.resolve(user, organizationId);
    const row = await this.prisma.certificate.findFirst({
      where: { id, organizationId, student: unitScopeFilter(scope) },
      select: { id: true, studentId: true },
    });
    if (!row) throw new NotFoundException(CERTIFICATE_NOT_FOUND);
    return row;
  }

  private async readView(organizationId: number, id: number) {
    const row = await this.prisma.certificate.findFirstOrThrow({ where: { id, organizationId }, include: CERT_INCLUDE, omit: OMIT_SNAPSHOT });
    return toCertificateView(row);
  }
}

export function tooLarge(maxBytes: number) {
  const mb = Math.floor((maxBytes / (1024 * 1024)) * 10) / 10;
  return certificateError(HttpStatus.PAYLOAD_TOO_LARGE, CertificateErrorCode.SIGNED_FILE_TOO_LARGE, `O arquivo excede o limite de ${mb} MB.`);
}
