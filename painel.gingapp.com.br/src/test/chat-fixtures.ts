import { vi } from "vitest";

/**
 * Servidor falso do chat do grupo para os testes do painel. Os corpos seguem à risca o contrato
 * (docs/CONTRATO_CHAT.md §4.1, §4.4, §4.5). O viewer das sessões de teste (`loginAs`) é o usuário 1.
 */

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

type Json = Record<string, unknown>;

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

export const chatError = (status: number, code: string, message: string) =>
  json(status, { statusCode: status, error: "Error", message, code });

export const ALUNO = { userId: 5, name: "Maria", photo: null, roleLabel: "Aluno" };
export const ALUNO_2 = { userId: 6, name: "Joao", photo: null, roleLabel: "Aluno" };
export const PROFESSOR = { userId: 8, name: "Bruno", photo: null, roleLabel: "Professor" };
export const MESTRE = { userId: 9, name: "Mestre Lua", photo: null, roleLabel: "Mestre" };
export const REMOVIDA = { userId: 5, name: "Maria", photo: null, roleLabel: null };

export function report(id: number, over: Json = {}): Json {
  return {
    id,
    messageId: 100 + id,
    reason: "OFENSIVO",
    note: "Xingou um colega",
    status: "OPEN",
    count: 1,
    snapshot: { type: "TEXT", body: `Texto denunciado ${String(id)}`, stickerRef: null },
    author: ALUNO,
    messageStatus: "PUBLISHED",
    reportedAt: "2026-11-28T21:05:11.000Z",
    ...over,
  };
}

export function message(id: number, over: Json = {}): Json {
  return {
    id,
    type: "TEXT",
    status: "PUBLISHED",
    body: `Mensagem ${String(id)}`,
    sticker: null,
    author: ALUNO,
    mine: false,
    reactions: [],
    createdAt: "2026-11-28T20:00:00.000Z",
    clientMsgId: null,
    // Extras do GET /chat/moderation/messages (ChatModerationMessageItem do backend).
    hiddenBy: null,
    canHide: true,
    canRestore: false,
    ...over,
  };
}

export const mute = (userId: number, over: Json = {}): Json => ({
  userId,
  name: userId === 5 ? "Maria" : "Joao",
  photo: null,
  until: "2099-01-01T12:00:00.000Z",
  reason: "ofensas",
  mutedBy: { name: "Mestre Lua" },
  createdAt: "2026-11-28T19:00:00.000Z",
  ...over,
});

export const sticker = (id: number, over: Json = {}): Json => ({
  id,
  label: `Axé ${String(id)}`,
  url: `/api/uploads/${String(id).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd.webp`,
  sortOrder: id,
  active: true,
  ...over,
});

export interface ChatState {
  calls: Call[];
  reports: Json[];
  messages: Json[];
  mutes: Json[];
  stickers: Json[];
  settings: Json;
  reportsPageSize: number;
  overrides: Record<string, () => Response | Promise<Response>>;
}

export function freshState(): ChatState {
  return {
    calls: [],
    reports: [],
    messages: [],
    mutes: [],
    stickers: [],
    settings: {
      enabled: true,
      canRead: true,
      canPost: true,
      canModerate: true,
      isMestre: true,
      mutedUntil: null,
      slowModeSeconds: 2,
      bodyMax: 500,
      reactions: ["👍", "❤️", "😂", "🔥", "👏", "😮"],
      poll: { openMs: 4000, idleMs: 8000, badgeMs: 45000 },
    },
    reportsPageSize: 20,
    overrides: {},
  };
}

