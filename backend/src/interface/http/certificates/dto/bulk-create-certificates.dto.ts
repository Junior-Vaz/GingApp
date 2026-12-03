import { CertificateStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { INT4_MAX, IsStrictIsoDate } from './strict-iso-date';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Teto de certificados por lote (409 BULK_LIMIT acima); o DTO só barra o absurdo (400) para não processar listas gigantes. */
export const CERTIFICATE_BULK_LIMIT = 300;
const BULK_HARD_MAX = 2000;

export class BulkCertificateItemDto {
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  studentId!: number;

  /** Corda que o aluno vai receber; omitido = a sugerida (nextLevelFor). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  toLevelId?: number;

  /** Graduação concedida a que este certificado se refere (opcional; precisa ser do aluno). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  studentGraduationId?: number;
}

/** POST /certificates/bulk (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5). */
export class BulkCreateCertificatesDto {
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'title deve ter ao menos 2 caracteres.' })
  @MaxLength(200, { message: 'title deve ter no máximo 200 caracteres.' })
  title!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  eventId?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  templateId?: number;

  @IsOptional()
  @IsStrictIsoDate()
  issuedAt?: string;

  @IsOptional()
  @IsEnum(CertificateStatus, { message: `status deve ser um de: ${Object.values(CertificateStatus).join(', ')}.` })
  status?: CertificateStatus;

  @IsArray({ message: 'items deve ser uma lista.' })
  @ArrayMinSize(1, { message: 'Informe ao menos um aluno em items.' })
  @ArrayMaxSize(BULK_HARD_MAX, { message: 'items tem itens demais.' })
  @ValidateNested({ each: true })
  @Type(() => BulkCertificateItemDto)
  items!: BulkCertificateItemDto[];
}
