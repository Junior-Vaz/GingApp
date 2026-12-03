import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { chatErrorMessage } from "@/modules/chat/api";
import { ChatModeracaoPage } from "@/modules/chat";
import { canModerateAuthor, parseSlowMode } from "@/modules/chat/types";
import {
  chatError,
  freshState,
  installChatFetch,
  sent,
  sticker,
  type ChatState,
} from "./chat-fixtures";
import { clearSession, loginAs } from "./login-as";

// Margem para máquina carregada (transformação dos módulos na 1ª vez): o padrão do testing-library é 1 s.
configure({ asyncUtilTimeout: 4000 });

vi.mock("sonner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("sonner")>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

let state: ChatState;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChatModeracaoPage />
    </QueryClientProvider>,
  );
}

function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

const png = (name = "axe.png", type = "image/png") =>
  new File([new Uint8Array([1, 2, 3])], name, { type });

beforeEach(() => {
  loginAs("MESTRE");
  state = freshState();
  installChatFetch(state);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
});

describe("Configurações", () => {
  async function openSettings() {
    renderPage();
    openTab("Configurações");
    return await screen.findByRole("switch", { name: "Chat ligado" });
  }

  it("mostra o estado atual, o intervalo e os avisos (ligado por padrão para menores, 90 dias, contato)", async () => {
    const toggle = await openSettings();
    expect(toggle).toBeChecked();
    expect(screen.getByLabelText(/Intervalo entre mensagens \(segundos, 0 a 60\)/)).toHaveValue(2);
    const note = screen.getByTestId("chat-rules-note");
    expect(note).toHaveTextContent(
      "O chat vem LIGADO por padrão para todos os alunos, inclusive menores.",
    );
    expect(note).toHaveTextContent("apagadas automaticamente após 90 dias");
    expect(note).toHaveTextContent("Alunos não conseguem enviar telefone, e-mail nem links");
    expect(note).toHaveTextContent("Responsáveis só leem");
    expect(note).toHaveTextContent("podem denunciar");
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
  });

  it("desligar e salvar manda PUT /chat/settings com enabled e slowModeSeconds", async () => {
    const toggle = await openSettings();
    fireEvent.click(toggle);
    expect(screen.getByTestId("chat-disabled-notice")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Intervalo entre mensagens/), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(sent(state, "PUT", "/chat/settings")).toHaveLength(1));
    expect(sent(state, "PUT", "/chat/settings")[0]!.body).toEqual({
      enabled: false,
      slowModeSeconds: 10,
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Configurações do chat salvas."),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled());
    expect(screen.getByRole("switch", { name: "Chat ligado" })).not.toBeChecked();
  });

  it("intervalo fora de 0..60 ou não inteiro bloqueia o salvar", async () => {
    await openSettings();
    const input = screen.getByLabelText(/Intervalo entre mensagens/);
    for (const bad of ["61", "-1", "1.5", ""]) {
      fireEvent.change(input, { target: { value: bad } });
      expect(screen.getByRole("alert")).toHaveTextContent("Informe um número inteiro de 0 a 60.");
      expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    }
    fireEvent.change(input, { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Salvar" })).toBeEnabled();
    fireEvent.change(input, { target: { value: "60" } });
    expect(screen.getByRole("button", { name: "Salvar" })).toBeEnabled();
  });

  it("parseSlowMode: só inteiros de 0 a 60", () => {
    expect(parseSlowMode("0")).toBe(0);
    expect(parseSlowMode("60")).toBe(60);
    expect(parseSlowMode("61")).toBeNull();
    expect(parseSlowMode("-3")).toBeNull();
    expect(parseSlowMode("2.5")).toBeNull();
    expect(parseSlowMode("")).toBeNull();
    expect(parseSlowMode("abc")).toBeNull();
  });

  it("403 ao salvar vira aviso em português e mantém a alteração na tela", async () => {
    state.overrides["PUT /chat/settings"] = () => json403();
    const toggle = await openSettings();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Somente o Mestre pode alterar as configurações do chat.",
      ),
    );
    expect(screen.getByRole("switch", { name: "Chat ligado" })).not.toBeChecked();
    expect(screen.getByText("Alterações não salvas")).toBeInTheDocument();
  });

  it("Descartar volta ao valor salvo", async () => {
    const toggle = await openSettings();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(screen.getByRole("switch", { name: "Chat ligado" })).toBeChecked();
  });
});

function json403() {
  return new Response(
    JSON.stringify({ statusCode: 403, error: "Forbidden", message: "Forbidden" }),
    { status: 403 },
  );
}

describe("Figurinhas", () => {
  async function openStickers() {
    renderPage();
    openTab("Figurinhas");
    return await screen.findByTestId("sticker-counter");
  }

  it("lista com prévia e o contador n/40 de ativas", async () => {
    state.stickers = [sticker(1), sticker(2), sticker(3, { active: false })];
    const counter = await openStickers();
    await screen.findAllByTestId("sticker-item");
    expect(counter).toHaveTextContent("2/40");
    expect(screen.getAllByTestId("sticker-item")).toHaveLength(3);
    expect(screen.getByAltText("Figurinha: Axé 1")).toBeInTheDocument();
    expect(screen.getByText("Não aparece no chat")).toBeInTheDocument();
  });

  it("o gerenciador pede ?includeInactive=true (só o Mestre) e reativar uma figurinha manda PATCH {active:true}", async () => {
    state.stickers = [sticker(1), sticker(2, { active: false })];
    await openStickers();
    await screen.findAllByTestId("sticker-item");
    const gets = sent(state, "GET", "/chat/stickers");
    expect(gets[0]!.query.get("includeInactive")).toBe("true");
    expect(screen.getByText("Não aparece no chat")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Figurinha Axé 2 ativa" }));
    await waitFor(() => expect(sent(state, "PATCH", "/chat/stickers/2")).toHaveLength(1));
    expect(sent(state, "PATCH", "/chat/stickers/2")[0]!.body).toEqual({ active: true });
    await waitFor(() => expect(screen.getByTestId("sticker-counter")).toHaveTextContent("2/40"));
    expect(screen.queryByText("Não aparece no chat")).toBeNull();
  });

  it("reativar com 40 ativas: CHAT_STICKER_LIMIT em português e o interruptor continua desligado", async () => {
    state.stickers = [sticker(1, { active: false })];
    state.overrides["PATCH /chat/stickers/1"] = () => chatError(409, "CHAT_STICKER_LIMIT", "limit");
    await openStickers();
    await screen.findAllByTestId("sticker-item");
    fireEvent.click(screen.getByRole("switch", { name: "Figurinha Axé 1 ativa" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("40 figurinhas ativas")),
    );
    expect(screen.getByRole("switch", { name: "Figurinha Axé 1 ativa" })).not.toBeChecked();
  });

  it("estado vazio", async () => {
    await openStickers();
    expect(await screen.findByText(/ainda não tem figurinhas próprias/)).toBeInTheDocument();
  });

  it("recusa localmente arquivo que não é PNG/WebP/JPEG e arquivo acima de 5 MB, sem chamar o servidor", async () => {
    await openStickers();
    const input = screen.getByLabelText("Imagem") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [png("a.gif", "image/gif")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Formato não suportado");
    const big = png("big.png");
    Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 + 1 });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("5 MB"));
    fireEvent.change(screen.getByLabelText("Rótulo"), { target: { value: "Axé" } });
    expect(screen.getByRole("button", { name: /Enviar figurinha/ })).toBeDisabled();
    expect(sent(state, "POST", "/chat/stickers")).toHaveLength(0);
  });

  it("exige rótulo; envia multipart com file + label e atualiza a lista", async () => {
    await openStickers();
    await screen.findByText(/ainda não tem figurinhas próprias/);
    fireEvent.change(screen.getByLabelText("Imagem"), { target: { files: [png("axe.png")] } });
    const submit = screen.getByRole("button", { name: /Enviar figurinha/ });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Rótulo"), { target: { value: "  Axé  " } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(sent(state, "POST", "/chat/stickers")).toHaveLength(1));
    const body = sent(state, "POST", "/chat/stickers")[0]!.body as { file: File; label: string };
    expect(body.label).toBe("Axé");
    expect(body.file).toBeInstanceOf(File);
    expect(body.file.name).toBe("axe.png");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Figurinha enviada."));
    expect(await screen.findByTestId("sticker-item")).toBeInTheDocument();
    expect(screen.getByTestId("sticker-counter")).toHaveTextContent("1/40");
    expect(
      (screen.getByLabelText("Rótulo", { selector: "#sticker-label" }) as HTMLInputElement).value,
    ).toBe("");
  });

  it("409 CHAT_STICKER_LIMIT vira mensagem em português", async () => {
    state.overrides["POST /chat/stickers"] = () => chatError(409, "CHAT_STICKER_LIMIT", "limit");
    await openStickers();
    await screen.findByText(/ainda não tem figurinhas próprias/);
    fireEvent.change(screen.getByLabelText("Imagem"), { target: { files: [png()] } });
    fireEvent.change(screen.getByLabelText("Rótulo"), { target: { value: "Axé" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar figurinha/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "O grupo já tem 40 figurinhas ativas. Exclua ou desative uma antes de enviar ou reativar outra.",
      ),
    );
  });

  it("com 40 ativas o envio fica bloqueado e avisa", async () => {
    state.stickers = Array.from({ length: 40 }, (_, i) => sticker(i + 1));
    const counter = await openStickers();
    await waitFor(() => expect(counter).toHaveTextContent("40/40"));
    expect(screen.getByRole("status")).toHaveTextContent("40 figurinhas ativas");
    expect(screen.getByLabelText("Imagem")).toBeDisabled();
    // Renderiza 40 cartões: ~2 s sozinho, estoura os 5 s padrão com a suíte inteira disputando CPU (provado no gate de 2026-12-03).
  }, 30_000);

  it("413 do servidor vira aviso de tamanho", async () => {
    state.overrides["POST /chat/stickers"] = () =>
      new Response(JSON.stringify({ message: "Payload Too Large" }), { status: 413 });
    await openStickers();
    await screen.findByText(/ainda não tem figurinhas próprias/);
    fireEvent.change(screen.getByLabelText("Imagem"), { target: { files: [png()] } });
    fireEvent.change(screen.getByLabelText("Rótulo"), { target: { value: "Axé" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar figurinha/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "O arquivo é grande demais. Envie uma imagem de até 5 MB.",
      ),
    );
  });

  it("desativar chama PATCH {active:false}; o contador cai e a figurinha continua na tela", async () => {
    state.stickers = [sticker(1), sticker(2)];
    const counter = await openStickers();
    await waitFor(() => expect(counter).toHaveTextContent("2/40"));
    fireEvent.click(screen.getByRole("switch", { name: "Figurinha Axé 1 ativa" }));
    await waitFor(() => expect(sent(state, "PATCH", "/chat/stickers/1")).toHaveLength(1));
    expect(sent(state, "PATCH", "/chat/stickers/1")[0]!.body).toEqual({ active: false });
    await waitFor(() => expect(counter).toHaveTextContent("1/40"));
    expect(screen.getAllByTestId("sticker-item")).toHaveLength(2);
  });

  it("editar o rótulo: o botão Salvar só aparece alterado e manda PATCH {label}", async () => {
    state.stickers = [sticker(1)];
    await openStickers();
    const input = await screen.findByLabelText("Rótulo", { selector: "#sticker-label-1" });
    expect(screen.queryByRole("button", { name: /Salvar o rótulo/ })).toBeNull();
    fireEvent.change(input, { target: { value: "  Novo nome " } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar o rótulo da figurinha Axé 1/ }));
    await waitFor(() => expect(sent(state, "PATCH", "/chat/stickers/1")).toHaveLength(1));
    expect(sent(state, "PATCH", "/chat/stickers/1")[0]!.body).toEqual({ label: "Novo nome" });
    expect(await screen.findByDisplayValue("Novo nome")).toBeInTheDocument();
  });

  it("subir/descer reordena gravando sortOrder = posição só onde mudou, e trava os extremos", async () => {
    state.stickers = [
      sticker(1, { sortOrder: 0 }),
      sticker(2, { sortOrder: 1 }),
      sticker(3, { sortOrder: 2 }),
    ];
    await openStickers();
    await screen.findAllByTestId("sticker-item");
    expect(screen.getByRole("button", { name: "Subir a figurinha Axé 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Descer a figurinha Axé 3" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Subir a figurinha Axé 3" }));
    await waitFor(() => expect(sent(state, "PATCH", "/chat/stickers/3")).toHaveLength(1));
    expect(sent(state, "PATCH", "/chat/stickers/3")[0]!.body).toEqual({ sortOrder: 1 });
    expect(sent(state, "PATCH", "/chat/stickers/2")[0]!.body).toEqual({ sortOrder: 2 });
    expect(sent(state, "PATCH", "/chat/stickers/1")).toHaveLength(0);
    await waitFor(() =>
      expect(
        screen.getAllByTestId("sticker-item").map((li) => li.getAttribute("data-sticker-id")),
      ).toEqual(["1", "3", "2"]),
    );
  });

  it("reordenar quando todas estão com sortOrder 0 grava a posição de cada uma", async () => {
    state.stickers = [sticker(1, { sortOrder: 0 }), sticker(2, { sortOrder: 0 })];
    await openStickers();
    await screen.findAllByTestId("sticker-item");
    fireEvent.click(screen.getByRole("button", { name: "Descer a figurinha Axé 1" }));
    await waitFor(() => expect(sent(state, "PATCH", "/chat/stickers/1")).toHaveLength(1));
    expect(sent(state, "PATCH", "/chat/stickers/1")[0]!.body).toEqual({ sortOrder: 1 });
    // A figurinha 2 já estava com sortOrder 0 (a nova posição 0): não precisa de PATCH.
    expect(sent(state, "PATCH", "/chat/stickers/2")).toHaveLength(0);
    await waitFor(() =>
      expect(
        screen.getAllByTestId("sticker-item").map((li) => li.getAttribute("data-sticker-id")),
      ).toEqual(["2", "1"]),
    );
  });

  it("excluir pede confirmação e chama DELETE /chat/stickers/:id", async () => {
    state.stickers = [sticker(1), sticker(2)];
    await openStickers();
    await screen.findAllByTestId("sticker-item");
    fireEvent.click(screen.getByRole("button", { name: "Excluir a figurinha Axé 1" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(sent(state, "DELETE", "/chat/stickers/1")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(sent(state, "DELETE", "/chat/stickers/1")).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByTestId("sticker-item")).toHaveLength(1));
    expect(toast.success).toHaveBeenCalledWith("Figurinha excluída.");
  });

  it("falha ao excluir mantém a figurinha e avisa", async () => {
    state.stickers = [sticker(1)];
    state.overrides["DELETE /chat/stickers/1"] = () => chatError(404, "CHAT_NOT_FOUND", "x");
    await openStickers();
    await screen.findAllByTestId("sticker-item");
    fireEvent.click(screen.getByRole("button", { name: "Excluir a figurinha Axé 1" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Excluir" }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getAllByTestId("sticker-item")).toHaveLength(1);
  });
});

describe("mensagens de erro por code", () => {
  const err = (status: number, code?: string) => new ApiError("texto do servidor", status, code);

  it("traduz cada code do contrato", () => {
    expect(chatErrorMessage(err(403, "CHAT_DISABLED"))).toMatch(/desligado/);
    expect(chatErrorMessage(err(403, "CHAT_MODERATION_NOT_ALLOWED"))).toMatch(
      /Só o Mestre modera a equipe/,
    );
    expect(chatErrorMessage(err(404, "CHAT_NOT_FOUND"))).toMatch(/não existe mais/);
    expect(chatErrorMessage(err(409, "CHAT_STICKER_LIMIT"))).toMatch(/40 figurinhas ativas/);
    expect(chatErrorMessage(err(403, "CHAT_FORBIDDEN"))).toBe(
      "Somente o Mestre do grupo pode fazer isso.",
    );
    expect(chatErrorMessage(err(409, "CHAT_INVALID_STATE"))).toMatch(/mudou de estado/);
    expect(chatErrorMessage(err(413, "CHAT_FILE_TOO_LARGE"))).toMatch(/150 KB/);
    expect(chatErrorMessage(err(415, "CHAT_FILE_TYPE_NOT_ALLOWED"))).toMatch(/PNG, WebP ou JPEG/);
    expect(chatErrorMessage(err(429, "CHAT_TOO_MANY_REQUESTS"))).toMatch(/Muitas tentativas/);
  });

  it("sem code: 403, 404, 413, 429 e rede por status; o resto usa a mensagem do servidor", () => {
    expect(chatErrorMessage(err(403))).toMatch(/permissão/);
    expect(chatErrorMessage(err(404))).toMatch(/não existe mais/);
    expect(chatErrorMessage(err(413))).toMatch(/grande demais/);
    expect(chatErrorMessage(err(429))).toMatch(/Muitas tentativas/);
    expect(chatErrorMessage(new TypeError("Failed to fetch"))).toMatch(/Sem conexão/);
    expect(chatErrorMessage(err(500))).toBe("texto do servidor");
    expect(chatErrorMessage(new Error("x"), "reserva")).toBe("reserva");
  });
});

describe("hierarquia de moderação (barreira de UX)", () => {
  const aluno = { userId: 5, name: "A", photo: null, roleLabel: "Aluno" };
  const monitor = { userId: 6, name: "M", photo: null, roleLabel: "Monitor" };
  const instrutor = { userId: 7, name: "I", photo: null, roleLabel: "Instrutor" };
  const mestre = { userId: 9, name: "Mt", photo: null, roleLabel: "Mestre" };

  it("PROFESSOR/INSTRUTOR moderam aluno e monitor, não Mestre/Professor/Instrutor", () => {
    for (const role of ["PROFESSOR", "INSTRUTOR"]) {
      expect(canModerateAuthor(role, 1, aluno)).toBe(true);
      expect(canModerateAuthor(role, 1, monitor)).toBe(true);
      expect(canModerateAuthor(role, 1, instrutor)).toBe(false);
      expect(canModerateAuthor(role, 1, mestre)).toBe(false);
    }
  });

  it("MESTRE modera todos, menos a si mesmo", () => {
    expect(canModerateAuthor("MESTRE", 1, instrutor)).toBe(true);
    expect(canModerateAuthor("MESTRE", 1, aluno)).toBe(true);
    expect(canModerateAuthor("MESTRE", 9, mestre)).toBe(false);
    expect(canModerateAuthor("MESTRE", "9", mestre)).toBe(false);
  });
});
