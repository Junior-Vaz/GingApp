import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, setUnauthorizedHandler } from "@/lib/api";
import { chatApi, fetchLive } from "@/lib/chat/api";
import { chatError, makeChatSettings, makeMsg, mockChatApi, callsOf } from "./chat-fixtures";
import { json } from "./feed-fixtures";

beforeEach(() => {
  localStorage.setItem("mb_token", "tok-123");
});
afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
  localStorage.clear();
});

describe("fetchLive: janela ao vivo com ETag", () => {
  it("1ª busca sem If-None-Match; devolve a página e o ETag do cabeçalho", async () => {
    const state = mockChatApi({ live: [makeMsg(1), makeMsg(2)], liveNextCursor: 1, etag: 'W/"1700000000000-2"' });
    const result = await fetchLive(null);
    expect(result.notModified).toBe(false);
    if (result.notModified) return;
    expect(result.page.items.map((item) => item.id)).toEqual([1, 2]);
    expect(result.page.nextCursor).toBe(1);
    expect(result.etag).toBe('W/"1700000000000-2"');
    const call = callsOf(state, "GET", /^\/chat\/messages$/)[0]!;
    expect(call.query.get("limit")).toBe("50");
    expect(call.query.get("before")).toBeNull();
    expect(call.headers["If-None-Match"]).toBeUndefined();
    expect(call.headers["Authorization"]).toBe("Bearer tok-123");
  });

  it("If-None-Match igual = 304 (notModified, sem corpo); ETag novo = 200 com a janela nova", async () => {
    const state = mockChatApi({ live: [makeMsg(1)], etag: 'W/"1-1"' });
    expect(await fetchLive('W/"1-1"')).toEqual({ notModified: true });
    expect(callsOf(state, "GET", /messages/)[0]!.headers["If-None-Match"]).toBe('W/"1-1"');
    state.live = [makeMsg(1), makeMsg(2)];
    state.etag = 'W/"2-2"';
    const next = await fetchLive('W/"1-1"');
    expect(next.notModified).toBe(false);
    if (!next.notModified) expect(next.page.items).toHaveLength(2);
  });

  it("erro do servidor vira ApiError com status e code (nada de 304 falso)", async () => {
    mockChatApi({ respond: () => chatError(403, "CHAT_DISABLED", "Chat desligado") });
    const error = await fetchLive(null).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(403);
    expect((error as ApiError).code).toBe("CHAT_DISABLED");
    expect((error as ApiError).message).toBe("Chat desligado");
  });

  it("401 aciona o tratamento central de sessão expirada e ainda lança o erro", async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    mockChatApi({ respond: () => json(401, { message: "Unauthorized" }) });
    const error = await fetchLive('W/"1-1"').catch((failure: unknown) => failure);
    expect((error as ApiError).status).toBe(401);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("mb_token")).toBeNull();
  });

  it("falha de rede propaga TypeError (o polling trata como erro e recua)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(fetchLive(null)).rejects.toBeInstanceOf(TypeError);
  });
});

describe("chatApi: rotas e corpos do contrato", () => {
  it("configurações e não lidas", async () => {
    mockChatApi({ settings: makeChatSettings({ canModerate: true }), unread: { count: 4, more: false, lastId: 77 } });
    expect((await chatApi.settings()).canModerate).toBe(true);
    expect(await chatApi.unread()).toEqual({ count: 4, more: false, lastId: 77 });
  });

  it("anteriores usam before + limit 40", async () => {
    const state = mockChatApi({ older: { 10: { items: [makeMsg(8), makeMsg(9)], nextCursor: 8 } } });
    const page = await chatApi.older(10);
    expect(page.items.map((item) => item.id)).toEqual([8, 9]);
    expect(page.nextCursor).toBe(8);
    const call = callsOf(state, "GET", /messages/)[0]!;
    expect(call.query.get("before")).toBe("10");
    expect(call.query.get("limit")).toBe("40");
  });

  it("enviar texto e figurinha com clientMsgId; ler só avança com o lastId", async () => {
    const state = mockChatApi();
    await chatApi.send({ type: "TEXT", body: "Oi", clientMsgId: "c-1" });
    await chatApi.send({ type: "STICKER", sticker: "builtin:berimbau", clientMsgId: "c-2" });
    await chatApi.markRead(55);
    const posts = callsOf(state, "POST", /^\/chat\/messages$/);
    expect(posts.map((call) => call.body)).toEqual([
      { type: "TEXT", body: "Oi", clientMsgId: "c-1" },
      { type: "STICKER", sticker: "builtin:berimbau", clientMsgId: "c-2" },
    ]);
    expect(callsOf(state, "POST", /^\/chat\/read$/)[0]!.body).toEqual({ lastId: 55 });
  });

  it("reagir e desfazer (emoji codificado na URL), denunciar, apagar, restaurar e silenciar", async () => {
    const state = mockChatApi();
    expect(await chatApi.react(9, "🔥")).toEqual([{ emoji: "🔥", count: 1, mine: true }]);
    expect(await chatApi.unreact(9, "❤️")).toEqual([]);
    await chatApi.report(9, { reason: "SPAM", note: "propaganda" });
    await chatApi.remove(9);
    await chatApi.remove(9, "MODERATOR");
    expect((await chatApi.restore(9)).id).toBe(9);
    await chatApi.mute({ userId: 3, minutes: 60 });
    await chatApi.mute({ userId: 3, minutes: null });
    expect(state.calls.find((call) => call.method === "DELETE" && call.path.includes("/reactions/"))!.path).toBe(`/chat/messages/9/reactions/${encodeURIComponent("❤️")}`);
    expect(callsOf(state, "POST", /reactions$/)[0]!.body).toEqual({ emoji: "🔥" });
    expect(callsOf(state, "POST", /report$/)[0]!.body).toEqual({ reason: "SPAM", note: "propaganda" });
    const deletes = callsOf(state, "DELETE", /^\/chat\/messages\/9$/);
    expect(deletes[0]!.query.get("reason")).toBeNull();
    expect(deletes[1]!.query.get("reason")).toBe("MODERATOR");
    expect(callsOf(state, "POST", /\/mutes$/).map((call) => call.body)).toEqual([
      { userId: 3, minutes: 60 },
      { userId: 3, minutes: null },
    ]);
  });

  it("figurinhas do grupo: só as válidas", async () => {
    mockChatApi({ stickers: [{ id: 12, label: "Axé", url: "/api/uploads/a.webp" }, { id: "x" }, { label: "sem id" }] });
    expect(await chatApi.stickers()).toEqual([{ id: 12, label: "Axé", url: "/api/uploads/a.webp" }]);
  });
});
