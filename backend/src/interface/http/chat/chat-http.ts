import { ArgumentsHost, CanActivate, Catch, ExceptionFilter, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { UserType } from '@prisma/client';
import type { Response } from 'express';
import { AuthenticatedRequest } from '../../../shared/interfaces/authenticated-request.interface';
import { envNumber, perUserOrIp } from '../../../shared/guards/throttle-limits';
import { chatForbidden, ChatErrorCode } from './chat-errors';
import { isChatModerator } from './chat-rules';

/**
 * Corpo de erro com `code` estavel em TODAS as rotas do chat: 400 do ValidationPipe/ParseIntPipe (sem code) -> CHAT_VALIDATION;
 * 403 sem code (MestreOnlyGuard) -> CHAT_FORBIDDEN; 413/415 do multer/upload -> CHAT_FILE_TOO_LARGE / CHAT_FILE_TYPE_NOT_ALLOWED; 429 do throttler -> CHAT_TOO_MANY_REQUESTS. O resto
 * passa como veio (mesmo formato padrao do Nest). Em 304/204 nao ha corpo.
 */
@Catch(HttpException)
export class ChatExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception.getStatus();
    const raw = exception.getResponse();
    const body: Record<string, unknown> = typeof raw === 'object' && raw !== null ? { ...(raw as Record<string, unknown>) } : { statusCode: status, message: String(raw) };
    if (!body.code) {
      if (status === HttpStatus.BAD_REQUEST) {
        body.code = ChatErrorCode.CHAT_VALIDATION;
      } else if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
        Object.assign(body, { statusCode: 413, error: 'Payload Too Large', code: ChatErrorCode.CHAT_FILE_TOO_LARGE });
        if (typeof body.message !== 'string' || body.message.length === 0) body.message = 'A imagem passa do limite de tamanho.';
      } else if (status === HttpStatus.FORBIDDEN) {
        // Rotas so do MESTRE (MestreOnlyGuard) respondem 403 sem code: o app trata tudo por code.
        body.code = ChatErrorCode.CHAT_FORBIDDEN;
      } else if (status === HttpStatus.UNSUPPORTED_MEDIA_TYPE) {
        Object.assign(body, { statusCode: 415, error: 'Unsupported Media Type', code: ChatErrorCode.CHAT_FILE_TYPE_NOT_ALLOWED });
      } else if (status === HttpStatus.TOO_MANY_REQUESTS) {
        Object.assign(body, { statusCode: 429, error: 'Too Many Requests', code: ChatErrorCode.CHAT_TOO_MANY_REQUESTS, message: 'Muitas tentativas. Aguarde um minuto.' });
      }
    }
    res.status(status).json(body);
  }
}

/** Rotas de moderacao: MESTRE/PROFESSOR/INSTRUTOR do grupo. 403 antes do corpo. */
@Injectable()
export class ChatModeratorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    const ok = !!user && user.userType === UserType.MEMBER && user.organizationId != null && isChatModerator(user.role);
    if (!ok) throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você não tem permissão para moderar o chat.');
    return true;
  }
}

/** Escritas (mensagem, reacao, denuncia, "li ate aqui", apagar): 40/min por USUARIO e 400/min por IP. Envs lidas a cada pedido. */
export const CHAT_WRITE_THROTTLE = perUserOrIp('CHAT_WRITE_THROTTLE_LIMIT', 40, 'CHAT_WRITE_IP_THROTTLE_LIMIT', 400);
/** Upload de figurinha (so o MESTRE): 10/min por usuario. */
export const CHAT_UPLOAD_THROTTLE = perUserOrIp('CHAT_UPLOAD_THROTTLE_LIMIT', 10, 'CHAT_UPLOAD_IP_THROTTLE_LIMIT', 120);

/**
 * Teto por IP FOLGADO das rotas de POLLING (CHAT_POLL_IP_THROTTLE_LIMIT, padrao 6000/min). O ThrottlerGuard global conta por IP (600/min) ANTES do login: uma turma inteira atras do mesmo
 * Wi-Fi (ou NAT da escola) estouraria so com o polling de 4 s. O `@SkipThrottle()` do pacote pularia TAMBEM o guard por usuario
 * (os dois leem o mesmo metadado), entao aqui o limite por IP e 10x o global (a turma atras do mesmo NAT cabe; flood sem token ainda leva 429) e o que manda e o limite POR USUARIO
 * (UserThrottlerGuard, depois do login). Provado em test/chat.e2e-spec.ts (mais de 600 pedidos do mesmo IP, usuarios diferentes, sem 429).
 */
/** Teto por IP do polling ANTES do login: 10x o global (600), para uma turma atras do mesmo NAT caber e um flood sem token ainda levar 429 (CHAT_POLL_IP_THROTTLE_LIMIT). */
const pollIpLimit = (): number => envNumber('CHAT_POLL_IP_THROTTLE_LIMIT', 6000);
const perUserOnly = (userEnv: string, userDefault: number) => ({
  default: {
    ttl: 60_000,
    limit: (ctx: ExecutionContext): number =>
      ctx.switchToHttp().getRequest<{ user?: unknown }>().user ? envNumber(userEnv, userDefault) : pollIpLimit(),
  },
});

/** GET /chat/messages (janela ao vivo): 40/min por usuario (CHAT_READ_THROTTLE_LIMIT) e teto folgado por IP (CHAT_POLL_IP_THROTTLE_LIMIT). */
export const CHAT_READ_THROTTLE = perUserOnly('CHAT_READ_THROTTLE_LIMIT', 40);
/** GET /chat/unread: 20/min por usuario (CHAT_UNREAD_THROTTLE_LIMIT) e o mesmo teto folgado por IP. */
export const CHAT_UNREAD_THROTTLE = perUserOnly('CHAT_UNREAD_THROTTLE_LIMIT', 20);
