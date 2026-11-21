import { CertificateStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsArray, IsEnum, IsIn, IsInt, IsOptional, Min } from 'class-validator';
import { csvIds } from './prepare-candidates-query.dto';

/** GET /certificates/export (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §6): seleção por `ids` OU filtros `eventId`/`status`. */
export class ExportCertificatesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  eventId?: number;

  @IsOptional()
  @IsEnum(CertificateStatus, { message: `status deve ser um de: ${Object.values(CertificateStatus).join(', ')}.` })
  status?: CertificateStatus;

  /** Sem teto no DTO: acima de 300 o service responde 409 BULK_LIMIT (sem gerar nada). */
  @IsOptional()
  @Transform(csvIds)
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids?: number[];

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsIn(['gerado', 'assinado'], { message: 'versao deve ser gerado ou assinado.' })
  versao?: 'gerado' | 'assinado';
}
