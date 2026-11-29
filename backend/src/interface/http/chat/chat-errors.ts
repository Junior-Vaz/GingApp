import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';

/** Codigos estaveis (`code` do corpo de erro) do chat (docs/CONTRATO_CHAT.md), usados pelo app, painel e admin. */
export const ChatErrorCode = {
  CHAT_DISABLED: 'CHAT_DISABLED',
  CHAT_READ_ONLY: 'CHAT_READ_ONLY',
  CHAT_MUTED: 'CHAT_MUTED',
  CHAT_SLOW_MODE: 'CHAT_SLOW_MODE',
  CHAT_DUPLICATE: 'CHAT_DUPLICATE',
  CHAT_CONTACT_INFO: 'CHAT_CONTACT_INFO',
  CHAT_BLOCKED_WORD: 'CHAT_BLOCKED_WORD',
  CHAT_VALIDATION: 'CHAT_VALIDATION',
  CHAT_NOT_FOUND: 'CHAT_NOT_FOUND',
  CHAT_FORBIDDEN: 'CHAT_FORBIDDEN',
  CHAT_MODERATION_NOT_ALLOWED: 'CHAT_MODERATION_NOT_ALLOWED',
  CHAT_INVALID_CURSOR: 'CHAT_INVALID_CURSOR',
  CHAT_INVALID_STATE: 'CHAT_INVALID_STATE',
  CHAT_STICKER_LIMIT: 'CHAT_STICKER_LIMIT',
  CHAT_REACTION_LIMIT: 'CHAT_REACTION_LIMIT',
  CHAT_FILE_TOO_LARGE: 'CHAT_FILE_TOO_LARGE',
  CHAT_FILE_TYPE_NOT_ALLOWED: 'CHAT_FILE_TYPE_NOT_ALLOWED',
  CHAT_TOO_MANY_REQUESTS: 'CHAT_TOO_MANY_REQUESTS',
} as const;

type Extra = Record<string, unknown>;

export function chatForbidden(code: string, message: string, extra: Extra = {}): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, error: 'Forbidden', code, message, ...extra });
}

/** 400 com `code` estavel. */
export function chatBadRequest(code: string, message: string, extra: Extra = {}): BadRequestException {
  return new BadRequestException({ statusCode: 400, error: 'Bad Request', code, message, ...extra });
}

export function chatValidation(message: string): BadRequestException {
  return chatBadRequest(ChatErrorCode.CHAT_VALIDATION, message);
}

export function chatConflict(code: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, error: 'Conflict', code, message });
}

/** 429 com `code` e, quando ha, `retryAfterMs` (slow mode / duplicata). */
export function chatTooMany(code: string, message: string, extra: Extra = {}): HttpException {
  return new HttpException({ statusCode: 429, error: 'Too Many Requests', code, message, ...extra }, HttpStatus.TOO_MANY_REQUESTS);
}

/** 404 IDENTICO para mensagem/figurinha inexistente, de outro grupo ou fora do estado esperado (nao enumeravel). */
export function chatNotFound(): NotFoundException {
  return new NotFoundException({ statusCode: 404, error: 'Not Found', code: ChatErrorCode.CHAT_NOT_FOUND, message: 'Não encontrado.' });
}

export function chatInvalidCursor(): BadRequestException {
  return chatBadRequest(ChatErrorCode.CHAT_INVALID_CURSOR, 'Cursor inválido.');
}
