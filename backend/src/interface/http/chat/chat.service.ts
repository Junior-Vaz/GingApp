import { Injectable } from '@nestjs/common';
import { ChatMessageStatus, ChatMessageType, Prisma } from '@prisma/client';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { containsBlockedWord, normalizeUserText } from '../feed/feed-text';
import { ChatAccessService, ChatViewer } from './chat-access';
import {
  ChatErrorCode,
  chatBadRequest,
  chatConflict,
  chatForbidden,
  chatInvalidCursor,
  chatNotFound,
  chatTooMany,
  chatValidation,
} from './chat-errors';
import { CHAT_MESSAGE_SELECT, ChatMessageRow, ChatMessageView, ChatPresenter, ChatReactionView } from './chat-presenter';
import { ChatModerationService } from './chat-moderation.service';
import {
  CHAT_BEFORE_LIMIT_DEFAULT,
  CHAT_BODY_MAX,
  CHAT_DUPLICATE_WINDOW_MS,
  CHAT_LIVE_LIMIT_DEFAULT,
  CHAT_MAX_REACTIONS_PER_USER,
  CHAT_POLL,
  CHAT_REACTIONS,
  CHAT_UNREAD_CAP,
  canonicalReaction,
  chatEtag,
  detectContactInfo,
  etagMatches,
  parseIdCursor,
  parseStickerRef,
} from './chat-rules';
import { ChatMessagesQueryDto, CreateChatMessageDto, DeleteChatMessageQueryDto, ChatReadDto, UpdateChatSettingsDto } from './dto/chat.dto';

/** Namespaces dos advisory locks (par com o id do usuario/mensagem): serializam "checar e gravar" do MESMO usuario/mensagem. */
const POST_LOCK_NS = 7401;
const REACT_LOCK_NS = 7402;
const MAX_ID = 2_147_483_647;

export interface ChatSettingsView {
  enabled: boolean;
  canRead: boolean;
  canPost: boolean;
  canModerate: boolean;
  isMestre: boolean;
  /** `true` com `mutedUntil: null` = silenciado SEM prazo. */
  muted: boolean;
  mutedUntil: string | null;
  slowModeSeconds: number;
  bodyMax: number;
  reactions: readonly string[];
  poll: typeof CHAT_POLL;
}

export type ChatListResult =
  | { notModified: true; etag: string }
  | { notModified: false; etag: string | null; body: { items: ChatMessageView[]; nextCursor: number | null } };

/**
 * Agregado da ETag da janela ao vivo: dois subselects filtrados por grupo, cada um `ORDER BY organizationId, coluna DESC LIMIT 1` com o grupo como FAIXA
 * (`>= X AND <= X`): o pedido de ordem so e atendido por ChatMessage_organizationId_updatedAt_idx / ChatMessage_organizationId_id_idx, entao o plano e UM
 * index-only scan para tras em cada (O(log n), nunca varre o grupo nem a chave primaria). Medido: `MAX("updatedAt")` cai num Index Scan do indice de createdAt
 * e `MAX("id")` na chave primaria para tras com filtro (lento para grupo novo/vazio em tabela grande). Provado com EXPLAIN em chat.e2e-spec.ts.
 */
export function chatEtagQuery(organizationId: number): Prisma.Sql {
  return Prisma.sql`SELECT
    (SELECT "updatedAt" FROM "ChatMessage" WHERE "organizationId" >= ${organizationId} AND "organizationId" <= ${organizationId}
       ORDER BY "organizationId" DESC, "updatedAt" DESC LIMIT 1) AS u,
    (SELECT "id" FROM "ChatMessage" WHERE "organizationId" >= ${organizationId} AND "organizationId" <= ${organizationId}
       ORDER BY "organizationId" DESC, "id" DESC LIMIT 1) AS id`;
}

function idInRange(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1 && id <= MAX_ID;
}

