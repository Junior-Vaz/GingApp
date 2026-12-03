import { CertificateStatus } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, IsUrl, Max, Min, MinLength } from 'class-validator';
import { INT4_MAX, IsStrictIsoDate } from './strict-iso-date';

export class CreateCertificateDto {
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  studentId!: number;

  @IsString()
  @MinLength(2)
  title!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  studentGraduationId?: number;

  @IsOptional()
  @IsStrictIsoDate()
  issuedAt?: string;

  @IsOptional()
  @IsUrl()
  fileUrl?: string;

  /** Modelo de certificado do grupo (docs/CONTRATO_CERTIFICADOS_MODELOS.md secao 7). Omitido = padrão do uso ou o clássico. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  templateId?: number;

  /** Preparação em lote (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §4): omitido = LIBERADO (comportamento de sempre); `DRAFT` cria rascunho. */
  @IsOptional()
  @IsEnum(CertificateStatus, { message: `status deve ser um de: ${Object.values(CertificateStatus).join(', ')}.` })
  status?: CertificateStatus;
}