export function installChatFetch(state: ChatState): void {
  const handler = (input: string, init?: RequestInit): Response | Promise<Response> => {
    const [path = "", search = ""] = input.replace(/^https?:\/\/[^/]+\/api/, "").split("?");
    const method = init?.method ?? "GET";
    const raw = init?.body;
    const body: unknown =
      raw instanceof FormData
        ? Object.fromEntries(raw.entries())
        : raw
          ? (JSON.parse(String(raw)) as unknown)
          : undefined;
    const query = new URLSearchParams(search);
    state.calls.push({ method, path, query, body });
    const override = state.overrides[`${method} ${path}`];
    if (override) return override();

    if (method === "GET" && path === "/chat/settings") return json(200, state.settings);
    if (method === "PUT" && path === "/chat/settings") {
      state.settings = { ...state.settings, ...(body as Json) };
      return json(200, state.settings);
    }

    if (method === "GET" && path === "/chat/moderation/reports") {
      const status = query.get("status") ?? "OPEN";
      const all = state.reports.filter((r) => r["status"] === status);
      const offset = Number(query.get("cursor") ?? 0);
      const items = all.slice(offset, offset + state.reportsPageSize);
      const next = offset + items.length;
      return json(200, { items, nextCursor: next < all.length ? String(next) : null });
    }
    const resolve = /^\/chat\/moderation\/reports\/(\d+)\/resolve$/.exec(path);
    if (method === "POST" && resolve) {
      const messageId = Number(resolve[1]);
      const action = (body as { action: string }).action;
      state.reports = state.reports.map((r) =>
        r["messageId"] === messageId && r["status"] === "OPEN"
          ? {
              ...r,
              status: action === "HIDE" ? "ACTIONED" : "DISMISSED",
              messageStatus: action === "HIDE" ? "HIDDEN" : r["messageStatus"],
            }
          : r,
      );
      return json(200, { ok: true });
    }

    if (method === "GET" && path === "/chat/mutes") return json(200, state.mutes);
    if (method === "POST" && path === "/chat/mutes") {
      const b = body as { userId: number; minutes?: number | null; reason?: string };
      state.mutes = [
        ...state.mutes,
        mute(b.userId, {
          until: b.minutes ? "2099-01-02T00:00:00.000Z" : null,
          reason: b.reason ?? null,
        }),
      ];
      return json(200, { ok: true });
    }
    const unmute = /^\/chat\/mutes\/(\d+)$/.exec(path);
    if (method === "DELETE" && unmute) {
      state.mutes = state.mutes.filter((m) => String(m["userId"]) !== unmute[1]);
      return json(200, { ok: true });
    }

    if (method === "GET" && path === "/chat/moderation/messages") {
      const q = (query.get("q") ?? "").toLowerCase();
      const items = state.messages.filter(
        (m) =>
          !q ||
          String(m["body"] ?? "")
            .toLowerCase()
            .includes(q),
      );
      return json(200, { items, nextCursor: null });
    }
    const hide = /^\/chat\/messages\/(\d+)$/.exec(path);
    if (method === "DELETE" && hide) {
      state.messages = state.messages.map((m) =>
        String(m["id"]) === hide[1]
          ? {
              ...m,
              status: "HIDDEN",
              hiddenBy: "MODERATOR",
              canHide: false,
              canRestore: true,
              body: null,
              sticker: null,
              author: { ...(m["author"] as Json), photo: null, roleLabel: null },
            }
          : m,
      );
      return json(200, { ok: true });
    }
    const restore = /^\/chat\/messages\/(\d+)\/restore$/.exec(path);
    if (method === "POST" && restore) {
      state.messages = state.messages.map((m) =>
        String(m["id"]) === restore[1] ? { ...m, status: "PUBLISHED", body: "Restaurada" } : m,
      );
      return json(200, message(Number(restore[1])));
    }

    if (method === "GET" && path === "/chat/stickers") {
      // Contrato 4.5: só as ativas, {id,label,url}. Extensão do backend: ?includeInactive=true (só MESTRE) traz tudo,
      // com sortOrder e active.
      const all = query.get("includeInactive") === "true";
      const sorted = [...state.stickers].sort(
        (a, b) =>
          Number(a["sortOrder"]) - Number(b["sortOrder"]) || Number(a["id"]) - Number(b["id"]),
      );
      return json(
        200,
        all
          ? sorted
          : sorted
              .filter((x) => x["active"] !== false)
              .map((x) => ({ id: x["id"], label: x["label"], url: x["url"] })),
      );
    }
    if (method === "POST" && path === "/chat/stickers") {
      const b = body as { label: string };
      const next = Math.max(-1, ...state.stickers.map((x) => Number(x["sortOrder"]))) + 1;
      const created = sticker(state.stickers.length + 50, { label: b.label, sortOrder: next });
      state.stickers = [...state.stickers, created];
      return json(201, created);
    }
    const one = /^\/chat\/stickers\/(\d+)$/.exec(path);
    if (method === "PATCH" && one) {
      state.stickers = state.stickers.map((s) =>
        String(s["id"]) === one[1] ? { ...s, ...(body as Json) } : s,
      );
      return json(
        200,
        state.stickers.find((s) => String(s["id"]) === one[1]),
      );
    }
    if (method === "DELETE" && one) {
      state.stickers = state.stickers.filter((s) => String(s["id"]) !== one[1]);
      return json(200, { ok: true });
    }
    return json(404, { message: "Rota não mockada." });
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => Promise.resolve(handler(input, init))),
  );
}

export const sent = (state: ChatState, method: string, path: string): Call[] =>
  state.calls.filter((c) => c.method === method && c.path === path);
