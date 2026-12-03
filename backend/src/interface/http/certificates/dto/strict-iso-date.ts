import { applyDecorators } from '@nestjs/common';
import { IsISO8601, Matches } from 'class-validator';

/** Maior inteiro do INT4 do Postgres: ids/chaves estrangeiras acima disso viram 400 já no DTO (nunca 500 no banco). */
export const INT4_MAX = 2_147_483_647;

/** Só a forma "extensa" `AAAA-MM-DD` com hora opcional (`T...` e fuso opcionais). */
const EXTENDED_ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
export const ISO_DATE_MESSAGE = 'Informe uma data válida no formato AAAA-MM-DD (ou AAAA-MM-DDThh:mm:ssZ).';

/**
 * Data de certificado (`issuedAt`, `from`, `to`): ISO 8601 ESTRITA. `@IsDateString` aceita formas que o `Date` do JS não lê
 * (`2026-W01-1`, `2026-123`, `20261231`) e viravam `Invalid Date` (500); o `strict` recusa dia inexistente (`2026-02-30`, que o
 * `Date` silenciosamente moveria para 02 de março) e o `Matches` limita à forma extensa.
 */
export function IsStrictIsoDate() {
  return applyDecorators(Matches(EXTENDED_ISO, { message: ISO_DATE_MESSAGE }), IsISO8601({ strict: true, strictSeparator: true }, { message: ISO_DATE_MESSAGE }));
}
