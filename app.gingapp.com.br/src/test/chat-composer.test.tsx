import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import {
  $,
  $$,
  act,
  author,
  callsOf,
  chatError,
  cleanup,
  click,
  loginAs,
  makeChatSettings,
  makeMsg,
  mockChatApi,
  openChat,
  settle,
  stubPointer,
  typeInto,
  until,
  type ChatCall,
} from "./chat-fixtures";

let restorePointer: (() => void) | null = null;
afterEach(() => {
  cleanup();
  localStorage.clear();
  restorePointer?.();
  restorePointer = null;
  vi.clearAllMocks();
});

const field = () => $<HTMLTextAreaElement>("[data-testid=chat-field]")!;
const sendButton = () => $<HTMLButtonElement>("[data-testid=chat-send]")!;
const posts = (state: ReturnType<typeof mockChatApi>) => callsOf(state, "POST", /^\/chat\/messages$/);
const bubbleTexts = () => $$("[role=log] .chat-text").map((node) => node.textContent);

function press(element: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    element.dispatchEvent(event);
  });
  return event;
}

/** Resposta do POST /chat/messages que só termina quando `release()` for chamado (para ver o balão otimista). */
function holdPost() {
  const gate: { release: () => void } = { release: () => {} };
  const respond = (call: ChatCall) =>
    call.method === "POST" && call.path === "/chat/messages"
      ? new Promise<undefined>((resolve) => {
          gate.release = () => resolve(undefined);
        })
      : undefined;
  return { gate, respond };
}

describe("Composer: teclas e contador", () => {
  it("Enter envia (desktop), Shift+Enter quebra linha, vazio/só espaços não envia", async () => {
    const state = mockChatApi();
    await openChat();
    expect(sendButton().disabled).toBe(true);
    typeInto(field(), "   ");
    expect(sendButton().disabled).toBe(true);
    expect(press(field(), "Enter").defaultPrevented).toBe(true); // Enter sempre é capturado no desktop...
    await settle(30);
    expect(posts(state)).toHaveLength(0); // ...mas não envia texto vazio

    typeInto(field(), "Primeira linha");
    const shift = press(field(), "Enter", { shiftKey: true });
    expect(shift.defaultPrevented).toBe(false); // Shift+Enter: quebra linha normal
    await settle(30);
    expect(posts(state)).toHaveLength(0);
    expect(field().value).toBe("Primeira linha");

    press(field(), "Enter");
    await until(() => posts(state).length === 1, "POST de envio");
    expect(posts(state)[0]!.body).toMatchObject({ type: "TEXT", body: "Primeira linha" });
    expect(field().value).toBe(""); // campo limpo
  });

  it("Enter durante composição de IME não envia", async () => {
    const state = mockChatApi();
    await openChat();
    typeInto(field(), "にほん");
    press(field(), "Enter", { isComposing: true });
    await settle(30);
    expect(posts(state)).toHaveLength(0);
  });

  it("no celular (ponteiro grosso) Enter quebra linha e só o botão envia", async () => {
    restorePointer = stubPointer(true);
    const state = mockChatApi();
    await openChat();
    typeInto(field(), "Oi pessoal");
    const enter = press(field(), "Enter");
    expect(enter.defaultPrevented).toBe(false);
    await settle(30);
    expect(posts(state)).toHaveLength(0);
    click(sendButton());
    await until(() => posts(state).length === 1, "envio pelo botão");
    expect(posts(state)[0]!.body).toMatchObject({ type: "TEXT", body: "Oi pessoal" });
  });

  it("contador só a partir de 450/500, limite em 500 e envio aparado (trim)", async () => {
    const state = mockChatApi();
    await openChat();
    typeInto(field(), "a".repeat(449));
    expect($("[data-testid=chat-counter]")).toBeNull();
    typeInto(field(), "a".repeat(450));
    expect($("[data-testid=chat-counter]")?.textContent).toBe("450/500");
    expect(field().maxLength).toBe(500);
    typeInto(field(), "b".repeat(700)); // colado além do limite
    expect(field().value).toHaveLength(500);
    expect($("[data-testid=chat-counter]")?.getAttribute("data-near")).toBe("1");
    typeInto(field(), "  com espaços nas pontas  ");
    click(sendButton());
    await until(() => posts(state).length === 1, "POST");
    expect(posts(state)[0]!.body).toMatchObject({ body: "com espaços nas pontas" });
  });

  it("o rascunho continua no campo se o modal for fechado e reaberto (só em memória)", async () => {
    mockChatApi();
    await openChat();
    typeInto(field(), "rascunho que não quero perder");
    click($("[data-testid=chat-close]"));
    await until(() => $("[data-testid=chat-modal]") === null, "fechado");
    click($("[data-testid=chat-fab]"));
    await until(() => $("[data-testid=chat-field]") !== null, "reaberto");
    expect(field().value).toBe("rascunho que não quero perder");
    expect(JSON.stringify({ ...localStorage })).not.toContain("rascunho");
  });
});

