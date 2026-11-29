import { ChatReportReason, ChatReportStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import {
  CHAT_BODY_INPUT_MAX,
  CHAT_LIVE_LIMIT_MAX,
  CHAT_MUTE_MINUTES_MAX,
  CHAT_MUTE_MINUTES_MIN,
  CHAT_MUTE_REASON_MAX,
  CHAT_REPORT_NOTE_MAX,
  CHAT_SLOW_MODE_MAX_SECONDS,
  CHAT_STICKER_LABEL_MAX,
} from '../chat-rules';

const MAX_INT = 2_147_483_647;

/** PUT /chat/settings (MESTRE). */
export class UpdateChatSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(CHAT_SLOW_MODE_MAX_SECONDS)
  slowModeSeconds?: number;
}

/**
 * GET /chat/messages: sem `before` = janela ao vivo (mais recente, com ETag); com `before=<id>` = pagina mais antiga. `before`
 * fica como texto aqui para um cursor invalido virar 400 CHAT_INVALID_CURSOR (e nao um erro de validacao generico).
 */
export class ChatMessagesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CHAT_LIVE_LIMIT_MAX)
  limit?: number;
}

/** POST /chat/messages: `{type:"TEXT", body}` ou `{type:"STICKER", sticker}`; o service confere qual campo cada tipo exige. */
export class CreateChatMessageDto {
  @IsIn(['TEXT', 'STICKER'])
  type!: 'TEXT' | 'STICKER';

  @IsOptional()
  @IsString()
  @MaxLength(CHAT_BODY_INPUT_MAX)
  body?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sticker?: string;

  /** uuid do app (dedupe de reenvio). */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,40}$/)
  clientMsgId?: string;
}

/** DELETE /chat/messages/:id?reason= (so vale quando um moderador oculta a mensagem de outra pessoa). */
export class DeleteChatMessageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  reason?: string;
}

export class ChatReactionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(16)
  emoji!: string;
}

export class ChatReportDto {
  @IsEnum(ChatReportReason)
  reason!: ChatReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(CHAT_REPORT_NOTE_MAX)
  note?: string;
}

export class ChatReadDto {
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  lastId!: number;
}

export class ModerationReportsQueryDto {
  @IsOptional()
  @IsEnum(ChatReportStatus)
  status?: ChatReportStatus;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ResolveChatReportDto {
  @IsIn(['DISMISS', 'HIDE'])
  action!: 'DISMISS' | 'HIDE';
}

export class ModerationMessagesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cursor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** POST /chat/mutes. `minutes` ausente ou null = sem prazo (ate um moderador desfazer). */
export class MuteChatUserDto {
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  userId!: number;

  @IsOptional()
  @IsInt()
  @Min(CHAT_MUTE_MINUTES_MIN)
  @Max(CHAT_MUTE_MINUTES_MAX)
  minutes?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(CHAT_MUTE_REASON_MAX)
  reason?: string;
}

/** GET /chat/stickers?includeInactive=true (so o MESTRE: devolve tambem as desativadas e a ordem, para o painel). */
export class ChatStickersQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  includeInactive?: 'true' | 'false';
}

/** POST /chat/stickers (multipart: `file` + campo `label`). */
export class CreateChatStickerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(CHAT_STICKER_LABEL_MAX)
  label!: string;
}

export class UpdateChatStickerDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(CHAT_STICKER_LABEL_MAX)
  label?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
