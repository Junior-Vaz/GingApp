import { CertificateStatus } from '@prisma/client';
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUrl, Min, MinLength } from 'class-validator';

export class CreateCertificateDto {
  @IsInt()
  studentId!: number;

  @IsString()
  @MinLength(2)
  title!: string;

  @IsOptional()
  @IsInt()
  studentGraduationId?: number;

  @IsOptional()
  @IsDateString()
  issuedAt?: string;

  @IsOptional()
  @IsUrl()
  fileUrl?: string;

  /** Modelo de certificado do grupo (docs/CONTRATO_CERTIFICADOS_MODELOS.md secao 7). Omitido = padrão do uso ou o clássico. */
  @IsOptional()
  @IsInt()
  @Min(1)
  templateId?: number;

  /** Preparação em lote (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §4): omitido = LIBERADO (comportamento de sempre); `DRAFT` cria rascunho. */
  @IsOptional()
  @IsEnum(CertificateStatus, { message: `status deve ser um de: ${Object.values(CertificateStatus).join(', ')}.` })
  status?: CertificateStatus;
}
