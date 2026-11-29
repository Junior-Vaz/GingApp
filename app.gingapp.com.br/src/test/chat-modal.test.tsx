import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import { $, $$, act, at, author, cleanup, click, loginAs, makeChatSettings, makeMsg, mockChatApi, mount, openChat, setOnline, settle, until } from "./chat-fixtures";
import { ChatFab } from "@/components/gingapp/chat/chat-fab";

afterEach(() => {
  cleanup();
  localStorage.clear();
  setOnline(true);
  vi.clearAllMocks();
});

const fab = () => $("[data-testid=chat-fab]");
const text = (selector: string) => $(selector)?.textContent ?? "";

describe("ChatFab: botão flutuante", () => {
  it("só aparece com o chat ligado e leitura permitida; carregando, erro ou desligado = nada", async () => {
    mockChatApi({ settings: makeChatSettings({ enabled: false, canRead: false, canPost: false }) });
    await mount(<ChatFab />);
    await settle(80);
    expect(fab()).toBeNull();
    cleanup();

    mockChatApi({ settings: makeChatSettings({ enabled: true, canRead: false }) });
    await mount(<ChatFab />);
    await settle(80);
    expect(fab()).toBeNull();
    cleanup();

    mockChatApi({ respond: (call) => (call.path === "/chat/settings" ? new Response("{}", { status: 500 }) : undefined) });
    await mount(<ChatFab />);
    await settle(80);
    expect(fab()).toBeNull();
    cleanup();

    mockChatApi();
    await mount(<ChatFab />);
    await until(() => fab() !== null, "botão");
    expect(fab()?.getAttribute("aria-label")).toBe("Abrir o chat do grupo");
    expect($("[data-testid=chat-fab-badge]")).toBeNull();
    expect($("[data-testid=chat-modal]")).toBeNull();
  });

  it("badge de não lidas com 99+ e pulso quando o número SOBE com o modal fechado", async () => {
    const state = mockChatApi({ settings: makeChatSettings({ poll: { openMs: 4000, idleMs: 8000, badgeMs: 40 } }), unread: { count: 3, more: false, lastId: 5 } });
    await mount(<ChatFab />);
    await until(() => $("[data-testid=chat-fab-badge]") !== null, "badge");
    expect(text("[data-testid=chat-fab-badge]")).toContain("3");
    expect(fab()?.getAttribute("aria-describedby")).toBe($("[data-testid=chat-fab-badge]")?.id);
    expect($("[data-testid=chat-fab-pulse]")).toBeNull(); // a primeira leitura não pulsa

    state.unread = { count: 7, more: false, lastId: 9 };
    await until(() => text("[data-testid=chat-fab-badge]").includes("7"), "badge 7");
    expect($("[data-testid=chat-fab-pulse]")).not.toBeNull();

    state.unread = { count: 99, more: true, lastId: 120 };
    await until(() => text("[data-testid=chat-fab-badge]").includes("99+"), "badge 99+");
    expect($("[data-testid=chat-fab-badge] .sr-only")?.textContent).toBe("99 mensagens não lidas");
  });

  it("abre o modal ao tocar; o botão fica oculto enquanto aberto e o foco volta a ele ao fechar com Esc", async () => {
    mockChatApi({ live: [makeMsg(1)] });
    await openChat();
    expect(fab()?.getAttribute("data-open")).toBe("true");
    const dialog = $("[role=dialog]")!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect($("[role=dialog] h2")?.textContent).toBe("Chat do grupo");
    expect(dialog.getAttribute("aria-labelledby")).toBe($("[role=dialog] h2")?.id);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await until(() => $("[data-testid=chat-modal]") === null, "modal fechado");
    await settle(30); // o Radix devolve o foco num setTimeout(0) depois de desmontar
    expect(fab()?.getAttribute("data-open")).toBeNull();
    expect(document.activeElement).toBe(fab());
  });

  it("botão fechar também fecha e devolve o foco ao botão flutuante", async () => {
    mockChatApi();
    await openChat();
    click($("[data-testid=chat-close]"));
    await until(() => $("[data-testid=chat-modal]") === null, "modal fechado");
    await settle(30);
    expect(document.activeElement).toBe(fab());
  });

  it("some sozinho se o chat for desligado com o modal aberto", async () => {
    const state = mockChatApi({ live: [makeMsg(1)] });
    const { queryClient } = await openChat();
    state.settings = makeChatSettings({ enabled: false, canRead: false, canPost: false });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["chat", "settings"] });
    });
    await until(() => $("[data-testid=chat-modal]") === null && fab() === null, "tudo some");
  });
});