/** Chat do grupo (docs/CONTRATO_CHAT.md): configuracoes, mensagens, reacoes e nao lidas. Moderacao em ChatModerationService, figurinhas em ChatStickersService. */
@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly presenter: ChatPresenter,
    private readonly moderation: ChatModerationService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Configuracao
  // ---------------------------------------------------------------------------------------------------------------

  /** GET /chat/settings: responde 200 mesmo com o chat desligado (`enabled:false`, `canRead/canPost:false`). */
  async getSettings(v: ChatViewer): Promise<ChatSettingsView> {
    const s = await this.access.orgSettings(v.organizationId);
    const mute = s.enabled ? await this.access.activeMute(v) : null;
    return {
      enabled: s.enabled,
      canRead: s.enabled,
      canPost: s.enabled && v.canWrite && !mute,
      canModerate: s.enabled && v.isModerator,
      isMestre: v.isMestre,
      muted: !!mute,
      mutedUntil: mute?.until ? mute.until.toISOString() : null,
      slowModeSeconds: s.slowModeSeconds,
      bodyMax: CHAT_BODY_MAX,
      reactions: CHAT_REACTIONS,
      poll: CHAT_POLL,
    };
  }

  /** PUT /chat/settings (MESTRE; vale tambem com o chat desligado, senao ninguem o religaria). */
  async updateSettings(v: ChatViewer, dto: UpdateChatSettingsDto): Promise<ChatSettingsView> {
    const data: Prisma.OrganizationUpdateInput = {};
    if (dto.enabled !== undefined) data.chatEnabled = dto.enabled;
    if (dto.slowModeSeconds !== undefined) data.chatSlowModeSeconds = dto.slowModeSeconds;
    if (Object.keys(data).length > 0) await this.prisma.organization.update({ where: { id: v.organizationId }, data });
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_SETTINGS_UPDATE,
      entity: AuditEntity.CHAT_SETTINGS,
      entityId: v.organizationId,
      meta: {
        fields: Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined),
        enabled: dto.enabled,
        slowModeSeconds: dto.slowModeSeconds,
      },
    });
    return this.getSettings(v);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Mensagens
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * GET /chat/messages. Sem `before`: janela ao vivo MAIS RECENTE (ordem crescente por id) com ETag fraca
   * `W/"<maxUpdatedAtEpochMs>-<maxId>"` do grupo (agregado barato); `If-None-Match` igual = 304 sem corpo. Com `before=<id>`: pagina mais
   * antiga, sem ETag. `nextCursor` = menor id da pagina quando ha mais antigas, senao null.
   */
  async list(v: ChatViewer, query: ChatMessagesQueryDto, ifNoneMatch: string | undefined): Promise<ChatListResult> {
    await this.access.requireEnabled(v);
    let before: number | null = null;
    if (query.before !== undefined) {
      before = parseIdCursor(query.before);
      if (before === null) throw chatInvalidCursor();
    }
    const limit = query.limit ?? (before === null ? CHAT_LIVE_LIMIT_DEFAULT : CHAT_BEFORE_LIMIT_DEFAULT);
    let etag: string | null = null;
    if (before === null) {
      const [agg] = await this.prisma.$queryRaw<Array<{ u: Date | null; id: number | null }>>(chatEtagQuery(v.organizationId));
      etag = chatEtag(agg?.u ?? null, agg?.id ?? null);
      if (etagMatches(ifNoneMatch, etag)) return { notModified: true, etag };
    }
    const rows = await this.prisma.chatMessage.findMany({
      where: { organizationId: v.organizationId, ...(before !== null ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
      select: CHAT_MESSAGE_SELECT,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    const items = await this.presenter.messages(v, page);
    return { notModified: false, etag, body: { items, nextCursor: hasMore && page.length > 0 ? page[0].id : null } };
  }

  /**
   * POST /chat/messages. Ordem das regras: chat ligado (403 CHAT_DISABLED) -> RESPONSAVEL (403 CHAT_READ_ONLY) -> silenciado (403
   * CHAT_MUTED) -> corpo/figurinha validos (400 CHAT_VALIDATION) -> palavra bloqueada (400) -> contato, so papel ALUNO (400
   * CHAT_CONTACT_INFO) -> [sob lock do usuario] replay do `clientMsgId` (200 com a mensagem ja criada) -> slow mode (429, equipe
   * isenta) -> duplicata em < 10 s (429) -> grava (201).
   */
  async create(v: ChatViewer, dto: CreateChatMessageDto): Promise<{ created: boolean; message: ChatMessageView }> {
    const settings = await this.access.requireEnabled(v);
    this.access.assertCanWrite(v);
    await this.access.assertNotMuted(v);

    let body: string | null = null;
    let stickerRef: string | null = null;
    if (dto.type === 'TEXT') {
      if (dto.sticker !== undefined) throw chatValidation('Mensagem de texto não leva figurinha.');
      body = normalizeUserText(dto.body, true);
      if (!body) throw chatValidation('Escreva uma mensagem.');
      if (body.length > CHAT_BODY_MAX) throw chatValidation(`A mensagem passa de ${CHAT_BODY_MAX} caracteres.`);
      if (containsBlockedWord(body, settings.blockedWords)) {
        throw chatBadRequest(ChatErrorCode.CHAT_BLOCKED_WORD, 'Esta mensagem tem uma palavra que não é permitida neste grupo.');
      }
      if (!v.contactExempt && detectContactInfo(body)) {
        throw chatBadRequest(ChatErrorCode.CHAT_CONTACT_INFO, 'Por segurança, não envie telefone, e-mail ou links.');
      }
    } else {
      if (dto.body !== undefined) throw chatValidation('Figurinha não leva texto.');
      const parsed = parseStickerRef(dto.sticker);
      if (!parsed) throw chatValidation('Figurinha inválida.');
      if (parsed.kind === 'custom') {
        const exists = await this.prisma.chatSticker.findFirst({ where: { id: parsed.id, organizationId: v.organizationId, active: true }, select: { id: true } });
        if (!exists) throw chatValidation('Figurinha inválida.');
      }
      stickerRef = dto.sticker as string;
    }

    const type = dto.type === 'TEXT' ? ChatMessageType.TEXT : ChatMessageType.STICKER;
    const clientMsgId = dto.clientMsgId ?? null;
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${POST_LOCK_NS}::int, ${v.userId}::int)`;
      if (clientMsgId !== null) {
        const existing = await tx.chatMessage.findFirst({ where: { authorUserId: v.userId, clientMsgId }, select: CHAT_MESSAGE_SELECT });
        if (existing) {
          if (existing.organizationId !== v.organizationId) throw chatValidation('clientMsgId já utilizado.');
          return { created: false, row: existing };
        }
      }
      const now = Date.now();
      if (!v.isStaff && settings.slowModeSeconds > 0) {
        const last = await tx.chatMessage.findFirst({
          where: { organizationId: v.organizationId, authorUserId: v.userId },
          orderBy: { id: 'desc' },
          select: { createdAt: true },
        });
        const wait = last ? settings.slowModeSeconds * 1000 - (now - last.createdAt.getTime()) : 0;
        if (wait > 0) throw chatTooMany(ChatErrorCode.CHAT_SLOW_MODE, 'Calma! Espere um instante para enviar outra mensagem.', { retryAfterMs: wait });
      }
      const dup = await tx.chatMessage.findFirst({
        where: {
          organizationId: v.organizationId,
          authorUserId: v.userId,
          type,
          createdAt: { gte: new Date(now - CHAT_DUPLICATE_WINDOW_MS) },
          ...(type === ChatMessageType.TEXT ? { body } : { stickerRef }),
        },
        orderBy: { id: 'desc' },
        select: { createdAt: true },
      });
      if (dup) {
        throw chatTooMany(ChatErrorCode.CHAT_DUPLICATE, 'Você já enviou esta mensagem agora há pouco.', {
          retryAfterMs: Math.max(1, CHAT_DUPLICATE_WINDOW_MS - (now - dup.createdAt.getTime())),
        });
      }
      const row = await tx.chatMessage.create({
        data: { organizationId: v.organizationId, authorUserId: v.userId, clientMsgId, type, body, stickerRef },
        select: CHAT_MESSAGE_SELECT,
      });
      return { created: true, row };
    });
    return { created: result.created, message: await this.presenter.message(v, result.row) };
  }

  /**
   * DELETE /chat/messages/:id. O AUTOR apaga a propria (`DELETED`, texto/figurinha limpos; ja oculta/apagada = no-op). O MODERADOR oculta a
   * de outra pessoa (`HIDDEN`, texto guardado ate o purge; `?reason` opcional). Quem nao e autor nem moderador: 403 numa publicada, 404
   * no resto (mesmo 404 do inexistente/de outro grupo).
   */
  async remove(v: ChatViewer, id: number, query: DeleteChatMessageQueryDto): Promise<{ ok: true }> {
    await this.access.requireEnabled(v);
    const row = await this.find(v, id);
    if (row.authorUserId === v.userId) {
      if (row.status !== ChatMessageStatus.PUBLISHED) return { ok: true };
      await this.prisma.$transaction([
        this.prisma.chatMessage.updateMany({
          where: { id: row.id, organizationId: v.organizationId, status: ChatMessageStatus.PUBLISHED },
          // EVIDENCIA: o texto/figurinha sai de TODAS as visoes (o autor inclusive) e fica so para moderadores ate o purge de 90 dias.
          data: { status: ChatMessageStatus.DELETED, body: null, stickerRef: null, evidenceBody: row.body, evidenceSticker: row.stickerRef },
        }),
        this.prisma.chatReaction.deleteMany({ where: { messageId: row.id } }),
      ]);
      return { ok: true };
    }
    if (!v.isModerator) {
      if (row.status === ChatMessageStatus.PUBLISHED) throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você só pode apagar as suas mensagens.');
      throw chatNotFound();
    }
    return this.moderation.hide(v, row, query.reason);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Reacoes
  // ---------------------------------------------------------------------------------------------------------------

  /** POST /chat/messages/:id/reactions: so em PUBLISHED; ate 3 emojis distintos por usuario por mensagem (409 CHAT_REACTION_LIMIT). Mexe em `updatedAt` (ETag). */
  async react(v: ChatViewer, id: number, emojiInput: string): Promise<{ reactions: ChatReactionView[] }> {
    await this.access.requireEnabled(v);
    this.access.assertCanWrite(v);
    await this.access.assertNotMuted(v);
    const emoji = canonicalReaction(emojiInput);
    if (!emoji) throw chatValidation('Reação inválida.');
    const msg = await this.findPublished(v, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${REACT_LOCK_NS}::int, ${msg.id}::int)`;
      const mine = await tx.chatReaction.findMany({ where: { messageId: msg.id, userId: v.userId }, select: { emoji: true } });
      if (mine.some((r) => r.emoji === emoji)) return;
      if (mine.length >= CHAT_MAX_REACTIONS_PER_USER) {
        throw chatConflict(ChatErrorCode.CHAT_REACTION_LIMIT, `Você pode usar no máximo ${CHAT_MAX_REACTIONS_PER_USER} reações diferentes por mensagem.`);
      }
      await tx.chatReaction.create({ data: { messageId: msg.id, userId: v.userId, emoji } });
      await tx.chatMessage.update({ where: { id: msg.id }, data: { updatedAt: new Date() } });
    });
    return { reactions: await this.summary(v, msg.id) };
  }

  /** DELETE /chat/messages/:id/reactions/:emoji. */
  async unreact(v: ChatViewer, id: number, emojiInput: string): Promise<{ reactions: ChatReactionView[] }> {
    await this.access.requireEnabled(v);
    this.access.assertCanWrite(v);
    await this.access.assertNotMuted(v); // silenciado nao mexe nas reacoes (nem para tirar)
    const emoji = canonicalReaction(emojiInput);
    if (!emoji) throw chatValidation('Reação inválida.');
    const msg = await this.findPublished(v, id);
    await this.prisma.$transaction(async (tx) => {
      const del = await tx.chatReaction.deleteMany({ where: { messageId: msg.id, userId: v.userId, emoji } });
      if (del.count > 0) await tx.chatMessage.update({ where: { id: msg.id }, data: { updatedAt: new Date() } });
    });
    return { reactions: await this.summary(v, msg.id) };
  }

  private async summary(v: ChatViewer, messageId: number): Promise<ChatReactionView[]> {
    return (await this.presenter.reactions([messageId], v.userId)).get(messageId) ?? [];
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Nao lidas
  // ---------------------------------------------------------------------------------------------------------------

  /** GET /chat/unread: mensagens PUBLISHED de OUTROS com id > ultimo lido (`count` ate 99, `more` quando passa), e o maior id do grupo (`lastId`). */
  async unread(v: ChatViewer): Promise<{ count: number; more: boolean; lastId: number }> {
    await this.access.requireEnabled(v);
    const state = await this.prisma.chatReadState.findUnique({
      where: { organizationId_userId: { organizationId: v.organizationId, userId: v.userId } },
      select: { lastReadId: true },
    });
    const [rows, last] = await Promise.all([
      this.prisma.chatMessage.findMany({
        where: { organizationId: v.organizationId, status: ChatMessageStatus.PUBLISHED, authorUserId: { not: v.userId }, id: { gt: state?.lastReadId ?? 0 } },
        select: { id: true },
        take: CHAT_UNREAD_CAP + 1,
      }),
      this.prisma.chatMessage.findFirst({ where: { organizationId: v.organizationId }, orderBy: { id: 'desc' }, select: { id: true } }),
    ]);
    return { count: Math.min(rows.length, CHAT_UNREAD_CAP), more: rows.length > CHAT_UNREAD_CAP, lastId: last?.id ?? 0 };
  }

  /** POST /chat/read: so avanca (max(atual, lastId)) e `lastId` no maximo o maior id do grupo. */
  async markRead(v: ChatViewer, dto: ChatReadDto): Promise<{ ok: true }> {
    await this.access.requireEnabled(v);
    const last = await this.prisma.chatMessage.findFirst({ where: { organizationId: v.organizationId }, orderBy: { id: 'desc' }, select: { id: true } });
    const lastId = Math.min(dto.lastId, last?.id ?? 0);
    await this.prisma.$executeRaw`
      INSERT INTO "ChatReadState" ("organizationId", "userId", "lastReadId", "updatedAt")
      VALUES (${v.organizationId}, ${v.userId}, ${lastId}, NOW())
      ON CONFLICT ("organizationId", "userId")
      DO UPDATE SET "lastReadId" = GREATEST("ChatReadState"."lastReadId", EXCLUDED."lastReadId"), "updatedAt" = NOW()`;
    return { ok: true };
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** Mensagem do GRUPO do token por id; inexistente, de outro grupo ou id fora da faixa = o mesmo 404 (nao enumeravel). */
  private async find(v: ChatViewer, id: number): Promise<ChatMessageRow> {
    if (!idInRange(id)) throw chatNotFound();
    const row = await this.prisma.chatMessage.findFirst({ where: { id, organizationId: v.organizationId }, select: CHAT_MESSAGE_SELECT });
    if (!row) throw chatNotFound();
    return row;
  }

  private async findPublished(v: ChatViewer, id: number): Promise<ChatMessageRow> {
    const row = await this.find(v, id);
    if (row.status !== ChatMessageStatus.PUBLISHED) throw chatNotFound();
    return row;
  }
}
