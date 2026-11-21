import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Códigos de erro da preparação de certificados (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5.2). Formato igual ao dos modelos:
 * `{ statusCode, error, code, message }`.
 */
export const CertificateErrorCode = {
  CERTIFICATE_RELEASED: 'CERTIFICATE_RELEASED',
  CERTIFICATE_DUPLICATE_EVENT: 'CERTIFICATE_DUPLICATE_EVENT',
  STUDENT_ANONYMIZED: 'STUDENT_ANONYMIZED',
  BULK_LIMIT: 'BULK_LIMIT',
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
