import { Injectable } from '@nestjs/common';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { UploadReaper } from '../../../shared/uploads/upload-reaper.service';
import { normalizeUserText } from '../feed/feed-text';
import { UploadedImageFile, UploadsService } from '../uploads/uploads.service';
import { ChatAccessService, ChatViewer } from './chat-access';
import { ChatErrorCode, chatConflict, chatForbidden, chatNotFound, chatValidation } from './chat-errors';
import { CHAT_STICKER_LABEL_MAX, CHAT_STICKER_MAX_ACTIVE } from './chat-rules';
import { ChatStickersQueryDto, CreateChatStickerDto, UpdateChatStickerDto } from './dto/chat.dto';

/** Namespace do advisory lock do limite de figurinhas ativas (par com o id do grupo). */
const STICKER_LOCK_NS = 7403;
const MAX_ID = 2_147_483_647;

export interface ChatStickerItem {
  id: number;
  label: string;
  url: string;
}

export interface ChatStickerAdminItem extends ChatStickerItem {
  sortOrder: number;
  active: boolean;
}

const SELECT = { id: true, label: true, url: true, sortOrder: true, active: true } as const;

function cleanLabel(raw: string | undefined): string {
  const label = normalizeUserText(raw, false)?.slice(0, CHAT_STICKER_LABEL_MAX) ?? '';
  if (!label) throw chatValidation('Informe o nome da figurinha (1 a 40 caracteres).');
  return label;
}

/** Figurinhas do GRUPO (contrato 4.5): qualquer participante lista as ativas; so o MESTRE cria/edita/exclui (maximo 40 ativas). */
@Injectable()
export class ChatStickersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly uploads: UploadsService,
    private readonly reaper: UploadReaper,
    private readonly audit: AuditService,
  ) {}

  /** GET /chat/stickers: ativas por `sortOrder`. `includeInactive=true` (so o MESTRE) devolve tambem as desativadas, `sortOrder` e `active`. */
  async list(v: ChatViewer, query: ChatStickersQueryDto): Promise<ChatStickerItem[] | ChatStickerAdminItem[]> {
    await this.access.requireEnabled(v);
    const all = query.includeInactive === 'true';
    if (all && !v.isMestre) throw chatForbidden(ChatErrorCode.CHAT_FORBIDDEN, 'Apenas o Mestre do grupo vê as figurinhas desativadas.');
    const rows = await this.prisma.chatSticker.findMany({
      where: { organizationId: v.organizationId, ...(all ? {} : { active: true }) },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: SELECT,
    });
    return all ? rows : rows.map((r) => ({ id: r.id, label: r.label, url: r.url }));
  }

  /** POST /chat/stickers (MESTRE; multipart `file` + `label`): reprocessa para <= 512 px e <= 150 KB (413 se nao couber); 409 CHAT_STICKER_LIMIT com 40 ativas. */
  async create(v: ChatViewer, file: UploadedImageFile | undefined, dto: CreateChatStickerDto): Promise<ChatStickerAdminItem> {
    await this.access.requireEnabled(v);
    const label = cleanLabel(dto.label);
    await this.assertRoom(v.organizationId, this.prisma);
    const saved = await this.uploads.saveChatSticker(file, v.organizationId, v.userId);
    let row: ChatStickerAdminItem;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STICKER_LOCK_NS}::int, ${v.organizationId}::int)`;
        await this.assertRoom(v.organizationId, tx);
        const last = await tx.chatSticker.aggregate({ where: { organizationId: v.organizationId }, _max: { sortOrder: true } });
        return tx.chatSticker.create({
          data: { organizationId: v.organizationId, label, url: saved.url, sortOrder: (last._max.sortOrder ?? -1) + 1, createdById: v.userId },
          select: SELECT,
        });
      });
    } catch (error) {
      await this.reaper.deleteUnreferenced([saved.url]); // limite estourado numa corrida: nao deixa o arquivo orfao
      throw error;
    }
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_STICKER_CREATE,
      entity: AuditEntity.CHAT_STICKER,
      entityId: row.id,
      meta: { sizeBytes: saved.size, width: saved.width, height: saved.height },
    });
    return row;
  }

  /** PATCH /chat/stickers/:id (MESTRE): rotulo, ordem e ativa/desativada (reativar respeita o limite de 40 ativas). */
  async update(v: ChatViewer, id: number, dto: UpdateChatStickerDto): Promise<ChatStickerAdminItem> {
    await this.access.requireEnabled(v);
    const current = await this.find(v, id);
    const data: { label?: string; sortOrder?: number; active?: boolean } = {};
    if (dto.label !== undefined) data.label = cleanLabel(dto.label);
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.active !== undefined) data.active = dto.active;
    return this.prisma.$transaction(async (tx) => {
      if (data.active === true && !current.active) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STICKER_LOCK_NS}::int, ${v.organizationId}::int)`;
        await this.assertRoom(v.organizationId, tx);
      }
      return tx.chatSticker.update({ where: { id }, data, select: SELECT });
    });
  }

  /**
   * DELETE /chat/stickers/:id (MESTRE): desativa e APAGA o registro (e o arquivo, se nada mais o referencia) quando nenhuma mensagem o
   * usa; senao so `active=false` (as mensagens antigas seguem exibindo a imagem).
   */
  async remove(v: ChatViewer, id: number): Promise<{ ok: true; removed: boolean }> {
    await this.access.requireEnabled(v);
    const sticker = await this.find(v, id);
    const used = await this.prisma.chatMessage.count({ where: { organizationId: v.organizationId, stickerRef: `custom:${id}` } });
    let removed = false;
    if (used === 0) {
      await this.prisma.chatSticker.deleteMany({ where: { id, organizationId: v.organizationId } });
      removed = true;
      await this.reaper.deleteUnreferenced([sticker.url]);
    } else {
      await this.prisma.chatSticker.update({ where: { id }, data: { active: false } });
    }
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_STICKER_DELETE,
      entity: AuditEntity.CHAT_STICKER,
      entityId: id,
      meta: { removed, usedByMessages: used > 0 },
    });
    return { ok: true, removed };
  }

  /** 409 CHAT_STICKER_LIMIT quando o grupo ja tem 40 figurinhas ativas. */
  private async assertRoom(organizationId: number, db: Pick<PrismaService, 'chatSticker'>): Promise<void> {
    const active = await db.chatSticker.count({ where: { organizationId, active: true } });
    if (active >= CHAT_STICKER_MAX_ACTIVE) {
      throw chatConflict(ChatErrorCode.CHAT_STICKER_LIMIT, `O grupo já tem ${CHAT_STICKER_MAX_ACTIVE} figurinhas ativas. Desative ou exclua uma para enviar outra.`);
    }
  }

  private async find(v: ChatViewer, id: number): Promise<ChatStickerAdminItem> {
    if (!Number.isSafeInteger(id) || id < 1 || id > MAX_ID) throw chatNotFound();
    const row = await this.prisma.chatSticker.findFirst({ where: { id, organizationId: v.organizationId }, select: SELECT });
    if (!row) throw chatNotFound();
    return row;
  }
}
