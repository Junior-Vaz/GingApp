import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, UploadedFile, UseFilters, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../../shared/decorators/current-user.decorator';
import { MestreOnlyGuard } from '../../../shared/guards/mestre-only.guard';
import { UserThrottlerGuard } from '../../../shared/guards/user-throttler.guard';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { UPLOAD_MAX_BYTES, UploadedImageFile } from '../uploads/uploads.service';
import { ChatAccessService } from './chat-access';
import { CHAT_UPLOAD_THROTTLE, CHAT_WRITE_THROTTLE, ChatExceptionFilter } from './chat-http';
import { ChatStickersService } from './chat-stickers.service';
import { ChatStickersQueryDto, CreateChatStickerDto, UpdateChatStickerDto } from './dto/chat.dto';

/** Figurinhas do grupo (docs/CONTRATO_CHAT.md 4.5): qualquer participante lista as ativas; so o MESTRE cria/edita/exclui (403 antes de ler o arquivo). */
@Controller('chat/stickers')
@UseFilters(ChatExceptionFilter)
export class ChatStickersController {
  constructor(
    private readonly access: ChatAccessService,
    private readonly stickers: ChatStickersService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: ChatStickersQueryDto) {
    return this.stickers.list(this.access.viewer(user), query);
  }

  @UseGuards(MestreOnlyGuard, UserThrottlerGuard)
  @Throttle(CHAT_UPLOAD_THROTTLE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: UPLOAD_MAX_BYTES, files: 1, fields: 5 } }))
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file: UploadedImageFile | undefined, @Body() dto: CreateChatStickerDto) {
    return this.stickers.create(this.access.viewer(user), file, dto);
  }

  @UseGuards(MestreOnlyGuard, UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Patch(':id')
  async update(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateChatStickerDto) {
    return this.stickers.update(this.access.viewer(user), id, dto);
  }

  @UseGuards(MestreOnlyGuard, UserThrottlerGuard)
  @Throttle(CHAT_WRITE_THROTTLE)
  @Delete(':id')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.stickers.remove(this.access.viewer(user), id);
  }
}
