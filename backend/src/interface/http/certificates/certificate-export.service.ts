import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { randomUUID } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { once } from 'node:events';
import { UnitScopeService, scopeAllows, unitScopeFilter } from '../../../shared/access/unit-scope';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { CertificateErrorCode, certificateError } from './certificate-errors';
import { signedExtensionOf, CERT_PDF_INCLUDE, CertificatesService } from './certificates.service';
import { zipEntryName, zipFileName } from './certificate-zip';
import { CERTIFICATE_BULK_LIMIT } from './dto/bulk-create-certificates.dto';
import { ExportCertificatesQueryDto } from './dto/export-certificates-query.dto';

/**
 * Teto do tamanho do ZIP (soma dos arquivos): os assinados podem ter até 10 MB cada (300 x 10 MB = 3 GB). Acima disto o item entra em
 * `X-Certificates-Skipped` em vez de estourar o disco/tempo. O ZIP vai para um arquivo temporário (nunca fica inteiro na memória).
 */
export const EXPORT_MAX_BYTES = 1024 * 1024 * 1024;

export interface CertificateZip {
  /** Arquivo temporário do ZIP (0600): quem consome DEVE chamar `cleanup()` ao terminar de enviar. */
  path: string;
  filename: string;
  included: number;
  skipped: number;
  cleanup: () => Promise<void>;
}

/** Dia (aaaa-mm-dd) no fuso do grupo. */
function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * ZIP dos certificados (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §6): seleção por `ids` OU filtros `eventId`/`status` (teto 300; acima = 409
 * BULK_LIMIT antes de gerar qualquer coisa), versão `gerado` (PDF de cada um) ou `assinado` (só os que têm arquivo assinado; os demais
 * entram em `skipped`). Um item por vez (memória limitada); falha em um item não derruba o ZIP. Só a EQUIPE (`certificates:view`, com o
 * escopo de unidade) — o aluno nunca chega aqui. Auditoria sem nomes: só contagens e filtros.
 */
@Injectable()
export class CertificateExportService {
  private readonly logger = new Logger(CertificateExportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly unitScope: UnitScopeService,
    private readonly audit: AuditService,
    private readonly certificates: CertificatesService,
  ) {}

  /** `signal` abortado (cliente desistiu): para a geração, fecha o arquivo e apaga o temporário. */
  async export(organizationId: number, user: AuthenticatedUser, query: ExportCertificatesQueryDto, signal?: AbortSignal): Promise<CertificateZip> {
    const versao = query.versao ?? 'gerado';
    const scope = await this.unitScope.resolve(user, organizationId);

    const ids = query.ids ? [...new Set(query.ids)] : undefined;
    if (ids && ids.length > CERTIFICATE_BULK_LIMIT) throw bulkLimit();

    let eventTitle: string | null = null;
    if (query.eventId !== undefined) {
      const event = await this.prisma.event.findFirst({ where: { id: query.eventId, organizationId }, select: { title: true, unitId: true } });
      if (!event || !scopeAllows(scope, event.unitId)) throw new NotFoundException('Evento não encontrado.');
      eventTitle = event.title;
    }
    const where: Prisma.CertificateWhereInput = {
      organizationId,
      student: unitScopeFilter(scope),
      ...(ids ? { id: { in: ids } } : {}),
      ...(query.eventId !== undefined ? { eventId: query.eventId } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
    };
    const total = await this.prisma.certificate.count({ where });
    if (total > CERTIFICATE_BULK_LIMIT) throw bulkLimit();
    if (total === 0) throw nothingToExport('Nenhum certificado encontrado para exportar.');

    const selected = await this.prisma.certificate.findMany({
      where,
      select: { id: true },
      orderBy: [{ student: { name: 'asc' } }, { id: 'asc' }],
      take: CERTIFICATE_BULK_LIMIT,
    });

    const tmpPath = path.join(os.tmpdir(), `gingapp-cert-${randomUUID()}.zip`);
    // Idempotente; tenta de novo se o arquivo ainda estiver aberto (Windows: EBUSY/EPERM até o stream fechar).
    let cleaned = false;
    const cleanup = async () => {
      if (cleaned) return;
      cleaned = true;
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          await fs.unlink(tmpPath);
          return;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'ENOENT') return;
          if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') {
            this.logger.warn(`Não foi possível apagar o ZIP temporário: ${(error as Error).message}`);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      this.logger.warn('Não foi possível apagar o ZIP temporário (arquivo em uso).');
    };
    let included = 0;
    let skipped = 0;
    let out: ReturnType<typeof createWriteStream> | null = null;
    try {
      out = createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 });
      const stream = out;
      const failure: { write: Error | null; zip: Error | null } = { write: null, zip: null };
      stream.on('error', (error) => {
        failure.write = error;
      });
      const pending: Uint8Array[] = [];
      const zip = new Zip((error, chunk) => {
        if (error) failure.zip = error;
        else pending.push(chunk);
      });
      const flush = async () => {
        for (const chunk of pending.splice(0)) {
          if (!stream.write(chunk)) await once(stream, 'drain');
        }
        if (failure.write) throw failure.write;
        if (failure.zip) throw failure.zip;
      };

