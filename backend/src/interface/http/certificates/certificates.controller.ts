import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { sendPage } from '../../../shared/pagination/pagination';
import { ListCertificatesQueryDto } from './dto/list-certificates-query.dto';
import { CurrentOrganization } from '../../../shared/decorators/current-organization.decorator';
import { CurrentUser } from '../../../shared/decorators/current-user.decorator';
import { CanAccess } from '../../../shared/decorators/can-access.decorator';
import { RequireFeature } from '../../../shared/decorators/require-feature.decorator';
import { perUserOrIp } from '../../../shared/guards/throttle-limits';
import { UserThrottlerGuard } from '../../../shared/guards/user-throttler.guard';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { CertificatesService, CertificateFile } from './certificates.service';
import { CertificatePreparationService } from './certificate-preparation.service';
import { CertificateSignedService, SignedUpload } from './certificate-signed.service';
import { CertificateExportService } from './certificate-export.service';
import { CertificateSignedUploadErrorInterceptor } from './certificate-signed-upload.interceptor';
import { certificateSignedMaxBytes } from './certificate-signed-storage';
import { BulkCreateCertificatesDto } from './dto/bulk-create-certificates.dto';
import { BulkDeleteCertificatesDto, BulkUpdateCertificatesDto, RegenerateCertificatesDto } from './dto/bulk-certificate-edit.dto';
import { CreateCertificateDto } from './dto/create-certificate.dto';
import { ExportCertificatesQueryDto } from './dto/export-certificates-query.dto';
import { PrepareCandidatesQueryDto } from './dto/prepare-candidates-query.dto';
import { ReleaseCertificatesDto } from './dto/release-certificates.dto';
import { UpdateCertificateDto } from './dto/update-certificate.dto';

/** ZIP de certificados (gera dezenas de PDFs): 5/min por usuário (CERT_EXPORT_THROTTLE_LIMIT) e 60/min por IP (CERT_EXPORT_IP_THROTTLE_LIMIT). */
const EXPORT_THROTTLE = perUserOrIp('CERT_EXPORT_THROTTLE_LIMIT', 5, 'CERT_EXPORT_IP_THROTTLE_LIMIT', 60);

/** Enviar o assinado (sharp + disco): 20/min por usuário, como o upload comum (CERT_SIGNED_THROTTLE_LIMIT), e 120/min por IP (CERT_SIGNED_IP_THROTTLE_LIMIT). */
const SIGNED_THROTTLE = perUserOrIp('CERT_SIGNED_THROTTLE_LIMIT', 20, 'CERT_SIGNED_IP_THROTTLE_LIMIT', 120);

/** Editar/regenerar/excluir rascunhos em lote: 20/min por usuário (CERT_BULK_EDIT_THROTTLE_LIMIT) e 200/min por IP (CERT_BULK_EDIT_IP_THROTTLE_LIMIT). */
const BULK_EDIT_THROTTLE = perUserOrIp('CERT_BULK_EDIT_THROTTLE_LIMIT', 20, 'CERT_BULK_EDIT_IP_THROTTLE_LIMIT', 200);

