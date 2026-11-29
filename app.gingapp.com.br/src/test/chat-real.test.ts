import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import {
  chatApi,
  fetchLive,
  parseChatMessage,
  parseChatSettings,
  parseMessagesPage,
  parseReactions,
  parseUnread,
  type ChatMessage,
} from "@/lib/chat/api";
import { mergeLive, mergeMessages, visiblePending, type ChatFeed, type PendingMessage } from "@/lib/chat/queries";
import { buildEntries, chatErrorMessage, menuOptions, staffBadge } from "@/lib/chat/rules";
import { $, $$, cleanup, mockChatApi, openChat, settle, until, type ChatCall } from "./chat-fixtures";
import {
  ALL_REAL_CAPTURES,
  REAL_ERROR_BLOCKED_WORD,
  REAL_ERROR_CONTACT_INFO,
  REAL_ERROR_DISABLED,
  REAL_ERROR_DUPLICATE,
  REAL_ERROR_FORBIDDEN,
  REAL_ERROR_MODERATION_NOT_ALLOWED,
  REAL_ERROR_MUTED,
  REAL_ERROR_READ_ONLY,
  REAL_ERROR_SLOW_MODE,
  REAL_ERROR_STICKER_LIMIT,
  REAL_ERROR_TOO_MANY_REQUESTS,
  REAL_MESSAGE_DELETED,
  REAL_MESSAGE_HIDDEN,
  REAL_MESSAGE_RESTORED,
  REAL_MESSAGE_STICKER_REMOVED,
  REAL_MESSAGES_304,
  REAL_MESSAGES_BEFORE,
  REAL_MESSAGES_LIVE,
  REAL_MODERATION_MESSAGES,
  REAL_POST_STICKER_BUILTIN,
  REAL_POST_STICKER_CUSTOM,
  REAL_POST_TEXT,
  REAL_POST_TEXT_STAFF_MESTRE,
  REAL_POST_TEXT_STAFF_PROFESSOR,
  REAL_REACTIONS,
  REAL_REPORT_RESPONSAVEL,
  REAL_SETTINGS,
  REAL_SETTINGS_DISABLED,
  REAL_SETTINGS_MESTRE,
  REAL_STICKERS,
  REAL_UNREAD,
  type Json,
  type RealCapture,
} from "./real-contract-chat";

/**
 * Conformidade com o backend REAL (JSON capturado pelo e2e do chat, copiado de D:\tmp\chat-capture): parsers, `api.ts`,
 * `rules.ts` e componentes leem EXATAMENTE as chaves que o servidor manda, nada aparece como undefined/NaN e nenhuma chave
 * proibida existe. Onde um teste monta algo que nao esta numa captura (lista composta, copia com `muted:true`) isso esta dito.
 */

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

type Obj = { [key: string]: Json };
const isObj = (value: Json | undefined): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
const arr = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const sorted = (list: readonly string[]): string[] => [...list].sort();
const keysOf = (value: Json | undefined): string[] => sorted(isObj(value) ? Object.keys(value) : []);
const body = (capture: RealCapture): Obj => capture.body as Obj;

const MESSAGE_KEYS = sorted(["id", "type", "status", "body", "sticker", "author", "mine", "reactions", "createdAt", "clientMsgId"]);
const AUTHOR_KEYS = sorted(["userId", "name", "photo", "roleLabel"]);
const SETTINGS_KEYS = sorted(["enabled", "canRead", "canPost", "canModerate", "isMestre", "muted", "mutedUntil", "slowModeSeconds", "bodyMax", "reactions", "poll"]);

/** Todas as chaves de objeto, em qualquer profundidade. */
function allKeys(value: Json, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, into));
  else if (isObj(value)) {
    for (const [key, item] of Object.entries(value)) {
      into.add(key);
      allKeys(item, into);
    }
  }
  return into;
}

const response = (capture: RealCapture) =>
  new Response(capture.body === null ? null : JSON.stringify(capture.body), { status: capture.status, headers: capture.headers });

/** Serve as capturas reais pelo mock de fetch (o que nao e capturado cai no mock padrao do teste). */
function serve(routes: (call: ChatCall) => RealCapture | Response | undefined) {
  return mockChatApi({
    respond: (call) => {
      const hit = routes(call);
      if (!hit) return undefined;
      return hit instanceof Response ? hit : response(hit);
    },
  });
}

