import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { clearSession, loginAs } from "./login-as";
import { clickMenuAction, expectMenuAction, queryMenuAction } from "./row-menu";
import { CertificadosPage } from "@/modules/certificados/certificados-page";
import { SelectionBar, summarizeSelection, type SelectedCertificate } from "@/modules/certificados/edicao";
import type { Certificate } from "@/modules/certificados/certificate-utils";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/**
 * Edição, regeneração e exclusão de rascunhos em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md §2 e §4).
 * As respostas do servidor seguem o contrato à risca: { updated | deleted | regenerated, skipped: [{ id, reason, message }] }.
 */

const EVENT = { id: 7, title: "Batizado 2026", date: "2026-12-05T13:00:00.000Z", type: "BATIZADO" };
const OTHER_EVENT = { id: 8, title: "Workshop de Angola", date: "2026-10-01T13:00:00.000Z", type: "WORKSHOP" };
const GREEN_YELLOW = { id: 11, name: "Corda Verde e Amarela", order: 3, style: "SPLIT" as const, colors: ["#16a34a", "#facc15"] };

const level = (id: number, name: string, order: number, color: string) => ({
  id,
  graduationSystemId: 1,
  name,
  order,
  color,
  style: "SOLID" as const,
  colors: [color],
});
const SYSTEMS = [
  {
    id: 1,
    name: "Sistema Angola",
    description: null,
    isActive: true,
    levels: [level(11, "Corda Verde e Amarela", 3, "#16a34a"), level(12, "Corda Azul", 4, "#2563eb")],
  },
];
const TEMPLATES = [
  { id: 5, name: "Clássico", purpose: "OUTRO", isDefault: true, orientation: "landscape", updatedAt: "2026-11-01T00:00:00.000Z" },
  { id: 6, name: "Batizado Azul", purpose: "BATIZADO", isDefault: false, orientation: "landscape", updatedAt: "2026-11-02T00:00:00.000Z" },
];

const certs: Certificate[] = [
  {
    id: 1, studentId: 1, studentGraduationId: null, title: "Batizado", issuedAt: "2026-12-05T00:00:00.000Z",
    verificationCode: "cabc123", fileUrl: null, templateId: 5, student: { id: 1, name: "Ana Souza" },
    status: "DRAFT", releasedAt: null, eventId: 7, event: { id: 7, title: "Batizado 2026", date: EVENT.date },
    fromLevel: null, toLevel: GREEN_YELLOW, hasSigned: false, signedAt: null, signedKind: null,
  },
  {
    id: 2, studentId: 2, studentGraduationId: null, title: "Batizado", issuedAt: "2026-12-05T00:00:00.000Z",
    verificationCode: "cxyz789", fileUrl: null, student: { id: 2, name: "Bia Lima" },
    status: "RELEASED", releasedAt: "2026-12-06T10:00:00.000Z", eventId: 7, event: { id: 7, title: "Batizado 2026", date: EVENT.date },
    fromLevel: null, toLevel: null, hasSigned: true, signedAt: "2026-12-06T09:00:00.000Z", signedKind: "image",
  },
  // certificado antigo (sem status) = liberado
  {
    id: 3, studentId: 3, studentGraduationId: null, title: "Workshop", issuedAt: "2024-03-10T00:00:00.000Z",
    verificationCode: "cold001", fileUrl: null, student: { id: 3, name: "Caio Antigo" },
  },
  {
    id: 4, studentId: 4, studentGraduationId: null, title: "Batizado", issuedAt: "2026-12-05T00:00:00.000Z",
    verificationCode: "cdani44", fileUrl: null, student: { id: 4, name: "Dani Rocha" },
    status: "DRAFT", releasedAt: null, eventId: 7, event: { id: 7, title: "Batizado 2026", date: EVENT.date },
    fromLevel: null, toLevel: null, hasSigned: false, signedAt: null, signedKind: null,
  },
];

type Call = { method: string; path: string; query: URLSearchParams; body: unknown; headers: Record<string, string> };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

function mockApi(routes: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const [path = "", search = ""] = url.replace(/^https?:\/\/[^/]+\/api/, "").split("?");
      const method = init.method ?? "GET";
      const call: Call = {
        method,
        path,
        query: new URLSearchParams(search),
        body: init.body ? JSON.parse(init.body as string) : undefined,
        headers: (init.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      const handler = routes[`${method} ${path}`];
      return Promise.resolve(handler ? handler(call) : json(404, { message: `sem rota ${method} ${path}` }));
    }),
  );
  return calls;
}

