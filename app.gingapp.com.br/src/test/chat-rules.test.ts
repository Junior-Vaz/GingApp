import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import {
  parseChatMessage,
  parseChatSettings,
  parseMessagesPage,
  parseReactions,
  parseUnread,
  type ChatMessage,
  type ChatSettings,
} from "@/lib/chat/api";
import {
  RECENT_EMOJIS_KEY,
  RECENT_EMOJIS_MAX,
  buildEntries,
  canModerateAuthor,
  chatErrorMessage,
  dayLabel,
  emojiOnlyCount,
  loadRecentEmojis,
  menuOptions,
  newClientMsgId,
  pushRecentEmoji,
  staffBadge,
  toggleReactionLocal,
  type DisplayMessage,
} from "@/lib/chat/rules";
import { makeChatSettings, makeMsg } from "./chat-fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const local = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).toISOString();
const msg = (id: number, userId: number, createdAt: string, over: Partial<DisplayMessage> = {}): DisplayMessage => ({
  id,
  type: "TEXT",
  status: "PUBLISHED",
  body: `m${id}`,
  sticker: null,
  author: { userId, name: `U${userId}`, photo: null, roleLabel: null },
  mine: false,
  reactions: [],
  createdAt,
  clientMsgId: null,
  ...over,
});

describe("chat: mensagem só de emoji", () => {
  it("1 a 3 emojis (com espaços) = grande; resto não", () => {
    expect(emojiOnlyCount("🔥")).toBe(1);
    expect(emojiOnlyCount("🔥🔥🔥")).toBe(3);
    expect(emojiOnlyCount("😂 😂")).toBe(2);
    expect(emojiOnlyCount("  ❤️ ")).toBe(1);
    expect(emojiOnlyCount("👍🏽")).toBe(1);
    expect(emojiOnlyCount("🇧🇷")).toBe(1);
    expect(emojiOnlyCount("1️⃣")).toBe(1);
    expect(emojiOnlyCount("🔥🔥🔥🔥")).toBe(0);
    expect(emojiOnlyCount("oi 🔥")).toBe(0);
    expect(emojiOnlyCount("1")).toBe(0);
    expect(emojiOnlyCount("")).toBe(0);
    expect(emojiOnlyCount("   ")).toBe(0);
    expect(emojiOnlyCount(null)).toBe(0);
  });

  it("sem Intl.Segmenter ainda separa emojis simples", () => {
    const original = (Intl as unknown as { Segmenter?: unknown }).Segmenter;
    (Intl as unknown as { Segmenter?: unknown }).Segmenter = undefined;
    try {
      expect(emojiOnlyCount("🔥🔥")).toBe(2);
      expect(emojiOnlyCount("oi")).toBe(0);
    } finally {
      (Intl as unknown as { Segmenter?: unknown }).Segmenter = original;
    }
  });
});

