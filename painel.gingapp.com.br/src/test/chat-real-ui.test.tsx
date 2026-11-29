import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChatModeracaoPage } from "@/modules/chat";
import { freshState, installChatFetch, sent, type ChatState } from "./chat-fixtures";
import { clearSession, loginAs } from "./login-as";
import { REAL_CHAT } from "./real-contract-chat";

/**
 * Os componentes do painel alimentados com o JSON REAL do backend (`real-contract-chat.ts`), via o servidor falso de
 * `chat-fixtures.ts` (só ele pagina/filtra; os corpos são os capturados, sem edição, exceto onde o teste diz "derivado").
 */

// Margem para máquina carregada (transformação dos módulos na 1ª vez): o padrão do testing-library é 1 s.
configure({ asyncUtilTimeout: 4000 });

vi.mock("sonner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("sonner")>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

type Json = Record<string, unknown>;
const bodyOf = (name: string): unknown => (REAL_CHAT[name] as Json)["body"];
const itemsOf = (name: string): Json[] => (bodyOf(name) as { items: Json[] }).items;

let state: ChatState;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChatModeracaoPage />
    </QueryClientProvider>,
  );
}

const openTab = (name: string) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
const messageCard = async (text: string) =>
  within((await screen.findByText(text)).closest("[data-testid='message-item']") as HTMLElement);

beforeEach(() => {
  loginAs("MESTRE");
  state = freshState();
  state.settings = bodyOf("settings-mestre") as Json;
  installChatFetch(state);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
});

describe("Denúncias com o JSON real", () => {
  beforeEach(() => {
    state.reports = itemsOf("moderation-reports");
  });

  it("mostra as 8 denúncias reais: autor, motivo em português, nota, contagem e estado da mensagem", async () => {
    renderPage();
    const first = within(
      (await screen.findByText(/SEGREDOCHAT conteudo a ser denunciado rdx/)).closest(
        "[data-testid='report-item']",
      ) as HTMLElement,
    );
    expect(screen.getAllByTestId("report-item")).toHaveLength(8);
    expect(first.getByText("Beto")).toBeInTheDocument();
    expect(first.getByText(/Aluno/)).toBeInTheDocument();
    expect(first.getByText("Pediu telefone/rede social")).toBeInTheDocument();
    expect(first.getByText(/pediu telefone SEGREDOCHAT/)).toBeInTheDocument();
    expect(first.getByText(/3 denúncias abertas/)).toBeInTheDocument();
    // messageStatus HIDDEN real (ocultada pelas 3 denúncias) -> "Confirmar ocultação".
    expect(first.getByText("Oculta")).toBeInTheDocument();
    expect(first.getByRole("button", { name: /Confirmar a ocultação/ })).toBeInTheDocument();
    expect(await screen.findByLabelText("8 denúncias abertas")).toBeInTheDocument();
    for (const label of ["Spam", "Impróprio", "Ofensivo", "Outro"])
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    // Nunca aparece nada além do contrato (sem e-mail, sobrenome, denunciante).
    expect(document.body.textContent).not.toMatch(/reporter|denunciante|@/i);
    expect(document.body.textContent).not.toContain("undefined");
    expect(document.body.textContent).not.toContain("NaN");
  });

  it("Dispensar e Ocultar usam o messageId real na URL do resolve", async () => {
    renderPage();
    await screen.findAllByTestId("report-item");
    const target = String((itemsOf("moderation-reports")[1] as Json)["messageId"]);
    fireEvent.click(screen.getAllByRole("button", { name: /Dispensar as denúncias/ })[1]!);
    await waitFor(() =>
      expect(sent(state, "POST", `/chat/moderation/reports/${target}/resolve`)).toHaveLength(1),
    );
    expect(sent(state, "POST", `/chat/moderation/reports/${target}/resolve`)[0]!.body).toEqual({
      action: "DISMISS",
    });
    expect(toast.success).toHaveBeenCalled();
  });
});

const muteUntil = (): number => Date.parse(String((bodyOf("mutes") as Json[])[0]!["until"]));
const muteUserId = (): unknown => (bodyOf("mutes") as Json[])[0]!["userId"];