const base = (rows: Certificate[] = certs) => ({
  "GET /certificates": () => json(200, rows, { "X-Total-Count": String(rows.length) }),
  "GET /students": () => json(200, [], { "X-Total-Count": "0" }),
  "GET /events": () => json(200, [OTHER_EVENT, EVENT], { "X-Total-Count": "2" }),
  "GET /certificate-templates": () => json(200, TEMPLATES),
  "GET /graduations/systems": () => json(200, SYSTEMS),
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CertificadosPage />
    </QueryClientProvider>,
  );
}

const rowOf = async (name: string) => {
  const table = await screen.findByRole("table");
  return (await within(table).findByText(name)).closest("tr")!;
};
const posts = (calls: Call[], path: string) => calls.filter((c) => c.method === "POST" && c.path === path);
const patches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH");
const listLoads = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === "/certificates" && c.query.get("limit") === "10").length;

/** Marca o certificado de `name` na lista (caixa "Selecionar <nome>"). */
async function pickRow(name: string) {
  fireEvent.click(within(await rowOf(name)).getByRole("checkbox", { name: `Selecionar ${name}` }));
}
const bar = () => screen.getByTestId("selection-bar");
const barButton = (name: string | RegExp) => within(bar()).getByRole("button", { name });
const dialog = async (name: string | RegExp) => screen.findByRole("dialog", { name });

let downloads: string[] = [];

beforeEach(() => {
  loginAs("MESTRE");
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 }); // tabela
  downloads = [];
  URL.createObjectURL = vi.fn(() => "blob:teste");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
});