describe("chat: dias e agrupamento", () => {
  const now = new Date(2026, 10, 28, 22, 0);

  it("rótulos Hoje, Ontem e data por extenso", () => {
    expect(dayLabel(local(2026, 11, 28, 9, 0), now)).toBe("Hoje");
    expect(dayLabel(local(2026, 11, 27, 23, 59), now)).toBe("Ontem");
    expect(dayLabel(local(2026, 11, 3, 10, 0), now)).toBe("3 de novembro de 2026");
    expect(dayLabel("não é data", now)).toBe("");
  });

  it("agrupa por autor/dia/intervalo e separa por dia", () => {
    const list = [
      msg(1, 7, local(2026, 11, 27, 23, 58)),
      msg(2, 7, local(2026, 11, 28, 10, 0)),
      msg(3, 7, local(2026, 11, 28, 10, 2)),
      msg(4, 8, local(2026, 11, 28, 10, 3)),
      msg(5, 7, local(2026, 11, 28, 10, 4)),
      msg(6, 7, local(2026, 11, 28, 10, 30)),
    ];
    const entries = buildEntries(list, now);
    expect(entries.filter((entry) => entry.kind === "day").map((entry) => (entry.kind === "day" ? entry.label : ""))).toEqual(["Ontem", "Hoje"]);
    const messages = entries.flatMap((entry) => (entry.kind === "message" ? [entry] : []));
    expect(messages.map((entry) => [entry.message.id, entry.firstInGroup, entry.lastInGroup])).toEqual([
      [1, true, true], // sozinha no dia anterior
      [2, true, false],
      [3, false, true],
      [4, true, true], // outro autor
      [5, true, true], // volta o autor 7, mas depois do 8
      [6, true, true], // mesmo autor, mais de 5 min depois
    ]);
  });

  it("mensagem removida não entra em grupo e quebra o bloco", () => {
    const list = [
      msg(1, 7, local(2026, 11, 28, 10, 0)),
      msg(2, 7, local(2026, 11, 28, 10, 1), { status: "HIDDEN", body: null }),
      msg(3, 7, local(2026, 11, 28, 10, 2)),
    ];
    const messages = buildEntries(list, now).flatMap((entry) => (entry.kind === "message" ? [entry] : []));
    expect(messages.map((entry) => [entry.firstInGroup, entry.lastInGroup])).toEqual([
      [true, true],
      [true, true],
      [true, true],
    ]);
  });

  it("a chave do envio local é o clientMsgId (a mensagem do servidor com o mesmo id não remonta)", () => {
    const sent = msg(-1, 1, local(2026, 11, 28, 10, 0), { clientMsgId: "abc", local: { status: "sending", error: null } });
    const confirmed = msg(50, 1, local(2026, 11, 28, 10, 0), { clientMsgId: "abc" });
    const key = (message: DisplayMessage) => buildEntries([message], now).find((entry) => entry.kind === "message")?.key;
    expect(key(sent)).toBe(key(confirmed));
  });
});

describe("chat: erros em português por code", () => {
  const err = (status: number, code: string, body: unknown = null, message = "msg do servidor") => new ApiError(message, status, code, body);

  it("cada code do contrato tem texto próprio", () => {
    expect(chatErrorMessage(err(429, "CHAT_SLOW_MODE"))).toBe("Calma! Espere um instante.");
    expect(chatErrorMessage(err(429, "CHAT_DUPLICATE"))).toMatch(/acabou de enviar/);
    expect(chatErrorMessage(err(400, "CHAT_CONTACT_INFO"))).toBe("Por segurança, não envie telefone, e-mail ou links.");
    expect(chatErrorMessage(err(400, "CHAT_BLOCKED_WORD"))).toMatch(/palavra que não é permitida/);
    expect(chatErrorMessage(err(403, "CHAT_READ_ONLY"))).toMatch(/responsável/);
    expect(chatErrorMessage(err(403, "CHAT_DISABLED"))).toMatch(/desligado/);
    expect(chatErrorMessage(err(404, "CHAT_NOT_FOUND"))).toMatch(/não está mais disponível/);
    expect(chatErrorMessage(err(403, "CHAT_MODERATION_NOT_ALLOWED"))).toMatch(/permissão para moderar/);
    expect(chatErrorMessage(err(400, "CHAT_VALIDATION", null, "Mensagem vazia"))).toBe("Mensagem vazia");
    expect(chatErrorMessage(err(409, "CHAT_REACTION_LIMIT"))).toMatch(/até 3 reações/);
    expect(chatErrorMessage(err(403, "CHAT_FORBIDDEN"))).toMatch(/permissão/);
    expect(chatErrorMessage(err(409, "CHAT_INVALID_STATE"))).toMatch(/mudou/);
    expect(chatErrorMessage(err(429, "CHAT_TOO_MANY_REQUESTS"))).toMatch(/Muitas tentativas/);
  });

  it("CHAT_MUTED usa o `until` do corpo; null = sem prazo", () => {
    const until = new Date(2026, 10, 30, 14, 5).toISOString();
    expect(chatErrorMessage(err(403, "CHAT_MUTED", { until }))).toBe("Você está sem poder escrever até 30/11 às 14:05.");
    expect(chatErrorMessage(err(403, "CHAT_MUTED", { until: null }))).toMatch(/até um moderador liberar/);
    expect(chatErrorMessage(err(403, "CHAT_MUTED"))).toMatch(/até um moderador liberar/);
  });

  it("429 sem code, sem rede e erro desconhecido", () => {
    expect(chatErrorMessage(err(429, "OUTRO"))).toMatch(/Muitas tentativas/);
    expect(chatErrorMessage(new TypeError("Failed to fetch"))).toMatch(/Sem conexão/);
    expect(chatErrorMessage(new Error("x"), "padrão")).toBe("padrão");
    expect(chatErrorMessage(new ApiError("Servidor caiu", 500))).toBe("Servidor caiu");
  });
});

