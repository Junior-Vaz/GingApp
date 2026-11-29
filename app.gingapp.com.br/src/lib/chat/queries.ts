import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { usePageVisible } from "@/lib/chaveamento/page-state";
import {
  CHAT_REACTIONS_MAX_PER_USER,
  chatApi,
  fetchLive,
  type ChatCustomSticker,
  type ChatMessage,
  type ChatMessagesPage,
  type ChatReportReason,
  type ChatSettings,
  type ChatStickerPayload,
  type ChatUnread,
} from "./api";
import { Poller, type PollOutcome } from "./polling";
import { SETTINGS_STALE_CODES, chatErrorMessage, myReactionCount, newClientMsgId, toggleReactionLocal, type DisplayMessage } from "./rules";

/* ---------------------------------------------------------------------------------------------
 * Estado do chat no react-query (SÓ em memória: mensagens nunca vão para localStorage/IndexedDB).
 *   feed   = janela ao vivo + páginas anteriores já carregadas + ETag da janela (para o 304);
 *   unread = contador do botão flutuante;
 * Envios em curso (otimistas) ficam no estado do componente, não no cache.
 * ------------------------------------------------------------------------------------------- */

export const chatKeys = {
  settings: ["chat", "settings"] as const,
  feed: ["chat", "feed"] as const,
  unread: ["chat", "unread"] as const,
  stickers: ["chat", "stickers"] as const,
};

export interface ChatFeed {
  /** Crescente por id; sem repetidos. */
  items: ChatMessage[];
  /** Cursor da página anterior (`before`); `null` = já está no começo do histórico. */
  olderCursor: number | null;
  /** ETag fraca da janela ao vivo (para `If-None-Match`). */
  etag: string | null;
}

