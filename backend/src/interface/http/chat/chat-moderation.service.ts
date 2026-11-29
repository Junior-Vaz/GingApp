import { Injectable } from '@nestjs/common';
import { ChatMessageStatus, ChatMessageType, ChatReportStatus, OrgRole, Prisma } from '@prisma/client';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { normalizeUserText } from '../feed/feed-text';
import { ChatAccessService, ChatViewer } from './chat-access';
import { ChatErrorCode, chatConflict, chatForbidden, chatInvalidCursor, chatNotFound, chatValidation } from './chat-errors';
import { CHAT_MESSAGE_SELECT, ChatAuthorView, ChatMessageRow, ChatMessageView, ChatPresenter } from './chat-presenter';
import {
  CHAT_AUTO_HIDE_REPORTS,
  CHAT_MUTE_REASON_MAX,
  CHAT_REPORT_NOTE_MAX,
  canModerateRole,
  canUndoModerationBy,
  isChatModerator,
  parseIdCursor,
} from './chat-rules';
import {
  ChatReportDto,
  ModerationMessagesQueryDto,
  ModerationReportsQueryDto,
  MuteChatUserDto,
  ResolveChatReportDto,
} from './dto/chat.dto';

/** Prefixo do snapshot de uma figurinha denunciada (a coluna guarda texto; a figurinha vira "[figurinha] builtin:berimbau"). */
const SNAPSHOT_STICKER_PREFIX = '[figurinha] ';
/** Janela do historico recente do painel (contrato 4.4: as ultimas 200 mensagens). */
export const CHAT_MODERATION_WINDOW = 200;
const MAX_ID = 2_147_483_647;

export interface ChatReportItem {
  id: number;
  messageId: number;
  reason: string;
  note: string | null;
  status: ChatReportStatus;
  /** Denuncias da mesma mensagem neste status (na fila OPEN: as abertas). */
  count: number;
  snapshot: { type: ChatMessageType; body?: string | null; stickerRef?: string | null };
  author: ChatAuthorView;
  messageStatus: ChatMessageStatus | null;
  /** A mensagem foi apagada pelo PROPRIO autor depois de denunciada (o texto esta em `evidence`/`snapshot`; so moderadores veem). */
  deletedByAuthor: boolean;
  /** Conteudo que o autor apagou (so moderadores; purgado junto da mensagem). */
  evidence: ChatEvidence | null;
  reportedAt: Date;
}

export interface ChatMuteItem {
  userId: number;
  name: string;
  photo: string | null;
  until: string | null;
  reason: string | null;
  mutedBy: { name: string };
  createdAt: Date;
}

export interface ChatModerationMessageItem extends ChatMessageView {
  /** Quem ocultou: automatico por denuncias ou um moderador (so em HIDDEN). */
  hiddenBy: 'REPORTS' | 'MODERATOR' | null;
  /** O moderador pode ocultar (PUBLISHED de outra pessoa que a hierarquia permite). */
  canHide: boolean;
  /** O moderador pode restaurar (HIDDEN; o que o MESTRE ocultou so o MESTRE restaura). */
  canRestore: boolean;
  /** Apagada pelo PROPRIO autor (status DELETED). */
  deletedByAuthor: boolean;
  /** O que o autor apagou: so aqui e na fila de denuncias, so para moderadores. null fora de DELETED ou sem evidencia. */
  evidence: ChatEvidence | null;
}

/** Mensagem + EVIDENCIA (so moderadores veem; nunca vai para o presenter publico). */
const EVIDENCE_SELECT = { ...CHAT_MESSAGE_SELECT, evidenceBody: true, evidenceSticker: true } satisfies Prisma.ChatMessageSelect;

export interface ChatEvidence {
  type: ChatMessageType;
  body?: string | null;
  stickerRef?: string | null;
}

