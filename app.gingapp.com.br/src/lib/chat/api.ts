import { API_URL, ApiError, api } from "@/lib/api";
import { getToken } from "@/lib/session";

/* ---------------------------------------------------------------------------------------------
 * Chat do grupo (canal geral). Tipos e chamadas = `docs/CONTRATO_CHAT.md` seção 4.
 * Os parsers leem EXATAMENTE as chaves do contrato; campo ausente/inválido vira o valor neutro
 * (nunca undefined/NaN na tela). Nada daqui vai para localStorage.
 * ------------------------------------------------------------------------------------------- */

export const CHAT_BODY_MAX = 500;
export const CHAT_LIVE_LIMIT = 50;
export const CHAT_OLDER_LIMIT = 40;
export const CHAT_REACTIONS_MAX_PER_USER = 3;

/** Conjunto fixo de reações (o servidor manda o mesmo em `settings.reactions`). */
export const DEFAULT_CHAT_REACTIONS: readonly string[] = ["👍", "❤️", "😂", "🔥", "👏", "😮"];

export type ChatMessageType = "TEXT" | "STICKER";
export type ChatMessageStatus = "PUBLISHED" | "HIDDEN" | "DELETED";
export type ChatReportReason = "OFENSIVO" | "IMPROPRIO" | "SPAM" | "CONTATO" | "OUTRO";

export type ChatStickerPayload =
  | { ref: string; kind: "builtin"; key: string }
  | { ref: string; kind: "custom"; url: string; label: string };

export interface ChatAuthor {
  userId: number;
  name: string;
  photo: string | null;
  roleLabel: string | null;
}

export interface ChatReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface ChatMessage {
  id: number;
  type: ChatMessageType;
  status: ChatMessageStatus;
  body: string | null;
  sticker: ChatStickerPayload | null;
  author: ChatAuthor;
  mine: boolean;
  reactions: ChatReaction[];
  createdAt: string;
  clientMsgId: string | null;
}

export interface ChatSettings {
  enabled: boolean;
  canRead: boolean;
  canPost: boolean;
  canModerate: boolean;
  isMestre: boolean;
  /** Silenciado agora. `muted: true` com `mutedUntil: null` = sem prazo (campo extra do backend; ver divergências do contrato). */
  muted: boolean;
  mutedUntil: string | null;
  slowModeSeconds: number;
  bodyMax: number;
  reactions: string[];
  poll: { openMs: number; idleMs: number; badgeMs: number };
}

export interface ChatMessagesPage {
  items: ChatMessage[];
  nextCursor: number | null;
}

export interface ChatUnread {
  count: number;
  more: boolean;
  lastId: number;
}

export interface ChatCustomSticker {
  id: number;
  label: string;
  url: string;
}

export type SendInput =
  | { type: "TEXT"; body: string; clientMsgId: string }
  | { type: "STICKER"; sticker: string; clientMsgId: string };

/* ---------- Parsers ---------- */

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const strOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown, fallback = 0): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const numOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const bool = (value: unknown): boolean => value === true;

export function parseReactions(raw: unknown): ChatReaction[] {
  if (!Array.isArray(raw)) return [];
  const list: ChatReaction[] = [];
  for (const item of raw) {
    if (!isObj(item) || typeof item["emoji"] !== "string") continue;
    list.push({ emoji: item["emoji"], count: Math.max(0, Math.trunc(num(item["count"]))), mine: bool(item["mine"]) });
  }
  return list;
}

function parseSticker(raw: unknown): ChatStickerPayload | null {
  if (!isObj(raw)) return null;
  const ref = str(raw["ref"]);
  if (raw["kind"] === "builtin" && typeof raw["key"] === "string") return { ref, kind: "builtin", key: raw["key"] };
  // Figurinha do grupo apagada: o servidor manda `url`/`label` nulos. Fica como custom sem url (a tela mostra "indisponível").
  if (raw["kind"] === "custom") return { ref, kind: "custom", url: str(raw["url"]), label: str(raw["label"], "Figurinha") };
  return null;
}

function parseAuthor(raw: unknown): ChatAuthor {
  const author = isObj(raw) ? raw : {};
  return {
    userId: num(author["userId"]),
    name: str(author["name"], "Participante"),
    photo: strOrNull(author["photo"]),
    roleLabel: strOrNull(author["roleLabel"]),
  };
}

export function parseChatMessage(raw: unknown): ChatMessage | null {
  if (!isObj(raw) || typeof raw["id"] !== "number") return null;
  const status: ChatMessageStatus = raw["status"] === "HIDDEN" || raw["status"] === "DELETED" ? raw["status"] : "PUBLISHED";
  const removed = status !== "PUBLISHED";
  return {
    id: raw["id"],
    type: raw["type"] === "STICKER" ? "STICKER" : "TEXT",
    status,
    body: removed ? null : strOrNull(raw["body"]),
    sticker: removed ? null : parseSticker(raw["sticker"]),
    author: parseAuthor(raw["author"]),
    mine: bool(raw["mine"]),
    reactions: removed ? [] : parseReactions(raw["reactions"]),
    createdAt: str(raw["createdAt"]),
    clientMsgId: strOrNull(raw["clientMsgId"]),
  };
}

export function parseMessagesPage(raw: unknown): ChatMessagesPage {
  const body = isObj(raw) ? raw : {};
  const items = Array.isArray(body["items"]) ? body["items"].flatMap((item) => parseChatMessage(item) ?? []) : [];
  return { items, nextCursor: numOrNull(body["nextCursor"]) };
}

