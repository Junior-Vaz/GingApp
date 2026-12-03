import { IsInt, IsOptional, IsString, IsUrl, Max, Min, MinLength, ValidateIf } from 'class-validator';
import { INT4_MAX, IsStrictIsoDate } from './strict-iso-date';

/** studentId/studentGraduationId nunca mudam num certificado já emitido — corrigir o aluno
 * errado é apagar e emitir de novo (evita reescrever a autoria de um documento já
 * potencialmente compartilhado via QR Code).
 *
 * Limpar campo: só `fileUrl` aceita null. `title` é obrigatório e `issuedAt` é sempre preenchido
 * na emissão (create usa agora) e é exibido na verificação pública — por regra de negócio não se
 * limpa: ausente = não muda; null = 400.
 *
 * `toLevelId`, `eventId` e `templateId` (preparação/edição em lote) só mudam em RASCUNHO (liberado = 409 CERTIFICATE_RELEASED); null limpa
 * corda/evento (o modelo não aceita null). */
export class UpdateCertificateDto {
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @MinLength(2)
  title?: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsStrictIsoDate()
  issuedAt?: string;

  @IsOptional()
  @IsUrl()
  fileUrl?: string | null;

  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  toLevelId?: number | null;

  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  eventId?: number | null;

  /** Troca o modelo (e refaz a cópia do desenho) — só em RASCUNHO (liberado = 409). Docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md §2.4. */
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  templateId?: number;
}
