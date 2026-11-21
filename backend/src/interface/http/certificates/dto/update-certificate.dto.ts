import { IsDateString, IsInt, IsOptional, IsString, IsUrl, Min, MinLength, ValidateIf } from 'class-validator';

/** studentId/studentGraduationId nunca mudam num certificado já emitido — corrigir o aluno
 * errado é apagar e emitir de novo (evita reescrever a autoria de um documento já
 * potencialmente compartilhado via QR Code).
 *
 * Limpar campo: só `fileUrl` aceita null. `title` é obrigatório e `issuedAt` é sempre preenchido
 * na emissão (create usa agora) e é exibido na verificação pública — por regra de negócio não se
 * limpa: ausente = não muda; null = 400.
 *
 * `toLevelId` e `eventId` (preparação em lote) só mudam em RASCUNHO (liberado = 409 CERTIFICATE_RELEASED); null limpa. */
export class UpdateCertificateDto {
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @MinLength(2)
  title?: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsDateString()
  issuedAt?: string;

  @IsOptional()
  @IsUrl()
  fileUrl?: string | null;

  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  toLevelId?: number | null;

  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  eventId?: number | null;
}