describe("Seleção e barra de ações em lote", () => {
  it("sem seleção só mostra 'Selecionar todos desta página'; marcar mostra a contagem de rascunhos × liberados e os ignorados", async () => {
    mockApi(base());
    renderPage();
    await rowOf("Ana Souza");
    expect(screen.queryByTestId("selection-count")).toBeNull();
    expect(screen.queryByRole("button", { name: "Editar selecionados…" })).toBeNull();

    await pickRow("Ana Souza");
    await pickRow("Bia Lima");
    await pickRow("Caio Antigo"); // sem status = liberado
    expect(screen.getByTestId("selection-count")).toHaveTextContent("3 selecionados · 1 rascunho · 2 liberados");
    expect(screen.getByTestId("released-ignored")).toHaveTextContent("2 liberados serão ignorados");
    for (const name of ["Editar selecionados…", "Regenerar…", "Excluir rascunhos", "Baixar ZIP dos selecionados"]) {
      expect(barButton(name)).toBeEnabled();
    }
    expect(within(await rowOf("Ana Souza")).getByRole("checkbox", { name: "Selecionar Ana Souza" })).toBeChecked();
  });

  it("'Selecionar todos desta página' marca e desmarca todas as linhas; 'Limpar seleção' zera", async () => {
    mockApi(base());
    renderPage();
    await rowOf("Ana Souza");
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos desta página" }));
    expect(screen.getByTestId("selection-count")).toHaveTextContent("4 selecionados · 2 rascunhos · 2 liberados");
    expect(screen.getByRole("checkbox", { name: "Selecionar todos desta página" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos desta página" }));
    expect(screen.queryByTestId("selection-count")).toBeNull();

    await pickRow("Dani Rocha");
    expect(screen.getByRole("checkbox", { name: "Selecionar todos desta página" })).toHaveAttribute("aria-checked", "mixed");
    fireEvent.click(screen.getByRole("button", { name: "Limpar seleção" }));
    expect(screen.queryByTestId("selection-count")).toBeNull();
  });

  it("só liberados marcados: editar/regenerar/excluir ficam desabilitados com a explicação; o ZIP continua", async () => {
    mockApi(base());
    renderPage();
    await pickRow("Bia Lima");
    expect(screen.getByTestId("selection-hint")).toHaveTextContent("Nenhum rascunho marcado");
    for (const name of ["Editar selecionados…", "Regenerar…", "Excluir rascunhos"]) {
      expect(barButton(name)).toBeDisabled();
      expect(barButton(name)).toHaveAccessibleDescription(/Nenhum rascunho marcado/);
    }
    expect(barButton("Baixar ZIP dos selecionados")).toBeEnabled();
    expect(screen.queryByTestId("released-ignored")).toBeNull(); // nada a "ignorar": é só que não há rascunho
  });

  it("acima de 300: mensagens claras e ações desabilitadas (rascunhos acima do teto × ZIP acima do teto)", () => {
    const rows = (n: number, status: SelectedCertificate["status"], from: number): SelectedCertificate[] =>
      Array.from({ length: n }, (_, i) => ({ id: from + i, status, studentName: `A${from + i}`, title: "T" }));
    const noop = () => {};
    const props = { pageRows: 10, pageSelected: 0, onTogglePage: noop, onClear: noop, canEdit: true, canDelete: true, zipping: false, onEdit: noop, onRegenerate: noop, onDelete: noop, onZip: noop };

    const { unmount } = render(<SelectionBar {...props} summary={summarizeSelection(rows(301, "DRAFT", 1))} />);
    const draftsBar = screen.getByTestId("selection-bar");
    expect(within(draftsBar).getByTestId("selection-hint")).toHaveTextContent(/301 rascunhos marcados.*até 300/);
    expect(within(draftsBar).getByRole("button", { name: "Editar selecionados…" })).toBeDisabled();
    expect(within(draftsBar).getByRole("button", { name: "Excluir rascunhos" })).toBeDisabled();
    expect(within(draftsBar).getByRole("button", { name: "Baixar ZIP dos selecionados" })).toBeDisabled();
    expect(within(draftsBar).getByTestId("zip-limit")).toHaveTextContent(/301 certificados marcados.*no máximo 300/);
    unmount();

    // 250 rascunhos + 60 liberados: as ações de rascunho cabem (250), o ZIP (310) não
    render(<SelectionBar {...props} summary={summarizeSelection([...rows(250, "DRAFT", 1), ...rows(60, "RELEASED", 1000)])} />);
    expect(screen.getByRole("button", { name: "Editar selecionados…" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Baixar ZIP dos selecionados" })).toBeDisabled();
    expect(screen.getByTestId("released-ignored")).toHaveTextContent("60 liberados serão ignorados");
  });

  it("permissões: INSTRUTOR só baixa o ZIP; PROFESSOR edita e regenera mas não exclui", async () => {
    loginAs("INSTRUTOR");
    mockApi(base());
    const first = renderPage();
    await pickRow("Ana Souza");
    expect(screen.queryByRole("button", { name: "Editar selecionados…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Regenerar…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Excluir rascunhos" })).toBeNull();
    expect(barButton("Baixar ZIP dos selecionados")).toBeEnabled();
    first.unmount();

    loginAs("PROFESSOR");
    renderPage();
    await pickRow("Ana Souza");
    expect(barButton("Editar selecionados…")).toBeEnabled();
    expect(barButton("Regenerar…")).toBeEnabled();
    expect(within(bar()).queryByRole("button", { name: "Excluir rascunhos" })).toBeNull();
  });
});

describe("Editar selecionados (POST /certificates/bulk-update)", () => {
  it("sem nenhum campo marcado o botão fica desabilitado; só os rascunhos vão em `ids`", async () => {
    mockApi(base());
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Bia Lima");
    await pickRow("Dani Rocha");
    fireEvent.click(barButton("Editar selecionados…"));
    const dlg = await dialog("Editar selecionados");
    const confirm = within(dlg).getByRole("button", { name: /^Aplicar em/ });
    expect(confirm).toHaveTextContent("Aplicar em 2 rascunhos");
    expect(confirm).toBeDisabled();
    expect(within(dlg).getByTestId("bulk-edit-summary")).toHaveTextContent("Marque ao menos um campo para alterar.");
    expect(within(dlg).getByTestId("bulk-edit-summary")).toHaveTextContent("1 liberado será ignorado");
    // campos desabilitados até marcar
    expect(within(dlg).getByLabelText("Novo título")).toBeDisabled();
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o título" }));
    expect(within(dlg).getByLabelText("Novo título")).toBeEnabled();
    expect(confirm).toBeDisabled(); // marcado, mas vazio
    expect(within(dlg).getByRole("alert")).toHaveTextContent(/mínimo 2 caracteres/);
  });

  it("envia SÓ o que foi marcado: título, e depois evento 'Sem evento' (null) + corda + modelo + data", async () => {
    const calls = mockApi({
      ...base(),
      "POST /certificates/bulk-update": () => json(200, { updated: 2, skipped: [] }),
    });
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Dani Rocha");

    // 1) só o título
    fireEvent.click(barButton("Editar selecionados…"));
    let dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o título" }));
    fireEvent.change(within(dlg).getByLabelText("Novo título"), { target: { value: "  Batizado de Verão  " } });
    expect(within(dlg).getByTestId("bulk-edit-summary")).toHaveTextContent("Título → Batizado de Verão");
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 2 rascunhos" }));
    await waitFor(() => expect(posts(calls, "/certificates/bulk-update")).toHaveLength(1));
    expect(posts(calls, "/certificates/bulk-update")[0]!.body).toEqual({ ids: [1, 4], changes: { title: "Batizado de Verão" } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 certificados editados."));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByTestId("selection-count")).toBeNull(); // seleção limpa

    // 2) evento "sem evento", corda, modelo e data juntos
    await pickRow("Ana Souza");
    await pickRow("Dani Rocha");
    fireEvent.click(barButton("Editar selecionados…"));
    dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o evento" }));
    fireEvent.change(within(dlg).getByLabelText("Evento"), { target: { value: "none" } });
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar a corda destino" }));
    await within(dlg).findByRole("option", { name: "Sistema Angola — Corda Azul" });
    fireEvent.change(within(dlg).getByLabelText("Corda destino"), { target: { value: "12" } });
    fireEvent.click(within(dlg).getByRole("checkbox", { name: /Alterar o modelo/ }));
    await within(dlg).findByRole("option", { name: /Batizado Azul/ });
    fireEvent.change(within(dlg).getByLabelText("Modelo"), { target: { value: "6" } });
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar a data de emissão" }));
    fireEvent.change(within(dlg).getByLabelText("Nova data de emissão"), { target: { value: "2026-12-20" } });
    const summary = within(dlg).getByTestId("bulk-edit-summary");
    expect(summary).toHaveTextContent("Evento → Sem evento");
    expect(summary).toHaveTextContent("Corda destino → Sistema Angola — Corda Azul");
    expect(summary).toHaveTextContent("Modelo → Batizado Azul (o desenho é refeito)");
    expect(summary).toHaveTextContent("Data de emissão → 20/12/2026");
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 2 rascunhos" }));
    await waitFor(() => expect(posts(calls, "/certificates/bulk-update")).toHaveLength(2));
    expect(posts(calls, "/certificates/bulk-update")[1]!.body).toEqual({
      ids: [1, 4],
      changes: { eventId: null, toLevelId: 12, templateId: 6, issuedAt: "2026-12-20" },
    });
  });

  it("evento escolhido manda o id; corda 'Sem corda destino' manda null", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk-update": () => json(200, { updated: 1, skipped: [] }) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Editar selecionados…"));
    const dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o evento" }));
    expect(within(dlg).getByRole("button", { name: "Aplicar em 1 rascunho" })).toBeDisabled(); // marcado, mas não escolheu
    await within(dlg).findByRole("option", { name: /Workshop de Angola/ });
    fireEvent.change(within(dlg).getByLabelText("Evento"), { target: { value: "8" } });
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar a corda destino" }));
    fireEvent.change(within(dlg).getByLabelText("Corda destino"), { target: { value: "none" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 1 rascunho" }));
    await waitFor(() => expect(posts(calls, "/certificates/bulk-update")).toHaveLength(1));
    expect(posts(calls, "/certificates/bulk-update")[0]!.body).toEqual({ ids: [1], changes: { eventId: 8, toLevelId: null } });
  });

  it("ignorados: toast com as contagens e resultado AGRUPADO por motivo, com o nome de cada aluno; recarrega a lista", async () => {
    const calls = mockApi({
      ...base(),
      "POST /certificates/bulk-update": () =>
        json(200, {
          updated: 1,
          skipped: [
            { id: 4, reason: "LEVEL_INVALID", message: "A corda escolhida é de outro sistema de graduação." },
            { id: 1, reason: "RELEASED", message: "Certificado já liberado." },
          ],
        }),
    });
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Dani Rocha");
    await pickRow("Bia Lima");
    const before = listLoads(calls);
    fireEvent.click(barButton("Editar selecionados…"));
    const dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o título" }));
    fireEvent.change(within(dlg).getByLabelText("Novo título"), { target: { value: "Novo" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 2 rascunhos" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 certificado editado. 2 não foram alterados."));
    const result = await screen.findByTestId("batch-result");
    expect(within(result).getByTestId("batch-result-summary")).toHaveTextContent("1 certificado editado. 2 não foram alterados.");
    const released = within(result).getByTestId("skipped-RELEASED");
    expect(released).toHaveTextContent("Já liberados (1)");
    expect(released).toHaveTextContent("Ana Souza — Batizado");
    const level = within(result).getByTestId("skipped-LEVEL_INVALID");
    expect(level).toHaveTextContent("Corda de outro sistema de graduação (1)");
    expect(level).toHaveTextContent("Dani Rocha");
    // ordem fixa dos motivos: liberados primeiro
    const headings = within(result).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Já liberados (1)", "Corda de outro sistema de graduação (1)"]);
    expect(listLoads(calls)).toBeGreaterThan(before); // recarregou
    expect(screen.queryByTestId("selection-count")).toBeNull(); // limpou a seleção
    fireEvent.click(within(result).getAllByRole("button", { name: "Fechar" })[0]!); // o do rodapé (o X do canto também se chama Fechar)
    await waitFor(() => expect(screen.queryByTestId("batch-result")).toBeNull());
  });

  it("nada alterado (tudo ignorado): toast de erro com a explicação e o resultado abre", async () => {
    mockApi({
      ...base(),
      "POST /certificates/bulk-update": () => json(200, { updated: 0, skipped: [{ id: 1, reason: "DUPLICATE_EVENT", message: "x" }] }),
    });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Editar selecionados…"));
    const dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o título" }));
    fireEvent.change(within(dlg).getByLabelText("Novo título"), { target: { value: "Novo" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 1 rascunho" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Nenhum certificado foi editado. 1 não foi alterado."));
    expect(await screen.findByTestId("skipped-DUPLICATE_EVENT")).toHaveTextContent("Aluno já tem certificado neste evento (1)");
  });

  it.each([
    [409, { code: "BULK_LIMIT", message: "Limite" }, /no máximo 300/],
    [400, { message: "evento inválido" }, /evento, corda ou modelo inválido/],
    [403, { message: "Forbidden" }, /permissão/],
    [429, { message: "Too Many" }, /Aguarde um minuto/],
    [500, { message: "boom" }, /servidor não conseguiu/],
  ])("erro %i vira mensagem em português; o diálogo continua aberto e a seleção é mantida", async (status, body, expected) => {
    mockApi({ ...base(), "POST /certificates/bulk-update": () => json(status, body) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Editar selecionados…"));
    const dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o título" }));
    fireEvent.change(within(dlg).getByLabelText("Novo título"), { target: { value: "Novo" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 1 rascunho" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(expected)));
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("boom"));
    expect(screen.getByRole("dialog", { name: "Editar selecionados" })).toBeInTheDocument();
    expect(screen.getByTestId("selection-count")).toHaveTextContent("1 selecionado");
  });

  it("resposta fora do contrato (sem `updated`) não vira 'undefined': erro genérico em português", async () => {
    mockApi({ ...base(), "POST /certificates/bulk-update": () => json(200, { ok: true }) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Editar selecionados…"));
    const dlg = await dialog("Editar selecionados");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "Alterar o título" }));
    fireEvent.change(within(dlg).getByLabelText("Novo título"), { target: { value: "Novo" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aplicar em 1 rascunho" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não foi possível editar os certificados."));
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("Regenerar (POST /certificates/regenerate)", () => {
  it("padrão: mantém o modelo de cada certificado e recalcula as cordas; explica o que muda e o que NÃO muda", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/regenerate": () => json(200, { regenerated: 2, skipped: [] }) });
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Dani Rocha");
    await pickRow("Caio Antigo");
    fireEvent.click(barButton("Regenerar…"));
    const dlg = await dialog("Regenerar rascunhos");
    expect(within(dlg).getByRole("checkbox", { name: /Recalcular corda atual e próxima corda/ })).toBeChecked();
    expect(within(dlg).getByLabelText("Modelo")).toHaveValue("");
    expect(within(dlg).getByRole("option", { name: "Manter o modelo de cada certificado" })).toBeInTheDocument();
    const explain = within(dlg).getByTestId("regen-explain");
    expect(explain).toHaveTextContent("O que muda");
    expect(explain).toHaveTextContent(/O que não muda:.*título, data de emissão, evento/);
    expect(dlg).toHaveTextContent("1 liberado será ignorado");
    fireEvent.click(within(dlg).getByRole("button", { name: "Regenerar 2 rascunhos" }));
    await waitFor(() => expect(posts(calls, "/certificates/regenerate")).toHaveLength(1));
    expect(posts(calls, "/certificates/regenerate")[0]!.body).toEqual({ ids: [1, 4], recalculateLevels: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 rascunhos regenerados."));
    expect(screen.queryByTestId("batch-result")).toBeNull(); // sem ignorados: só o toast
  });

  it("outro modelo e sem recalcular as cordas: templateId e recalculateLevels=false", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/regenerate": () => json(200, { regenerated: 1, skipped: [] }) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Regenerar…"));
    const dlg = await dialog("Regenerar rascunho");
    await within(dlg).findByRole("option", { name: /Batizado Azul/ });
    fireEvent.change(within(dlg).getByLabelText("Modelo"), { target: { value: "6" } });
    fireEvent.click(within(dlg).getByRole("checkbox", { name: /Recalcular corda atual/ }));
    expect(within(dlg).getByTestId("regen-levels-off")).toHaveTextContent("corda destino de cada rascunho é mantida");
    fireEvent.click(within(dlg).getByRole("button", { name: "Regenerar 1 rascunho" }));
    await waitFor(() => expect(posts(calls, "/certificates/regenerate")).toHaveLength(1));
    expect(posts(calls, "/certificates/regenerate")[0]!.body).toEqual({ ids: [1], templateId: 6, recalculateLevels: false });
  });

  it("ação 'Regenerar' da linha (rascunho): regenera só aquele, sem mexer na seleção; liberado não tem a ação", async () => {
    const calls = mockApi({
      ...base(),
      "POST /certificates/regenerate": () => json(200, { regenerated: 0, skipped: [{ id: 1, reason: "TEMPLATE_INVALID", message: "x" }] }),
    });
    renderPage();
    await pickRow("Dani Rocha"); // seleção independente da ação da linha
    await expectMenuAction("Regenerar", await rowOf("Ana Souza"));
    expect(queryMenuAction("Regenerar", await rowOf("Bia Lima"))).toBeNull();
    expect(queryMenuAction("Regenerar", await rowOf("Caio Antigo"))).toBeNull();

    await clickMenuAction("Regenerar", await rowOf("Ana Souza"));
    const dlg = await dialog("Regenerar rascunho");
    fireEvent.click(within(dlg).getByRole("button", { name: "Regenerar 1 rascunho" }));
    await waitFor(() => expect(posts(calls, "/certificates/regenerate")).toHaveLength(1));
    expect(posts(calls, "/certificates/regenerate")[0]!.body).toEqual({ ids: [1], recalculateLevels: true });
    expect(await screen.findByTestId("skipped-TEMPLATE_INVALID")).toHaveTextContent("Ana Souza — Batizado");
    expect(screen.getByTestId("selection-count")).toHaveTextContent("1 selecionado"); // Dani continua marcada
  });

  it("erro 429 vira mensagem em português", async () => {
    mockApi({ ...base(), "POST /certificates/regenerate": () => json(429, { message: "Too Many Requests" }) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Regenerar…"));
    const dlg = await dialog("Regenerar rascunho");
    fireEvent.click(within(dlg).getByRole("button", { name: "Regenerar 1 rascunho" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Aguarde um minuto/)));
  });
});

describe("Excluir rascunhos (POST /certificates/bulk-delete)", () => {
  it("confirma com a contagem e os liberados mantidos; só os rascunhos vão em `ids`", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk-delete": () => json(200, { deleted: 2, skipped: [] }) });
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Dani Rocha");
    await pickRow("Bia Lima");
    fireEvent.click(barButton("Excluir rascunhos"));
    const dlg = await screen.findByRole("alertdialog");
    expect(within(dlg).getByText("Excluir 2 rascunhos?")).toBeInTheDocument();
    expect(dlg).toHaveTextContent("Não dá para desfazer.");
    expect(dlg).toHaveTextContent("1 liberado será mantido");
    expect(posts(calls, "/certificates/bulk-delete")).toHaveLength(0); // nada antes de confirmar
    fireEvent.click(within(dlg).getByRole("button", { name: "Excluir 2 rascunhos" }));
    await waitFor(() => expect(posts(calls, "/certificates/bulk-delete")).toHaveLength(1));
    expect(posts(calls, "/certificates/bulk-delete")[0]!.body).toEqual({ ids: [1, 4] });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 rascunhos excluídos."));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.queryByTestId("selection-count")).toBeNull();
  });

  it("liberado que o servidor recusou (corrida) aparece em 'Já liberados' no resultado", async () => {
    mockApi({
      ...base(),
      "POST /certificates/bulk-delete": () => json(200, { deleted: 1, skipped: [{ id: 1, reason: "RELEASED", message: "Já liberado." }] }),
    });
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Dani Rocha");
    fireEvent.click(barButton("Excluir rascunhos"));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Excluir 2 rascunhos" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 rascunho excluído. 1 não foi excluído."));
    expect(await screen.findByTestId("skipped-RELEASED")).toHaveTextContent("Ana Souza — Batizado");
  });

  it("erro 403: mensagem em português e a confirmação continua aberta; Cancelar não chama o servidor", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk-delete": () => json(403, { message: "Forbidden resource" }) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Excluir rascunhos"));
    let dlg = await screen.findByRole("alertdialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "Excluir 1 rascunho" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Você não tem permissão para esta ação."));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(posts(calls, "/certificates/bulk-delete")).toHaveLength(1);
    dlg = undefined as never;
  });
});

describe("Editar UM rascunho (PATCH /certificates/:id)", () => {
  it("rascunho abre o diálogo completo; só o que mudou vai no PATCH (título)", async () => {
    const calls = mockApi({ ...base(), "PATCH /certificates/1": () => json(200, { ...certs[0], title: "Novo título" }) });
    renderPage();
    fireEvent.click(within(await rowOf("Ana Souza")).getByRole("button", { name: "Editar" }));
    const dlg = await dialog("Editar rascunho");
    expect(within(dlg).getByLabelText("Título")).toHaveValue("Batizado");
    expect(within(dlg).getByLabelText("Data de emissão")).toHaveValue("2026-12-05");
    expect(within(dlg).getByLabelText("Evento")).toHaveValue("7");
    expect(within(dlg).getByLabelText("Corda destino")).toHaveValue("11");
    expect(within(dlg).getByLabelText("Modelo")).toHaveValue(""); // manter o atual
    const save = within(dlg).getByRole("button", { name: "Salvar" });
    expect(save).toBeDisabled(); // nada mudou
    fireEvent.change(within(dlg).getByLabelText("Título"), { target: { value: "Novo título" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(patches(calls)[0]!.path).toBe("/certificates/1");
    expect(patches(calls)[0]!.body).toEqual({ title: "Novo título" });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Certificado atualizado."));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("evento, corda destino ('sem corda' = null) e modelo juntos; sem as chaves que não mudaram", async () => {
    const calls = mockApi({ ...base(), "PATCH /certificates/1": () => json(200, certs[0]) });
    renderPage();
    fireEvent.click(within(await rowOf("Ana Souza")).getByRole("button", { name: "Editar" }));
    const dlg = await dialog("Editar rascunho");
    await within(dlg).findByRole("option", { name: /Workshop de Angola/ });
    await within(dlg).findByRole("option", { name: /Batizado Azul/ });
    fireEvent.change(within(dlg).getByLabelText("Evento"), { target: { value: "8" } });
    fireEvent.change(within(dlg).getByLabelText("Corda destino"), { target: { value: "none" } });
    fireEvent.change(within(dlg).getByLabelText("Modelo"), { target: { value: "6" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(patches(calls)[0]!.body).toEqual({ eventId: 8, toLevelId: null, templateId: 6 });
  });

  it("CERTIFICATE_RELEASED (409): mensagem clara e o diálogo continua aberto", async () => {
    mockApi({ ...base(), "PATCH /certificates/1": () => json(409, { code: "CERTIFICATE_RELEASED", message: "Certificado já liberado." }) });
    renderPage();
    fireEvent.click(within(await rowOf("Ana Souza")).getByRole("button", { name: "Editar" }));
    const dlg = await dialog("Editar rascunho");
    fireEvent.change(within(dlg).getByLabelText("Título"), { target: { value: "Outro" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/já foi liberado: a corda, o evento e o modelo só podem ser alterados em rascunho/)));
    expect(screen.getByRole("dialog", { name: "Editar rascunho" })).toBeInTheDocument();
  });

  it("título curto bloqueia o Salvar com a mensagem", async () => {
    mockApi(base());
    renderPage();
    fireEvent.click(within(await rowOf("Ana Souza")).getByRole("button", { name: "Editar" }));
    const dlg = await dialog("Editar rascunho");
    fireEvent.change(within(dlg).getByLabelText("Título"), { target: { value: "a" } });
    expect(within(dlg).getByRole("alert")).toHaveTextContent(/mínimo 2 caracteres/);
    expect(within(dlg).getByRole("button", { name: "Salvar" })).toBeDisabled();
  });

  it("certificado LIBERADO continua com o diálogo de antes (sem evento/corda/modelo)", async () => {
    mockApi(base());
    renderPage();
    fireEvent.click(within(await rowOf("Bia Lima")).getByRole("button", { name: "Editar" }));
    const dlg = await dialog("Editar certificado");
    expect(within(dlg).getByLabelText("Título")).toBeInTheDocument();
    expect(within(dlg).queryByLabelText("Modelo")).toBeNull();
    expect(within(dlg).queryByLabelText("Corda destino")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Editar rascunho" })).toBeNull();
  });

  it("liberado não ganha 'Regenerar'; a exclusão por linha (Apagar) segue a mesma", async () => {
    mockApi(base());
    renderPage();
    await expectMenuAction("Apagar", await rowOf("Ana Souza"));
    expect(queryMenuAction("Regenerar", await rowOf("Bia Lima"))).toBeNull();
  });
});

describe("Baixar ZIP dos selecionados (GET /certificates/export?ids=)", () => {
  const zip = (headers: Record<string, string> = {}) =>
    new Response(new Blob(["PK"], { type: "application/zip" }), {
      status: 200,
      headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="certificados-selecao.zip"', ...headers },
    });

  it("manda os ids marcados (rascunhos e liberados) com versao=gerado, por blob autenticado, e mostra o resumo", async () => {
    const calls = mockApi({
      ...base(),
      "GET /certificates/export": () => zip({ "X-Certificates-Included": "3", "X-Certificates-Skipped": "0" }),
    });
    renderPage();
    await pickRow("Ana Souza");
    await pickRow("Bia Lima");
    await pickRow("Caio Antigo");
    fireEvent.click(barButton("Baixar ZIP dos selecionados"));
    await waitFor(() => expect(downloads).toEqual(["certificados-selecao.zip"]));
    const call = calls.find((c) => c.path === "/certificates/export")!;
    expect(call.query.get("ids")).toBe("1,2,3");
    expect(call.query.get("versao")).toBe("gerado");
    expect(call.headers["Authorization"]).toBe("Bearer tok");
    expect(toast.success).toHaveBeenCalledWith("ZIP baixado: 3 incluídos, nenhum ficou de fora.");
    // baixar não limpa a seleção
    expect(screen.getByTestId("selection-count")).toHaveTextContent("3 selecionados");
  });

  it("erro 409 BULK_LIMIT e 429 viram mensagem em português; nenhum download", async () => {
    mockApi({ ...base(), "GET /certificates/export": () => json(409, { code: "BULK_LIMIT", message: "x" }) });
    renderPage();
    await pickRow("Ana Souza");
    fireEvent.click(barButton("Baixar ZIP dos selecionados"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/até 300 certificados/)));
    expect(downloads).toHaveLength(0);
  });
});

describe("No celular (cartões)", () => {
  it("o cartão traz a caixa de seleção; a barra aparece e os botões empilham", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    mockApi(base());
    renderPage();
    const cards = await screen.findAllByTestId("auto-card");
    const ana = cards.find((c) => within(c).queryByText("Ana Souza"))!;
    fireEvent.click(within(ana).getByRole("checkbox", { name: "Selecionar Ana Souza" }));
    expect(screen.getByTestId("selection-count")).toHaveTextContent("1 selecionado · 1 rascunho · 0 liberados");
    const buttons = within(bar()).getAllByRole("button");
    expect(buttons.map((b) => b.textContent!.trim())).toEqual(
      expect.arrayContaining(["Editar selecionados…", "Regenerar…", "Excluir rascunhos", "Baixar ZIP dos selecionados"]),
    );
    expect(screen.getByTestId("selection-actions").className).toContain("grid-cols-2"); // 2 colunas no celular, não 4 botões empilhados
    // as ações do cartão de rascunho
    const actions = within(ana).getByTestId("auto-card-actions");
    expect(within(actions).getByRole("button", { name: "Editar" })).toBeInTheDocument();
    await expectMenuAction("Regenerar", ana);
  });
});