export function parseChatSettings(raw: unknown): ChatSettings {
  const body = isObj(raw) ? raw : {};
  const poll = isObj(body["poll"]) ? body["poll"] : {};
  const reactions = Array.isArray(body["reactions"]) ? body["reactions"].filter((item): item is string => typeof item === "string") : [];
  return {
    enabled: bool(body["enabled"]),
    canRead: bool(body["canRead"]),
    canPost: bool(body["canPost"]),
    canModerate: bool(body["canModerate"]),
    isMestre: bool(body["isMestre"]),
    muted: bool(body["muted"]) || strOrNull(body["mutedUntil"]) !== null,
    mutedUntil: strOrNull(body["mutedUntil"]),
    slowModeSeconds: num(body["slowModeSeconds"], 2),
    bodyMax: num(body["bodyMax"], CHAT_BODY_MAX),
    reactions: reactions.length > 0 ? reactions : [...DEFAULT_CHAT_REACTIONS],
    poll: { openMs: num(poll["openMs"], 4000), idleMs: num(poll["idleMs"], 8000), badgeMs: num(poll["badgeMs"], 45000) },
  };
}

export function parseUnread(raw: unknown): ChatUnread {
  const body = isObj(raw) ? raw : {};
  return { count: Math.max(0, Math.trunc(num(body["count"]))), more: bool(body["more"]), lastId: Math.max(0, Math.trunc(num(body["lastId"]))) };
}

function parseCustomStickers(raw: unknown): ChatCustomSticker[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) =>
    isObj(item) && typeof item["id"] === "number" && typeof item["url"] === "string"
      ? [{ id: item["id"], label: str(item["label"], "Figurinha"), url: item["url"] }]
      : [],
  );
}

/* ---------- Janela ao vivo com ETag ---------- */

export type LiveResult = { notModified: true } | { notModified: false; page: ChatMessagesPage; etag: string | null };

/**
 * `GET /chat/messages` (janela mais recente) com `If-None-Match`. O helper `api` não expõe cabeçalhos de requisição
 * nem o 304, então usa `fetch` direto (Authorization igual ao `api`). 304 = nada mudou (sem corpo). Erros viram `ApiError`
 * com `code`; um 401 é repassado ao `api` para acionar o tratamento central de sessão expirada.
 */
export async function fetchLive(etag: string | null, signal?: AbortSignal): Promise<LiveResult> {
  const path = `/chat/messages?limit=${CHAT_LIVE_LIMIT}`;
  const token = getToken();
  const response = await fetch(`${API_URL}${path}`, {
    method: "GET",
    cache: "no-store",
    ...(signal ? { signal } : {}),
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(etag ? { "If-None-Match": etag } : {}),
    },
  });
  if (response.status === 304) return { notModified: true };
  if (!response.ok) {
    if (response.status === 401) await api.get(path).catch(() => undefined);
    const body: unknown = await response.json().catch(() => null);
    const message = isObj(body) && typeof body["message"] === "string" ? body["message"] : `Erro ${response.status} ao chamar ${path}`;
    const code = isObj(body) && typeof body["code"] === "string" ? body["code"] : undefined;
    throw new ApiError(message, response.status, code, body);
  }
  const text = await response.text();
  return { notModified: false, page: parseMessagesPage(text ? JSON.parse(text) : null), etag: response.headers.get("ETag") };
}

/* ---------- Chamadas ---------- */

const query = (params: Record<string, string | number | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const chatApi = {
  settings: async (): Promise<ChatSettings> => parseChatSettings(await api.get<unknown>("/chat/settings")),
  unread: async (): Promise<ChatUnread> => parseUnread(await api.get<unknown>("/chat/unread")),
  markRead: (lastId: number) => api.post<unknown>("/chat/read", { lastId }),
  older: async (before: number): Promise<ChatMessagesPage> =>
    parseMessagesPage(await api.get<unknown>(`/chat/messages${query({ before, limit: CHAT_OLDER_LIMIT })}`)),
  send: async (input: SendInput): Promise<ChatMessage> => {
    const created = parseChatMessage(await api.post<unknown>("/chat/messages", input));
    if (!created) throw new ApiError("Resposta inesperada do servidor.", 502);
    return created;
  },
  remove: (id: number, reason?: string) => api.delete<unknown>(`/chat/messages/${id}${query({ reason })}`),
  restore: async (id: number): Promise<ChatMessage> => {
    const restored = parseChatMessage(await api.post<unknown>(`/chat/messages/${id}/restore`));
    if (!restored) throw new ApiError("Resposta inesperada do servidor.", 502);
    return restored;
  },
  react: async (id: number, emoji: string): Promise<ChatReaction[]> => {
    const body = await api.post<unknown>(`/chat/messages/${id}/reactions`, { emoji });
    return parseReactions(isObj(body) ? body["reactions"] : null);
  },
  unreact: async (id: number, emoji: string): Promise<ChatReaction[]> => {
    const body = await api.delete<unknown>(`/chat/messages/${id}/reactions/${encodeURIComponent(emoji)}`);
    return parseReactions(isObj(body) ? body["reactions"] : null);
  },
  report: (id: number, input: { reason: ChatReportReason; note?: string }) => api.post<unknown>(`/chat/messages/${id}/report`, input),
  mute: (input: { userId: number; minutes: number | null; reason?: string }) => api.post<unknown>("/chat/mutes", input),
  stickers: async (): Promise<ChatCustomSticker[]> => parseCustomStickers(await api.get<unknown>("/chat/stickers")),
};