describe("Silenciados com o JSON real", () => {
  it("mostra nome, motivo, quem silenciou e até quando (e some quando vence)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(muteUntil() - 10 * 60_000) });
    state.mutes = bodyOf("mutes") as Json[];
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Silenciados" }), { button: 0 });
    const item = within(await screen.findByTestId("mute-item"));
    expect(item.getByText("Aninha")).toBeInTheDocument();
    expect(item.getByText(/por Prof1/)).toBeInTheDocument();
    expect(item.getByText(/Motivo: motivo SEGREDOCHAT/)).toBeInTheDocument();
    expect(item.getByText(/^Até \d{2}\/\d{2}\/2026 às \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("undefined");
    fireEvent.click(item.getByRole("button", { name: "Remover o silêncio de Aninha" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remover silêncio",
      }),
    );
    await waitFor(() =>
      expect(sent(state, "DELETE", `/chat/mutes/${String(muteUserId())}`)).toHaveLength(1),
    );
  });

  it("silêncio já vencido segundo o `until` real não aparece", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(muteUntil() + 60 * 60_000) });
    state.mutes = bodyOf("mutes") as Json[];
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Silenciados" }), { button: 0 });
    expect(await screen.findByText("Ninguém está silenciado no chat.")).toBeInTheDocument();
  });
});

