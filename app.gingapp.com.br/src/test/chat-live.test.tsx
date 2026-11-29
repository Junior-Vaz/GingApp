import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import {
  $,
  $$,
  act,
  author,
  callsOf,
  cleanup,
  click,
  makeChatSettings,
  makeMsg,
  mockChatApi,
  openChat,
  setOnline,
  setVisibility,
  settle,
  until,
  type ChatMock,
} from "./chat-fixtures";

afterEach(() => {
  cleanup();
  localStorage.clear();
  setVisibility("visible");
  setOnline(true);
  vi.clearAllMocks();
});

/** Janela ao vivo rápida nos testes: o contrato manda 4 s/8 s/45 s, o app lê tudo de `settings.poll`. */
const fast = (over: Partial<{ openMs: number; idleMs: number; badgeMs: number }> = {}) =>
  makeChatSettings({ poll: { openMs: 30, idleMs: 60, badgeMs: 30, ...over } });

const livePolls = (state: ChatMock) => callsOf(state, "GET", /^\/chat\/messages$/).filter((call) => !call.query.get("before"));
const unreadPolls = (state: ChatMock) => callsOf(state, "GET", /^\/chat\/unread$/);
const texts = () => $$("[role=log] .chat-text").map((node) => node.textContent);

describe("Polling ao vivo no modal (ETag/304)", () => {
  it("manda If-None-Match com o ETag recebido; 304 mantém a lista; mudança traz mensagem nova e ocultação", async () => {
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1, { body: "primeira" })], etag: 'W/"100-1"' });
    await openChat();
    await until(() => livePolls(state).length >= 4, "vários polls");
    const calls = livePolls(state);
    expect(calls[0]!.headers["If-None-Match"]).toBeUndefined();
    for (const call of calls.slice(1, 4)) expect(call.headers["If-None-Match"]).toBe('W/"100-1"');
    expect(texts()).toEqual(["primeira"]); // 304: nada duplicou nem sumiu
    expect(callsOf(state, "GET", /^\/chat\/messages$/).every((call) => call.query.get("limit") === "50")).toBe(true);

    state.live = [makeMsg(1, { body: "primeira" }), makeMsg(2, { body: "segunda" })];
    state.etag = 'W/"200-2"';
    await until(() => texts().includes("segunda"), "mensagem nova");
    expect(texts()).toEqual(["primeira", "segunda"]);
    await until(() => livePolls(state).at(-1)!.headers["If-None-Match"] === 'W/"200-2"', "ETag novo nos próximos polls");

    // ocultação/exclusão propagam pelo próximo poll (updatedAt mexe no ETag)
    state.live = [makeMsg(1, { body: "primeira" }), makeMsg(2, { status: "HIDDEN", body: null })];
    state.etag = 'W/"300-2"';
    await until(() => $("[data-testid=chat-removed]") !== null, "ocultação propagada");
    expect(texts()).toEqual(["primeira"]);
  });

  it("reações de outras pessoas chegam pelo poll", async () => {
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1)], etag: 'W/"1-1"' });
    await openChat();
    state.live = [makeMsg(1, { reactions: [{ emoji: "🔥", count: 2, mine: false }] })];
    state.etag = 'W/"2-1"';
    await until(() => $$("[data-testid=reaction-chips] .chat-chip").length === 1, "chip chegou");
    expect($("[data-testid=reaction-chips] .chat-chip")?.getAttribute("aria-label")).toBe("🔥 2 reações");
  });

  it("a janela desliza: mensagens que saíram dela continuam na tela", async () => {
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1, { body: "um" }), makeMsg(2, { body: "dois" }), makeMsg(3, { body: "três" })], etag: 'W/"1-3"' });
    await openChat();
    state.live = [makeMsg(2, { body: "dois" }), makeMsg(3, { body: "três" }), makeMsg(4, { body: "quatro" })];
    state.etag = 'W/"2-4"';
    await until(() => texts().includes("quatro"), "quatro");
    expect(texts()).toEqual(["um", "dois", "três", "quatro"]);
  });

  it("aba oculta PARA o polling; ao voltar consulta na hora (bem antes do próximo intervalo)", async () => {
    const state = mockChatApi({ settings: fast({ openMs: 1500, idleMs: 3000 }), live: [makeMsg(1)] });
    await openChat();
    await settle(30);
    act(() => setVisibility("hidden"));
    await settle(60);
    const frozen = livePolls(state).length;
    await settle(1700); // mais que um intervalo inteiro de 1,5 s
    expect(livePolls(state)).toHaveLength(frozen);
    act(() => setVisibility("visible"));
    await until(() => livePolls(state).length === frozen + 1, "busca imediata ao voltar");
    expect(livePolls(state).at(-1)!.headers["If-None-Match"]).toBe('W/"1-0"'); // condicional: 304 se nada mudou
  });

  it("offline também para; voltar a rede consulta e a faixa some", async () => {
    const state = mockChatApi({ settings: fast({ openMs: 1500, idleMs: 3000 }), live: [makeMsg(1)] });
    await openChat();
    act(() => setOnline(false));
    await until(() => $("[data-testid=chat-offline]") !== null, "faixa");
    await settle(60);
    const frozen = livePolls(state).length;
    await settle(1700);
    expect(livePolls(state)).toHaveLength(frozen);
    act(() => setOnline(true));
    await until(() => livePolls(state).length > frozen, "consulta ao voltar a rede");
    await until(() => $("[data-testid=chat-offline]") === null, "faixa some");
  });

  it("falhas do servidor viram a faixa 'Sem conexão' (com recuo) e o estado anterior continua", async () => {
    let broken = false;
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1, { body: "fica na tela" })], respond: (call) => (broken && call.path === "/chat/messages" ? new Response("{}", { status: 503 }) : undefined) });
    await openChat();
    broken = true;
    await until(() => $("[data-testid=chat-offline]") !== null, "faixa de erro");
    expect(texts()).toEqual(["fica na tela"]);
    const failures = livePolls(state).length;
    await settle(200);
    // recuo exponencial: em 200 ms com base de 30 ms não pode ter ido a 200/30 consultas
    expect(livePolls(state).length - failures).toBeLessThanOrEqual(4);
    broken = false;
    await until(() => $("[data-testid=chat-offline]") === null, "recuperou", 5000);
  });

  it("fechar o modal para o polling da janela e só consulta /chat/unread; reabrir consulta de novo", async () => {
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1)] });
    await openChat();
    await settle(60); // uma consulta do contador que ainda estivesse em voo ao abrir termina
    const whileOpen = unreadPolls(state).length;
    await settle(150);
    expect(unreadPolls(state)).toHaveLength(whileOpen); // aberto: o contador não consulta
    click($("[data-testid=chat-close]"));
    await until(() => $("[data-testid=chat-modal]") === null, "fechou");
    await settle(40);
    const live = livePolls(state).length;
    await until(() => unreadPolls(state).length >= whileOpen + 3, "badge consultando");
    expect(livePolls(state)).toHaveLength(live); // a janela parou

    const unread = unreadPolls(state).length;
    click($("[data-testid=chat-fab]"));
    await until(() => $("[data-testid=chat-modal]") !== null, "reabriu");
    await until(() => livePolls(state).length > live, "polling da janela voltou");
    await settle(120);
    expect(unreadPolls(state).length - unread).toBeLessThanOrEqual(1); // o contador parou (no máximo uma em voo)
  });

  it("contador fechado também respeita aba oculta e enabled", async () => {
    const state = mockChatApi({ settings: fast(), live: [] });
    const { queryClient } = await openChat();
    click($("[data-testid=chat-close]"));
    await until(() => unreadPolls(state).length >= 2, "badge");
    act(() => setVisibility("hidden"));
    await settle(60);
    const frozen = unreadPolls(state).length;
    await settle(200);
    expect(unreadPolls(state)).toHaveLength(frozen);
    act(() => setVisibility("visible"));
    await until(() => unreadPolls(state).length > frozen, "voltou a consultar");

    // desligado de repente: o botão some e a consulta para
    state.settings = makeChatSettings({ enabled: false, canRead: false, canPost: false });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["chat", "settings"] });
    });
    await until(() => $("[data-testid=chat-fab]") === null, "botão sumiu");
    await settle(60);
    const afterOff = unreadPolls(state).length;
    await settle(200);
    expect(unreadPolls(state)).toHaveLength(afterOff);
  });

  it("desmontar não deixa timers nem consultas vazando", async () => {
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1)] });
    const mounted = await openChat();
    await until(() => livePolls(state).length >= 2, "polling rodando");
    mounted.unmount();
    await settle(60); // consultas em voo terminam
    const total = state.calls.length;
    await settle(300);
    expect(state.calls.length).toBe(total);
  });
});

