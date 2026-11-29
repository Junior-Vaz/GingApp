import { Module } from '@nestjs/common';
import { UploadsModule } from '../uploads/uploads.module';
import { ChatAccessService } from './chat-access';
import { ChatModerationController } from './chat-moderation.controller';
import { ChatModerationService } from './chat-moderation.service';
import { ChatPresenter } from './chat-presenter';
import { ChatStickersController } from './chat-stickers.controller';
import { ChatStickersService } from './chat-stickers.service';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

/**
 * Chat do grupo (docs/CONTRATO_CHAT.md): canal geral unico por grupo, ligado por padrao. Retencao (90 dias): jobs/chat-purge-cron.service.ts.
 * Anonimizacao LGPD e exportacao da conta: chat-purge.ts / auth/account-export.service.ts.
 */
@Module({
  imports: [UploadsModule],
  // Rotas mais especificas primeiro: figurinhas (`chat/stickers`) e moderacao (`chat/moderation|mutes`, `messages/:id/restore`) antes do
  // controller geral.
  controllers: [ChatStickersController, ChatModerationController, ChatController],
  providers: [ChatAccessService, ChatPresenter, ChatService, ChatModerationService, ChatStickersService],
})
export class ChatModule {}
