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
  makeChatSettings,
  makeMsg,
  mockChatApi,
  openChat,
  settle,
  typeInto,
  until,
  type ChatCall,
} from "./chat-fixtures";

ResizeObserver_stub();
function ResizeObserver_stub() {
  // Radix (popper) usa ResizeObserver; jsdom não tem.
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const bubble = (index = 0) => $$("[data-testid=chat-bubble]")[index]!;
const bar = () => $("[data-testid=reaction-bar]");
const chips = () => $$("[data-testid=reaction-chips] .chat-chip");
const menu = () => $("[data-testid=message-menu]");
const menuItems = () => $$("[data-testid=message-menu] [role=menuitem]").map((node) => node.textContent?.trim());
const menuItem = (label: string | RegExp) => $$("[data-testid=message-menu] [role=menuitem]").find((node) => (typeof label === "string" ? node.textContent?.includes(label) : label.test(node.textContent ?? "")))!;

function key(element: Element, name: string) {
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  });
}

async function openBar(index = 0) {
  click(bubble(index));
  await until(() => bar() !== null, "barra de reações");
}

async function openMenu(index = 0) {
  if (!bar()) await openBar(index);
  key($("[aria-label='Mais ações da mensagem']")!, "Enter");
  await until(() => menu() !== null, "menu da mensagem");
}