describe("Marcar como lido", () => {
  it("lê até o último id ao chegar no fim; só avança; não marca com a aba oculta", async () => {
    const state = mockChatApi({ settings: fast(), live: [makeMsg(1), makeMsg(2), makeMsg(3)], etag: 'W/"1-3"' });
    await openChat();
    await until(() => callsOf(state, "POST", /^\/chat\/read$/).length === 1, "POST /chat/read");
    expect(callsOf(state, "POST", /^\/chat\/read$/)[0]!.body).toEqual({ lastId: 3 });

    state.live = [makeMsg(1), makeMsg(2), makeMsg(3), makeMsg(4)];
    state.etag = 'W/"2-4"';
    await until(() => callsOf(state, "POST", /^\/chat\/read$/).length === 2, "avançou");
    expect(callsOf(state, "POST", /^\/chat\/read$/)[1]!.body).toEqual({ lastId: 4 });
    await settle(150);
    expect(callsOf(state, "POST", /^\/chat\/read$/)).toHaveLength(2); // sem repetir o mesmo lastId

    act(() => setVisibility("hidden"));
    state.live = [...(state.live as never[]), makeMsg(5)];
    state.etag = 'W/"3-5"';
    act(() => setVisibility("visible")); // volta e a janela já traz a 5
    await until(() => callsOf(state, "POST", /^\/chat\/read$/).length === 3, "leu a 5 depois de voltar");
    expect(callsOf(state, "POST", /^\/chat\/read$/)[2]!.body).toEqual({ lastId: 5 });
  });
});

