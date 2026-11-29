import { vi } from "vitest";
import { ChatFab } from "@/components/gingapp/chat/chat-fab";
import { $, click, mount, until, json } from "./feed-fixtures";

/**
 * Apoio dos testes do chat: fixtures que seguem o contrato (docs/CONTRATO_CHAT.md seção 4) à risca e um mock de `fetch`
 * com as rotas do chat (ETag/304 incluídos). Não é um teste (sem sufixo .test).
 */

export { act } from "react";
export { $, $$, buttonByLabel, buttonByText, cleanup, click, mount, settle, typeInto, until } from "./feed-fixtures";

type Json = Record<string, unknown>;

export const REACTIONS = ["👍", "❤️", "😂", "🔥", "👏", "😮"];

export function makeChatSettings(over: Json = {}): Json {
  return {
    enabled: true,
    canRead: true,
    canPost: true,
    canModerate: false,
    isMestre: false,
    muted: false,
    mutedUntil: null,
    slowModeSeconds: 2,
    bodyMax: 500,
    reactions: REACTIONS,
    poll: { openMs: 4000, idleMs: 8000, badgeMs: 45000 },
    ...over,
  };
}

export function author(userId: number, name: string, roleLabel: string | null = null, photo: string | null = null): Json {
  return { userId, name, photo, roleLabel };
}

/** Horário de hoje às `h:m` (hora local), em ISO. */
export const at = (hours: number, minutes = 0, daysAgo = 0): string => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
};

export function makeMsg(id: number, over: Json = {}): Json {
  return {
    id,
    type: "TEXT",
    status: "PUBLISHED",
    body: `Mensagem ${id}`,
    sticker: null,
    author: author(7, "Dani"),
    mine: false,
    reactions: [],
    createdAt: at(21, 5),
    clientMsgId: null,
    ...over,
  };
}

export interface ChatCall {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}

export interface ChatMock {
  calls: ChatCall[];
  settings: Json;
  /** Janela ao vivo (crescente por id). */
  live: Json[];
  liveNextCursor: number | null;
  /** ETag atual da janela: `If-None-Match` igual responde 304. Mude junto com `live` para simular novidade. */
  etag: string;
  older: Record<number, { items: Json[]; nextCursor: number | null }>;
  unread: Json;
  stickers: Json[];
  /** Resposta própria (devolver undefined cai no padrão). */
  respond: ((call: ChatCall) => Response | undefined | null | Promise<Response | undefined | null>) | undefined;
}

export function mockChatApi(init: Partial<ChatMock> = {}): ChatMock {
  const state: ChatMock = {
    calls: [],
    settings: makeChatSettings(),
    live: [],
    liveNextCursor: null,
    etag: 'W/"1-0"',
    older: {},
    unread: { count: 0, more: false, lastId: 0 },
    stickers: [],
    respond: undefined,
    ...init,
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, request?: RequestInit) => {
      const full = String(input).replace(/^https?:\/\/[^/]+\/api/, "");
      const [path = "", search = ""] = full.split("?");
      const method = request?.method ?? "GET";
      const rawBody = request?.body;
      const call: ChatCall = {
        method,
        path,
        query: new URLSearchParams(search),
        body: typeof rawBody === "string" ? JSON.parse(rawBody) : undefined,
        headers: (request?.headers ?? {}) as Record<string, string>,
      };
      state.calls.push(call);

      const custom = await state.respond?.(call);
      if (custom) return custom;

      if (method === "GET" && path === "/chat/settings") return json(200, state.settings);
      if (method === "GET" && path === "/chat/messages") {
        const before = call.query.get("before");
        if (before) return json(200, state.older[Number(before)] ?? { items: [], nextCursor: null });
        if (call.headers["If-None-Match"] === state.etag) return new Response(null, { status: 304 });
        return new Response(JSON.stringify({ items: state.live, nextCursor: state.liveNextCursor }), { status: 200, headers: { ETag: state.etag } });
      }
      if (method === "GET" && path === "/chat/unread") return json(200, state.unread);
      if (method === "GET" && path === "/chat/stickers") return json(200, state.stickers);
      if (method === "POST" && path === "/chat/read") return json(200, { ok: true });
      if (method === "POST" && path === "/chat/messages") {
        const input = call.body as { type: string; body?: string; sticker?: string; clientMsgId?: string };
        const id = 1000 + state.calls.filter((item) => item.method === "POST" && item.path === "/chat/messages").length;
        const created = makeMsg(id, {
          type: input.type,
          body: input.type === "TEXT" ? input.body : null,
          sticker: input.type === "STICKER" ? { ref: input.sticker, kind: "builtin", key: String(input.sticker).replace("builtin:", "") } : null,
          author: author(1, "Eu"),
          mine: true,
          createdAt: new Date().toISOString(),
          clientMsgId: input.clientMsgId ?? null,
        });
        return json(201, created);
      }
      const reactions = path.match(/^\/chat\/messages\/(\d+)\/reactions(?:\/(.+))?$/);
      if (reactions && method === "POST") return json(200, { reactions: [{ emoji: (call.body as { emoji: string }).emoji, count: 1, mine: true }] });
      if (reactions && method === "DELETE") return json(200, { reactions: [] });
      if (/^\/chat\/messages\/\d+\/report$/.test(path) && method === "POST") return json(200, { ok: true });
      if (/^\/chat\/messages\/\d+\/restore$/.test(path) && method === "POST") {
        return json(200, makeMsg(Number(path.split("/")[3]), { body: "Restaurada" }));
      }
      if (/^\/chat\/messages\/\d+$/.test(path) && method === "DELETE") return json(200, { ok: true });
      if (path === "/chat/mutes" && method === "POST") return json(200, { ok: true });

      if (method === "GET" && path === "/students/me") return json(200, []);
      if (method === "GET" && path === "/organizations") return json(200, []);
      if (method === "GET" && path === "/classes/me") return json(200, []);
      return json(404, { message: `sem rota ${method} ${path}` });
    }),
  );
  return state;
}

/** Monta o botão, abre o modal e espera a carga inicial (esqueleto some). */
export async function openChat() {
  const mounted = await mount(<ChatFab />);
  await until(() => $("[data-testid=chat-fab]") !== null, "botão do chat");
  click($("[data-testid=chat-fab]"));
  await until(() => $("[data-testid=chat-modal]") !== null, "modal do chat");
  await until(() => $("[data-testid=chat-skeleton]") === null && $("[data-testid=chat-modal]") !== null, "carga inicial");
  return mounted;
}

export function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

export function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

/** `matchMedia` do teste: `coarse` liga `(pointer: coarse)` (celular). Devolve a função de restauração. */
export function stubPointer(coarse: boolean) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: coarse && query.includes("pointer: coarse"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

export const callsOf = (state: ChatMock, method: string, pattern: RegExp) =>
  state.calls.filter((call) => call.method === method && pattern.test(call.path));

/** Erro do servidor no formato do contrato: `{statusCode, error, message, code}`. */
export const chatError = (status: number, code: string, message = "erro", extra: Json = {}) =>
  json(status, { statusCode: status, error: "Erro", message, code, ...extra });

/** Sessão do usuário nos testes (o app lê `mb_user`/`mb_token` do localStorage). */
export function loginAs(role: string, id = 1, name = "Eu Mesmo") {
  localStorage.setItem("mb_token", "tok");
  localStorage.setItem(
    "mb_user",
    JSON.stringify({ id, name, email: "x@y.z", userType: "MEMBER", isSuperAdmin: false, organizationId: 1, organizationSlug: "g", role }),
  );
}