describe("Reações", () => {
  it("tocar na mensagem mostra a barra com os 6 emojis; escolher cria o chip na hora (otimista) e tocar no chip desfaz", async () => {
    let release: () => void = () => {};
    const state = mockChatApi({
      live: [makeMsg(5)],
      respond: (call: ChatCall) =>
        call.method === "POST" && /reactions$/.test(call.path)
          ? new Promise<undefined>((resolve) => {
              release = () => resolve(undefined);
            })
          : undefined,
    });
    await openChat();
    expect(bar()).toBeNull();
    await openBar();
    expect($$("[data-testid=reaction-bar] .chat-react-btn[aria-label^='Reagir com']").map((node) => node.textContent)).toEqual(["👍", "❤️", "😂", "🔥", "👏", "😮"]);
    expect(bubble().getAttribute("aria-expanded")).toBe("true");

    click($("[data-testid=reaction-bar] [aria-label='Reagir com 🔥']"));
    // otimista: o chip já está lá com o POST ainda em voo
    await until(() => chips().length === 1, "chip otimista");
    expect(chips()[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(chips()[0]!.getAttribute("aria-label")).toBe("🔥 1 reação, incluindo a sua");
    expect(bar()).toBeNull(); // a barra fecha ao escolher
    expect(callsOf(state, "POST", /\/chat\/messages\/5\/reactions$/)[0]!.body).toEqual({ emoji: "🔥" });
    release();
    await settle(30);
    expect(chips()).toHaveLength(1);

    click(chips()[0]);
    await until(() => chips().length === 0, "chip removido");
    const del = callsOf(state, "DELETE", /\/reactions\//)[0]!;
    expect(del.path).toBe(`/chat/messages/5/reactions/${encodeURIComponent("🔥")}`);
  });

  it("falha do servidor desfaz a reação otimista e explica em português", async () => {
    mockChatApi({ live: [makeMsg(5)], respond: (call) => (call.method === "POST" && /reactions$/.test(call.path) ? chatError(403, "CHAT_MUTED", "mudo", { until: null }) : undefined) });
    await openChat();
    await openBar();
    click($("[aria-label='Reagir com 👍']"));
    await until(() => toastMock.error.mock.calls.length === 1, "toast de erro");
    expect(String(toastMock.error.mock.calls[0]![0])).toMatch(/sem poder escrever/);
    expect(chips()).toHaveLength(0);
  });

  it("chips das outras pessoas somam; no máximo 3 reações minhas por mensagem (a 4ª nem sai)", async () => {
    const state = mockChatApi({
      live: [
        makeMsg(5, {
          reactions: [
            { emoji: "👍", count: 2, mine: true },
            { emoji: "❤️", count: 1, mine: true },
            { emoji: "😂", count: 4, mine: true },
            { emoji: "🔥", count: 3, mine: false },
          ],
        }),
      ],
    });
    await openChat();
    expect(chips().map((node) => node.getAttribute("aria-label"))).toEqual([
      "👍 2 reações, incluindo a sua",
      "❤️ 1 reação, incluindo a sua",
      "😂 4 reações, incluindo a sua",
      "🔥 3 reações",
    ]);
    await openBar();
    expect($("[aria-label='Reagir com 🔥']")?.getAttribute("data-blocked")).toBe("1");
    expect($("[aria-label='Remover reação 👍']")?.getAttribute("aria-pressed")).toBe("true");
    click($("[aria-label='Reagir com 🔥']"));
    await settle(40);
    expect(callsOf(state, "POST", /reactions$/)).toHaveLength(0);
    expect(toastMock.info).toHaveBeenCalledTimes(1);
    expect(String(toastMock.info.mock.calls[0]![0])).toContain("até 3 reações");
  });

  it("quem só lê (responsável) vê as reações mas não reage: chips sem botão e a barra não tem emojis", async () => {
    mockChatApi({ settings: makeChatSettings({ canPost: false }), live: [makeMsg(5, { reactions: [{ emoji: "🔥", count: 2, mine: false }] })] });
    await openChat();
    expect(chips()).toHaveLength(1);
    expect(chips()[0]!.tagName).toBe("SPAN"); // não é botão
    await openBar();
    expect($$("[data-testid=reaction-bar] .chat-react-btn[aria-label^='Reagir com']")).toHaveLength(0);
    expect(bar()?.getAttribute("aria-label")).toBe("Ações da mensagem");
    expect($("[aria-label='Mais ações da mensagem']")).not.toBeNull(); // só o ⋯ (denunciar)
  });

  it("silenciado: não reage nem remove a própria reação (chip sem botão, sem emojis na barra); nenhuma chamada de reação sai", async () => {
    const state = mockChatApi({
      settings: makeChatSettings({ canPost: false, muted: true, mutedUntil: null }),
      live: [makeMsg(5, { reactions: [{ emoji: "🔥", count: 2, mine: true }] })],
    });
    await openChat();
    expect(chips()[0]!.tagName).toBe("SPAN");
    click(chips()[0]); // tocar no chip não faz nada
    await openBar();
    expect($$("[data-testid=reaction-bar] .chat-react-btn[aria-label^='Reagir com'], [data-testid=reaction-bar] .chat-react-btn[aria-label^='Remover reação']")).toHaveLength(0);
    await settle(40);
    expect(callsOf(state, "POST", /reactions/)).toHaveLength(0);
    expect(callsOf(state, "DELETE", /reactions/)).toHaveLength(0);
    expect(chips()).toHaveLength(1);
  });
});

describe("Menu da mensagem, apagar e denunciar", () => {
  it("minha mensagem: Reagir e Apagar (sem Denunciar); apagar pede confirmação e vira 'Mensagem removida'", async () => {
    const state = mockChatApi({ live: [makeMsg(7, { mine: true, author: author(1, "Eu"), body: "Vou apagar" })] });
    await openChat();
    await openMenu();
    expect(menuItems()).toEqual(["Reagir", "Apagar"]);
    click(menuItem("Apagar"));
    await until(() => $("[role=alertdialog]") !== null, "confirmação");
    expect($("[role=alertdialog]")?.textContent).toContain("Apagar esta mensagem?");
    expect(callsOf(state, "DELETE", /messages\/7$/)).toHaveLength(0); // ainda nada
    click($$("[role=alertdialog] button").find((node) => node.textContent === "Apagar"));
    await until(() => $("[data-testid=chat-removed]") !== null, "removida");
    expect(callsOf(state, "DELETE", /messages\/7$/)).toHaveLength(1);
    expect(callsOf(state, "DELETE", /messages\/7$/)[0]!.query.get("reason")).toBeNull();
    expect($("[role=log]")?.textContent).not.toContain("Vou apagar");
    expect($("[data-testid=chat-removed]")?.getAttribute("data-status")).toBe("DELETED");
    expect(toastMock.success).toHaveBeenCalledWith("Mensagem apagada.");
  });

  it("cancelar a confirmação não apaga", async () => {
    const state = mockChatApi({ live: [makeMsg(7, { mine: true, author: author(1, "Eu") })] });
    await openChat();
    await openMenu();
    click(menuItem("Apagar"));
    await until(() => $("[role=alertdialog]") !== null, "confirmação");
    click($$("[role=alertdialog] button").find((node) => node.textContent === "Cancelar"));
    await until(() => $("[role=alertdialog]") === null, "fechou");
    expect(callsOf(state, "DELETE", /messages\/7$/)).toHaveLength(0);
    expect($("[data-testid=chat-removed]")).toBeNull();
  });

  it("mensagem de outra pessoa: Reagir e Denunciar; denúncia exige motivo e envia motivo + observação", async () => {
    const state = mockChatApi({ live: [makeMsg(9, { body: "Propaganda aqui" })] });
    await openChat();
    await openMenu();
    expect(menuItems()).toEqual(["Reagir", "Denunciar"]);
    click(menuItem("Denunciar"));
    await until(() => $("[data-testid=chat-report-sheet]") !== null, "folha de denúncia");
    expect($("[data-testid=chat-report-sheet]")?.textContent).toContain("Denunciar mensagem");
    const submit = $<HTMLButtonElement>("[data-testid=chat-report-submit]")!;
    expect(submit.disabled).toBe(true);
    const reasons = $$("input[name=chat-report-reason]").map((node) => (node as HTMLInputElement).value);
    expect(reasons).toEqual(["OFENSIVO", "IMPROPRIO", "SPAM", "CONTATO", "OUTRO"]);
    expect($$("[data-testid=chat-report-sheet] label").map((node) => node.textContent)).toContain("Pediu telefone ou rede social");
    click($("input[name=chat-report-reason][value=SPAM]"));
    typeInto($<HTMLTextAreaElement>("#chat-report-note")!, "vendendo coisa");
    expect($<HTMLButtonElement>("[data-testid=chat-report-submit]")!.disabled).toBe(false);
    click($("[data-testid=chat-report-submit]"));
    await until(() => callsOf(state, "POST", /\/report$/).length === 1, "POST da denúncia");
    expect(callsOf(state, "POST", /\/messages\/9\/report$/)[0]!.body).toEqual({ reason: "SPAM", note: "vendendo coisa" });
    await until(() => $("[data-testid=chat-report-sheet]") === null, "folha fechou");
    expect(toastMock.success).toHaveBeenCalledWith("Denúncia enviada. Obrigado por ajudar a cuidar do grupo.");
    // a mensagem denunciada continua na tela (só a moderação decide)
    expect($("[role=log]")?.textContent).toContain("Propaganda aqui");
  });

  it("RESPONSAVEL (somente leitura) vê só 'Denunciar' no menu (nada de reagir/apagar) e a denúncia sai", async () => {
    const state = mockChatApi({ settings: makeChatSettings({ canPost: false }), live: [makeMsg(9, { body: "Mensagem estranha" })] });
    await openChat();
    expect($("[data-testid=chat-field]")).toBeNull(); // continua sem escrever
    await openMenu();
    expect(menuItems()).toEqual(["Denunciar"]);
    click(menuItem("Denunciar"));
    await until(() => $("[data-testid=chat-report-sheet]") !== null, "folha de denúncia");
    click($("input[name=chat-report-reason][value=CONTATO]"));
    click($("[data-testid=chat-report-submit]"));
    await until(() => callsOf(state, "POST", /\/messages\/9\/report$/).length === 1, "POST da denúncia");
    expect(callsOf(state, "POST", /\/report$/)[0]!.body).toEqual({ reason: "CONTATO" });
    await until(() => $("[data-testid=chat-report-sheet]") === null, "folha fechou");
  });

  it("RESPONSAVEL também abre o menu por pressão longa", async () => {
    mockChatApi({ settings: makeChatSettings({ canPost: false }), live: [makeMsg(9)] });
    await openChat();
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(down, "pointerType", { value: "touch" });
    act(() => {
      bubble().dispatchEvent(down);
    });
    await until(() => menu() !== null, "menu por pressão longa");
    expect(menuItems()).toEqual(["Denunciar"]);
  });

  it("silenciado: na mensagem dos outros só 'Denunciar'; na própria só 'Apagar' (sem Reagir)", async () => {
    const state = mockChatApi({
      settings: makeChatSettings({ canPost: false, muted: true, mutedUntil: null }),
      live: [makeMsg(9, { body: "de outra pessoa" }), makeMsg(10, { mine: true, author: author(1, "Eu"), body: "minha" })],
    });
    await openChat();
    await openMenu(0);
    expect(menuItems()).toEqual(["Denunciar"]);
    key(menu()!, "Escape");
    await until(() => menu() === null, "fechou");
    click($("[data-testid=chat-list]"));
    await openMenu(1);
    expect(menuItems()).toEqual(["Apagar"]);
    click(menuItem("Apagar"));
    await until(() => $("[role=alertdialog]") !== null, "confirmação");
    click($$("[role=alertdialog] button").find((node) => node.textContent === "Apagar"));
    await until(() => callsOf(state, "DELETE", /messages\/10$/).length === 1, "DELETE da própria");
    await until(() => $("[data-testid=chat-removed]") !== null, "removida");
  });

  it("denúncia sem observação não manda `note`; erro do servidor avisa e mantém a folha", async () => {
    const state = mockChatApi({
      live: [makeMsg(9)],
      respond: (call) => (call.method === "POST" && /report$/.test(call.path) ? chatError(404, "CHAT_NOT_FOUND", "x") : undefined),
    });
    await openChat();
    await openMenu();
    click(menuItem("Denunciar"));
    await until(() => $("[data-testid=chat-report-sheet]") !== null, "folha");
    click($("input[name=chat-report-reason][value=OFENSIVO]"));
    click($("[data-testid=chat-report-submit]"));
    await until(() => toastMock.error.mock.calls.length === 1, "toast de erro");
    expect(callsOf(state, "POST", /report$/)[0]!.body).toEqual({ reason: "OFENSIVO" });
    expect(String(toastMock.error.mock.calls[0]![0])).toContain("não está mais disponível");
    expect($("[data-testid=chat-report-sheet]")).not.toBeNull();
  });

  it("pressão longa (toque) e botão direito abrem o menu", async () => {
    mockChatApi({ live: [makeMsg(9)] });
    await openChat();
    const target = bubble();
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(down, "pointerType", { value: "touch" });
    act(() => {
      target.dispatchEvent(down);
    });
    await until(() => menu() !== null, "menu por pressão longa");
    expect(menuItems()).toContain("Denunciar");
    key(menu()!, "Escape");
    await until(() => menu() === null, "menu fechou");

    act(() => {
      bubble().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await until(() => menu() !== null, "menu pelo botão direito");
  });

  it("toque curto NÃO abre o menu (só a barra), e soltar antes de 450 ms cancela a pressão", async () => {
    mockChatApi({ live: [makeMsg(9)] });
    await openChat();
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(down, "pointerType", { value: "touch" });
    act(() => {
      bubble().dispatchEvent(down);
      bubble().dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    await settle(550);
    expect(menu()).toBeNull();
  });
});

describe("Moderação (dentro do app)", () => {
  const moderator = (over: Record<string, unknown> = {}) => makeChatSettings({ canModerate: true, ...over });

  it("moderador vê Ocultar e Silenciar (1 h, 24 h, 7 dias, até desfazer) em mensagem de aluno", async () => {
    const state = mockChatApi({ settings: moderator(), live: [makeMsg(3, { author: author(7, "Bia", "Aluno"), body: "Fora de ordem" })] });
    await openChat();
    await openMenu();
    expect(menuItems()).toEqual([
      "Reagir",
      "Denunciar",
      "Ocultar mensagem",
      "Silenciar autor: 1 hora",
      "Silenciar autor: 24 horas",
      "Silenciar autor: 7 dias",
      "Silenciar autor: Até desfazer",
    ]);

    click(menuItem("Ocultar mensagem"));
    await until(() => $("[role=alertdialog]") !== null, "confirmar ocultar");
    expect($("[role=alertdialog]")?.textContent).toContain("Ocultar esta mensagem?");
    click($$("[role=alertdialog] button").find((node) => node.textContent === "Ocultar"));
    await until(() => $("[data-testid=chat-removed]") !== null, "ocultada");
    expect(callsOf(state, "DELETE", /messages\/3$/)).toHaveLength(1);
    expect($("[data-testid=chat-removed]")?.getAttribute("data-status")).toBe("HIDDEN");
    expect($("[role=log]")?.textContent).not.toContain("Fora de ordem");
  });

  it("silenciar manda userId e minutos certos (60, 1440, 10080, null)", async () => {
    const state = mockChatApi({ settings: moderator(), live: [makeMsg(3, { author: author(7, "Bia", "Aluno") })] });
    await openChat();
    const cases: Array<[string, number | null]> = [
      ["1 hora", 60],
      ["24 horas", 1440],
      ["7 dias", 10080],
      ["Até desfazer", null],
    ];
    for (const [label, minutes] of cases) {
      await openMenu();
      click(menuItem(`Silenciar autor: ${label}`));
      await until(() => $("[role=alertdialog]") !== null, `confirmar ${label}`);
      expect($("[role=alertdialog]")?.textContent).toContain("Silenciar Bia?");
      click($$("[role=alertdialog] button").find((node) => node.textContent === "Silenciar"));
      await until(() => callsOf(state, "POST", /\/mutes$/).length === cases.findIndex(([name]) => name === label) + 1, `POST ${label}`);
      expect(callsOf(state, "POST", /\/mutes$/).at(-1)!.body).toEqual({ userId: 7, minutes });
      await until(() => $("[role=alertdialog]") === null, "confirmação fechou");
      await settle(20);
    }
    expect(toastMock.success).toHaveBeenCalledWith("Bia foi silenciado(a).");
  });

  it("hierarquia: professor NÃO oculta nem silencia Mestre/Professor/Instrutor; o MESTRE sim", async () => {
    const live = [
      makeMsg(1, { author: author(2, "Mestre Zé", "Mestre"), body: "do mestre" }),
      makeMsg(2, { author: author(3, "Prof Ana", "Professor"), body: "da professora" }),
      makeMsg(3, { author: author(4, "Inst Rui", "Instrutor"), body: "do instrutor" }),
      makeMsg(4, { author: author(5, "Moni", "Monitor"), body: "da monitora" }),
      makeMsg(5, { author: author(6, "Alu", "Aluno"), body: "do aluno" }),
    ];
    mockChatApi({ settings: moderator({ isMestre: false }), live });
    await openChat();
    const expectations: Array<[number, boolean]> = [
      [0, false],
      [1, false],
      [2, false],
      [3, true],
      [4, true],
    ];
    for (const [index, canHide] of expectations) {
      await openMenu(index);
      expect(menuItems().includes("Ocultar mensagem")).toBe(canHide);
      expect(menuItems().some((item) => item?.startsWith("Silenciar"))).toBe(canHide);
      expect(menuItems()).toContain("Denunciar");
      key(menu()!, "Escape");
      await until(() => menu() === null, "menu fechou");
      click($("[data-testid=chat-list]"));
    }
    cleanup();

    mockChatApi({ settings: moderator({ isMestre: true }), live });
    await openChat();
    for (let index = 0; index < 5; index += 1) {
      await openMenu(index);
      expect(menuItems()).toContain("Ocultar mensagem");
      key(menu()!, "Escape");
      await until(() => menu() === null, "menu fechou");
      click($("[data-testid=chat-list]"));
    }
  });

  it("mensagem oculta: moderador vê 'Restaurar' (POST restore) e o texto volta; quem não modera não vê", async () => {
    const state = mockChatApi({ settings: moderator(), live: [makeMsg(4, { status: "HIDDEN", body: null, sticker: null })] });
    await openChat();
    expect($("[data-testid=chat-removed]")?.textContent).toContain("Mensagem removida");
    click($$("[data-testid=chat-removed] button").find((node) => node.textContent?.includes("Restaurar")));
    await until(() => callsOf(state, "POST", /\/messages\/4\/restore$/).length === 1, "POST restore");
    await until(() => ($("[role=log]")?.textContent ?? "").includes("Restaurada"), "texto voltou");
    expect($("[data-testid=chat-removed]")).toBeNull();
    expect(toastMock.success).toHaveBeenCalledWith("Mensagem restaurada.");
    cleanup();

    mockChatApi({ settings: makeChatSettings({ canModerate: false }), live: [makeMsg(4, { status: "HIDDEN", body: null })] });
    await openChat();
    expect($("[data-testid=chat-removed]")).not.toBeNull();
    expect($$("[data-testid=chat-removed] button")).toHaveLength(0);
  });

  it("apagada pelo autor (DELETED) não oferece Restaurar nem para o moderador", async () => {
    mockChatApi({ settings: moderator(), live: [makeMsg(4, { status: "DELETED", body: null })] });
    await openChat();
    expect($("[data-testid=chat-removed]")?.getAttribute("data-status")).toBe("DELETED");
    expect($$("[data-testid=chat-removed] button")).toHaveLength(0);
  });

  it("erro de hierarquia do servidor (403) aparece em português", async () => {
    mockChatApi({
      settings: moderator(),
      live: [makeMsg(3, { author: author(7, "Bia", "Aluno") })],
      respond: (call) => (call.method === "DELETE" ? chatError(403, "CHAT_MODERATION_NOT_ALLOWED", "x") : undefined),
    });
    await openChat();
    await openMenu();
    click(menuItem("Ocultar mensagem"));
    await until(() => $("[role=alertdialog]") !== null, "confirmar");
    click($$("[role=alertdialog] button").find((node) => node.textContent === "Ocultar"));
    await until(() => toastMock.error.mock.calls.length === 1, "toast");
    expect(String(toastMock.error.mock.calls[0]![0])).toContain("permissão para moderar");
    expect($("[data-testid=chat-removed]")).toBeNull();
  });
});