/** União por id (o que chegou agora vence) em ordem crescente. */
export function mergeMessages(previous: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<number, ChatMessage>();
  for (const message of previous) byId.set(message.id, message);
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/** Aplica uma janela ao vivo ao feed: mantém o que já estava (a janela desliza), atualiza o que veio, guarda o ETag. */
export function mergeLive(previous: ChatFeed | undefined, page: ChatMessagesPage, etag: string | null): ChatFeed {
  return {
    items: mergeMessages(previous?.items ?? [], page.items),
    olderCursor: previous ? previous.olderCursor : page.nextCursor,
    etag,
  };
}

/** Põe/atualiza uma mensagem (resposta de envio, restauração) no feed em cache. */
export function upsertMessage(feed: ChatFeed | undefined, message: ChatMessage): ChatFeed | undefined {
  if (!feed) return feed;
  return { ...feed, items: mergeMessages(feed.items, [message]) };
}

function patchMessage(queryClient: QueryClient, id: number, update: (message: ChatMessage) => ChatMessage): void {
  queryClient.setQueryData<ChatFeed>(chatKeys.feed, (feed) => (feed ? { ...feed, items: feed.items.map((item) => (item.id === id ? update(item) : item)) } : feed));
}

const removedCopy = (message: ChatMessage, status: "HIDDEN" | "DELETED"): ChatMessage => ({
  ...message,
  status,
  body: null,
  sticker: null,
  reactions: [],
  author: { ...message.author, photo: null, roleLabel: null },
});

async function loadInitialFeed(signal?: AbortSignal): Promise<ChatFeed> {
  const result = await fetchLive(null, signal);
  if (result.notModified) return { items: [], olderCursor: null, etag: null };
  return mergeLive(undefined, result.page, result.etag);
}

function refreshSettingsOnPermissionError(queryClient: QueryClient, error: unknown): void {
  if (error instanceof ApiError && error.code && SETTINGS_STALE_CODES.includes(error.code)) {
    void queryClient.invalidateQueries({ queryKey: chatKeys.settings });
  }
}

/* ---------- Configuração ---------- */

export function useChatSettings() {
  return useQuery({ queryKey: chatKeys.settings, queryFn: chatApi.settings, staleTime: 60_000, retry: false });
}

/** O botão flutuante e o modal só existem com o chat ligado e leitura permitida. */
export const chatAvailable = (settings: ChatSettings | undefined): settings is ChatSettings => settings !== undefined && settings.enabled && settings.canRead;

/* ---------- Janela ao vivo ---------- */

/** Carga inicial (esqueleto/erro); depois quem atualiza é o `useChatLive` (polling), não o react-query. */
export function useChatFeed(enabled: boolean) {
  return useQuery({ queryKey: chatKeys.feed, queryFn: ({ signal }) => loadInitialFeed(signal), enabled, staleTime: Infinity, retry: false });
}

/**
 * Polling do modal aberto (contrato §6). `task`: sem dados ainda -> carga inicial (deduplicada com a do `useChatFeed`);
 * com dados -> `If-None-Match` (304 = mantém o estado). Devolve `failing` (faixa "Sem conexão") e `kick` (consulta já,
 * ao enviar). Desmontar limpa o timer.
 */
export function useChatLive(active: boolean, poll: ChatSettings["poll"]) {
  const queryClient = useQueryClient();
  const pollerRef = useRef<Poller | null>(null);
  const [failing, setFailing] = useState(false);

  useEffect(() => {
    if (!active) return;
    const task = async (signal: AbortSignal): Promise<PollOutcome> => {
      const current = queryClient.getQueryData<ChatFeed>(chatKeys.feed);
      try {
        if (!current) {
          await queryClient.fetchQuery({ queryKey: chatKeys.feed, queryFn: ({ signal: querySignal }) => loadInitialFeed(querySignal), staleTime: 0 });
          return "changed";
        }
        const result = await fetchLive(current.etag, signal);
        if (result.notModified) return "unchanged";
        queryClient.setQueryData<ChatFeed>(chatKeys.feed, (feed) => mergeLive(feed ?? current, result.page, result.etag));
        return "changed";
      } catch (error) {
        refreshSettingsOnPermissionError(queryClient, error);
        if (signal.aborted) return "unchanged";
        throw error;
      }
    };
    const poller = new Poller({ task, intervalMs: poll.openMs, idleMs: poll.idleMs, onFailing: setFailing });
    pollerRef.current = poller;
    poller.start();
    return () => {
      poller.stop();
      pollerRef.current = null;
      setFailing(false);
    };
  }, [active, poll.openMs, poll.idleMs, queryClient]);

  const kick = useCallback(() => pollerRef.current?.kick(), []);
  return { failing, kick };
}

/** Páginas anteriores (cursor `before`): acrescenta ao feed e move o cursor. */
export function useLoadOlder() {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const load = useCallback(async () => {
    const feed = queryClient.getQueryData<ChatFeed>(chatKeys.feed);
    if (!feed || feed.olderCursor === null || busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      const page = await chatApi.older(feed.olderCursor);
      queryClient.setQueryData<ChatFeed>(chatKeys.feed, (current) =>
        current ? { ...current, items: mergeMessages(current.items, page.items), olderCursor: page.nextCursor } : current,
      );
    } catch (failure) {
      setError(chatErrorMessage(failure, "Não foi possível carregar as mensagens anteriores."));
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [queryClient]);
  return { load, loading, error };
}

/* ---------- Não lidas (botão flutuante) ---------- */

/**
 * Com o modal FECHADO: só `GET /chat/unread` a cada `badgeMs` (45 s), com a aba visível. O contador sai do cache
 * (`chatKeys.unread`), que o modal zera ao ler.
 */
export function useChatBadge(active: boolean, badgeMs: number): ChatUnread | undefined {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!active) return;
    const poller = new Poller({
      intervalMs: badgeMs,
      task: async () => {
        try {
          const next = await chatApi.unread();
          const previous = queryClient.getQueryData<ChatUnread>(chatKeys.unread);
          queryClient.setQueryData<ChatUnread>(chatKeys.unread, next);
          return previous && previous.count === next.count && previous.lastId === next.lastId ? "unchanged" : "changed";
        } catch (error) {
          refreshSettingsOnPermissionError(queryClient, error);
          throw error;
        }
      },
    });
    poller.start();
    return () => poller.stop();
  }, [active, badgeMs, queryClient]);
  return useQuery({ queryKey: chatKeys.unread, queryFn: chatApi.unread, enabled: false, staleTime: Infinity }).data;
}