describe("chat: recentes de emoji (único dado do chat no localStorage)", () => {
  it("guarda do mais novo ao mais antigo, sem repetir, até o limite", () => {
    expect(pushRecentEmoji("🔥")).toEqual(["🔥"]);
    expect(pushRecentEmoji("😂")).toEqual(["😂", "🔥"]);
    expect(pushRecentEmoji("🔥")).toEqual(["🔥", "😂"]);
    for (let i = 0; i < 40; i += 1) pushRecentEmoji(String.fromCodePoint(0x1f600 + i));
    expect(loadRecentEmojis()).toHaveLength(RECENT_EMOJIS_MAX);
    expect(JSON.parse(localStorage.getItem(RECENT_EMOJIS_KEY) ?? "[]")).toHaveLength(RECENT_EMOJIS_MAX);
  });

  it("tolera localStorage quebrado: leitura, escrita e JSON corrompido", () => {
    localStorage.setItem(RECENT_EMOJIS_KEY, "{isso não é json");
    expect(loadRecentEmojis()).toEqual([]);
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify([1, "🔥", { a: 1 }, "x".repeat(40)]));
    expect(loadRecentEmojis()).toEqual(["🔥"]);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("cota");
    });
    expect(() => pushRecentEmoji("😂")).not.toThrow();
    vi.restoreAllMocks();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    expect(loadRecentEmojis()).toEqual([]);
    expect(() => pushRecentEmoji("😂")).not.toThrow();
  });
});