describe("Mensagens recentes com o JSON real: canHide/canRestore/hiddenBy comandam os botões", () => {
  it("as 8 mensagens reais (canHide=true, canRestore=false) mostram Ocultar e nenhum Restaurar", async () => {
    state.messages = itemsOf("moderation-messages");
    renderPage();
    openTab("Mensagens recentes");
    await screen.findByText("historico 214");
    expect(screen.getAllByTestId("message-item")).toHaveLength(8);
    expect(screen.getAllByRole("button", { name: /Ocultar mensagem de Caio/ })).toHaveLength(8);
    expect(screen.queryByRole("button", { name: /Restaurar mensagem/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Silenciar Caio no chat" })).toHaveLength(8);
    expect(document.body.textContent).not.toContain("undefined");
  });

  it("derivado do real: canHide=false esconde Ocultar mesmo para um aluno comum", async () => {
    const [first, second] = itemsOf("moderation-messages") as [Json, Json];
    state.messages = [{ ...first, canHide: false }, second];
    renderPage();
    openTab("Mensagens recentes");
    const blocked = await messageCard("historico 214");
    expect(blocked.queryByRole("button", { name: /Ocultar mensagem/ })).toBeNull();
    const allowed = await messageCard("historico 213");
    expect(allowed.getByRole("button", { name: /Ocultar mensagem de Caio/ })).toBeInTheDocument();
  });

  it("derivado do real: oculta (message-hidden real) com canRestore/hiddenBy decide Restaurar e o selo", async () => {
    const hidden = bodyOf("message-hidden") as Json;
    expect(hidden["status"]).toBe("HIDDEN");
    state.messages = [
      { ...hidden, id: 9001, hiddenBy: "REPORTS", canHide: false, canRestore: true },
      { ...hidden, id: 9002, hiddenBy: "MODERATOR", canHide: false, canRestore: false },
      { ...(bodyOf("message-deleted") as Json), hiddenBy: null, canHide: false, canRestore: false },
    ];
    renderPage();
    openTab("Mensagens recentes");
    await screen.findByText("Oculta pelas denúncias");
    expect(screen.getByText("Oculta por moderador")).toBeInTheDocument();
    expect(screen.getByText("Apagada pelo autor")).toBeInTheDocument();
    expect(screen.getAllByText("Mensagem oculta pela moderação.")).toHaveLength(2);
    expect(screen.getByText("Mensagem apagada pelo autor.")).toBeInTheDocument();
    const restore = screen.getAllByRole("button", { name: /Restaurar mensagem de Aninha/ });
    expect(restore).toHaveLength(1);
    fireEvent.click(restore[0]!);
    await waitFor(() => expect(sent(state, "POST", "/chat/messages/9001/restore")).toHaveLength(1));
  });

  it("ocultar usa o id real da mensagem", async () => {
    state.messages = itemsOf("moderation-messages");
    renderPage();
    openTab("Mensagens recentes");
    const card = await messageCard("historico 212");
    fireEvent.click(card.getByRole("button", { name: /Ocultar mensagem de Caio/ }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Ocultar mensagem",
      }),
    );
    await waitFor(() =>
      expect(
        sent(
          state,
          "DELETE",
          `/chat/messages/${String((itemsOf("moderation-messages")[2] as Json)["id"])}`,
        ),
      ).toHaveLength(1),
    );
  });

  it("figurinha do grupo real (post-sticker-custom) mostra a imagem; apagada do grupo (url/label nulos) mostra aviso", async () => {
    const real = bodyOf("post-sticker-custom") as Json;
    state.messages = [
      { ...real, mine: false, hiddenBy: null, canHide: true, canRestore: false },
      {
        ...real,
        id: 9100,
        mine: false,
        sticker: { ref: "custom:777", kind: "custom", url: null, label: null },
        hiddenBy: null,
        canHide: true,
        canRestore: false,
      },
      {
        ...(bodyOf("post-sticker-builtin") as Json),
        id: 9101,
        mine: false,
        hiddenBy: null,
        canHide: true,
        canRestore: false,
      },
    ];
    renderPage();
    openTab("Mensagens recentes");
    expect(await screen.findByAltText("Figurinha: Axé do grupo")).toBeInTheDocument();
    expect(screen.getByText("Figurinha do grupo removida")).toBeInTheDocument();
    expect(screen.getByText(/^Figurinha: [a-z-]+$/)).toBeInTheDocument();
    expect(screen.queryByText("Mensagem sem texto.")).toBeNull();
  });
});

describe("Evidência da mensagem apagada pelo autor com o JSON real", () => {
  it("Mensagens recentes: selo, texto e figurinha em destaque tracejado com a nota de retenção", async () => {
    state.messages = itemsOf("moderation-messages-deleted-by-author");
    renderPage();
    openTab("Mensagens recentes");
    const textCard = await messageCard("evidenciasecreta rgp");
    expect(textCard.getByText("Apagada pelo autor")).toBeInTheDocument();
    const box = textCard.getByTestId("evidence");
    expect(box.className).toContain("border-dashed");
    expect(box).toHaveTextContent("Visível só para a moderação; some em 90 dias.");
    expect(box).toHaveTextContent("Conteúdo apagado pelo autor");
    const all = screen.getAllByTestId("message-item");
    expect(all).toHaveLength(2);
    const stickerCard = within(all[1]!);
    expect(stickerCard.getByTestId("evidence")).toHaveTextContent("Figurinha: uau");
    // O texto antigo (sem evidência) não aparece quando há evidência.
    expect(screen.queryByText("Mensagem apagada pelo autor.")).toBeNull();
    expect(screen.queryByRole("button", { name: /Ocultar|Restaurar/ })).toBeNull();
  });

  it("Mensagens recentes: sem evidência guardada (derivado do real) mostra 'Sem conteúdo guardado'", async () => {
    const [first] = itemsOf("moderation-messages-deleted-by-author") as [Json];
    state.messages = [{ ...first, evidence: null }];
    renderPage();
    openTab("Mensagens recentes");
    const box = await screen.findByTestId("evidence");
    expect(box).toHaveTextContent("Sem conteúdo guardado");
    expect(box).toHaveTextContent("Visível só para a moderação; some em 90 dias.");
    expect(document.body.textContent).not.toContain("evidenciasecreta");
  });

  it("a evidência não aparece em mensagens que não foram apagadas pelo autor", async () => {
    state.messages = itemsOf("moderation-messages");
    renderPage();
    openTab("Mensagens recentes");
    await screen.findByText("historico 214");
    expect(screen.queryByTestId("evidence")).toBeNull();
    expect(document.body.textContent).not.toContain("Visível só para a moderação");
  });

  it("Denúncias: usa a evidência (texto e figurinha) das mensagens apagadas pelo autor", async () => {
    state.reports = itemsOf("moderation-reports-deleted-by-author");
    renderPage();
    const items = await screen.findAllByTestId("report-item");
    expect(items).toHaveLength(2);
    const sticker = within(items[0]!);
    expect(sticker.getByTestId("evidence")).toHaveTextContent("Figurinha: uau");
    expect(sticker.getByText("Apagada pelo autor")).toBeInTheDocument();
    const text = within(items[1]!);
    expect(text.getByTestId("evidence")).toHaveTextContent("evidenciasecreta rgp");
    expect(text.getByTestId("evidence")).toHaveTextContent(
      "Visível só para a moderação; some em 90 dias.",
    );
    expect(text.queryByText("Conteúdo denunciado")).toBeNull();
    expect(text.getByText("Ofensivo")).toBeInTheDocument();
  });

  it("Denúncias: a mensagem apagada do JSON real (messageStatus DELETED) mostra a evidência; as demais, o conteúdo denunciado", async () => {
    state.reports = itemsOf("moderation-reports");
    renderPage();
    await screen.findAllByTestId("report-item");
    const deleted = itemsOf("moderation-reports").filter((r) => r["deletedByAuthor"] === true);
    expect(deleted.length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("evidence")).toHaveLength(deleted.length);
    expect(screen.getAllByText("Conteúdo denunciado")).toHaveLength(8 - deleted.length);
  });

  it("Denúncias derivado do real: deletedByAuthor com evidence null mostra 'Sem conteúdo guardado'", async () => {
    const [first] = itemsOf("moderation-reports-deleted-by-author") as [Json];
    state.reports = [{ ...first, evidence: null }];
    renderPage();
    expect(await screen.findByTestId("evidence")).toHaveTextContent("Sem conteúdo guardado");
  });
});

describe("Figurinhas e Configurações com o JSON real", () => {
  it("figurinha criada real (sortOrder/active) aparece com rótulo e contador 1/40", async () => {
    state.stickers = [bodyOf("sticker-create") as Json];
    renderPage();
    openTab("Figurinhas");
    expect(await screen.findByDisplayValue("Axé do grupo")).toBeInTheDocument();
    expect(screen.getByTestId("sticker-counter")).toHaveTextContent("1/40");
    expect(screen.getByAltText("Figurinha: Axé do grupo")).toBeInTheDocument();
  });

  it("configurações reais (settings-mestre): switch ligado e intervalo 2; PUT manda só enabled e slowModeSeconds", async () => {
    renderPage();
    openTab("Configurações");
    const toggle = await screen.findByRole("switch", { name: "Chat ligado" });
    expect(toggle).toBeChecked();
    expect(screen.getByLabelText(/Intervalo entre mensagens/)).toHaveValue(2);
    fireEvent.change(screen.getByLabelText(/Intervalo entre mensagens/), {
      target: { value: "7" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(sent(state, "PUT", "/chat/settings")).toHaveLength(1));
    expect(sent(state, "PUT", "/chat/settings")[0]!.body).toEqual({
      enabled: true,
      slowModeSeconds: 7,
    });
  });

  it("texto de Configurações: evidência por 90 dias só para a moderação e responsáveis podem denunciar", async () => {
    renderPage();
    openTab("Configurações");
    const note = await screen.findByTestId("chat-rules-note");
    expect(note).toHaveTextContent(
      "Se o autor apagar uma mensagem, o texto fica guardado só para a moderação por 90 dias (para apurar denúncias).",
    );
    expect(note).toHaveTextContent(
      "Responsáveis só leem o canal: não escrevem nem reagem, mas podem denunciar.",
    );
    expect(note).not.toHaveTextContent("não denunciam");
  });

  it("chat desligado (settings-disabled real): banner no topo", async () => {
    state.settings = bodyOf("settings-disabled") as Json;
    renderPage();
    expect(await screen.findByTestId("chat-off-banner")).toBeInTheDocument();
  });
});
