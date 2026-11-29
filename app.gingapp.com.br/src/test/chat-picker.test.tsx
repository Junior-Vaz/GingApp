import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import { BUILTIN_STICKERS } from "@/lib/chat/stickers-catalog";
import { RECENT_EMOJIS_KEY } from "@/lib/chat/rules";
import { $, $$, act, callsOf, cleanup, click, makeMsg, mockChatApi, openChat, settle, typeInto, until } from "./chat-fixtures";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const toggle = () => $("[data-testid=chat-picker-toggle]");
const field = () => $<HTMLTextAreaElement>("[data-testid=chat-field]")!;
const tab = (name: string) => $$("[role=tab]").find((node) => node.textContent === name)!;
const emojiButton = (label: string) => $$<HTMLButtonElement>("[data-testid=emoji-grid] .chat-emoji").find((node) => node.getAttribute("aria-label") === label);

async function openPicker() {
  click(toggle());
  await until(() => $("[data-testid=chat-picker]") !== null, "picker");
  await until(() => $("[data-testid=emoji-grid]") !== null, "emojis carregados (chunk lazy)");
}

function key(element: Element, name: string) {
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  });
}

describe("Picker: Emojis | Figurinhas", () => {
  it("abre com a aba Emojis (carregada sob demanda), fecha pelo mesmo botão e tem rótulos acessíveis", async () => {
    mockChatApi();
    await openChat();
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect($("[data-testid=chat-picker]")).toBeNull();
    await openPicker();
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect($("[role=tablist]")?.getAttribute("aria-label")).toBe("Emojis e figurinhas");
    expect(tab("Emojis").getAttribute("aria-selected")).toBe("true");
    expect(tab("Figurinhas").getAttribute("aria-selected")).toBe("false");
    expect($("[role=tabpanel]")?.getAttribute("aria-labelledby")).toBe(tab("Emojis").id);
    expect($("input[aria-label='Buscar emoji']")).not.toBeNull();
    // várias categorias com títulos e um botão por emoji, com nome em português
    expect($$("[data-testid=emoji-grid] h3").length).toBeGreaterThanOrEqual(5);
    expect($$("[data-testid=emoji-grid] .chat-emoji").length).toBeGreaterThanOrEqual(250);
    expect($$("[data-testid=emoji-grid] .chat-emoji").every((node) => (node.getAttribute("aria-label") ?? "").length > 0)).toBe(true);
    click(toggle());
    await until(() => $("[data-testid=chat-picker]") === null, "picker fechado");
  });

  it("busca em português, sem acento nem caixa, e mensagem quando nada é achado", async () => {
    mockChatApi();
    await openChat();
    await openPicker();
    const search = $<HTMLInputElement>("input[aria-label='Buscar emoji']")!;
    typeInto(search, "FOGO");
    await until(() => $("[aria-label='Resultados da busca']") !== null, "resultados");
    expect($$("[aria-label='Resultados da busca'] .chat-emoji").some((node) => node.textContent === "🔥")).toBe(true);
    typeInto(search, "coracao");
    await until(() => $$("[aria-label='Resultados da busca'] .chat-emoji").some((node) => node.textContent === "❤️"), "coração sem acento");
    typeInto(search, "xyzqwk");
    await until(() => ($("[data-testid=emoji-grid]")?.textContent ?? "").includes("Nenhum emoji encontrado."), "sem resultado");
    typeInto(search, "");
    await until(() => $$("[data-testid=emoji-grid] h3").length >= 5, "volta às categorias");
  });

  it("clicar num emoji insere no texto na posição do cursor e vira 'Recentes' (localStorage, sem mensagens)", async () => {
    mockChatApi();
    await openChat();
    typeInto(field(), "Oi !");
    field().setSelectionRange(3, 3); // depois de "Oi "
    await openPicker();
    expect($("[data-testid=emoji-recents]")).toBeNull();
    const fire = emojiButton("fogo") ?? $$<HTMLButtonElement>("[data-testid=emoji-grid] .chat-emoji").find((node) => node.textContent === "🔥")!;
    click(fire);
    expect(field().value).toBe("Oi 🔥!");
    expect(JSON.parse(localStorage.getItem(RECENT_EMOJIS_KEY) ?? "[]")).toEqual(["🔥"]);
    await until(() => $("[data-testid=emoji-recents]") !== null, "recentes");
    expect($("[data-testid=emoji-recents] .chat-emoji")?.textContent).toBe("🔥");
    expect(JSON.stringify({ ...localStorage })).not.toContain("Oi");
    // o picker continua aberto para escolher mais
    expect($("[data-testid=chat-picker]")).not.toBeNull();
  });

  it("recentes já guardados aparecem no topo ao abrir; localStorage quebrado não derruba o picker", async () => {
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(["😂", "👏"]));
    mockChatApi();
    await openChat();
    await openPicker();
    expect($$("[data-testid=emoji-recents] .chat-emoji").map((node) => node.textContent)).toEqual(["😂", "👏"]);
    cleanup();

    localStorage.setItem(RECENT_EMOJIS_KEY, "{quebrado");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("cota cheia");
    });
    mockChatApi();
    await openChat();
    await openPicker();
    expect($("[data-testid=emoji-recents]")).toBeNull();
    const target = $$<HTMLButtonElement>("[data-testid=emoji-grid] .chat-emoji").find((node) => node.textContent === "🔥")!;
    click(target);
    expect(field().value).toBe("🔥"); // inseriu mesmo sem conseguir guardar
    vi.restoreAllMocks();
  });

  it("emoji não passa do limite de 500 caracteres", async () => {
    mockChatApi();
    await openChat();
    typeInto(field(), "a".repeat(499));
    await openPicker();
    click($$<HTMLButtonElement>("[data-testid=emoji-grid] .chat-emoji").find((node) => node.textContent === "🔥")!); // 2 unidades: 501 > 500
    expect(field().value).toHaveLength(499);
  });

  it("navega por setas na grade e entre as abas (teclado completo)", async () => {
    mockChatApi();
    await openChat();
    await openPicker();
    const items = $$<HTMLButtonElement>("[data-testid=emoji-grid] .chat-emoji");
    items[0]!.focus();
    key(items[0]!, "ArrowRight");
    expect(document.activeElement).toBe(items[1]);
    key(items[1]!, "ArrowLeft");
    expect(document.activeElement).toBe(items[0]);
    key(items[0]!, "End");
    expect(document.activeElement).toBe(items.at(-1));
    key(items.at(-1)!, "Home");
    expect(document.activeElement).toBe(items[0]);

    tab("Emojis").focus();
    key(tab("Emojis"), "ArrowRight");
    await until(() => tab("Figurinhas").getAttribute("aria-selected") === "true", "aba figurinhas");
    expect(tab("Emojis").tabIndex).toBe(-1);
    expect(tab("Figurinhas").tabIndex).toBe(0);
  });

  it("aba Figurinhas: seções Capoeira e Carinhas e festa com todas as 28 embutidas, rotuladas; sem 'Do grupo' se não há próprias", async () => {
    mockChatApi();
    await openChat();
    await openPicker();
    click(tab("Figurinhas"));
    await until(() => $("[data-testid=sticker-grid]") !== null, "figurinhas");
    expect($$("[data-testid=sticker-grid] h3").map((node) => node.textContent)).toEqual(["Capoeira", "Carinhas e festa"]);
    const buttons = $$<HTMLButtonElement>("[data-testid=sticker-grid] .chat-sticker-btn");
    expect(buttons).toHaveLength(BUILTIN_STICKERS.length);
    expect(BUILTIN_STICKERS).toHaveLength(28);
    expect(buttons.map((node) => node.getAttribute("aria-label"))).toEqual(BUILTIN_STICKERS.map((sticker) => sticker.label));
  });

  it("tocar numa figurinha embutida ENVIA direto (builtin:<chave>) e fecha o picker", async () => {
    const state = mockChatApi();
    await openChat();
    await openPicker();
    click(tab("Figurinhas"));
    await until(() => $("[data-testid=sticker-grid]") !== null, "figurinhas");
    click($("[data-testid=sticker-grid] button[aria-label='Berimbau']"));
    await until(() => callsOf(state, "POST", /^\/chat\/messages$/).length === 1, "POST da figurinha");
    const body = callsOf(state, "POST", /^\/chat\/messages$/)[0]!.body as { type: string; sticker: string; clientMsgId: string };
    expect(body).toMatchObject({ type: "STICKER", sticker: "builtin:berimbau" });
    expect(body.clientMsgId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty("body");
    await until(() => $("[data-testid=chat-picker]") === null, "picker fechou");
    await until(() => $("[data-testid=chat-sticker] [aria-label=Berimbau]") !== null, "figurinha na conversa");
  });

  it("figurinhas do grupo (upload do mestre) aparecem em 'Do grupo' e enviam custom:<id>", async () => {
    const state = mockChatApi({ stickers: [{ id: 12, label: "Axé do mestre", url: "/api/uploads/axe.webp" }], live: [makeMsg(1)] });
    await openChat();
    await openPicker();
    click(tab("Figurinhas"));
    await until(() => $$("[data-testid=sticker-grid] h3").length === 3, "seção Do grupo");
    expect($$("[data-testid=sticker-grid] h3").map((node) => node.textContent)).toEqual(["Capoeira", "Carinhas e festa", "Do grupo"]);
    const custom = $("[data-testid=sticker-grid] button[aria-label='Axé do mestre']")!;
    expect(custom.querySelector("img")?.getAttribute("src")).toMatch(/\/api\/uploads\/axe\.webp$/);
    click(custom);
    await until(() => callsOf(state, "POST", /^\/chat\/messages$/).length === 1, "POST");
    expect(callsOf(state, "POST", /^\/chat\/messages$/)[0]!.body).toMatchObject({ type: "STICKER", sticker: "custom:12" });
    await settle(50);
  });
});
