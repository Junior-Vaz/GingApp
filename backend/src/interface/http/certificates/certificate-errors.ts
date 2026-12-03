import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Códigos de erro da preparação de certificados (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5.2). Formato igual ao dos modelos:
 * `{ statusCode, error, code, message }`.
 */
export const CertificateErrorCode = {
  CERTIFICATE_RELEASED: 'CERTIFICATE_RELEASED',
  CERTIFICATE_DUPLICATE_EVENT: 'CERTIFICATE_DUPLICATE_EVENT',
  STUDENT_ANONYMIZED: 'STUDENT_ANONYMIZED',
  BULK_LIMIT: 'BULK_LIMIT',
  /** Outro lote/liberação mexeu nos mesmos certificados ao mesmo tempo (deadlock/conflito): tente de novo. */
  BULK_CONFLICT: 'BULK_CONFLICT',
  EXPORT_EMPTY: 'EXPORT_EMPTY',
  SIGNED_FILE_REQUIRED: 'SIGNED_FILE_REQUIRED',
  SIGNED_FILE_TOO_LARGE: 'SIGNED_FILE_TOO_LARGE',
  SIGNED_FILE_UNSUPPORTED: 'SIGNED_FILE_UNSUPPORTED',
  SIGNED_QUOTA_EXCEEDED: 'SIGNED_QUOTA_EXCEEDED',
  SIGNED_PROCESSING_UNAVAILABLE: 'SIGNED_PROCESSING_UNAVAILABLE',
} as const;

export type CertificateErrorCodeValue = (typeof CertificateErrorCode)[keyof typeof CertificateErrorCode];

const ERROR_NAMES: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'Payload Too Large',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'Unsupported Media Type',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'Service Unavailable',
};

export function certificateError(status: HttpStatus, code: CertificateErrorCodeValue, message: string): HttpException {
  return new HttpException({ statusCode: status, error: ERROR_NAMES[status] ?? 'Error', code, message }, status);
}

/**
 * Deadlock (40P01) ou falha de serialização (40001) do Postgres — o Prisma os expõe como P2034 ou, em consulta crua, só na mensagem —
 * viram 409 BULK_CONFLICT em português (o cliente tenta de novo). Qualquer outro erro = null (segue o tratamento normal).
 */
export function batchConflictOf(error: unknown): HttpException | null {
  const message = error instanceof Error ? error.message : String(error);
  const isConflict =
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') || /deadlock detected|40P01|40001|could not serialize access/i.test(message);
  if (!isConflict) return null;
  return certificateError(
    HttpStatus.CONFLICT,
    CertificateErrorCode.BULK_CONFLICT,
    'Outro lote mexeu nos mesmos certificados ao mesmo tempo. Tente de novo.',
  );
}
