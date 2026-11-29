import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { ROUTE_FORBIDDEN_MESSAGE } from "@/lib/nav";
import { ChatModeracaoPage } from "@/modules/chat";
import { routeTree } from "@/routeTree.gen";
import {
  ALUNO,
  ALUNO_2,
  MESTRE,
  PROFESSOR,
  REMOVIDA,
  chatError,
  freshState,
  installChatFetch,
  message,
  mute,
  report,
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
  const tab = screen.getByRole("tab", { name: new RegExp(name) });
  fireEvent.mouseDown(tab, { button: 0 });
  return tab;
}

const cardOf = async (text: string, testId: string) => {
  const element = await screen.findByText(text);
  return within(element.closest(`[data-testid='${testId}']`) as HTMLElement);
};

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

describe("abas por papel", () => {
  it("MESTRE vê as 5 abas", async () => {
    renderPage();
    await screen.findByText("Nenhuma denúncia aberta.");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Denúncias",
      "Silenciados",
      "Mensagens recentes",
      "Figurinhas",
      "Configurações",
    ]);
  });

  it.each(["PROFESSOR", "INSTRUTOR"] as const)("%s vê só as 3 abas de moderação", async (role) => {
    loginAs(role);
    renderPage();
    await screen.findByText("Nenhuma denúncia aberta.");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Denúncias",
      "Silenciados",
      "Mensagens recentes",
    ]);
  });

  it("aviso quando o chat está desligado (sem esconder a moderação)", async () => {
    state.settings = { ...state.settings, enabled: false, canRead: false, canPost: false };
    renderPage();
    expect(await screen.findByTestId("chat-off-banner")).toHaveTextContent(
      "O chat está desligado neste grupo.",
    );
  });
});