describe("ChatModal: lista de mensagens", () => {
  it("agrupa por autor e dia, mostra selo de cargo, figurinha, só-emoji grande e removidas", async () => {
    mockChatApi({
      live: [
        makeMsg(1, { createdAt: at(20, 0, 1), body: "Mensagem de ontem" }),
        makeMsg(2, { author: author(7, "Dani", "Mestre"), body: "Treino amanhã às 19h", createdAt: at(21, 0) }),
        makeMsg(3, { author: author(7, "Dani", "Mestre"), body: "Tragam o uniforme", createdAt: at(21, 1) }),
        makeMsg(4, { author: author(8, "Bia", "Aluno"), type: "STICKER", body: null, sticker: { ref: "builtin:berimbau", kind: "builtin", key: "berimbau" }, createdAt: at(21, 2) }),
        makeMsg(5, { author: author(8, "Bia", "Aluno"), body: "🔥🔥", createdAt: at(21, 3) }),
        makeMsg(6, { author: author(9, "Caio"), status: "HIDDEN", body: null, createdAt: at(21, 4) }),
        makeMsg(7, { author: author(1, "Eu"), mine: true, body: "Oss!", createdAt: at(21, 5) }),
      ],
    });
    await openChat();
    expect($$("[data-testid=chat-day]").map((node) => node.textContent)).toEqual(["Ontem", "Hoje"]);
    // Ontem (Dani, sem selo); hoje: UM cabeçalho (nome + selo) para as 2 mensagens do bloco da Dani e outro para a Bia
    expect($$(".chat-author").map((node) => node.textContent)).toEqual(["Dani", "Dani", "Bia"]);
    expect($$(".chat-role").map((node) => node.textContent)).toEqual(["Mestre"]); // Aluno não ganha selo
    expect($$("[data-testid=chat-bubble]")).toHaveLength(4); // ontem + 2 da Dani + a minha
    expect($("[data-testid=chat-sticker] [aria-label=Berimbau]")).not.toBeNull();
    expect(text("[data-testid=chat-bigemoji] .chat-bigemoji")).toBe("🔥🔥");
    expect($("[data-testid=chat-removed]")?.textContent).toContain("Mensagem removida");
    // a minha não mostra nome
    expect($$(".chat-row[data-mine=true] .chat-author")).toHaveLength(0);
    expect($("[role=log]")?.getAttribute("aria-live")).toBe("polite");
  });

  it("figurinha do grupo apagada (url nula) e figurinha sem dados viram 'Figurinha indisponível', não balão vazio", async () => {
    mockChatApi({
      live: [
        makeMsg(1, { type: "STICKER", body: null, sticker: { ref: "custom:9", kind: "custom", url: null, label: null } }),
        makeMsg(2, { type: "STICKER", body: null, sticker: null }),
        makeMsg(3, { type: "STICKER", body: null, sticker: { ref: "custom:12", kind: "custom", url: "/api/uploads/ok.webp", label: "Axé" } }),
      ],
    });
    await openChat();
    expect($$("[data-testid=chat-sticker-gone]")).toHaveLength(2);
    expect($("[data-testid=chat-sticker-gone]")?.textContent).toContain("Figurinha indisponível");
    expect($$("[data-testid=chat-sticker] img")).toHaveLength(1); // a válida continua sendo imagem
  });

  it("links aparecem como texto puro (nunca clicáveis) e HTML é escapado", async () => {
    mockChatApi({ live: [makeMsg(1, { body: "veja https://exemplo.com/x e <img src=x onerror=alert(1)> <b>negrito</b>" })] });
    await openChat();
    expect($("[role=log] a")).toBeNull();
    expect($("[role=log] img")).toBeNull();
    expect($("[role=log] b")).toBeNull();
    expect(text("[role=log] .chat-text")).toBe("veja https://exemplo.com/x e <img src=x onerror=alert(1)> <b>negrito</b>");
  });

  it("estado vazio ilustrado e esqueleto durante a carga", async () => {
    let release: (() => void) | undefined;
    mockChatApi({
      respond: (call) =>
        call.path === "/chat/messages"
          ? new Promise((resolve) => {
              release = () => resolve(new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200, headers: { ETag: 'W/"0-0"' } }));
            })
          : undefined,
    });
    await mount(<ChatFab />);
    await until(() => fab() !== null, "botão");
    click(fab());
    await until(() => $("[data-testid=chat-skeleton]") !== null, "esqueleto");
    expect($("[data-testid=chat-empty]")).toBeNull();
    release?.();
    await until(() => $("[data-testid=chat-empty]") !== null, "vazio");
    expect(text("[data-testid=chat-empty]")).toContain("Seja o primeiro a mandar um axé!");
    expect($("[data-testid=chat-skeleton]")).toBeNull();
  });

  it("falha na carga inicial mostra erro com 'Tentar de novo' que recarrega", async () => {
    let fail = true;
    mockChatApi({
      live: [makeMsg(1, { body: "Voltou" })],
      respond: (call) => (fail && call.path === "/chat/messages" ? new Response("{}", { status: 500 }) : undefined),
    });
    await mount(<ChatFab />);
    await until(() => fab() !== null, "botão");
    click(fab());
    await until(() => $("[data-testid=chat-load-error]") !== null, "erro de carga");
    fail = false;
    click($("[data-testid=chat-load-error] button"));
    await until(() => text("[role=log]").includes("Voltou"), "mensagem após recarregar");
    expect($("[data-testid=chat-load-error]")).toBeNull();
  });

  it("faixa 'Sem conexão. Tentando de novo…' quando o aparelho fica offline e some ao voltar", async () => {
    mockChatApi({ live: [makeMsg(1)] });
    await openChat();
    expect($("[data-testid=chat-offline]")).toBeNull();
    act(() => setOnline(false));
    await until(() => $("[data-testid=chat-offline]") !== null, "faixa offline");
    expect(text("[data-testid=chat-offline]")).toContain("Sem conexão. Tentando de novo…");
    expect(text("[role=log]")).toContain("Mensagem 1"); // o que já estava continua na tela
    act(() => setOnline(true));
    await until(() => $("[data-testid=chat-offline]") === null, "faixa some");
  });

  it("link de moderação para o painel só para quem modera", async () => {
    mockChatApi({ settings: makeChatSettings({ canModerate: false }) });
    await openChat();
    expect($("[data-testid=chat-moderation-link]")).toBeNull();
    cleanup();

    mockChatApi({ settings: makeChatSettings({ canModerate: true }) });
    await openChat();
    const link = $<HTMLAnchorElement>("[data-testid=chat-moderation-link]")!;
    expect(link.href).toMatch(/\/chat-moderacao$/);
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noopener");
  });

  it("nunca guarda mensagens em localStorage/sessionStorage", async () => {
    mockChatApi({ live: [makeMsg(1, { body: "texto-secreto-do-chat" })] });
    loginAs("ALUNO");
    await openChat();
    expect(text("[role=log]")).toContain("texto-secreto-do-chat");
    const dump = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(dump).not.toContain("texto-secreto-do-chat");
  });
});