describe("chat: clientMsgId", () => {
  it("usa crypto.randomUUID e, sem ele, gera um uuid v4 válido e diferente a cada vez", () => {
    expect(newClientMsgId()).toMatch(/^[0-9a-f-]{36}$/);
    vi.stubGlobal("crypto", {});
    const a = newClientMsgId();
    const b = newClientMsgId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe("chat: hierarquia de moderação (espelho do servidor)", () => {
  const base = { canModerate: true, isMestre: false, mine: false, authorRoleLabel: "Aluno" as string | null };
  it("professor/instrutor não moderam equipe; mestre modera todos menos a si mesmo", () => {
    expect(canModerateAuthor({ ...base })).toBe(true);
    expect(canModerateAuthor({ ...base, authorRoleLabel: null })).toBe(true);
    expect(canModerateAuthor({ ...base, authorRoleLabel: "Monitor" })).toBe(true);
    for (const role of ["Mestre", "Professor", "Instrutor"]) expect(canModerateAuthor({ ...base, authorRoleLabel: role })).toBe(false);
    for (const role of ["Mestre", "Professor", "Instrutor", "Aluno"]) expect(canModerateAuthor({ ...base, isMestre: true, authorRoleLabel: role })).toBe(true);
    expect(canModerateAuthor({ ...base, isMestre: true, mine: true })).toBe(false);
    expect(canModerateAuthor({ ...base, canModerate: false })).toBe(false);
  });

  it("opções do menu por papel e estado da mensagem", () => {
    const settings = parseChatSettings(makeChatSettings({ canModerate: true }));
    const mine = menuOptions({ mine: true, status: "PUBLISHED", author: { userId: 1, name: "Eu", photo: null, roleLabel: null } }, settings);
    expect(mine).toMatchObject({ react: true, report: false, remove: true, hide: false, mute: false, restore: false });
    const other = menuOptions({ mine: false, status: "PUBLISHED", author: { userId: 2, name: "Ana", photo: null, roleLabel: "Aluno" } }, settings);
    expect(other).toMatchObject({ react: true, report: true, remove: false, hide: true, mute: true, restore: false });
    const hidden = menuOptions({ mine: false, status: "HIDDEN", author: { userId: 2, name: "Ana", photo: null, roleLabel: null } }, settings);
    expect(hidden).toMatchObject({ react: false, report: false, hide: false, mute: false, restore: true });
    const deleted = menuOptions({ mine: false, status: "DELETED", author: { userId: 2, name: "Ana", photo: null, roleLabel: null } }, settings);
    expect(deleted.restore).toBe(false);
    const guardian = parseChatSettings(makeChatSettings({ canPost: false }));
    // responsável (somente leitura) e silenciado: não reagem, mas DENUNCIAM (denunciar não é escrever)
    const theirs = { mine: false, status: "PUBLISHED" as const, author: { userId: 2, name: "Ana", photo: null, roleLabel: null } };
    expect(menuOptions(theirs, guardian)).toMatchObject({ react: false, report: true, remove: false, hide: false, mute: false });
    const muted = parseChatSettings(makeChatSettings({ canPost: false, muted: true, mutedUntil: null }));
    expect(menuOptions(theirs, muted)).toMatchObject({ react: false, report: true });
    // silenciado ainda apaga a PRÓPRIA mensagem
    expect(menuOptions({ ...theirs, mine: true }, muted)).toMatchObject({ react: false, report: false, remove: true });
    // mensagem removida não oferece denunciar nem reagir
    expect(menuOptions({ ...theirs, status: "HIDDEN" }, guardian)).toMatchObject({ report: false, react: false, restore: false });
  });

  it("selo só para equipe", () => {
    expect(staffBadge("Aluno")).toBeNull();
    expect(staffBadge(null)).toBeNull();
    expect(staffBadge("Mestre")).toBe("Mestre");
  });
});

describe("chat: reação otimista", () => {
  it("adiciona, soma, remove a minha e some quando zera", () => {
    expect(toggleReactionLocal([], "🔥")).toEqual([{ emoji: "🔥", count: 1, mine: true }]);
    expect(toggleReactionLocal([{ emoji: "🔥", count: 2, mine: false }], "🔥")).toEqual([{ emoji: "🔥", count: 3, mine: true }]);
    expect(toggleReactionLocal([{ emoji: "🔥", count: 3, mine: true }], "🔥")).toEqual([{ emoji: "🔥", count: 2, mine: false }]);
    expect(toggleReactionLocal([{ emoji: "🔥", count: 1, mine: true }, { emoji: "👏", count: 1, mine: false }], "🔥")).toEqual([{ emoji: "👏", count: 1, mine: false }]);
  });
});

describe("chat: parsers leem exatamente as chaves do contrato", () => {
  it("mensagem completa", () => {
    const parsed = parseChatMessage(
      makeMsg(1042, {
        body: "Boa noite, pessoal! 🎉",
        mine: true,
        author: { userId: 7, name: "Dani", photo: "/api/uploads/a.webp", roleLabel: "Mestre" },
        reactions: [{ emoji: "🔥", count: 3, mine: true }],
        clientMsgId: "uuid-1",
      }),
    ) as ChatMessage;
    expect(parsed).toMatchObject({
      id: 1042,
      type: "TEXT",
      status: "PUBLISHED",
      body: "Boa noite, pessoal! 🎉",
      sticker: null,
      mine: true,
      author: { userId: 7, name: "Dani", photo: "/api/uploads/a.webp", roleLabel: "Mestre" },
      reactions: [{ emoji: "🔥", count: 3, mine: true }],
      clientMsgId: "uuid-1",
    });
    expect(Number.isNaN(Date.parse(parsed.createdAt))).toBe(false);
  });

  it("figurinhas builtin e custom; HIDDEN/DELETED chegam sem corpo, figurinha e reações", () => {
    const builtin = parseChatMessage(makeMsg(1, { type: "STICKER", body: null, sticker: { ref: "builtin:berimbau", kind: "builtin", key: "berimbau" } }));
    expect(builtin?.sticker).toEqual({ ref: "builtin:berimbau", kind: "builtin", key: "berimbau" });
    const custom = parseChatMessage(makeMsg(2, { type: "STICKER", body: null, sticker: { ref: "custom:12", kind: "custom", url: "/api/uploads/x.webp", label: "Axé" } }));
    expect(custom?.sticker).toEqual({ ref: "custom:12", kind: "custom", url: "/api/uploads/x.webp", label: "Axé" });
    expect(parseChatMessage(makeMsg(3, { type: "STICKER", sticker: { kind: "outra" } }))?.sticker).toBeNull();
    // figurinha do grupo apagada: o backend manda url/label nulos
    expect(parseChatMessage(makeMsg(6, { type: "STICKER", body: null, sticker: { ref: "custom:9", kind: "custom", url: null, label: null } }))?.sticker).toEqual({ ref: "custom:9", kind: "custom", url: "", label: "Figurinha" });
    const hidden = parseChatMessage(makeMsg(4, { status: "HIDDEN", body: "vazou", reactions: [{ emoji: "🔥", count: 1, mine: false }], sticker: { ref: "builtin:x", kind: "builtin", key: "x" } }));
    expect(hidden).toMatchObject({ status: "HIDDEN", body: null, sticker: null, reactions: [] });
  });

  it("campo ausente/inválido vira valor neutro, nunca undefined/NaN", () => {
    const parsed = parseChatMessage({ id: 5 }) as ChatMessage;
    expect(parsed).toMatchObject({ id: 5, type: "TEXT", status: "PUBLISHED", body: null, sticker: null, mine: false, reactions: [], clientMsgId: null });
    expect(parsed.author).toEqual({ userId: 0, name: "Participante", photo: null, roleLabel: null });
    expect(parseChatMessage(null)).toBeNull();
    expect(parseChatMessage({ id: "x" })).toBeNull();
    expect(parseReactions([{ emoji: "🔥", count: "3" }, { count: 1 }, null])).toEqual([{ emoji: "🔥", count: 0, mine: false }]);
  });

  it("página, não lidas e configurações (com padrões do contrato)", () => {
    expect(parseMessagesPage({ items: [makeMsg(1), { lixo: true }, makeMsg(2)], nextCursor: 1 })).toMatchObject({ nextCursor: 1, items: [{ id: 1 }, { id: 2 }] });
    expect(parseMessagesPage(undefined)).toEqual({ items: [], nextCursor: null });
    expect(parseUnread({ count: 12, more: true, lastId: 99 })).toEqual({ count: 12, more: true, lastId: 99 });
    expect(parseUnread({ count: -3 })).toEqual({ count: 0, more: false, lastId: 0 });
    const settings = parseChatSettings(makeChatSettings({ canModerate: true, mutedUntil: "2026-11-30T10:00:00.000Z" })) as ChatSettings;
    expect(settings).toMatchObject({ enabled: true, canRead: true, canPost: true, canModerate: true, isMestre: false, muted: true, mutedUntil: "2026-11-30T10:00:00.000Z", slowModeSeconds: 2, bodyMax: 500 });
    expect(parseChatSettings({ muted: true, mutedUntil: null })).toMatchObject({ muted: true, mutedUntil: null }); // sem prazo
    expect(parseChatSettings({ mutedUntil: "2026-11-30T10:00:00.000Z" }).muted).toBe(true); // backend sem o campo `muted`
    expect(parseChatSettings({}).muted).toBe(false);
    expect(settings.poll).toEqual({ openMs: 4000, idleMs: 8000, badgeMs: 45000 });
    expect(settings.reactions).toEqual(["👍", "❤️", "😂", "🔥", "👏", "😮"]);
    const empty = parseChatSettings({});
    expect(empty).toMatchObject({ enabled: false, canRead: false, canPost: false, bodyMax: 500, poll: { openMs: 4000, idleMs: 8000, badgeMs: 45000 } });
    expect(empty.reactions).toHaveLength(6);
  });
});