const LIVE_ETAG = REAL_MESSAGES_LIVE.headers["etag"]!;
const liveItems = arr(body(REAL_MESSAGES_LIVE)["items"]);
const SINGLES: RealCapture[] = [
  REAL_POST_TEXT,
  REAL_POST_TEXT_STAFF_MESTRE,
  REAL_POST_TEXT_STAFF_PROFESSOR,
  REAL_POST_STICKER_BUILTIN,
  REAL_POST_STICKER_CUSTOM,
  REAL_MESSAGE_HIDDEN,
  REAL_MESSAGE_DELETED,
  REAL_MESSAGE_RESTORED,
  REAL_MESSAGE_STICKER_REMOVED,
];

beforeEach(() => {
  localStorage.setItem("mb_token", "tok-real");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("chat real: chaves do servidor", () => {
  it("as capturas são o que dizem ser (status e formato)", () => {
    expect(ALL_REAL_CAPTURES).toHaveLength(37);
    for (const [name, capture] of ALL_REAL_CAPTURES) {
      expect(typeof capture.request, name).toBe("string");
      expect(Number.isInteger(capture.status), name).toBe(true);
    }
    expect(REAL_MESSAGES_304.status).toBe(304);
    expect(REAL_MESSAGES_304.body).toBeNull();
    expect(REAL_MESSAGES_LIVE.status).toBe(200);
  });

  it("nenhuma chave proibida (documento, e-mail, telefone, nascimento, sobrenome...) em NENHUMA resposta", () => {
    const forbidden = /^(cpf|cnpj|document|documento|email|e-?mail|phone|telefone|celular|whatsapp|birth|birthdate|birthday|nascimento|dataNascimento|lastName|surname|sobrenome|fullName|nomeCompleto|password|senha|token|hash|ip|userAgent|hiddenById|hiddenReason|organizationId|authorUserId|reporterUserId)$/i;
    for (const [name, capture] of ALL_REAL_CAPTURES) {
      const bad = [...allKeys(capture.body)].filter((key) => forbidden.test(key));
      expect(bad, `${name}: chaves proibidas`).toEqual([]);
    }
  });

  it("o autor é só apelido/primeiro nome (sem espaço), foto e papel; nunca nome completo", () => {
    const authors: Json[] = [];
    for (const capture of [REAL_MESSAGES_LIVE, REAL_MESSAGES_BEFORE]) arr(body(capture)["items"]).forEach((item) => authors.push((item as Obj)["author"]!));
    for (const capture of SINGLES) authors.push(body(capture)["author"]!);
    expect(authors.length).toBeGreaterThan(90);
    for (const author of authors) {
      expect(keysOf(author)).toEqual(AUTHOR_KEYS);
      expect((author as Obj)["name"]).toMatch(/^\S+$/);
    }
  });

  it("configurações (aluno, mestre, desligado): exatamente as chaves do contrato + muted", () => {
    for (const capture of [REAL_SETTINGS, REAL_SETTINGS_MESTRE, REAL_SETTINGS_DISABLED]) {
      expect(keysOf(capture.body)).toEqual(SETTINGS_KEYS);
      const raw = body(capture);
      const parsed = parseChatSettings(raw);
      expect(parsed).toEqual({
        enabled: raw["enabled"],
        canRead: raw["canRead"],
        canPost: raw["canPost"],
        canModerate: raw["canModerate"],
        isMestre: raw["isMestre"],
        muted: raw["muted"],
        mutedUntil: raw["mutedUntil"],
        slowModeSeconds: raw["slowModeSeconds"],
        bodyMax: raw["bodyMax"],
        reactions: raw["reactions"],
        poll: raw["poll"],
      });
      for (const value of Object.values(parsed.poll)) expect(Number.isFinite(value)).toBe(true);
      expect(Number.isFinite(parsed.slowModeSeconds)).toBe(true);
    }
    expect(parseChatSettings(body(REAL_SETTINGS)).reactions).toEqual(["👍", "❤️", "😂", "🔥", "👏", "😮"]);
    expect(parseChatSettings(body(REAL_SETTINGS))).toMatchObject({ enabled: true, canPost: true, canModerate: false, muted: false, mutedUntil: null, bodyMax: 500, poll: { openMs: 4000, idleMs: 8000, badgeMs: 45000 } });
    expect(parseChatSettings(body(REAL_SETTINGS_MESTRE))).toMatchObject({ canModerate: true, isMestre: true });
    expect(parseChatSettings(body(REAL_SETTINGS_DISABLED))).toMatchObject({ enabled: false, canRead: false, canPost: false, canModerate: false, slowModeSeconds: 0 });
  });

  it("silêncio sem prazo = muted:true com mutedUntil:null (cópia da captura real com o campo trocado — derivada)", () => {
    const derived = { ...body(REAL_SETTINGS), canPost: false, muted: true, mutedUntil: null };
    expect(parseChatSettings(derived)).toMatchObject({ canPost: false, muted: true, mutedUntil: null });
    // com prazo: o app também aceita só mutedUntil (compatível com backend antigo)
    const withDate = { ...body(REAL_SETTINGS), muted: true, mutedUntil: "2026-11-29T03:22:45.831Z" };
    expect(parseChatSettings(withDate)).toMatchObject({ muted: true, mutedUntil: "2026-11-29T03:22:45.831Z" });
  });
});

describe("chat real: mensagens", () => {
  const everyMessage = (): Array<[string, Obj]> => [
    ...liveItems.map((item): [string, Obj] => ["janela ao vivo", item as Obj]),
    ...arr(body(REAL_MESSAGES_BEFORE)["items"]).map((item): [string, Obj] => ["página anterior", item as Obj]),
    ...SINGLES.map((capture): [string, Obj] => [capture.request, body(capture)]),
    ...arr(body(REAL_MODERATION_MESSAGES)["items"]).map((item): [string, Obj] => ["moderação", item as Obj]),
  ];

  it("cada mensagem real tem as chaves do contrato; o parser devolve o MESMO conteúdo, sem undefined/NaN", () => {
    const all = everyMessage();
    expect(all.length).toBeGreaterThan(100);
    for (const [origin, raw] of all) {
      const keys = keysOf(raw).filter((key) => !["hiddenBy", "canHide", "canRestore", "deletedByAuthor", "evidence"].includes(key)); // extras só da moderação (painel)
      expect(keys, `${origin} #${String(raw["id"])}`).toEqual(MESSAGE_KEYS);
      const parsed = parseChatMessage(raw) as ChatMessage;
      expect(parsed, origin).not.toBeNull();
      const removed = raw["status"] !== "PUBLISHED";
      expect(parsed.id).toBe(raw["id"]);
      expect(parsed.type).toBe(raw["type"]);
      expect(parsed.status).toBe(raw["status"]);
      expect(parsed.body).toBe(raw["body"]);
      expect(parsed.mine).toBe(raw["mine"]);
      expect(parsed.createdAt).toBe(raw["createdAt"]);
      expect(Number.isNaN(Date.parse(parsed.createdAt))).toBe(false);
      expect(parsed.clientMsgId).toBe(raw["clientMsgId"]);
      expect(parsed.author).toEqual(raw["author"]);
      expect(parsed.reactions).toEqual(raw["reactions"]);
      if (raw["sticker"] === null) expect(parsed.sticker).toBeNull();
      else if ((raw["sticker"] as Obj)["kind"] === "custom" && (raw["sticker"] as Obj)["url"] === null) {
        // figurinha do grupo removida: o parser troca url/label nulos por "" e "Figurinha" (a tela mostra "indisponível")
        expect(parsed.sticker).toEqual({ ref: (raw["sticker"] as Obj)["ref"], kind: "custom", url: "", label: "Figurinha" });
      } else expect(parsed.sticker).toEqual(raw["sticker"]);
      if (removed) expect([parsed.body, parsed.sticker, parsed.reactions]).toEqual([null, null, []]);
      // nenhum campo do parser fica undefined
      for (const [key, value] of Object.entries(parsed)) expect(value, `${origin}: ${key}`).not.toBeUndefined();
      for (const value of [parsed.id, parsed.author.userId]) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("janela ao vivo e página anterior: 50 e 40 itens, crescente, cursores = menor id, sem ETag na página anterior que o app use", () => {
    expect(keysOf(REAL_MESSAGES_LIVE.body)).toEqual(["items", "nextCursor"]);
    expect(keysOf(REAL_MESSAGES_BEFORE.body)).toEqual(["items", "nextCursor"]);
    const live = parseMessagesPage(REAL_MESSAGES_LIVE.body);
    const before = parseMessagesPage(REAL_MESSAGES_BEFORE.body);
    expect(live.items).toHaveLength(50);
    expect(before.items).toHaveLength(40);
    const liveIds = live.items.map((item) => item.id);
    const beforeIds = before.items.map((item) => item.id);
    expect(liveIds).toEqual([...liveIds].sort((a, b) => a - b));
    expect(live.nextCursor).toBe(Math.min(...liveIds));
    expect(before.nextCursor).toBe(Math.min(...beforeIds));
    expect(Math.max(...beforeIds)).toBeLessThan(live.nextCursor!); // a página anterior termina antes da janela
    // a janela ao vivo traz o ETag que o app guarda; os cabeçalhos da página anterior não são usados
    expect(LIVE_ETAG).toMatch(/^W\/"\d+-\d+"$/);
    expect(REAL_MESSAGES_304.headers["etag"]).toBe(LIVE_ETAG);
  });

  it("janela + página anterior juntam sem repetir e o cursor passa a ser o da página anterior", () => {
    const live = parseMessagesPage(REAL_MESSAGES_LIVE.body);
    const before = parseMessagesPage(REAL_MESSAGES_BEFORE.body);
    const feed: ChatFeed = mergeLive(undefined, live, LIVE_ETAG);
    expect(feed.olderCursor).toBe(live.nextCursor);
    expect(feed.etag).toBe(LIVE_ETAG);
    const merged = mergeMessages(feed.items, before.items);
    expect(merged).toHaveLength(90);
    expect(merged.map((item) => item.id)).toEqual([...merged.map((item) => item.id)].sort((a, b) => a - b));
    expect(new Set(merged.map((item) => item.id)).size).toBe(90);
  });

  it("clientMsgId: só nas minhas; as dos outros são null e o envio pendente some pelo clientMsgId real", () => {
    const mine = parseChatMessage(body(REAL_POST_TEXT)) as ChatMessage;
    expect(mine.mine).toBe(true);
    expect(mine.clientMsgId).toBe("3f0c3a1e-8f6d-4a52-9e6a-5a6b6e5f4d11");
    expect(liveItems.every((item) => (item as Obj)["clientMsgId"] === null && (item as Obj)["mine"] === false)).toBe(true);
    const pending: PendingMessage = { clientMsgId: mine.clientMsgId!, type: "TEXT", body: mine.body, sticker: null, status: "sending", error: null, createdAt: mine.createdAt };
    expect(visiblePending([pending], [mine])).toEqual([]);
    expect(visiblePending([pending], parseMessagesPage(REAL_MESSAGES_LIVE.body).items)).toHaveLength(1);
    // figurinha enviada sem clientMsgId (null na captura) também é lida sem erro
    expect((parseChatMessage(body(REAL_POST_STICKER_BUILTIN)) as ChatMessage).clientMsgId).toBeNull();
  });

  it("roleLabel real inclui 'Aluno': sem selo; equipe teria selo; oculta/apagada vêm com roleLabel null e nome do autor", () => {
    expect(staffBadge("Aluno")).toBeNull();
    expect(staffBadge("Professor")).toBe("Professor");
    const hidden = parseChatMessage(body(REAL_MESSAGE_HIDDEN)) as ChatMessage;
    const deleted = parseChatMessage(body(REAL_MESSAGE_DELETED)) as ChatMessage;
    for (const message of [hidden, deleted]) {
      expect(message.author.roleLabel).toBeNull();
      expect(message.author.photo).toBeNull();
      expect(message.author.name).toMatch(/^\S+$/);
      expect([message.body, message.sticker, message.reactions]).toEqual([null, null, []]);
    }
    expect([hidden.status, deleted.status]).toEqual(["HIDDEN", "DELETED"]);
    const restored = parseChatMessage(body(REAL_MESSAGE_RESTORED)) as ChatMessage;
    expect(restored).toMatchObject({ status: "PUBLISHED", body: "SEGREDOCHAT rcl" });
  });

  it("menu: autor da lista real é 'Aluno' (moderador do grupo oculta/silencia; aluno só denuncia)", () => {
    const sample = parseMessagesPage(REAL_MESSAGES_LIVE.body).items[0]!;
    const asMestre = parseChatSettings(body(REAL_SETTINGS_MESTRE));
    const asAluno = parseChatSettings(body(REAL_SETTINGS));
    expect(menuOptions(sample, asMestre)).toMatchObject({ react: true, report: true, hide: true, mute: true, remove: false });
    expect(menuOptions(sample, asAluno)).toMatchObject({ react: true, report: true, hide: false, mute: false, remove: false });
    const mine = parseChatMessage(body(REAL_POST_TEXT)) as ChatMessage;
    expect(menuOptions(mine, asAluno)).toMatchObject({ remove: true, report: false });
  });

  it("agrupamento por autor/dia com a janela real: nenhum rótulo vazio", () => {
    const messages = parseMessagesPage(REAL_MESSAGES_LIVE.body).items;
    const entries = buildEntries(messages, new Date("2026-11-29T12:00:00.000Z"));
    const days = entries.flatMap((entry) => (entry.kind === "day" ? [entry.label] : []));
    expect(days.length).toBeGreaterThan(0);
    for (const label of days) expect(label).not.toBe("");
    // mesmo autor em sequência rápida = um único cabeçalho
    expect(entries.filter((entry) => entry.kind === "message" && entry.firstInGroup).length).toBeLessThan(messages.length);
  });
});

describe("chat real: api.ts com as respostas reais", () => {
  it("não lidas, reações, figurinhas do grupo, envio e restaurar", async () => {
    const state = serve((call) => {
      if (call.path === "/chat/unread") return REAL_UNREAD;
      if (call.method === "POST" && /reactions$/.test(call.path)) return REAL_REACTIONS;
      if (call.path === "/chat/stickers") return REAL_STICKERS;
      if (call.method === "POST" && call.path === "/chat/messages") return REAL_POST_STICKER_CUSTOM;
      if (/restore$/.test(call.path)) return REAL_MESSAGE_RESTORED;
      if (call.path === "/chat/settings") return REAL_SETTINGS;
      return undefined;
    });
    expect(keysOf(REAL_UNREAD.body)).toEqual(["count", "lastId", "more"]);
    const unreadRaw = body(REAL_UNREAD);
    expect(await chatApi.unread()).toEqual({ count: unreadRaw["count"], more: unreadRaw["more"], lastId: unreadRaw["lastId"] });
    expect(unreadRaw["count"]).toBe(99);
    expect(keysOf(REAL_REACTIONS.body)).toEqual(["reactions"]);
    expect(await chatApi.react(1, "👍")).toEqual(body(REAL_REACTIONS)["reactions"]);
    expect(await chatApi.stickers()).toEqual(REAL_STICKERS.body);
    expect(keysOf(arr(REAL_STICKERS.body)[0])).toEqual(["id", "label", "url"]);
    const customRaw = body(REAL_POST_STICKER_CUSTOM)["sticker"] as Obj;
    const sent = await chatApi.send({ type: "STICKER", sticker: customRaw["ref"] as string, clientMsgId: "x" });
    expect(sent.sticker).toEqual(customRaw);
    const restoredRaw = body(REAL_MESSAGE_RESTORED);
    const restored = await chatApi.restore(restoredRaw["id"] as number);
    expect(restored.id).toBe(restoredRaw["id"]);
    expect(restored.body).toBe(restoredRaw["body"]);
    expect((await chatApi.settings()).canPost).toBe(true);
    expect(state.calls.length).toBeGreaterThanOrEqual(6);
    expect(parseUnread(REAL_UNREAD.body)).toEqual({ count: 99, more: true, lastId: unreadRaw["lastId"] });
    expect(parseReactions(body(REAL_REACTIONS)["reactions"])).toHaveLength(1);
    // denunciar (inclusive o responsável): 200 {ok:true}
    serve((call) => (/report$/.test(call.path) ? REAL_REPORT_RESPONSAVEL : undefined));
    expect(keysOf(REAL_REPORT_RESPONSAVEL.body)).toEqual(["ok"]);
    expect(REAL_REPORT_RESPONSAVEL.status).toBe(200);
    expect(await chatApi.report(1, { reason: "SPAM" })).toEqual({ ok: true });
  });

  it("ETag: 200 devolve o ETag do cabeçalho real; If-None-Match igual recebe o 304 real", async () => {
    const seen: Array<string | undefined> = [];
    serve((call) => {
      if (call.path !== "/chat/messages" || call.query.get("before")) return undefined;
      seen.push(call.headers["If-None-Match"]);
      return call.headers["If-None-Match"] === LIVE_ETAG ? REAL_MESSAGES_304 : REAL_MESSAGES_LIVE;
    });
    const first = await fetchLive(null);
    expect(first.notModified).toBe(false);
    if (first.notModified) return;
    expect(first.etag).toBe(LIVE_ETAG);
    expect(first.page.items).toHaveLength(50);
    expect(await fetchLive(first.etag)).toEqual({ notModified: true });
    expect(seen).toEqual([undefined, LIVE_ETAG]);
  });

  it("erros reais viram ApiError com o `code` do corpo e texto em português do app", async () => {
    const table: Array<[RealCapture, RegExp | string]> = [
      [REAL_ERROR_SLOW_MODE, "Calma! Espere um instante."],
      [REAL_ERROR_DUPLICATE, /acabou de enviar isso/],
      [REAL_ERROR_CONTACT_INFO, "Por segurança, não envie telefone, e-mail ou links."],
      [REAL_ERROR_BLOCKED_WORD, /palavra que não é permitida/],
      [REAL_ERROR_MUTED, /^Você está sem poder escrever até \d{2}\/\d{2} às \d{2}:\d{2}\.$/],
      [REAL_ERROR_READ_ONLY, /acompanha este chat como responsável/],
      [REAL_ERROR_DISABLED, /desligado/],
      [REAL_ERROR_MODERATION_NOT_ALLOWED, /permissão para moderar/],
      [REAL_ERROR_TOO_MANY_REQUESTS, /Muitas tentativas/],
      [REAL_ERROR_STICKER_LIMIT, "O grupo já tem 40 figurinhas ativas. Desative ou exclua uma para enviar outra."],
      [REAL_ERROR_FORBIDDEN, "Você não tem permissão para fazer isso."],
    ];
    for (const [capture, expected] of table) {
      expect(keysOf(capture.body).filter((key) => ["statusCode", "error", "message", "code"].includes(key))).toEqual(["code", "error", "message", "statusCode"]);
      serve(() => capture);
      const error = await chatApi.send({ type: "TEXT", body: "x", clientMsgId: "c" }).catch((failure: unknown) => failure);
      expect(error, capture.request).toBeInstanceOf(ApiError);
      const api = error as ApiError;
      expect(api.status).toBe(capture.status);
      expect(api.code).toBe(body(capture)["code"]);
      const text = chatErrorMessage(error);
      if (typeof expected === "string") expect(text, capture.request).toBe(expected);
      else expect(text, capture.request).toMatch(expected);
      expect(text).not.toMatch(/undefined|NaN|null|\[object/);
      cleanup();
    }
    expect(body(REAL_ERROR_SLOW_MODE)["retryAfterMs"]).toBeTypeOf("number");
    expect(body(REAL_ERROR_DUPLICATE)["retryAfterMs"]).toBeTypeOf("number");
  });
});

describe("chat real: componentes com o JSON real", () => {
  /** Janela composta: a janela real inteira + as mensagens reais soltas (texto, figurinhas, oculta, apagada, restaurada). */
  const composed = (): Json[] => [...liveItems, ...SINGLES.map((capture) => body(capture))].sort((a, b) => ((a as Obj)["id"] as number) - ((b as Obj)["id"] as number));

  it("lista composta: texto, equipe, figurinhas, figurinha removida, oculta, apagada e restaurada aparecem certas, sem undefined/NaN/null", async () => {
    serve((call) => {
      if (call.path === "/chat/settings") return REAL_SETTINGS;
      if (call.path === "/chat/unread") return REAL_UNREAD;
      if (call.path === "/chat/stickers") return REAL_STICKERS;
      if (call.path === "/chat/messages" && !call.query.get("before")) {
        return new Response(JSON.stringify({ items: composed(), nextCursor: null }), { status: 200, headers: { etag: LIVE_ETAG } });
      }
      return undefined;
    });
    await openChat();
    const log = $("[role=log]")!;
    expect(log.textContent).not.toMatch(/undefined|NaN|\[object|null/);
    // texto real
    expect(log.textContent).toContain("enchimento 75");
    expect(log.textContent).toContain("Boa noite, pessoal! 🎉");
    expect(log.textContent).toContain("mensagem rcg"); // Mestre (mine)
    expect(log.textContent).toContain("mensagem rch"); // Professor (mine)
    expect(log.textContent).toContain(body(REAL_MESSAGE_RESTORED)["body"] as string); // restaurada: o corpo volta
    // as minhas mensagens reais (texto, equipe, figurinhas) ficam à direita e sem nome
    const mine = $$(".chat-row[data-mine=true]");
    expect(mine.length).toBe(5); // post-text, mestre, professor, figurinha embutida, figurinha do grupo
    expect(mine.every((row) => row.querySelector(".chat-author") === null)).toBe(true);
    // figurinhas
    expect($("[data-testid=chat-sticker] [aria-label=Berimbau]")).not.toBeNull();
    const customRaw = body(REAL_POST_STICKER_CUSTOM)["sticker"] as Obj;
    const images = $$("[data-testid=chat-sticker] img");
    expect(images).toHaveLength(1);
    expect(images[0]!.getAttribute("src")?.endsWith(customRaw["url"] as string)).toBe(true);
    expect(images[0]!.getAttribute("alt")).toBe(customRaw["label"]);
    // figurinha do grupo que não existe mais (url/label nulos reais): aviso, não balão vazio
    expect($$("[data-testid=chat-sticker-gone]")).toHaveLength(1);
    expect($("[data-testid=chat-sticker-gone]")?.textContent).toContain("Figurinha indisponível");
    // oculta e apagada
    const removed = $$("[data-testid=chat-removed]");
    expect(removed.map((node) => node.getAttribute("data-status")).sort()).toEqual(["DELETED", "HIDDEN"]);
    for (const node of removed) expect(node.textContent).toContain("Mensagem removida");
    // nomes (apelido/primeiro nome) e nenhum selo para 'Aluno'
    expect($$(".chat-author").some((node) => node.textContent === "Caio")).toBe(true);
    expect($$(".chat-role")).toHaveLength(0);
    // 50 da janela + post-text + mestre + professor + restaurada
    expect($$("[data-testid=chat-bubble]").length).toBe(54);
  });

  it("mensagens de EQUIPE reais (Mestre, Professor) de outra pessoa mostram o selo de cargo; 'Aluno' não — o JSON é o real, só com `mine` trocado (derivada)", async () => {
    for (const capture of [REAL_POST_TEXT_STAFF_MESTRE, REAL_POST_TEXT_STAFF_PROFESSOR]) {
      const raw = body(capture);
      expect(keysOf(raw)).toEqual(MESSAGE_KEYS);
      expect(["Mestre", "Professor"]).toContain((raw["author"] as Obj)["roleLabel"]);
      expect(staffBadge(((parseChatMessage(raw) as ChatMessage).author.roleLabel))).toBe((raw["author"] as Obj)["roleLabel"]);
    }
    const others = [REAL_POST_TEXT_STAFF_MESTRE, REAL_POST_TEXT_STAFF_PROFESSOR].map((capture) => ({ ...body(capture), mine: false }));
    serve((call) => {
      if (call.path === "/chat/settings") return REAL_SETTINGS;
      if (call.path === "/chat/messages" && !call.query.get("before")) {
        return new Response(JSON.stringify({ items: [...others, liveItems[0]], nextCursor: null }), { status: 200, headers: { etag: LIVE_ETAG } });
      }
      return undefined;
    });
    await openChat();
    expect($$(".chat-role").map((node) => node.textContent)).toEqual(["Mestre", "Professor"]);
    expect($$(".chat-author").map((node) => node.textContent)).toEqual(["Mestre", "Prof1", "Caio"]);
  });

  it("figurinha do grupo removida (captura real, url/label nulos): parser sem undefined (a tela está na lista composta)", () => {
    const raw = body(REAL_MESSAGE_STICKER_REMOVED);
    expect(keysOf(raw)).toEqual(MESSAGE_KEYS);
    expect(raw["sticker"]).toEqual({ ref: "custom:444", kind: "custom", url: null, label: null });
    const parsed = parseChatMessage(raw) as ChatMessage;
    expect(parsed.status).toBe("PUBLISHED");
    expect(parsed.sticker).toEqual({ ref: "custom:444", kind: "custom", url: "", label: "Figurinha" });
    expect(parsed.body).toBeNull();
  });

  it("silenciado reage e o servidor devolve CHAT_MUTED (captura real): sem chip, aviso em português", async () => {
    serve((call) => {
      if (call.path === "/chat/settings") return REAL_SETTINGS;
      if (call.method === "POST" && /reactions$/.test(call.path)) return REAL_ERROR_MUTED;
      if (call.path === "/chat/messages" && !call.query.get("before")) return REAL_MESSAGES_LIVE;
      return undefined;
    });
    await openChat();
    const { click } = await import("./chat-fixtures");
    click($$("[data-testid=chat-bubble]")[0]);
    await until(() => $("[data-testid=reaction-bar]") !== null, "barra");
    click($("[aria-label='Reagir com 🔥']"));
    await until(() => toastMock.error.mock.calls.length === 1, "toast");
    expect(String(toastMock.error.mock.calls[0]![0])).toMatch(/^Você está sem poder escrever até \d{2}\/\d{2} às \d{2}:\d{2}\.$/);
    expect($$("[data-testid=reaction-chips] .chat-chip")).toHaveLength(0);
  });

  it("polling real: janela real intacta; o 2º poll manda If-None-Match com o ETag real, recebe o 304 real e a lista não muda", async () => {
    const seen: Array<string | undefined> = [];
    const settings = { ...body(REAL_SETTINGS), poll: { openMs: 30, idleMs: 60, badgeMs: 30 } }; // derivado: só encurta o intervalo
    serve((call) => {
      if (call.path === "/chat/settings") return new Response(JSON.stringify(settings), { status: 200 });
      if (call.path === "/chat/unread") return REAL_UNREAD;
      if (call.path !== "/chat/messages" || call.query.get("before")) return undefined;
      seen.push(call.headers["If-None-Match"]);
      return call.headers["If-None-Match"] === LIVE_ETAG ? REAL_MESSAGES_304 : REAL_MESSAGES_LIVE;
    });
    await openChat();
    await until(() => seen.length >= 4, "vários polls");
    expect(seen[0]).toBeUndefined();
    expect(seen.slice(1, 4)).toEqual([LIVE_ETAG, LIVE_ETAG, LIVE_ETAG]);
    expect($$("[data-testid=chat-bubble]")).toHaveLength(50);
    expect($$("[role=log] .chat-text").map((node) => node.textContent)).toEqual(liveItems.map((item) => (item as Obj)["body"]));
    expect($("[data-testid=chat-offline]")).toBeNull();
    await settle(20);
  });

  it("configurações reais: desligado não mostra botão; aluno escreve sem link de moderação; mestre tem o link do painel", async () => {
    serve((call) => (call.path === "/chat/settings" ? REAL_SETTINGS_DISABLED : undefined));
    const { mount } = await import("./chat-fixtures");
    const { ChatFab } = await import("@/components/gingapp/chat/chat-fab");
    const { createElement } = await import("react");
    await mount(createElement(ChatFab));
    await settle(100);
    expect($("[data-testid=chat-fab]")).toBeNull();
    cleanup();

    localStorage.setItem("mb_token", "tok-real");
    serve((call) => {
      if (call.path === "/chat/settings") return REAL_SETTINGS;
      if (call.path === "/chat/messages" && !call.query.get("before")) return REAL_MESSAGES_LIVE;
      return undefined;
    });
    await openChat();
    expect($("[data-testid=chat-field]")).not.toBeNull();
    expect($("[data-testid=chat-moderation-link]")).toBeNull();
    cleanup();

    localStorage.setItem("mb_token", "tok-real");
    serve((call) => {
      if (call.path === "/chat/settings") return REAL_SETTINGS_MESTRE;
      if (call.path === "/chat/messages" && !call.query.get("before")) return REAL_MESSAGES_LIVE;
      return undefined;
    });
    await openChat();
    expect($("[data-testid=chat-moderation-link]")).not.toBeNull();
  });

  it("erro real do servidor na tela: slow mode vira balão 'Não enviada' em português", async () => {
    serve((call) => {
      if (call.path === "/chat/settings") return REAL_SETTINGS;
      if (call.method === "POST" && call.path === "/chat/messages") return REAL_ERROR_SLOW_MODE;
      return undefined;
    });
    await openChat();
    const { typeInto, click } = await import("./chat-fixtures");
    typeInto($<HTMLTextAreaElement>("[data-testid=chat-field]")!, "oi");
    click($("[data-testid=chat-send]"));
    await until(() => $("[data-testid=chat-failed]") !== null, "falha");
    expect($("[data-testid=chat-failed]")?.textContent).toContain("Não enviada: Calma! Espere um instante.");
    expect($("[data-testid=chat-failed]")?.textContent).not.toContain("para enviar outra mensagem"); // texto do servidor não vaza
  });
});