/** O que o AUTOR apagou (status DELETED), para moderadores; null se nao foi apagada pelo autor ou nao ha evidencia (apagada antes da regra). */
function evidenceOf(row: { type: ChatMessageType; status: ChatMessageStatus; evidenceBody: string | null; evidenceSticker: string | null }): ChatEvidence | null {
  if (row.status !== ChatMessageStatus.DELETED) return null;
  if (row.type === ChatMessageType.TEXT) return row.evidenceBody === null ? null : { type: ChatMessageType.TEXT, body: row.evidenceBody };
  return row.evidenceSticker === null ? null : { type: ChatMessageType.STICKER, stickerRef: row.evidenceSticker };
}

function idInRange(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1 && id <= MAX_ID;
}

/** Moderacao do chat: denuncias, ocultar/restaurar, silenciar e o historico recente (contrato 4.4). */
@Injectable()
export class ChatModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly presenter: ChatPresenter,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Ocultar (moderador) e restaurar
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Moderador oculta a mensagem de OUTRA pessoa (DELETE /chat/messages/:id). Hierarquia: PROFESSOR/INSTRUTOR nao ocultam mensagem de
   * MESTRE/PROFESSOR/INSTRUTOR (403 CHAT_MODERATION_NOT_ALLOWED). Ja oculta/apagada = no-op idempotente. O texto fica guardado
   * (HIDDEN) ate o purge, para auditoria; as denuncias abertas viram ACTIONED.
   */
  async hide(v: ChatViewer, row: ChatMessageRow, reason: string | undefined): Promise<{ ok: true }> {
    if (row.status !== ChatMessageStatus.PUBLISHED) return { ok: true };
    const targetRole = (await this.access.roles(v.organizationId, [row.authorUserId], true)).get(row.authorUserId);
    if (!canModerateRole(v.role, targetRole)) {
      throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você não pode ocultar mensagens deste participante.');
    }
    const now = new Date();
    const hiddenReason = normalizeUserText(reason, false)?.slice(0, 40) ?? 'MODERATOR';
    const actioned = await this.prisma.$transaction(async (tx) => {
      const hid = await tx.chatMessage.updateMany({
        where: { id: row.id, organizationId: v.organizationId, status: ChatMessageStatus.PUBLISHED },
        data: { status: ChatMessageStatus.HIDDEN, hiddenById: v.userId, hiddenReason },
      });
      if (hid.count === 0) return null;
      const reports = await tx.chatReport.updateMany({
        where: { messageId: row.id, organizationId: v.organizationId, status: ChatReportStatus.OPEN },
        data: { status: ChatReportStatus.ACTIONED, resolvedById: v.userId, resolvedAt: now },
      });
      return reports.count;
    });
    if (actioned === null) return { ok: true };
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_MESSAGE_HIDE,
      entity: AuditEntity.CHAT_MESSAGE,
      entityId: row.id,
      meta: { authorUserId: row.authorUserId, reportsActioned: actioned, withReason: hiddenReason !== 'MODERATOR' },
    });
    return { ok: true };
  }

  /** POST /chat/messages/:id/restore (moderador): so HIDDEN; o que o MESTRE ocultou so o MESTRE restaura. As denuncias abertas viram DISMISSED. */
  async restore(v: ChatViewer, messageId: number): Promise<ChatMessageView> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    const row = await this.findMessage(v, messageId);
    if (row.status !== ChatMessageStatus.HIDDEN) throw chatConflict(ChatErrorCode.CHAT_INVALID_STATE, 'Só uma mensagem oculta pode ser restaurada.');
    if (row.hiddenById !== null) {
      const hiderRole = (await this.access.roles(v.organizationId, [row.hiddenById], true)).get(row.hiddenById);
      if (!canUndoModerationBy(v.role, hiderRole)) {
        throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Esta mensagem foi ocultada pelo Mestre; só o Mestre pode restaurá-la.');
      }
    }
    const now = new Date();
    const restored = await this.prisma.$transaction(async (tx) => {
      const res = await tx.chatMessage.updateMany({
        where: { id: row.id, organizationId: v.organizationId, status: ChatMessageStatus.HIDDEN },
        data: { status: ChatMessageStatus.PUBLISHED, hiddenById: null, hiddenReason: null },
      });
      if (res.count === 0) return false;
      await tx.chatReport.updateMany({
        where: { messageId: row.id, organizationId: v.organizationId, status: ChatReportStatus.OPEN },
        data: { status: ChatReportStatus.DISMISSED, resolvedById: v.userId, resolvedAt: now },
      });
      return true;
    });
    if (!restored) throw chatConflict(ChatErrorCode.CHAT_INVALID_STATE, 'Só uma mensagem oculta pode ser restaurada.');
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_MESSAGE_RESTORE,
      entity: AuditEntity.CHAT_MESSAGE,
      entityId: row.id,
      meta: { authorUserId: row.authorUserId },
    });
    const fresh = await this.findMessage(v, messageId);
    return this.presenter.message(v, fresh);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Denuncias
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * POST /chat/messages/:id/report: 1 por usuario por mensagem (repetida = `{ok:true}` sem gravar); autodenuncia = 400; 3 denuncias
   * DISTINTAS abertas ocultam a mensagem sozinhas (`HIDDEN`, `hiddenReason='REPORTS'`). Guarda o snapshot do conteudo (sobrevive ao
   * purge das mensagens). A trilha de auditoria NAO leva usuario nem IP do denunciante.
   */
  async report(v: ChatViewer, messageId: number, dto: ChatReportDto): Promise<{ ok: true }> {
    // Denunciar NAO e escrever: o RESPONSAVEL (so le) e o silenciado tambem denunciam.
    await this.access.requireEnabled(v);
    if (!idInRange(messageId)) throw chatNotFound();
    // PUBLISHED, ou DELETED pelo proprio autor COM evidencia (apagar depois de ofender nao apaga a denuncia).
    const msg = await this.prisma.chatMessage.findFirst({
      where: { id: messageId, organizationId: v.organizationId, status: { in: [ChatMessageStatus.PUBLISHED, ChatMessageStatus.DELETED] } },
      select: EVIDENCE_SELECT,
    });
    if (!msg || (msg.status === ChatMessageStatus.DELETED && evidenceOf(msg) === null)) throw chatNotFound();
    const content = msg.status === ChatMessageStatus.DELETED ? evidenceOf(msg) : null;
    if (msg.authorUserId === v.userId) throw chatValidation('Você não pode denunciar a sua própria mensagem.');
    if (await this.prisma.chatReport.findFirst({ where: { reporterUserId: v.userId, messageId }, select: { id: true } })) return { ok: true };

    const note = normalizeUserText(dto.note, false);
    try {
      await this.prisma.chatReport.create({
        data: {
          organizationId: v.organizationId,
          messageId,
          reporterUserId: v.userId,
          messageAuthorId: msg.authorUserId,
          snapshotBody:
            msg.type === ChatMessageType.TEXT
              ? (content?.body ?? msg.body)
              : `${SNAPSHOT_STICKER_PREFIX}${content?.stickerRef ?? msg.stickerRef ?? ''}`,
          reason: dto.reason,
          note: note ? note.slice(0, CHAT_REPORT_NOTE_MAX) : null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { ok: true };
      throw error;
    }
    const open = await this.prisma.chatReport.count({ where: { messageId, status: ChatReportStatus.OPEN, reporterUserId: { not: null } } });
    let autoHidden = false;
    if (open >= CHAT_AUTO_HIDE_REPORTS && msg.status === ChatMessageStatus.PUBLISHED) {
      // Mensagem da EQUIPE (MESTRE/PROFESSOR/INSTRUTOR) nunca some sozinha por denuncia (3 alunos poderiam silenciar o Mestre): so entra na fila.
      const authorRole = (await this.access.roles(v.organizationId, [msg.authorUserId], true)).get(msg.authorUserId);
      if (!isChatModerator(authorRole)) {
        const hid = await this.prisma.chatMessage.updateMany({
          where: { id: messageId, organizationId: v.organizationId, status: ChatMessageStatus.PUBLISHED },
          data: { status: ChatMessageStatus.HIDDEN, hiddenReason: 'REPORTS', hiddenById: null },
        });
        autoHidden = hid.count === 1;
      }
    }
    // Denunciante protegido: a trilha (visivel ao Mestre) nao leva usuario nem IP dele.
    await this.audit.record({
      organizationId: v.organizationId,
      userId: null,
      ip: null,
      action: AuditAction.CHAT_MESSAGE_REPORT,
      entity: AuditEntity.CHAT_MESSAGE,
      entityId: messageId,
      meta: { reason: dto.reason, autoHidden },
    });
    return { ok: true };
  }

  /**
   * GET /chat/moderation/reports: UMA linha por mensagem denunciada (a denuncia mais recente do grupo de denuncias no status pedido,
   * com `count`). O denunciante NUNCA aparece. Paginacao por `cursor` = id da denuncia mais recente da ultima linha.
   */
  async reports(v: ChatViewer, query: ModerationReportsQueryDto): Promise<{ items: ChatReportItem[]; nextCursor: string | null }> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    const status = query.status ?? ChatReportStatus.OPEN;
    const limit = query.limit ?? 20;
    let cursor: number | null = null;
    if (query.cursor !== undefined) {
      cursor = parseIdCursor(query.cursor);
      if (cursor === null) throw chatInvalidCursor();
    }
    const groups = await this.prisma.chatReport.groupBy({
      by: ['messageId'],
      where: { organizationId: v.organizationId, status, messageId: { not: null } },
      _max: { id: true },
      _count: { _all: true },
      ...(cursor !== null ? { having: { id: { _max: { lt: cursor } } } } : {}),
      orderBy: { _max: { id: 'desc' } },
      take: limit + 1,
    });
    const hasMore = groups.length > limit;
    const page = groups.slice(0, limit);
    const latestIds = page.map((g) => g._max.id).filter((id): id is number => id !== null);
    const messageIds = page.map((g) => g.messageId).filter((id): id is number => id !== null);
    const [latest, messages] = await Promise.all([
      this.prisma.chatReport.findMany({
        where: { id: { in: latestIds }, organizationId: v.organizationId },
        select: { id: true, messageId: true, reason: true, note: true, status: true, snapshotBody: true, messageAuthorId: true, createdAt: true },
      }),
      this.prisma.chatMessage.findMany({ where: { id: { in: messageIds }, organizationId: v.organizationId }, select: { id: true, type: true, status: true, evidenceBody: true, evidenceSticker: true } }),
    ]);
    const latestById = new Map(latest.map((r) => [r.id, r]));
    const messageById = new Map(messages.map((m) => [m.id, m]));
    const authors = await this.presenter.moderationAuthors(
      v.organizationId,
      latest.map((r) => r.messageAuthorId).filter((id): id is number => id !== null),
    );

    const items: ChatReportItem[] = [];
    for (const g of page) {
      const r = g._max.id !== null ? latestById.get(g._max.id) : undefined;
      if (!r || r.messageId === null) continue;
      const msg = messageById.get(r.messageId);
      const snapshotBody = r.snapshotBody ?? null;
      const isSticker = msg ? msg.type === ChatMessageType.STICKER : (snapshotBody ?? '').startsWith(SNAPSHOT_STICKER_PREFIX);
      items.push({
        id: r.id,
        messageId: r.messageId,
        reason: r.reason,
        note: r.note,
        status: r.status,
        count: g._count._all,
        snapshot: isSticker
          ? { type: ChatMessageType.STICKER, stickerRef: (snapshotBody ?? '').replace(SNAPSHOT_STICKER_PREFIX, '') || null }
          : { type: ChatMessageType.TEXT, body: snapshotBody },
        author: (r.messageAuthorId !== null ? authors.get(r.messageAuthorId) : undefined) ?? { userId: r.messageAuthorId ?? 0, name: 'Participante', photo: null, roleLabel: null },
        messageStatus: msg?.status ?? null,
        deletedByAuthor: msg?.status === ChatMessageStatus.DELETED,
        evidence: msg ? evidenceOf(msg) : null,
        reportedAt: r.createdAt,
      });
    }
    return { items, nextCursor: hasMore && items.length > 0 ? String(items[items.length - 1].id) : null };
  }

  /**
   * POST /chat/moderation/reports/:messageId/resolve. DISMISS: denuncias abertas -> DISMISSED e, se a mensagem foi ocultada SO pelas
   * denuncias, ela volta. HIDE: oculta a mensagem (mesma hierarquia de DELETE) e as denuncias viram ACTIONED.
   */
  async resolve(v: ChatViewer, messageId: number, dto: ResolveChatReportDto): Promise<{ ok: true }> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    if (!idInRange(messageId)) throw chatNotFound();
    const open = await this.prisma.chatReport.count({ where: { organizationId: v.organizationId, messageId, status: ChatReportStatus.OPEN } });
    const msg = await this.prisma.chatMessage.findFirst({ where: { id: messageId, organizationId: v.organizationId }, select: CHAT_MESSAGE_SELECT });
    if (open === 0 || !msg) throw chatNotFound();
    const now = new Date();
    let hidden = false;
    let restored = false;
    if (dto.action === 'HIDE') {
      const targetRole = (await this.access.roles(v.organizationId, [msg.authorUserId], true)).get(msg.authorUserId);
      if (!canModerateRole(v.role, targetRole)) {
        throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você não pode ocultar mensagens deste participante.');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      if (dto.action === 'HIDE') {
        const res = await tx.chatMessage.updateMany({
          // Publicada, ou ocultada SO pelas denuncias (vira ocultacao do moderador); a que um moderador ja ocultou fica como esta.
          where: {
            id: messageId,
            organizationId: v.organizationId,
            OR: [{ status: ChatMessageStatus.PUBLISHED }, { status: ChatMessageStatus.HIDDEN, hiddenById: null }],
          },
          data: { status: ChatMessageStatus.HIDDEN, hiddenById: v.userId, hiddenReason: 'MODERATOR' },
        });
        hidden = res.count === 1 && msg.status === ChatMessageStatus.PUBLISHED;
      } else if (msg.status === ChatMessageStatus.HIDDEN && msg.hiddenReason === 'REPORTS' && msg.hiddenById === null) {
        const res = await tx.chatMessage.updateMany({
          where: { id: messageId, organizationId: v.organizationId, status: ChatMessageStatus.HIDDEN, hiddenById: null, hiddenReason: 'REPORTS' },
          data: { status: ChatMessageStatus.PUBLISHED, hiddenReason: null },
        });
        restored = res.count === 1;
      }
      await tx.chatReport.updateMany({
        where: { organizationId: v.organizationId, messageId, status: ChatReportStatus.OPEN },
        data: { status: dto.action === 'HIDE' ? ChatReportStatus.ACTIONED : ChatReportStatus.DISMISSED, resolvedById: v.userId, resolvedAt: now },
      });
    });
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_REPORT_RESOLVE,
      entity: AuditEntity.CHAT_REPORT,
      entityId: messageId,
      meta: { action: dto.action, reports: open, hidden, restored },
    });
    return { ok: true };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Silenciar
  // ---------------------------------------------------------------------------------------------------------------

  /** GET /chat/mutes: silencios VIGENTES (sem prazo ou ainda nao vencidos). */
  async mutes(v: ChatViewer): Promise<ChatMuteItem[]> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    const rows = await this.prisma.chatMute.findMany({
      where: { organizationId: v.organizationId, OR: [{ until: null }, { until: { gt: new Date() } }] },
      orderBy: [{ createdAt: 'desc' }, { userId: 'asc' }],
      take: 200,
    });
    return this.muteItems(rows);
  }

  private async muteItems(rows: Array<{ userId: number; mutedById: number; reason: string | null; until: Date | null; createdAt: Date }>): Promise<ChatMuteItem[]> {
    const authors = await this.presenter.authors(rows.flatMap((r) => [r.userId, r.mutedById]));
    return rows.map((r) => ({
      userId: r.userId,
      name: authors.get(r.userId)?.name ?? 'Participante',
      photo: authors.get(r.userId)?.photo ?? null,
      until: r.until ? r.until.toISOString() : null,
      reason: r.reason,
      mutedBy: { name: authors.get(r.mutedById)?.name ?? 'Moderação' },
      createdAt: r.createdAt,
    }));
  }

  /**
   * POST /chat/mutes: silencia (le, nao escreve). `minutes` 5..43200; ausente/null = sem prazo. Hierarquia: PROFESSOR/INSTRUTOR nao
   * silenciam MESTRE/PROFESSOR/INSTRUTOR; ninguem silencia a si; o que o MESTRE silenciou so o MESTRE troca. Alvo fora do grupo = 404.
   */
  async mute(v: ChatViewer, dto: MuteChatUserDto): Promise<ChatMuteItem> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    if (dto.userId === v.userId) throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você não pode silenciar a si mesmo.');
    const target = await this.prisma.organizationUser.findFirst({
      where: { organizationId: v.organizationId, userId: dto.userId, status: 'ACTIVE' },
      select: { role: true },
    });
    if (!target) throw chatNotFound();
    if (!canModerateRole(v.role, target.role)) {
      throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você não pode silenciar este participante.');
    }
    const now = new Date();
    const existing = await this.prisma.chatMute.findUnique({
      where: { organizationId_userId: { organizationId: v.organizationId, userId: dto.userId } },
      select: { mutedById: true, until: true },
    });
    if (existing && (existing.until === null || existing.until.getTime() > now.getTime())) {
      const doerRole = (await this.access.roles(v.organizationId, [existing.mutedById], true)).get(existing.mutedById);
      if (!canUndoModerationBy(v.role, doerRole)) {
        throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Este silêncio foi aplicado pelo Mestre; só o Mestre pode alterá-lo.');
      }
    }
    const minutes = dto.minutes ?? null;
    const until = minutes === null ? null : new Date(now.getTime() + minutes * 60_000);
    const reason = normalizeUserText(dto.reason, false)?.slice(0, CHAT_MUTE_REASON_MAX) ?? null;
    // INSERT ... ON CONFLICT atomico: duas requisicoes paralelas para o mesmo usuario nao disputam (o upsert do Prisma faz SELECT + INSERT e
    // a perdedora tomava P2002 -> 500).
    await this.prisma.$executeRaw`
      INSERT INTO "ChatMute" ("organizationId", "userId", "mutedById", "reason", "until", "createdAt")
      VALUES (${v.organizationId}, ${dto.userId}, ${v.userId}, ${reason}, ${until}, ${now})
      ON CONFLICT ("organizationId", "userId")
      DO UPDATE SET "mutedById" = EXCLUDED."mutedById", "reason" = EXCLUDED."reason", "until" = EXCLUDED."until", "createdAt" = EXCLUDED."createdAt"`;
    const row = await this.prisma.chatMute.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: v.organizationId, userId: dto.userId } },
    });
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_USER_MUTE,
      entity: AuditEntity.CHAT_MUTE,
      entityId: dto.userId,
      meta: { minutes, until: until ? until.toISOString() : null, withReason: reason !== null },
    });
    return (await this.muteItems([row]))[0];
  }

  /** DELETE /chat/mutes/:userId. Sem silencio vigente = 404. O que o MESTRE silenciou so o MESTRE libera. */
  async unmute(v: ChatViewer, userId: number): Promise<{ ok: true }> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    if (!idInRange(userId)) throw chatNotFound();
    const row = await this.prisma.chatMute.findUnique({
      where: { organizationId_userId: { organizationId: v.organizationId, userId } },
      select: { mutedById: true, until: true },
    });
    if (!row || (row.until !== null && row.until.getTime() <= Date.now())) throw chatNotFound();
    const doerRole = (await this.access.roles(v.organizationId, [row.mutedById], true)).get(row.mutedById);
    if (!canUndoModerationBy(v.role, doerRole)) {
      throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Este silêncio foi aplicado pelo Mestre; só o Mestre pode removê-lo.');
    }
    await this.prisma.chatMute.deleteMany({ where: { organizationId: v.organizationId, userId } });
    await this.audit.record({
      organizationId: v.organizationId,
      action: AuditAction.CHAT_USER_UNMUTE,
      entity: AuditEntity.CHAT_MUTE,
      entityId: userId,
    });
    return { ok: true };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Historico recente (painel)
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * GET /chat/moderation/messages?cursor=&q=: as ultimas 200 mensagens do grupo, da MAIS NOVA para a mais antiga (HIDDEN/DELETED sem
   * corpo). `q` filtra pelo texto das publicadas. Cada item traz `hiddenBy`, `canHide` e `canRestore` para o painel.
   */
  async recentMessages(v: ChatViewer, query: ModerationMessagesQueryDto): Promise<{ items: ChatModerationMessageItem[]; nextCursor: string | null }> {
    await this.access.requireEnabled(v);
    this.access.assertModerator(v);
    const limit = query.limit ?? 50;
    let cursor: number | null = null;
    if (query.cursor !== undefined) {
      cursor = parseIdCursor(query.cursor);
      if (cursor === null) throw chatInvalidCursor();
    }
    const q = normalizeUserText(query.q, false);
    // Piso da janela: id da 200a mensagem mais nova (nada mais antigo que isso aparece, nem pela busca).
    const floorRow = await this.prisma.chatMessage.findMany({
      where: { organizationId: v.organizationId },
      orderBy: { id: 'desc' },
      skip: CHAT_MODERATION_WINDOW - 1,
      take: 1,
      select: { id: true },
    });
    const floor = floorRow[0]?.id ?? 1;
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        organizationId: v.organizationId,
        id: { gte: floor, ...(cursor !== null ? { lt: cursor } : {}) },
        ...(q ? { status: ChatMessageStatus.PUBLISHED, type: ChatMessageType.TEXT, body: { contains: q, mode: 'insensitive' as const } } : {}),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      select: EVIDENCE_SELECT,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const views = await this.presenter.messages(v, page);
    const roleIds = page.flatMap((r) => [r.authorUserId, ...(r.hiddenById !== null ? [r.hiddenById] : [])]);
    const roles = await this.access.roles(v.organizationId, roleIds, true);
    const items: ChatModerationMessageItem[] = views.map((view, i) => {
      const row = page[i];
      const authorRole: OrgRole | undefined = roles.get(row.authorUserId);
      const hiddenBy = row.status === ChatMessageStatus.HIDDEN ? (row.hiddenById === null && row.hiddenReason === 'REPORTS' ? 'REPORTS' : 'MODERATOR') : null;
      return {
        ...view,
        hiddenBy,
        canHide: row.status === ChatMessageStatus.PUBLISHED && row.authorUserId !== v.userId && canModerateRole(v.role, authorRole),
        canRestore:
          row.status === ChatMessageStatus.HIDDEN && (row.hiddenById === null || canUndoModerationBy(v.role, roles.get(row.hiddenById))),
        deletedByAuthor: row.status === ChatMessageStatus.DELETED,
        evidence: evidenceOf(row),
      };
    });
    return { items, nextCursor: hasMore && page.length > 0 ? String(page[page.length - 1].id) : null };
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** Mensagem do GRUPO do token por id; inexistente ou de outro grupo = o mesmo 404. */
  private async findMessage(v: ChatViewer, id: number): Promise<ChatMessageRow> {
    if (!idInRange(id)) throw chatNotFound();
    const row = await this.prisma.chatMessage.findFirst({ where: { id, organizationId: v.organizationId }, select: CHAT_MESSAGE_SELECT });
    if (!row) throw chatNotFound();
    return row;
  }
}