describe("Composer: envio otimista, reenvio e erros", () => {
  it("balão aparece já 'enviando…' com clientMsgId e vira o confirmado, sem duplicar", async () => {
    const { gate, respond } = holdPost();
    const state = mockChatApi({ live: [makeMsg(1)], respond });
    loginAs("ALUNO", 1, "Eu Mesmo");
    await openChat();
    typeInto(field(), "Oss, pessoal!");
    press(field(), "Enter");
    await until(() => posts(state).length === 1, "POST em voo");
    const clientMsgId = (posts(state)[0]!.body as { clientMsgId: string }).clientMsgId;
    expect(clientMsgId).toMatch(/^[0-9a-f-]{36}$/);
    expect(bubbleTexts()).toContain("Oss, pessoal!");
    expect($("[role=log]")?.textContent).toContain("enviando…");
    expect($$(".chat-row[data-mine=true]")).toHaveLength(1);

    gate.release();
    await until(() => !($("[role=log]")?.textContent ?? "").includes("enviando…"), "confirmada");
    expect(bubbleTexts().filter((value) => value === "Oss, pessoal!")).toHaveLength(1);
    expect($$(".chat-row[data-mine=true]")).toHaveLength(1);
  });

  it("se o poll trouxer a mensagem ANTES da resposta do POST, continua uma só", async () => {
    const { gate, respond } = holdPost();
    const state = mockChatApi({ live: [makeMsg(1)], settings: makeChatSettings({ poll: { openMs: 30, idleMs: 40, badgeMs: 40 } }), respond });
    loginAs("ALUNO", 1);
    await openChat();
    typeInto(field(), "Mensagem corrida");
    press(field(), "Enter");
    await until(() => posts(state).length === 1, "POST em voo");
    const clientMsgId = (posts(state)[0]!.body as { clientMsgId: string }).clientMsgId;
    // o servidor já gravou: a janela ao vivo traz a mensagem (com o mesmo clientMsgId) e o ETag muda
    state.live = [makeMsg(1), makeMsg(1001, { body: "Mensagem corrida", mine: true, author: author(1, "Eu"), clientMsgId, createdAt: new Date().toISOString() })];
    state.etag = 'W/"2-1001"';
    await until(() => $("[role=log]")?.textContent?.includes("enviando…") === false, "pendente some pelo clientMsgId");
    expect(bubbleTexts().filter((value) => value === "Mensagem corrida")).toHaveLength(1);
    gate.release();
    await settle(60);
    expect(bubbleTexts().filter((value) => value === "Mensagem corrida")).toHaveLength(1);
  });

  it("falha vira 'Não enviada' e 'Tentar de novo' reenvia com o MESMO clientMsgId, sem duplicar", async () => {
    let first = true;
    const state = mockChatApi({
      respond: (call) => {
        if (call.method === "POST" && call.path === "/chat/messages" && first) {
          first = false;
          return chatError(429, "CHAT_SLOW_MODE", "devagar");
        }
        return undefined;
      },
    });
    await openChat();
    typeInto(field(), "Tentando");
    press(field(), "Enter");
    await until(() => $("[data-testid=chat-failed]") !== null, "balão com falha");
    expect($("[data-testid=chat-failed]")?.textContent).toContain("Não enviada");
    expect($("[data-testid=chat-failed]")?.textContent).toContain("Calma! Espere um instante.");
    expect(bubbleTexts()).toEqual(["Tentando"]);

    click($$("[data-testid=chat-failed] button").find((button) => button.textContent?.includes("Tentar de novo")));
    await until(() => posts(state).length === 2, "reenvio");
    await until(() => $("[data-testid=chat-failed]") === null, "falha some");
    const ids = posts(state).map((call) => (call.body as { clientMsgId: string }).clientMsgId);
    expect(ids[0]).toBe(ids[1]);
    expect(bubbleTexts()).toEqual(["Tentando"]);
    expect($$(".chat-row[data-mine=true]")).toHaveLength(1);
  });

  it("descartar remove o balão com falha e não manda nada", async () => {
    const state = mockChatApi({ respond: (call) => (call.method === "POST" && call.path === "/chat/messages" ? chatError(400, "CHAT_CONTACT_INFO") : undefined) });
    await openChat();
    typeInto(field(), "me chama 11999998888");
    press(field(), "Enter");
    await until(() => $("[data-testid=chat-failed]") !== null, "falha");
    click($$("[data-testid=chat-failed] button").find((button) => button.textContent?.includes("Descartar")));
    await until(() => $("[data-testid=chat-failed]") === null, "descartada");
    expect(bubbleTexts()).toEqual([]);
    expect(posts(state)).toHaveLength(1);
  });

  const CASES: Array<[string, number, string, Record<string, unknown>, RegExp]> = [
    ["CHAT_SLOW_MODE", 429, "devagar", { retryAfterMs: 1500 }, /^Não enviada: Calma! Espere um instante\./],
    ["CHAT_CONTACT_INFO", 400, "contato", {}, /Por segurança, não envie telefone, e-mail ou links\./],
    ["CHAT_BLOCKED_WORD", 400, "palavra", {}, /palavra que não é permitida/],
    ["CHAT_DUPLICATE", 429, "dup", {}, /acabou de enviar isso/],
    ["CHAT_MUTED", 403, "mudo", { until: "2030-01-02T15:30:00.000Z" }, /Você está sem poder escrever até \d{2}\/\d{2} às \d{2}:\d{2}\./],
    ["CHAT_READ_ONLY", 403, "ro", {}, /acompanha este chat como responsável/],
    ["CHAT_DISABLED", 403, "off", {}, /desligado/],
  ];
  for (const [code, status, message, extra, expected] of CASES) {
    it(`erro ${code} aparece em português no balão com falha`, async () => {
      const state = mockChatApi({ respond: (call) => (call.method === "POST" && call.path === "/chat/messages" ? chatError(status, code, `texto-do-servidor-${message}`, extra) : undefined) });
      await openChat();
      typeInto(field(), "teste");
      press(field(), "Enter");
      await until(() => $("[data-testid=chat-failed]") !== null, "falha");
      expect($("[data-testid=chat-failed]")?.textContent ?? "").toMatch(expected);
      expect($("[data-testid=chat-failed]")?.textContent).not.toContain("texto-do-servidor"); // texto do servidor não vaza: vale o em português
      // erros de permissão recarregam as configurações (o campo vira nota se o papel mudou)
      if (["CHAT_MUTED", "CHAT_READ_ONLY", "CHAT_DISABLED"].includes(code)) {
        await until(() => callsOf(state, "GET", /^\/chat\/settings$/).length >= 2, "configurações recarregadas");
      }
    });
  }

  it("sem rede (fetch rejeita) = 'Sem conexão'", async () => {
    mockChatApi({ respond: (call) => (call.method === "POST" && call.path === "/chat/messages" ? Promise.reject(new TypeError("Failed to fetch")) : undefined) });
    await openChat();
    typeInto(field(), "oi");
    press(field(), "Enter");
    await until(() => $("[data-testid=chat-failed]") !== null, "falha");
    expect($("[data-testid=chat-failed]")?.textContent).toContain("Sem conexão");
  });
});