/** O jsdom não faz layout: o teste dá ao contêiner da lista medidas e um `scrollTop` de verdade. */
function fakeScroll(list: HTMLElement, opts: { clientHeight?: number; perBubble?: number; top?: number } = {}) {
  const box = { top: opts.top ?? 0 };
  const perBubble = opts.perBubble ?? 100;
  Object.defineProperty(list, "scrollHeight", { configurable: true, get: () => list.querySelectorAll(".chat-row, .chat-day").length * perBubble });
  Object.defineProperty(list, "clientHeight", { configurable: true, get: () => opts.clientHeight ?? 400 });
  Object.defineProperty(list, "scrollTop", { configurable: true, get: () => box.top, set: (value: number) => (box.top = value) });
  return {
    get top() {
      return box.top;
    },
    scrollTo(value: number) {
      box.top = value;
      act(() => {
        list.dispatchEvent(new Event("scroll"));
      });
    },
  };
}

describe("Rolagem e 'Novas mensagens'", () => {
  const many = (count: number) => Array.from({ length: count }, (_, index) => makeMsg(index + 1, { body: `m${index + 1}`, author: author(7, "Dani") }));

  it("no fim: mensagem nova cola no fim e não mostra o botão", async () => {
    const state = mockChatApi({ settings: fast(), live: many(10), etag: 'W/"1-10"' });
    await openChat();
    const list = $("[data-testid=chat-list]")!;
    const scroll = fakeScroll(list);
    scroll.scrollTo(list.scrollHeight - 400); // exatamente no fim
    state.live = many(11);
    state.etag = 'W/"2-11"';
    await until(() => texts().includes("m11"), "m11");
    expect(scroll.top).toBe(list.scrollHeight); // grudou no fim
    expect($("[data-testid=chat-new-messages]")).toBeNull();
  });

  it("lendo acima: aparece 'Novas mensagens (n)' sem puxar a tela; tocar leva ao fim; minha mensagem sempre desce", async () => {
    const state = mockChatApi({ settings: fast(), live: many(10), etag: 'W/"1-10"' });
    await openChat();
    const list = $("[data-testid=chat-list]")!;
    const scroll = fakeScroll(list);
    scroll.scrollTo(0); // lendo o topo
    expect($("[data-testid=chat-new-messages]")).toBeNull();

    state.live = many(11);
    state.etag = 'W/"2-11"';
    await until(() => $("[data-testid=chat-new-messages]") !== null, "botão de novas");
    expect($("[data-testid=chat-new-messages]")?.textContent).toContain("Novas mensagens (1)");
    expect(scroll.top).toBe(0); // não puxou a leitura

    state.live = many(12);
    state.etag = 'W/"3-12"';
    await until(() => ($("[data-testid=chat-new-messages]")?.textContent ?? "").includes("(2)"), "contador 2");

    click($("[data-testid=chat-new-messages]"));
    await until(() => $("[data-testid=chat-new-messages]") === null, "botão some");
    expect(scroll.top).toBe(list.scrollHeight);

    // lendo acima de novo: uma mensagem MINHA (enviada agora) desce sozinha, sem botão
    scroll.scrollTo(0);
    state.live = [...many(12), makeMsg(13, { body: "minha", mine: true, author: author(1, "Eu") })];
    state.etag = 'W/"4-13"';
    await until(() => texts().includes("minha"), "minha");
    expect(scroll.top).toBe(list.scrollHeight);
    expect($("[data-testid=chat-new-messages]")).toBeNull();
  });

  it("voltar ao fim rolando à mão zera as novas; reações/edições não contam como novas", async () => {
    const state = mockChatApi({ settings: fast(), live: many(10), etag: 'W/"1-10"' });
    await openChat();
    const list = $("[data-testid=chat-list]")!;
    const scroll = fakeScroll(list);
    scroll.scrollTo(0);
    state.live = [...many(9), { ...many(10)[9]!, reactions: [{ emoji: "🔥", count: 1, mine: false }] }];
    state.etag = 'W/"2-10"';
    await until(() => $$("[data-testid=reaction-chips] .chat-chip").length === 1, "reação chegou");
    expect($("[data-testid=chat-new-messages]")).toBeNull();

    state.live = many(11);
    state.etag = 'W/"3-11"';
    await until(() => $("[data-testid=chat-new-messages]") !== null, "botão");
    scroll.scrollTo(list.scrollHeight - 400);
    await until(() => $("[data-testid=chat-new-messages]") === null, "zerou ao chegar no fim");
  });
});

