import { CertificateStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, Min } from 'class-validator';
import { PageQueryDto } from '../../../../shared/pagination/pagination';

/** Filtros de GET /certificates: aluno, intervalo de emissão (from/to, datas civis inclusivas), `q` (título, código de
 * verificação ou nome do aluno) e, na preparação em lote (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5): `status`, `eventId`
 * e `signed=true|false` (com/sem arquivo assinado). */
export class ListCertificatesQueryDto extends PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  studentId?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsEnum(CertificateStatus, { message: `status deve ser um de: ${Object.values(CertificateStatus).join(', ')}.` })
  status?: CertificateStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  eventId?: number;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsIn(['true', 'false'], { message: 'signed deve ser true ou false.' })
  signed?: 'true' | 'false';
}