describe("Composer: quem não escreve", () => {
  it("RESPONSAVEL vê 'Você acompanha este chat como responsável' no lugar do campo", async () => {
    loginAs("RESPONSAVEL", 5, "Mãe da Bia");
    mockChatApi({ settings: makeChatSettings({ canPost: false }), live: [makeMsg(1)] });
    await openChat();
    expect($("[data-testid=chat-readonly]")?.textContent).toContain("Você acompanha este chat como responsável");
    expect($("[data-testid=chat-field]")).toBeNull();
    expect($("[data-testid=chat-send]")).toBeNull();
    expect($("[data-testid=chat-picker-toggle]")).toBeNull();
    expect($("[role=log]")?.textContent).toContain("Mensagem 1"); // continua lendo
  });

  it("silenciado com prazo mostra até quando; sem prazo (muted:true, mutedUntil:null) explica; só aluno comum não vê a frase de responsável", async () => {
    loginAs("ALUNO", 5);
    mockChatApi({ settings: makeChatSettings({ canPost: false, muted: true, mutedUntil: "2030-01-02T15:30:00.000Z" }) });
    await openChat();
    expect($("[data-testid=chat-readonly]")?.textContent).toMatch(/Você está sem poder escrever até \d{2}\/\d{2} às \d{2}:\d{2}\./);
    expect($("[data-testid=chat-readonly]")?.textContent).not.toContain("responsável");
    cleanup();

    loginAs("ALUNO", 5);
    mockChatApi({ settings: makeChatSettings({ canPost: false, muted: true, mutedUntil: null }) });
    await openChat();
    expect($("[data-testid=chat-readonly]")?.textContent).toContain("até um moderador liberar");
    expect($("[data-testid=chat-readonly]")?.textContent).not.toContain("responsável");
    cleanup();

    // backend sem o campo `muted` (só mutedUntil) continua funcionando
    loginAs("ALUNO", 5);
    const withoutMuted = makeChatSettings({ canPost: false, mutedUntil: "2030-01-02T15:30:00.000Z" });
    delete withoutMuted["muted"];
    mockChatApi({ settings: withoutMuted });
    await openChat();
    expect($("[data-testid=chat-readonly]")?.textContent).toMatch(/sem poder escrever até/);
    cleanup();

    loginAs("ALUNO", 5);
    mockChatApi({ settings: makeChatSettings({ canPost: false }) });
    await openChat();
    expect($("[data-testid=chat-readonly]")?.textContent).toContain("Você não pode escrever neste chat no momento.");
  });
});