/** Cabeçalhos de arquivo privado servido pela API autenticada: sem cache, sem sniffing, CSP sandbox, CORP same-origin. */
function sendFile(res: Response, file: CertificateFile): StreamableFile {
  res.set({
    'Content-Type': file.contentType,
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  return new StreamableFile(file.buffer);
}

/**
 * Certificados. ORDEM DAS ROTAS: as estáticas (`prepare/candidates`, `bulk`, `release`, `bulk-delete`, `bulk-update`, `regenerate`,
 * `export`, `me`) vêm ANTES de `:id`
 * (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5) — senão `/certificates/export` cairia em `:id` e o ParseIntPipe responderia 400.
 */
@RequireFeature('certificates')
@Controller('certificates')
export class CertificatesController {
  constructor(
    private readonly certificatesService: CertificatesService,
    private readonly preparation: CertificatePreparationService,
    private readonly signed: CertificateSignedService,
    private readonly exporter: CertificateExportService,
  ) {}

  @Get()
  @CanAccess('certificates', 'view')
  async findAll(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCertificatesQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendPage(res, await this.certificatesService.findAll(organizationId, query, user));
  }

  // ---- Rotas estáticas (antes de `:id`) ----

  @Get('prepare/candidates')
  @CanAccess('certificates', 'view')
  candidates(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PrepareCandidatesQueryDto,
  ) {
    return this.preparation.candidates(organizationId, query, user);
  }

  @Post('bulk')
  @CanAccess('certificates', 'create')
  bulk(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BulkCreateCertificatesDto,
  ) {
    return this.preparation.bulkCreate(organizationId, dto, user);
  }

  @Post('release')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'edit')
  release(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReleaseCertificatesDto,
  ) {
    return this.preparation.release(organizationId, dto, user);
  }

  /**
   * Excluir RASCUNHOS em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md §2.1). Mesma permissão da exclusão de um certificado
   * (`certificates:delete`): quem não pode apagar um por vez também não apaga em lote.
   */
  @Post('bulk-delete')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'delete')
  @UseGuards(UserThrottlerGuard)
  @Throttle(BULK_EDIT_THROTTLE)
  bulkDelete(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BulkDeleteCertificatesDto,
  ) {
    return this.preparation.bulkDelete(organizationId, dto, user);
  }

  /** Editar RASCUNHOS em lote (§2.2): título, data, evento, corda destino e/ou modelo. */
  @Post('bulk-update')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'edit')
  @UseGuards(UserThrottlerGuard)
  @Throttle(BULK_EDIT_THROTTLE)
  bulkUpdate(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BulkUpdateCertificatesDto,
  ) {
    return this.preparation.bulkUpdate(organizationId, dto, user);
  }

  /** Regenerar RASCUNHOS (§2.3): refaz a cópia do desenho e as cordas atual/próxima; título/data/evento ficam. */
  @Post('regenerate')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'edit')
  @UseGuards(UserThrottlerGuard)
  @Throttle(BULK_EDIT_THROTTLE)
  regenerate(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegenerateCertificatesDto,
  ) {
    return this.preparation.regenerate(organizationId, dto, user);
  }

  /** ZIP (gerado ou assinado). O arquivo temporário é apagado quando a resposta termina (ou o cliente desiste). */
  @Get('export')
  @CanAccess('certificates', 'view')
  @UseGuards(UserThrottlerGuard)
  @Throttle(EXPORT_THROTTLE)
  async export(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExportCertificatesQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    // Cliente que desiste (fecha a conexão): para a geração e/ou o envio e apaga o temporário. O 'close' do read stream NÃO chega quando o
    // Nest faz o pipe e a resposta é destruída, então o gatilho é o 'close' da RESPOSTA.
    const abort = new AbortController();
    res.once('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const zip = await this.exporter.export(organizationId, user, query, abort.signal);
    if (abort.signal.aborted || res.destroyed) {
      await zip.cleanup();
      throw new Error('Cliente desconectou antes do envio do ZIP.');
    }
    const stream = createReadStream(zip.path);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      stream.destroy(); // solta o descritor (no Windows o unlink falha com o arquivo aberto)
      void zip.cleanup();
    };
    stream.once('close', finish);
    stream.once('error', finish);
    res.once('close', finish);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${zip.filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Certificates-Included': String(zip.included),
      'X-Certificates-Skipped': String(zip.skipped),
    });
    return new StreamableFile(stream);
  }

  /** Sem @CanAccess: escopado por construção aos alunos do próprio usuário (nunca à
   * organização inteira) — ver CertificatesService.findMine. Só LIBERADOS. Precisa vir antes de `:id`. */
  @Get('me')
  findMine(@CurrentOrganization() organizationId: number, @CurrentUser('id') userId: number) {
    return this.certificatesService.findMine(organizationId, userId);
  }

  // ---- Rotas por id ----

  /** Arquivo do certificado. Sem @CanAccess: o service decide (equipe com `certificates:view` = o gerado; aluno/responsável = o assinado, se houver). */
  @Get(':id/pdf')
  async pdf(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return sendFile(res, await this.certificatesService.buildPdf(organizationId, id, user));
  }

  /** O arquivo assinado (equipe com `view`; aluno só se LIBERADO). Sem @CanAccess: o service decide. */
  @Get(':id/signed')
  async getSigned(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return sendFile(res, await this.signed.read(organizationId, id, user));
  }

  /** Multipart, campo `file` (PDF/JPEG/PNG/WebP até CERT_SIGNED_MAX_MB). Envia ou substitui; devolve o certificado. */
  @Post(':id/signed')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'edit')
  @UseGuards(UserThrottlerGuard)
  @Throttle(SIGNED_THROTTLE)
  @UseInterceptors(
    CertificateSignedUploadErrorInterceptor,
    // +1: o arquivo de exatamente o limite passa; só o que o excede é cortado (o service também confere o tamanho).
    FileInterceptor('file', { limits: { fileSize: certificateSignedMaxBytes() + 1, files: 1, fields: 5 } }),
  )
  uploadSigned(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: SignedUpload | undefined,
  ) {
    return this.signed.upload(organizationId, id, user, file);
  }

  @Delete(':id/signed')
  @HttpCode(HttpStatus.NO_CONTENT)
  @CanAccess('certificates', 'edit')
  async removeSigned(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    await this.signed.remove(organizationId, id, user);
  }

  @Post(':id/release')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'edit')
  releaseOne(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.preparation.releaseOne(organizationId, id, user);
  }

  @Post(':id/unrelease')
  @HttpCode(HttpStatus.OK)
  @CanAccess('certificates', 'edit')
  unreleaseOne(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.preparation.unreleaseOne(organizationId, id, user);
  }

  @Get(':id')
  @CanAccess('certificates', 'view')
  findOne(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.certificatesService.findOne(organizationId, id, user);
  }

  @Post()
  @CanAccess('certificates', 'create')
  create(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCertificateDto,
  ) {
    return this.certificatesService.create(organizationId, dto, user);
  }

  @Patch(':id')
  @CanAccess('certificates', 'edit')
  update(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCertificateDto,
  ) {
    return this.certificatesService.update(organizationId, id, dto, user);
  }

  @Delete(':id')
  @CanAccess('certificates', 'delete')
  remove(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.certificatesService.remove(organizationId, id, user);
  }
}
