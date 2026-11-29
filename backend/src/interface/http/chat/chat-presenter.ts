import { Injectable } from '@nestjs/common';
import { ChatMessageStatus, ChatMessageType, OrgRole, Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { AUTHOR_SELECT, AuthorRow } from '../feed/feed-presenter';
import { ChatAccessService, ChatViewer } from './chat-access';
import { CHAT_REACTIONS, chatDisplayName, chatRoleLabel, parseStickerRef } from './chat-rules';

/** Campos de mensagem que a apresentacao e as regras precisam (um select so, sem N+1). */
export const CHAT_MESSAGE_SELECT = {
  id: true,
  organizationId: true,
  authorUserId: true,
  clientMsgId: true,
  type: true,
  body: true,
  stickerRef: true,
  status: true,
  hiddenById: true,
  hiddenReason: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ChatMessageSelect;

export type ChatMessageRow = Prisma.ChatMessageGetPayload<{ select: typeof CHAT_MESSAGE_SELECT }>;

/** Autor publico: SO apelido (ou 1o nome), foto e rotulo do papel. Nunca sobrenome, e-mail, telefone, documento ou nascimento. */
export interface ChatAuthorView {
  userId: number;
  name: string;
  photo: string | null;
  roleLabel: string | null;
}

export interface ChatReactionView {
  emoji: string;
  count: number;
  mine: boolean;
}

export type ChatStickerView =
  | { ref: string; kind: 'builtin'; key: string }
  | { ref: string; kind: 'custom'; url: string | null; label: string | null };

/** Forma publica da mensagem (contrato secao 4.2). Unico presenter: nenhum outro campo pessoal sai do modulo. */
export interface ChatMessageView {
  id: number;
  type: ChatMessageType;
  status: ChatMessageStatus;
  body: string | null;
  sticker: ChatStickerView | null;
  author: ChatAuthorView;
  mine: boolean;
  reactions: ChatReactionView[];
  createdAt: Date;
  clientMsgId: string | null;
}

interface AuthorInfo {
  name: string;
  photo: string | null;
}

/** Nome (apelido/1o nome) e foto do autor, a partir da ficha (Person) ou do login. */
export function authorInfo(row: AuthorRow): AuthorInfo {
  return {
    name: chatDisplayName(row.person?.nickname, row.person?.name ?? row.name),
    photo: row.person?.photo ?? row.photo ?? null,
  };
}

@Injectable()
export class ChatPresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
  ) {}

  /** Autores (nome/foto) de varios usuarios numa consulta. */
  async authors(userIds: number[]): Promise<Map<number, AuthorInfo>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: AUTHOR_SELECT });
    return new Map(rows.map((r) => [r.id, authorInfo(r)]));
  }

  /** Reacoes (contagem + "minha") de varias mensagens: um groupBy e uma consulta das minhas, sem N+1. */
  async reactions(messageIds: number[], viewerId: number): Promise<Map<number, ChatReactionView[]>> {
    const out = new Map<number, ChatReactionView[]>();
    if (messageIds.length === 0) return out;
    const [grouped, mine] = await Promise.all([
      this.prisma.chatReaction.groupBy({ by: ['messageId', 'emoji'], where: { messageId: { in: messageIds } }, _count: { _all: true } }),
      this.prisma.chatReaction.findMany({ where: { messageId: { in: messageIds }, userId: viewerId }, select: { messageId: true, emoji: true } }),
    ]);
    const mineSet = new Set(mine.map((m) => `${m.messageId}|${m.emoji}`));
    for (const g of grouped) {
      const list = out.get(g.messageId) ?? [];
      list.push({ emoji: g.emoji, count: g._count._all, mine: mineSet.has(`${g.messageId}|${g.emoji}`) });
      out.set(g.messageId, list);
    }
    const order = (emoji: string): number => {
      const i = CHAT_REACTIONS.indexOf(emoji);
      return i < 0 ? CHAT_REACTIONS.length : i;
    };
    for (const list of out.values()) list.sort((a, b) => order(a.emoji) - order(b.emoji));
    return out;
  }

  /** Figurinhas do GRUPO usadas pelas mensagens (id -> url/rotulo), mesmo as desativadas (mensagens antigas seguem exibindo a imagem). */
  private async customStickers(organizationId: number, rows: ChatMessageRow[]): Promise<Map<number, { url: string; label: string }>> {
    const ids = new Set<number>();
    for (const r of rows) {
      if (r.status !== ChatMessageStatus.PUBLISHED || r.type !== ChatMessageType.STICKER) continue;
      const parsed = parseStickerRef(r.stickerRef);
      if (parsed?.kind === 'custom') ids.add(parsed.id);
    }
    if (ids.size === 0) return new Map();
    const stickers = await this.prisma.chatSticker.findMany({ where: { organizationId, id: { in: [...ids] } }, select: { id: true, url: true, label: true } });
    return new Map(stickers.map((s) => [s.id, { url: s.url, label: s.label }]));
  }

  /**
   * Mensagens -> forma publica. HIDDEN/DELETED chegam so com `status` (sem `body`, `sticker` nem reacoes) e com o autor minimo
   * `{userId, name, photo:null, roleLabel:null}`. `clientMsgId` so aparece para o proprio autor.
   */
  async messages(v: ChatViewer, rows: ChatMessageRow[]): Promise<ChatMessageView[]> {
    if (rows.length === 0) return [];
    const published = rows.filter((r) => r.status === ChatMessageStatus.PUBLISHED);
    const [authors, roles, reactions, customs] = await Promise.all([
      this.authors(rows.map((r) => r.authorUserId)),
      this.access.roles(
        v.organizationId,
        published.map((r) => r.authorUserId),
      ),
      this.reactions(
        published.map((r) => r.id),
        v.userId,
      ),
      this.customStickers(v.organizationId, rows),
    ]);
    return rows.map((r) => {
      const info = authors.get(r.authorUserId) ?? { name: 'Participante', photo: null };
      const mine = r.authorUserId === v.userId;
      if (r.status !== ChatMessageStatus.PUBLISHED) {
        return {
          id: r.id,
          type: r.type,
          status: r.status,
          body: null,
          sticker: null,
          author: { userId: r.authorUserId, name: info.name, photo: null, roleLabel: null },
          mine,
          reactions: [],
          createdAt: r.createdAt,
          clientMsgId: mine ? r.clientMsgId : null,
        };
      }
      const role: OrgRole | undefined = roles.get(r.authorUserId);
      return {
        id: r.id,
        type: r.type,
        status: r.status,
        body: r.type === ChatMessageType.TEXT ? r.body : null,
        sticker: r.type === ChatMessageType.STICKER ? this.sticker(r.stickerRef, customs) : null,
        author: { userId: r.authorUserId, name: info.name, photo: info.photo, roleLabel: chatRoleLabel(role) },
        mine,
        reactions: reactions.get(r.id) ?? [],
        createdAt: r.createdAt,
        clientMsgId: mine ? r.clientMsgId : null,
      };
    });
  }

  async message(v: ChatViewer, row: ChatMessageRow): Promise<ChatMessageView> {
    return (await this.messages(v, [row]))[0];
  }

  /** `stickerRef` -> objeto `sticker` do contrato (embutida: chave; do grupo: url + rotulo). Ref invalida = null. */
  private sticker(ref: string | null, customs: Map<number, { url: string; label: string }>): ChatStickerView | null {
    const parsed = parseStickerRef(ref);
    if (!parsed || !ref) return null;
    if (parsed.kind === 'builtin') return { ref, kind: 'builtin', key: parsed.key };
    const custom = customs.get(parsed.id);
    return { ref, kind: 'custom', url: custom?.url ?? null, label: custom?.label ?? null };
  }

  /** Autor para as listas da moderacao (fila de denuncias, silenciados): nome curto + foto + papel atual. */
  async moderationAuthors(organizationId: number, userIds: number[]): Promise<Map<number, ChatAuthorView>> {
    const ids = [...new Set(userIds)];
    const [authors, roles] = await Promise.all([this.authors(ids), this.access.roles(organizationId, ids)]);
    return new Map(
      ids.map((id) => {
        const info = authors.get(id) ?? { name: 'Participante', photo: null };
        return [id, { userId: id, name: info.name, photo: info.photo, roleLabel: chatRoleLabel(roles.get(id)) }];
      }),
    );
  }
}