      let totalBytes = 0;
      for (let i = 0; i < selected.length; i++) {
        if (signal?.aborted) throw new Error('Exportação cancelada pelo cliente.');
        try {
          const entry = await this.entryFor(organizationId, selected[i].id, versao, i + 1);
          if (!entry || totalBytes + entry.data.length > EXPORT_MAX_BYTES) {
            skipped += 1;
            continue;
          }
          totalBytes += entry.data.length;
          // PDF gerado comprime pouco (nível baixo = rápido); o assinado já vem comprimido (só guarda).
          const file = versao === 'gerado' ? new ZipDeflate(entry.name, { level: 1 }) : new ZipPassThrough(entry.name);
          zip.add(file);
          file.push(entry.data, true);
          await flush();
          included += 1;
        } catch (error) {
          skipped += 1;
          this.logger.warn(`Certificado ${selected[i].id} ficou fora do ZIP: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      zip.end();
      await flush();
      await new Promise<void>((resolve, reject) => {
        stream.once('error', reject);
        stream.end(() => resolve());
      });
      if (signal?.aborted) throw new Error('Exportação cancelada pelo cliente.');
      if (included === 0) {
        await cleanup();
        throw nothingToExport(
          versao === 'assinado' ? 'Nenhum dos certificados selecionados tem arquivo assinado.' : 'Não foi possível gerar nenhum certificado do lote.',
        );
      }
    } catch (error) {
      out?.destroy(); // fecha o descritor antes de apagar
      await cleanup();
      throw error;
    }

    await this.audit.record({
      organizationId,
      action: AuditAction.CERTIFICATE_EXPORT,
      entity: AuditEntity.CERTIFICATE,
      entityId: query.eventId ?? 0,
      meta: { included, skipped, versao, eventId: query.eventId ?? null, status: query.status ?? null, byIds: ids !== undefined },
    });
    const orgName = eventTitle ?? (await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } })).name;
    return { path: tmpPath, filename: zipFileName(orgName, todayInSaoPaulo()), included, skipped, cleanup };
  }

  /** Arquivo e nome da entrada de UM certificado; null = fica de fora (sem assinado / arquivo ausente). Lança se o PDF falhar. */
  private async entryFor(organizationId: number, id: number, versao: 'gerado' | 'assinado', position: number): Promise<{ name: string; data: Buffer } | null> {
    const row = await this.prisma.certificate.findFirst({ where: { id, organizationId }, include: CERT_PDF_INCLUDE });
    if (!row) return null;
    if (versao === 'assinado') {
      if (!row.signedStorageKey) return null;
      const file = await this.certificates.signedFileOf(row);
      if (!file) return null;
      return { name: zipEntryName(position, row.student.name, row.verificationCode, signedExtensionOf(row.signedMime)), data: file.buffer };
    }
    const rendered = await this.certificates.render(row, true);
    return { name: zipEntryName(position, row.student.name, row.verificationCode, 'pdf'), data: rendered.buffer };
  }
}

function bulkLimit() {
  return certificateError(
    HttpStatus.CONFLICT,
    CertificateErrorCode.BULK_LIMIT,
    `A exportação aceita no máximo ${CERTIFICATE_BULK_LIMIT} certificados por vez; use um filtro mais específico.`,
  );
}

function nothingToExport(message: string) {
  return certificateError(HttpStatus.NOT_FOUND, CertificateErrorCode.EXPORT_EMPTY, message);
}
