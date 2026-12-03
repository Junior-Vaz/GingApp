import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsInt,
  IsObject,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { INT4_MAX, IsStrictIsoDate } from './strict-iso-date';

/**
 * Edição / regeneração / exclusão de rascunhos em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md secoes 1 e 2). Corpo estrito
 * (`whitelist` + `forbidNonWhitelisted` globais): chave desconhecida = 400. O teto de 300 certificados por lote (409 BULK_LIMIT) é
 * conferido no service; o DTO só barra o absurdo (400) para não processar listas gigantes.
 */
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const CERTIFICATE_EDIT_HARD_MAX = 2000;

/** `{ ids }` comum às três rotas: 1..N inteiros >= 1 (repetidos são deduplicados no service). */
export class CertificateIdsDto {
  @IsArray({ message: 'ids deve ser uma lista.' })
  @ArrayMinSize(1, { message: 'Informe ao menos um certificado em ids.' })
  @ArrayMaxSize(CERTIFICATE_EDIT_HARD_MAX, { message: 'ids tem itens demais.' })
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(INT4_MAX, { each: true })
  ids!: number[];
}

/** POST /certificates/bulk-delete. */
export class BulkDeleteCertificatesDto extends CertificateIdsDto {}

/** O que o lote altera (pelo menos UMA chave; ausente = não mexe; `null` limpa evento/corda destino). */
export class BulkUpdateChangesDto {
  @ValidateIf((_, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'title deve ter ao menos 2 caracteres.' })
  @MaxLength(120, { message: 'title deve ter no máximo 120 caracteres.' })
  title?: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsStrictIsoDate()
  issuedAt?: string;

  /** `null` = sem evento. */
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  eventId?: number | null;

  /** `null` = sem corda destino. */
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  toLevelId?: number | null;

  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  templateId?: number;
}

/** POST /certificates/bulk-update. */
export class BulkUpdateCertificatesDto extends CertificateIdsDto {
  @IsDefined({ message: 'changes é obrigatório.' })
  @IsObject({ message: 'changes deve ser um objeto.' })
  @ValidateNested()
  @Type(() => BulkUpdateChangesDto)
  changes!: BulkUpdateChangesDto;
}

/** POST /certificates/regenerate. */
export class RegenerateCertificatesDto extends CertificateIdsDto {
  /** Modelo para todos; omitido = o modelo de cada certificado (ou o padrão da finalidade se ele não existir mais). */
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  templateId?: number;

  /** Padrão `true`: refaz corda atual E próxima corda pelos dados de hoje. `false` mantém a corda destino. */
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  recalculateLevels?: boolean;
}
