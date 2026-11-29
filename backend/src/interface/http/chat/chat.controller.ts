import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Put, Query, Res, UseFilters, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '../../../shared/decorators/current-user.decorator';
import { MestreOnlyGuard } from '../../../shared/guards/mestre-only.guard';
import { UserThrottlerGuard } from '../../../shared/guards/user-throttler.guard';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import {
  ChatMessagesQueryDto,
  ChatReactionDto,
  ChatReadDto,
  ChatReportDto,
  CreateChatMessageDto,
  DeleteChatMessageQueryDto,
  UpdateChatSettingsDto,
} from './dto/chat.dto';
import { ChatAccessService } from './chat-access';
import { CHAT_READ_THROTTLE, CHAT_UNREAD_THROTTLE, CHAT_WRITE_THROTTLE, ChatExceptionFilter } from './chat-http';
import { ChatModerationService } from './chat-moderation.service';
import { ChatService } from './chat.service';

/**
 * Chat do grupo (docs/CONTRATO_CHAT.md secao 4), para qualquer MEMBRO do grupo do token (RESPONSAVEL so le). organizationId e papel
 * SEMPRE do token. Escritas com throttle por usuario E por IP (CHAT_WRITE_THROTTLE); o polling (GET messages/unread) so por usuario
 * (chat-http.ts explica por que nao ha teto por IP). A moderacao e as figurinhas ficam em controllers proprios.
 */
@Controller('chat')
@UseFilters(ChatExceptionFilter)
export class ChatController {
  constructor(
    private readonly access: ChatAccessService,
    private readonly chat: ChatService,
    private readonly moderation: ChatModerationService,
  ) {}

  @Get('settings')
  async settings(@CurrentUser() user: AuthenticatedUser) {
    return this.chat.getSettings(this.access.viewer(user));
  }

  /** So o MESTRE; vale tambem com o chat desligado (senao ninguem o religaria). */
  @UseGuards(MestreOnlyGuard, UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Put('settings')
  async updateSettings(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateChatSettingsDto) {
    return this.chat.updateSettings(this.access.viewer(user), dto);
  }

  /**
   * Janela ao vivo (sem `before`) com ETag fraca; `If-None-Match` igual = 304 sem corpo. `Cache-Control: private, no-cache` e
   * `Vary: Authorization`: o navegador/proxy nunca serve o corpo de um usuario a outro. Com `before=<id>` = pagina mais antiga, sem ETag.
   */
  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_READ_THROTTLE)
  @Get('messages')
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ChatMessagesQueryDto,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.chat.list(this.access.viewer(user), query, ifNoneMatch);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.vary('Authorization');
    if (result.etag) res.setHeader('ETag', result.etag);
    if (result.notModified) {
      res.status(HttpStatus.NOT_MODIFIED);
      return undefined;
    }
    return result.body;
  }

  /** 201 com a mensagem criada; 200 no replay do mesmo `clientMsgId` (devolve a que ja existe, sem criar outra). */
  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('messages')
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateChatMessageDto, @Res({ passthrough: true }) res: Response) {
    const { created, message } = await this.chat.create(this.access.viewer(user), dto);
    if (!created) res.status(HttpStatus.OK);
    return message;
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Delete('messages/:id')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Query() query: DeleteChatMessageQueryDto) {
    return this.chat.remove(this.access.viewer(user), id, query);
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('messages/:id/reactions')
  @HttpCode(HttpStatus.OK)
  async react(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ChatReactionDto) {
    return this.chat.react(this.access.viewer(user), id, dto.emoji);
  }

  /** `:emoji` vem URL-encoded (o Express decodifica). */
  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Delete('messages/:id/reactions/:emoji')
  async unreact(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Param('emoji') emoji: string) {
    return this.chat.unreact(this.access.viewer(user), id, emoji);
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('messages/:id/report')
  @HttpCode(HttpStatus.OK)
  async report(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ChatReportDto) {
    return this.moderation.report(this.access.viewer(user), id, dto);
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_UNREAD_THROTTLE)
  @Get('unread')
  async unread(@CurrentUser() user: AuthenticatedUser) {
    return this.chat.unread(this.access.viewer(user));
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('read')
  @HttpCode(HttpStatus.OK)
  async read(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChatReadDto) {
    return this.chat.markRead(this.access.viewer(user), dto);
  }
}