/** Marca como lido (só avança) quando o modal está aberto, a aba visível e o usuário está no fim da lista. */
export function useMarkRead(active: boolean, lastId: number) {
  const queryClient = useQueryClient();
  const sent = useRef(0);
  const visible = usePageVisible();
  useEffect(() => {
    if (!active || !visible || lastId <= sent.current) return;
    const timer = setTimeout(() => {
      const previous = sent.current;
      sent.current = lastId;
      chatApi.markRead(lastId).then(
        () => queryClient.setQueryData<ChatUnread>(chatKeys.unread, { count: 0, more: false, lastId }),
        () => {
          sent.current = previous;
        },
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [active, visible, lastId, queryClient]);
}

/* ---------- Envio otimista ---------- */

export interface PendingMessage {
  clientMsgId: string;
  type: "TEXT" | "STICKER";
  body: string | null;
  sticker: ChatStickerPayload | null;
  status: "sending" | "failed";
  error: string | null;
  createdAt: string;
}

export type SendRequest = { type: "TEXT"; body: string } | { type: "STICKER"; sticker: ChatStickerPayload };

/** Balão local (`id` negativo, nunca colide com ids do servidor) do envio em curso/com falha. */
export function pendingToMessage(pending: PendingMessage, me: { userId: number; name: string }, index: number): DisplayMessage {
  return {
    id: -(index + 1),
    type: pending.type,
    status: "PUBLISHED",
    body: pending.body,
    sticker: pending.sticker,
    author: { userId: me.userId, name: me.name, photo: null, roleLabel: null },
    mine: true,
    reactions: [],
    createdAt: pending.createdAt,
    clientMsgId: pending.clientMsgId,
    local: { status: pending.status, error: pending.error },
  };
}

/**
 * Envio otimista com `clientMsgId` (uuid): o balão aparece já "enviando…" e vira o da resposta do servidor; falha vira
 * "Não enviada" e o reenvio REUSA o mesmo `clientMsgId` (o servidor devolve a mensagem já criada em vez de duplicar).
 * Se o `poll` trouxer a mensagem antes da resposta do POST, o pendente some pelo `clientMsgId` (ver `visiblePending`).
 */
export function useChatSender(onSent?: () => void) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const inFlight = useRef(new Set<string>());
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;

  const attempt = useCallback(
    async (item: PendingMessage) => {
      if (inFlight.current.has(item.clientMsgId)) return;
      inFlight.current.add(item.clientMsgId);
      try {
        const created = await chatApi.send(
          item.type === "TEXT" && item.body !== null
            ? { type: "TEXT", body: item.body, clientMsgId: item.clientMsgId }
            : { type: "STICKER", sticker: item.sticker?.ref ?? "", clientMsgId: item.clientMsgId },
        );
        queryClient.setQueryData<ChatFeed | undefined>(chatKeys.feed, (feed) => upsertMessage(feed, created));
        setPending((list) => list.filter((entry) => entry.clientMsgId !== item.clientMsgId));
        onSentRef.current?.();
      } catch (error) {
        refreshSettingsOnPermissionError(queryClient, error);
        const message = chatErrorMessage(error, "Não foi possível enviar.");
        setPending((list) => list.map((entry) => (entry.clientMsgId === item.clientMsgId ? { ...entry, status: "failed", error: message } : entry)));
      } finally {
        inFlight.current.delete(item.clientMsgId);
      }
    },
    [queryClient],
  );

  const send = useCallback(
    (request: SendRequest) => {
      const item: PendingMessage = {
        clientMsgId: newClientMsgId(),
        type: request.type,
        body: request.type === "TEXT" ? request.body : null,
        sticker: request.type === "STICKER" ? request.sticker : null,
        status: "sending",
        error: null,
        createdAt: new Date().toISOString(),
      };
      setPending((list) => [...list, item]);
      void attempt(item);
    },
    [attempt],
  );

  const retry = useCallback(
    (clientMsgId: string) => {
      const item = pending.find((entry) => entry.clientMsgId === clientMsgId);
      if (!item || item.status !== "failed") return;
      const next: PendingMessage = { ...item, status: "sending", error: null };
      setPending((list) => list.map((entry) => (entry.clientMsgId === clientMsgId ? next : entry)));
      void attempt(next);
    },
    [attempt, pending],
  );

  const discard = useCallback((clientMsgId: string) => setPending((list) => list.filter((entry) => entry.clientMsgId !== clientMsgId)), []);

  return { pending, send, retry, discard };
}

/** Pendentes que ainda não apareceram no feed (o poll pode trazer a mensagem antes da resposta do POST). */
export function visiblePending(pending: readonly PendingMessage[], items: readonly ChatMessage[]): PendingMessage[] {
  const known = new Set(items.flatMap((item) => (item.clientMsgId ? [item.clientMsgId] : [])));
  return pending.filter((entry) => !known.has(entry.clientMsgId));
}

/* ---------- Ações sobre mensagens ---------- */

/** Reagir/desfazer (otimista; volta ao estado anterior se o servidor recusar). */
export function useToggleReaction() {
  const queryClient = useQueryClient();
  return useCallback(
    async (message: ChatMessage, emoji: string) => {
      const before = message.reactions;
      const had = before.some((item) => item.emoji === emoji && item.mine);
      if (!had && myReactionCount(before) >= CHAT_REACTIONS_MAX_PER_USER) {
        toast.info(`Você pode usar até ${CHAT_REACTIONS_MAX_PER_USER} reações por mensagem. Remova uma para escolher outra.`);
        return;
      }
      patchMessage(queryClient, message.id, (current) => ({ ...current, reactions: toggleReactionLocal(current.reactions, emoji) }));
      try {
        const reactions = had ? await chatApi.unreact(message.id, emoji) : await chatApi.react(message.id, emoji);
        patchMessage(queryClient, message.id, (current) => ({ ...current, reactions }));
      } catch (error) {
        patchMessage(queryClient, message.id, (current) => ({ ...current, reactions: before }));
        refreshSettingsOnPermissionError(queryClient, error);
        toast.error(chatErrorMessage(error, "Não foi possível reagir."));
      }
    },
    [queryClient],
  );
}

/** Apagar a própria (DELETED) ou, como moderador, ocultar a de outra pessoa (HIDDEN). Resolve `true` se deu certo. */
export function useRemoveMessage() {
  const queryClient = useQueryClient();
  return useCallback(
    async (message: ChatMessage, moderation: boolean): Promise<boolean> => {
      try {
        await chatApi.remove(message.id);
        const status = moderation ? "HIDDEN" : "DELETED";
        patchMessage(queryClient, message.id, (current) => removedCopy(current, status));
        toast.success(moderation ? "Mensagem ocultada." : "Mensagem apagada.");
        return true;
      } catch (error) {
        refreshSettingsOnPermissionError(queryClient, error);
        toast.error(chatErrorMessage(error, "Não foi possível apagar a mensagem."));
        return false;
      }
    },
    [queryClient],
  );
}

export function useRestoreMessage() {
  const queryClient = useQueryClient();
  return useCallback(
    async (message: ChatMessage): Promise<boolean> => {
      try {
        const restored = await chatApi.restore(message.id);
        queryClient.setQueryData<ChatFeed | undefined>(chatKeys.feed, (feed) => upsertMessage(feed, restored));
        toast.success("Mensagem restaurada.");
        return true;
      } catch (error) {
        toast.error(chatErrorMessage(error, "Não foi possível restaurar a mensagem."));
        return false;
      }
    },
    [queryClient],
  );
}

export function useMuteUser() {
  return useCallback(async (userId: number, minutes: number | null, name: string): Promise<boolean> => {
    try {
      await chatApi.mute({ userId, minutes });
      toast.success(`${name} foi silenciado(a).`);
      return true;
    } catch (error) {
      toast.error(chatErrorMessage(error, "Não foi possível silenciar."));
      return false;
    }
  }, []);
}

export function useReportMessage() {
  const [pending, setPending] = useState(false);
  const report = useCallback(async (id: number, reason: ChatReportReason, note: string): Promise<boolean> => {
    setPending(true);
    try {
      await chatApi.report(id, { reason, ...(note ? { note } : {}) });
      toast.success("Denúncia enviada. Obrigado por ajudar a cuidar do grupo.");
      return true;
    } catch (error) {
      toast.error(chatErrorMessage(error, "Não foi possível enviar a denúncia. Tente de novo."));
      return false;
    } finally {
      setPending(false);
    }
  }, []);
  return { report, pending };
}

/* ---------- Figurinhas do grupo ---------- */

export function useChatStickers(enabled: boolean) {
  return useQuery<ChatCustomSticker[]>({ queryKey: chatKeys.stickers, queryFn: chatApi.stickers, enabled, staleTime: 5 * 60_000, retry: false });
}