describe("Denúncias", () => {
  it("lista com autor, papel, conteúdo denunciado, motivo, nota e contagem; pede status=OPEN e nunca mostra denunciante", async () => {
    state.reports = [report(1, { count: 3 })];
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    expect(sent(state, "GET", "/chat/moderation/reports")[0]!.query.get("status")).toBe("OPEN");
    expect(card.getByText("Maria")).toBeInTheDocument();
    expect(card.getByText(/Aluno/)).toBeInTheDocument();
    expect(card.getByText("Ofensivo")).toBeInTheDocument();
    expect(card.getByText(/Xingou um colega/)).toBeInTheDocument();
    expect(card.getByText(/3 denúncias abertas/)).toBeInTheDocument();
    expect(card.getByText(/28\/11\/2026/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/reporter|denunciante/i);
    expect(await screen.findByLabelText("1 denúncias abertas")).toBeInTheDocument();
  });

  it("Dispensar manda action=DISMISS sem confirmação e tira o item da fila", async () => {
    state.reports = [report(1), report(2)];
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    fireEvent.click(card.getByRole("button", { name: /Dispensar as denúncias/ }));
    await waitFor(() => expect(screen.queryByText("Texto denunciado 1")).toBeNull());
    expect(sent(state, "POST", "/chat/moderation/reports/101/resolve")[0]!.body).toEqual({
      action: "DISMISS",
    });
    expect(toast.success).toHaveBeenCalledWith("Denúncia dispensada. A mensagem foi mantida.");
    expect(screen.getByText("Texto denunciado 2")).toBeInTheDocument();
  });

  it("Ocultar mensagem pede confirmação e manda action=HIDE", async () => {
    state.reports = [report(1)];
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    fireEvent.click(card.getByRole("button", { name: /Ocultar a mensagem de Maria/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(sent(state, "POST", "/chat/moderation/reports/101/resolve")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Ocultar mensagem" }));
    await waitFor(() =>
      expect(sent(state, "POST", "/chat/moderation/reports/101/resolve")).toHaveLength(1),
    );
    expect(sent(state, "POST", "/chat/moderation/reports/101/resolve")[0]!.body).toEqual({
      action: "HIDE",
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem ocultada."));
    await waitFor(() => expect(screen.queryByText("Texto denunciado 1")).toBeNull());
  });

  it("mensagem já ocultada pelas 3 denúncias oferece 'Confirmar ocultação'", async () => {
    state.reports = [report(1, { messageStatus: "HIDDEN", count: 3 })];
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    expect(card.getByText("Oculta")).toBeInTheDocument();
    expect(card.getByRole("button", { name: /Confirmar a ocultação/ })).toBeInTheDocument();
  });

  it("mensagem já removida pela retenção (messageStatus null): só dispensar", async () => {
    state.reports = [report(1, { messageStatus: null })];
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    expect(card.getByText("Mensagem já removida")).toBeInTheDocument();
    expect(card.queryByRole("button", { name: /Ocultar|Confirmar a ocultação/ })).toBeNull();
    expect(card.getByRole("button", { name: /Dispensar/ })).toBeInTheDocument();
  });

  it("filtro: Dispensadas e Ocultadas pedem o status certo e não têm ações", async () => {
    state.reports = [
      report(1),
      report(2, { status: "DISMISSED" }),
      report(3, { status: "ACTIONED", messageStatus: "HIDDEN" }),
    ];
    renderPage();
    await screen.findByText("Texto denunciado 1");
    fireEvent.click(screen.getByRole("button", { name: "Dispensadas" }));
    const card = await cardOf("Texto denunciado 2", "report-item");
    expect(
      sent(state, "GET", "/chat/moderation/reports").some(
        (c) => c.query.get("status") === "DISMISSED",
      ),
    ).toBe(true);
    expect(card.getByText("Dispensada")).toBeInTheDocument();
    expect(card.queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ocultadas" }));
    const hidden = await cardOf("Texto denunciado 3", "report-item");
    expect(hidden.getByText("Mensagem ocultada")).toBeInTheDocument();
    expect(
      sent(state, "GET", "/chat/moderation/reports").some(
        (c) => c.query.get("status") === "ACTIONED",
      ),
    ).toBe(true);
  });

  it("estado vazio por filtro", async () => {
    renderPage();
    expect(await screen.findByText("Nenhuma denúncia aberta.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dispensadas" }));
    expect(await screen.findByText("Nenhuma denúncia dispensada.")).toBeInTheDocument();
  });

  it("paginação por cursor: 'Carregar mais' repassa o nextCursor", async () => {
    state.reportsPageSize = 2;
    state.reports = [report(1), report(2), report(3)];
    renderPage();
    await screen.findByText("Texto denunciado 1");
    expect(screen.queryByText("Texto denunciado 3")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByText("Texto denunciado 3")).toBeInTheDocument();
    const calls = sent(state, "GET", "/chat/moderation/reports");
    expect(calls[0]!.query.has("cursor")).toBe(false);
    expect(calls[1]!.query.get("cursor")).toBe("2");
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("figurinha denunciada: embutida vira chip; do grupo mostra a imagem da lista de ativas", async () => {
    state.stickers = [sticker(12, { label: "Axé" })];
    state.reports = [
      report(1, { snapshot: { type: "STICKER", body: null, stickerRef: "builtin:berimbau" } }),
      report(2, { snapshot: { type: "STICKER", body: null, stickerRef: "custom:12" } }),
      report(3, { snapshot: { type: "STICKER", body: null, stickerRef: "custom:99" } }),
    ];
    renderPage();
    expect(await screen.findByText("Figurinha: berimbau")).toBeInTheDocument();
    expect(await screen.findByAltText("Figurinha: Axé")).toBeInTheDocument();
    expect(screen.getByText("Figurinha do grupo nº 99")).toBeInTheDocument();
  });

  it("texto denunciado é exibido como texto puro (sem HTML nem link)", async () => {
    state.reports = [
      report(1, {
        snapshot: {
          type: "TEXT",
          body: "<img src=x onerror=alert(1)> http://x.com",
          stickerRef: null,
        },
      }),
    ];
    renderPage();
    await screen.findByText(/<img src=x/);
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(document.querySelector("a[href*='x.com']")).toBeNull();
  });

  it("hierarquia: PROFESSOR não oculta nem silencia mensagem do Mestre, mas pode dispensar", async () => {
    loginAs("PROFESSOR");
    state.reports = [report(1, { author: MESTRE }), report(2, { author: ALUNO })];
    renderPage();
    const staff = await cardOf("Texto denunciado 1", "report-item");
    expect(staff.queryByRole("button", { name: /Ocultar/ })).toBeNull();
    expect(staff.queryByRole("button", { name: /Silenciar/ })).toBeNull();
    expect(staff.getByRole("button", { name: /Dispensar/ })).toBeInTheDocument();
    expect(staff.getByText(/Só o Mestre oculta/)).toBeInTheDocument();
    const student = await cardOf("Texto denunciado 2", "report-item");
    expect(
      student.getByRole("button", { name: /Ocultar a mensagem de Maria/ }),
    ).toBeInTheDocument();
  });

  it("MESTRE modera a equipe, mas não a si mesmo", async () => {
    state.reports = [
      report(1, { author: PROFESSOR }),
      report(2, { author: { ...MESTRE, userId: 1 } }),
    ];
    renderPage();
    const prof = await cardOf("Texto denunciado 1", "report-item");
    expect(prof.getByRole("button", { name: /Ocultar a mensagem de Bruno/ })).toBeInTheDocument();
    const self = await cardOf("Texto denunciado 2", "report-item");
    expect(self.queryByRole("button", { name: /Ocultar/ })).toBeNull();
  });

  it("erro CHAT_MODERATION_NOT_ALLOWED vira mensagem em português e a denúncia volta para a fila", async () => {
    state.reports = [report(1)];
    state.overrides["POST /chat/moderation/reports/101/resolve"] = () =>
      chatError(403, "CHAT_MODERATION_NOT_ALLOWED", "Not allowed");
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    fireEvent.click(card.getByRole("button", { name: /Dispensar as denúncias/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Só o Mestre modera a equipe"),
      ),
    );
    expect(await screen.findByText("Texto denunciado 1")).toBeInTheDocument();
  });

  it("CHAT_NOT_FOUND ao tratar: aviso de que a mensagem não existe mais", async () => {
    state.reports = [report(1)];
    state.overrides["POST /chat/moderation/reports/101/resolve"] = () =>
      chatError(404, "CHAT_NOT_FOUND", "x");
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    fireEvent.click(card.getByRole("button", { name: /Dispensar as denúncias/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("não existe mais")),
    );
  });

  it("falha ao carregar mostra erro por code e permite tentar de novo", async () => {
    state.overrides["GET /chat/moderation/reports"] = () => chatError(403, "CHAT_DISABLED", "x");
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O chat está desligado neste grupo.",
    );
    delete state.overrides["GET /chat/moderation/reports"];
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Nenhuma denúncia aberta.")).toBeInTheDocument();
  });

  it("Silenciar autor abre o diálogo e manda userId e minutos", async () => {
    state.reports = [report(1)];
    renderPage();
    const card = await cardOf("Texto denunciado 1", "report-item");
    fireEvent.click(card.getByRole("button", { name: "Silenciar Maria no chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("1 hora"));
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), {
      target: { value: "  insultos  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Silenciar" }));
    await waitFor(() => expect(sent(state, "POST", "/chat/mutes")).toHaveLength(1));
    expect(sent(state, "POST", "/chat/mutes")[0]!.body).toEqual({
      userId: 5,
      minutes: 60,
      reason: "insultos",
    });
  });
});

describe("Silenciados", () => {
  it("lista quem está silenciado, até quando, por quem e o motivo; sem prazo e vencidos", async () => {
    state.mutes = [
      mute(5),
      mute(6, { until: null, reason: null }),
      mute(7, { name: "Vencida", until: "2020-01-01T00:00:00.000Z" }),
    ];
    renderPage();
    openTab("Silenciados");
    const maria = await cardOf("Maria", "mute-item");
    expect(maria.getByText(/Até 01\/01\/2099/)).toBeInTheDocument();
    expect(maria.getByText(/por Mestre Lua/)).toBeInTheDocument();
    expect(maria.getByText(/Motivo: ofensas/)).toBeInTheDocument();
    const joao = await cardOf("Joao", "mute-item");
    expect(joao.getByText("Sem prazo")).toBeInTheDocument();
    expect(screen.getAllByTestId("mute-item")).toHaveLength(2);
    expect(screen.queryByText("Vencida")).toBeNull();
  });

  it("Remover silêncio confirma e chama DELETE /chat/mutes/:userId", async () => {
    state.mutes = [mute(5)];
    renderPage();
    openTab("Silenciados");
    fireEvent.click(await screen.findByRole("button", { name: "Remover o silêncio de Maria" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(sent(state, "DELETE", "/chat/mutes/5")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remover silêncio" }));
    await waitFor(() => expect(sent(state, "DELETE", "/chat/mutes/5")).toHaveLength(1));
    expect(await screen.findByText("Ninguém está silenciado no chat.")).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith(
      "Silêncio removido. O aluno já pode escrever de novo.",
    );
  });
});

describe("Mensagens recentes", () => {
  beforeEach(() => {
    state.messages = [
      message(3, { body: "Bom dia, turma" }),
      message(2, {
        status: "HIDDEN",
        body: null,
        author: REMOVIDA,
        hiddenBy: "REPORTS",
        canHide: false,
        canRestore: true,
      }),
      message(1, {
        status: "DELETED",
        body: null,
        author: { ...ALUNO_2, roleLabel: null },
        canHide: false,
        canRestore: false,
      }),
    ];
  });

  it("mostra publicadas, ocultas e apagadas (sem corpo) com os avisos de cada estado", async () => {
    renderPage();
    openTab("Mensagens recentes");
    const ok = await cardOf("Bom dia, turma", "message-item");
    expect(ok.getByRole("button", { name: /Ocultar mensagem de Maria/ })).toBeInTheDocument();
    expect(screen.getByText("Mensagem oculta pela moderação.")).toBeInTheDocument();
    expect(screen.getByText("Mensagem apagada pelo autor.")).toBeInTheDocument();
    expect(screen.getAllByTestId("message-item")).toHaveLength(3);
    // O painel não mostra reações nem dados pessoais além do contrato.
    expect(document.body.textContent).not.toMatch(/clientMsgId|@/);
  });

  it("ocultar: confirma e chama DELETE /chat/messages/:id; depois restaurar chama POST .../restore", async () => {
    renderPage();
    openTab("Mensagens recentes");
    const ok = await cardOf("Bom dia, turma", "message-item");
    fireEvent.click(ok.getByRole("button", { name: /Ocultar mensagem de Maria/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(sent(state, "DELETE", "/chat/messages/3")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Ocultar mensagem" }));
    await waitFor(() => expect(sent(state, "DELETE", "/chat/messages/3")).toHaveLength(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem ocultada."));

    const restoreButtons = await screen.findAllByRole("button", { name: /Restaurar mensagem de/ });
    expect(restoreButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(restoreButtons[0]!);
    await waitFor(() =>
      expect(
        sent(state, "POST", "/chat/messages/3/restore").length +
          sent(state, "POST", "/chat/messages/2/restore").length,
      ).toBe(1),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem restaurada."));
  });

  it("busca por texto manda ?q= (depois de uma pausa) e mostra estado vazio", async () => {
    renderPage();
    openTab("Mensagens recentes");
    await screen.findByText("Bom dia, turma");
    fireEvent.change(screen.getByLabelText("Buscar nas mensagens recentes"), {
      target: { value: "turma" },
    });
    await waitFor(() =>
      expect(
        sent(state, "GET", "/chat/moderation/messages").some((c) => c.query.get("q") === "turma"),
      ).toBe(true),
    );
    fireEvent.change(screen.getByLabelText("Buscar nas mensagens recentes"), {
      target: { value: "inexistente" },
    });
    expect(
      await screen.findByText("Nenhuma mensagem encontrada para esta busca."),
    ).toBeInTheDocument();
  });

  it("silenciar autor: 24 horas, 7 dias e sem prazo mandam os minutos certos", async () => {
    renderPage();
    openTab("Mensagens recentes");
    const ok = await cardOf("Bom dia, turma", "message-item");
    const expected: [string, number | null][] = [
      ["24 horas", 1440],
      ["7 dias", 10080],
      ["Sem prazo (até remover)", null],
    ];
    for (const [label, minutes] of expected) {
      fireEvent.click(ok.getByRole("button", { name: "Silenciar Maria no chat" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByLabelText(label));
      fireEvent.click(within(dialog).getByRole("button", { name: "Silenciar" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const calls = sent(state, "POST", "/chat/mutes");
      expect(calls.at(-1)!.body).toEqual({ userId: 5, minutes });
    }
    expect(sent(state, "POST", "/chat/mutes")).toHaveLength(3);
  });

  it("a duração padrão do silêncio é 24 horas", async () => {
    renderPage();
    openTab("Mensagens recentes");
    const ok = await cardOf("Bom dia, turma", "message-item");
    fireEvent.click(ok.getByRole("button", { name: "Silenciar Maria no chat" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("24 horas")).toBeChecked();
  });

  it("não oferece moderar a própria mensagem nem a equipe (PROFESSOR)", async () => {
    loginAs("PROFESSOR");
    state.messages = [
      message(5, {
        body: "Minha msg",
        mine: true,
        author: { ...PROFESSOR, userId: 1 },
        canHide: false,
      }),
      message(6, { body: "Aviso do mestre", author: MESTRE, canHide: false }),
      message(7, { body: "Fala do aluno", author: ALUNO }),
    ];
    renderPage();
    openTab("Mensagens recentes");
    const own = await cardOf("Minha msg", "message-item");
    expect(own.queryByRole("button")).toBeNull();
    const staff = await cardOf("Aviso do mestre", "message-item");
    expect(staff.queryByRole("button")).toBeNull();
    const student = await cardOf("Fala do aluno", "message-item");
    expect(student.getByRole("button", { name: /Ocultar mensagem de Maria/ })).toBeInTheDocument();
  });

  it("canHide/canRestore do servidor mandam na tela; sem eles vale a regra local da hierarquia", async () => {
    loginAs("PROFESSOR");
    state.messages = [
      // O servidor diz que NÃO pode ocultar esta mensagem de aluno (ex.: regra que o painel não conhece).
      message(5, { body: "Bloqueada pelo servidor", author: ALUNO, canHide: false }),
      // Sem os campos (backend antigo): regra local; Mestre é equipe, aluno não.
      message(6, { body: "Sem campos, mestre", author: MESTRE, canHide: undefined }),
      message(7, { body: "Sem campos, aluno", author: ALUNO_2, canHide: undefined }),
      message(8, {
        status: "HIDDEN",
        body: null,
        author: REMOVIDA,
        hiddenBy: "MODERATOR",
        canHide: false,
        canRestore: false,
      }),
    ];
    renderPage();
    openTab("Mensagens recentes");
    const blocked = await cardOf("Bloqueada pelo servidor", "message-item");
    expect(blocked.queryByRole("button", { name: /Ocultar mensagem/ })).toBeNull();
    const mestre = await cardOf("Sem campos, mestre", "message-item");
    expect(mestre.queryByRole("button", { name: /Ocultar mensagem/ })).toBeNull();
    const aluno = await cardOf("Sem campos, aluno", "message-item");
    expect(aluno.getByRole("button", { name: /Ocultar mensagem de Joao/ })).toBeInTheDocument();
    expect(screen.getByText("Oculta por moderador")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Restaurar mensagem/ })).toBeNull();
  });

  it("mensagem com figurinha do grupo mostra a imagem; embutida mostra o nome", async () => {
    state.messages = [
      message(8, {
        type: "STICKER",
        body: null,
        sticker: {
          ref: "custom:12",
          kind: "custom",
          url: "/api/uploads/00000012-aaaa-bbbb-cccc-dddddddddddd.webp",
          label: "Axé",
        },
      }),
      message(9, {
        type: "STICKER",
        body: null,
        sticker: { ref: "builtin:berimbau", kind: "builtin", key: "berimbau" },
      }),
    ];
    renderPage();
    openTab("Mensagens recentes");
    expect(await screen.findByAltText("Figurinha: Axé")).toBeInTheDocument();
    expect(screen.getByText("Figurinha: berimbau")).toBeInTheDocument();
  });

  it("restaurar mensagem do Mestre sendo PROFESSOR: erro CHAT_MODERATION_NOT_ALLOWED em português", async () => {
    loginAs("PROFESSOR");
    state.overrides["POST /chat/messages/2/restore"] = () =>
      chatError(403, "CHAT_MODERATION_NOT_ALLOWED", "x");
    renderPage();
    openTab("Mensagens recentes");
    const buttons = await screen.findAllByRole("button", { name: /Restaurar mensagem de/ });
    fireEvent.click(buttons[0]!);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Só o Mestre modera a equipe"),
      ),
    );
  });
});

describe("rota /chat-moderacao", () => {
  function makeRouter(path: string) {
    return createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: [path] }),
      context: { queryClient: new QueryClient() },
    });
  }

  it.each(["MESTRE", "PROFESSOR", "INSTRUTOR"] as const)(
    "%s entra em /chat-moderacao",
    async (role) => {
      loginAs(role);
      const router = makeRouter("/chat-moderacao");
      await router.load();
      expect(router.state.location.pathname).toBe("/chat-moderacao");
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it("MONITOR é redirecionado com aviso", async () => {
    loginAs("MONITOR");
    const router = makeRouter("/chat-moderacao");
    await router.load();
    expect(router.state.location.pathname).toBe("/alunos");
    expect(toast.error).toHaveBeenCalledWith(ROUTE_FORBIDDEN_MESSAGE);
  });
});
