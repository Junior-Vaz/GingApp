import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query, UseFilters, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../../shared/decorators/current-user.decorator';
import { UserThrottlerGuard } from '../../../shared/guards/user-throttler.guard';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { ChatAccessService } from './chat-access';
import { CHAT_WRITE_THROTTLE, ChatExceptionFilter, ChatModeratorGuard } from './chat-http';
import { ChatModerationService } from './chat-moderation.service';
import { ModerationMessagesQueryDto, ModerationReportsQueryDto, MuteChatUserDto, ResolveChatReportDto } from './dto/chat.dto';

/**
 * Moderacao do chat (painel; docs/CONTRATO_CHAT.md 4.4). ChatModeratorGuard barra quem nao e MESTRE/PROFESSOR/INSTRUTOR ANTES do
 * corpo; a hierarquia (PROFESSOR/INSTRUTOR nao moderam MESTRE/PROFESSOR/INSTRUTOR) e conferida por alvo, no service.
 */
@Controller('chat')
@UseFilters(ChatExceptionFilter)
@UseGuards(ChatModeratorGuard)
export class ChatModerationController {
  constructor(
    private readonly access: ChatAccessService,
    private readonly moderation: ChatModerationService,
  ) {}

  @Get('moderation/reports')
  async reports(@CurrentUser() user: AuthenticatedUser, @Query() query: ModerationReportsQueryDto) {
    return this.moderation.reports(this.access.viewer(user), query);
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('moderation/reports/:messageId/resolve')
  @HttpCode(HttpStatus.OK)
  async resolve(@CurrentUser() user: AuthenticatedUser, @Param('messageId', ParseIntPipe) messageId: number, @Body() dto: ResolveChatReportDto) {
    return this.moderation.resolve(this.access.viewer(user), messageId, dto);
  }

  @Get('moderation/messages')
  async recentMessages(@CurrentUser() user: AuthenticatedUser, @Query() query: ModerationMessagesQueryDto) {
    return this.moderation.recentMessages(this.access.viewer(user), query);
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('messages/:id/restore')
  @HttpCode(HttpStatus.OK)
  async restore(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.moderation.restore(this.access.viewer(user), id);
  }

  @Get('mutes')
  async mutes(@CurrentUser() user: AuthenticatedUser) {
    return this.moderation.mutes(this.access.viewer(user));
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Post('mutes')
  @HttpCode(HttpStatus.OK)
  async mute(@CurrentUser() user: AuthenticatedUser, @Body() dto: MuteChatUserDto) {
    return this.moderation.mute(this.access.viewer(user), dto);
  }

  @UseGuards(UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Delete('mutes/:userId')
  async unmute(@CurrentUser() user: AuthenticatedUser, @Param('userId', ParseIntPipe) userId: number) {
    return this.moderation.unmute(this.access.viewer(user), userId);
  }
}