describe("Carregar mensagens anteriores", () => {
  const page = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => makeMsg(from + index, { body: `m${from + index}` }));

  it("botão só aparece com cursor; busca before=<menor id>&limit=40, ordena e preserva a posição de leitura", async () => {
    const state = mockChatApi({
      settings: fast(),
      live: page(10, 12),
      liveNextCursor: 10,
      etag: 'W/"1-12"',
      older: { 10: { items: page(8, 9), nextCursor: 8 }, 8: { items: page(6, 7), nextCursor: null } },
    });
    await openChat();
    const list = $("[data-testid=chat-list]")!;
    const scroll = fakeScroll(list, { top: 50 });
    expect($("[data-testid=chat-load-older]")).not.toBeNull();

    click($("[data-testid=chat-load-older]"));
    await until(() => texts().includes("m8"), "página anterior");
    const before = callsOf(state, "GET", /^\/chat\/messages$/).find((call) => call.query.get("before") === "10")!;
    expect(before.query.get("limit")).toBe("40");
    expect(texts()).toEqual(["m8", "m9", "m10", "m11", "m12"]); // crescente por id, sem duplicar
    // 2 mensagens a mais no topo (100 px cada): a leitura continua no mesmo ponto
    expect(scroll.top).toBe(50 + 2 * 100);
    expect($("[data-testid=chat-load-older]")).not.toBeNull(); // ainda há mais

    click($("[data-testid=chat-load-older]"));
    await until(() => texts().includes("m6"), "última página");
    expect(texts()).toEqual(["m6", "m7", "m8", "m9", "m10", "m11", "m12"]);
    expect($("[data-testid=chat-load-older]")).toBeNull(); // começo do histórico
    expect($("[data-testid=chat-new-messages]")).toBeNull();
  });

  it("sem cursor (já no começo) não mostra o botão", async () => {
    mockChatApi({ live: page(1, 3), liveNextCursor: null });
    await openChat();
    expect($("[data-testid=chat-load-older]")).toBeNull();
  });

  it("erro ao carregar anteriores avisa e permite tentar de novo; o poll não perde as anteriores", async () => {
    let fail = true;
    const state = mockChatApi({
      settings: fast(),
      live: page(10, 12),
      liveNextCursor: 10,
      etag: 'W/"1-12"',
      older: { 10: { items: page(8, 9), nextCursor: null } },
      respond: (call) => (fail && call.query.get("before") ? new Response("{}", { status: 500 }) : undefined),
    });
    await openChat();
    click($("[data-testid=chat-load-older]"));
    await until(() => ($("[role=alert]")?.textContent ?? "").length > 0 && $(".chat-older-error") !== null, "erro");
    expect($(".chat-older-error")?.textContent).toMatch(/Não foi possível|Erro 500/);
    fail = false;
    click($("[data-testid=chat-load-older]"));
    await until(() => texts().includes("m8"), "carregou");

    // depois, o poll traz a mensagem 13: as anteriores continuam
    state.live = page(10, 13);
    state.etag = 'W/"2-13"';
    await until(() => texts().includes("m13"), "m13");
    expect(texts()).toEqual(["m8", "m9", "m10", "m11", "m12", "m13"]);
  });
});
