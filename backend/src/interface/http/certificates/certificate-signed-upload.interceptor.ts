import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { catchError, Observable, throwError } from 'rxjs';
import { certificateSignedMaxBytes } from './certificate-signed-storage';
import { tooLarge } from './certificate-signed.service';

/**
 * Fica ANTES do `FileInterceptor` do arquivo assinado: o multer corta o envio acima do limite com o 413 genérico do Nest (sem `code`);
 * aqui ele vira o 413 do contrato `{ statusCode, error, code: 'SIGNED_FILE_TOO_LARGE', message }`. Qualquer outro erro passa intacto.
 */
@Injectable()
export class CertificateSignedUploadErrorInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        if (error instanceof PayloadTooLargeException) {
          const body = error.getResponse();
          const hasCode = typeof body === 'object' && body !== null && 'code' in body;
          if (!hasCode) return throwError(() => tooLarge(certificateSignedMaxBytes()));
        }
        return throwError(() => error);
      }),
    );
  }
}
