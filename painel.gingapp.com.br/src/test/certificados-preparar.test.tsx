import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { clearSession, loginAs } from "./login-as";
import { PrepararPage } from "@/modules/certificados/preparar";
import {
  buildBulkPayload,
  prepareProblem,
  rowStateOf,
  skipReasonLabel,
  sortLevels,
} from "@/modules/certificados/preparar/prepare-utils";
import {
  bulkErrorMessage,
  candidatesPath,
  sortEventsForCertificates,
  type Candidate,
  type PrepareLevel,
} from "@/modules/certificados/api";
import { ApiError } from "@/lib/api";
import type { EventItem } from "@/modules/eventos/types";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const VERDE: PrepareLevel = { id: 10, name: "Corda Verde", order: 2, style: "SOLID", colors: ["#16a34a"], graduationSystemId: 1 };
const VERDE_AMARELA: PrepareLevel = { id: 11, name: "Corda Verde e Amarela", order: 3, style: "SPLIT", colors: ["#16a34a", "#facc15"], graduationSystemId: 1 };
const AZUL: PrepareLevel = { id: 12, name: "Corda Azul", order: 4, style: "SOLID", colors: ["#2563eb"], graduationSystemId: 1 };
const LEVELS = [AZUL, VERDE, VERDE_AMARELA]; // fora de ordem de propósito

const EVENT = { id: 7, title: "Batizado 2026", date: "2026-12-05T13:00:00.000Z", type: "BATIZADO" };
const WORKSHOP = { id: 8, title: "Workshop de Angola", date: "2026-10-01T13:00:00.000Z", type: "WORKSHOP" };
const events = [WORKSHOP, EVENT] as unknown as EventItem[];

const candidate = (over: Partial<Candidate> & Pick<Candidate, "studentId" | "name">): Candidate => ({
  nickname: null,
  fullName: null,
  photo: null,
  participantStatus: "CONFIRMED",
  currentLevel: null,
  suggestedNextLevel: null,
  existingCertificateId: null,
  ...over,
});

const ANA = candidate({ studentId: 1, name: "Ana Souza", nickname: "Aninha", fullName: "Ana Maria de Souza", currentLevel: VERDE, suggestedNextLevel: VERDE_AMARELA });
const BIA = candidate({ studentId: 2, name: "Bia Lima" });
const CAIO = candidate({ studentId: 3, name: "Caio Lopes", currentLevel: VERDE, suggestedNextLevel: VERDE_AMARELA, existingCertificateId: 55 });
const ITEMS = [ANA, BIA, CAIO];

type Call = { method: string; path: string; query: URLSearchParams; body: unknown };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

function mockApi(routes: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const [path = "", search = ""] = url.replace(/^https?:\/\/[^/]+\/api/, "").split("?");
      const method = init.method ?? "GET";
      const call: Call = { method, path, query: new URLSearchParams(search), body: init.body ? JSON.parse(init.body as string) : undefined };
      calls.push(call);
      const handler = routes[`${method} ${path}`];
      return Promise.resolve(handler ? handler(call) : json(404, { message: `sem rota ${method} ${path}` }));
    }),
  );
  return calls;
}

const STUDENTS = [
  { id: 2, name: "Bia Lima", status: "ACTIVE" },
  { id: 1, name: "Ana Souza", status: "ACTIVE" },
];

const base = (items: Candidate[] = ITEMS) => ({
  "GET /events": () => json(200, events, { "X-Total-Count": "2" }),
  "GET /certificate-templates": () =>
    json(200, [{ id: 3, name: "Batizado clássico", purpose: "BATIZADO", isDefault: false, orientation: "landscape", updatedAt: "2026-01-01T00:00:00.000Z" }]),
  "GET /certificates/prepare/candidates": (c: Call) =>
    json(200, {
      event: c.query.get("eventId") ? EVENT : null,
      items: c.query.get("studentIds")
        ? items.filter((i) => c.query.get("studentIds")!.split(",").includes(String(i.studentId)))
        : items,
      levels: LEVELS,
    }),
  "GET /students": () => json(200, STUDENTS, { "X-Total-Count": "2" }),
});

function renderPage(props: { onBack?: () => void; onOpenList?: (eventId: number | null) => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PrepararPage {...props} />
    </QueryClientProvider>,
  );
}

async function chooseEvent(id = "7") {
  await waitFor(() => expect(within(screen.getByLabelText("Evento")).getAllByRole("option").length).toBeGreaterThan(1));
  fireEvent.change(screen.getByLabelText("Evento"), { target: { value: id } });
}

const bulkCalls = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === "/certificates/bulk");
const createButton = () => screen.getByRole("button", { name: /Criar (rascunhos|e liberar)|Criando/ });

beforeEach(() => {
  loginAs("MESTRE");
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 }); // tabela (>= 1100 px)
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
});

describe("prepare-utils", () => {
  it("rowStateOf: marcado e com a corda sugerida por padrão; 'já existe' nunca marca; escolha do usuário vale", () => {
    expect(rowStateOf(ANA, {})).toEqual({ selectable: true, selected: true, toLevelId: 11 });
    expect(rowStateOf(BIA, {})).toEqual({ selectable: true, selected: true, toLevelId: null });
    expect(rowStateOf(CAIO, {})).toEqual({ selectable: false, selected: false, toLevelId: 11 });
    expect(rowStateOf(CAIO, { 3: { selected: true } }).selected).toBe(false); // nem forçando
    expect(rowStateOf(ANA, { 1: { selected: false, toLevelId: 10 } })).toEqual({ selectable: true, selected: false, toLevelId: 10 });
    expect(rowStateOf(ANA, { 1: { toLevelId: null } }).toLevelId).toBeNull(); // "Sem corda" escolhido de propósito
  });

  it("buildBulkPayload: corpo exato (rascunho por padrão, só marcados, toLevelId só quando há corda, vazios omitidos)", () => {
    expect(
      buildBulkPayload({ title: "  Batizado 2026 ", eventId: 7, templateId: "", issuedAt: "", release: false, items: ITEMS, overrides: {} }),
    ).toEqual({
      title: "Batizado 2026",
      eventId: 7,
      status: "DRAFT",
      items: [{ studentId: 1, toLevelId: 11 }, { studentId: 2 }],
    });
    expect(
      buildBulkPayload({
        title: "T",
        eventId: null,
        templateId: "3",
        issuedAt: "2026-12-05",
        release: true,
        items: ITEMS,
        overrides: { 1: { selected: false }, 2: { toLevelId: 12 } },
      }),
    ).toEqual({ title: "T", templateId: 3, issuedAt: "2026-12-05", status: "RELEASED", items: [{ studentId: 2, toLevelId: 12 }] });
  });

  it("prepareProblem: título, evento, ninguém marcado e mais de 300", () => {
    const ok = { title: "Ab", needsEvent: true, eventId: 7, selected: 3 };
    expect(prepareProblem(ok)).toBeNull();
    expect(prepareProblem({ ...ok, title: " A " })).toBe("title");
    expect(prepareProblem({ ...ok, eventId: null })).toBe("event");
    expect(prepareProblem({ ...ok, needsEvent: false, eventId: null })).toBeNull();
    expect(prepareProblem({ ...ok, selected: 0 })).toBe("none");
    expect(prepareProblem({ ...ok, selected: 300 })).toBeNull();
    expect(prepareProblem({ ...ok, selected: 301 })).toBe("limit");
  });

  it("skipReasonLabel: código conhecido vira frase, texto já em português passa, desconhecido cita o código", () => {
    expect(skipReasonLabel("ALREADY_EXISTS")).toBe("Já existe um certificado deste evento para o aluno.");
    expect(skipReasonLabel("student_not_found")).toBe("Aluno não encontrado neste grupo.");
    expect(skipReasonLabel("Aluno fora da unidade do professor.")).toBe("Aluno fora da unidade do professor.");
    expect(skipReasonLabel("XPTO")).toBe("Não foi possível criar (XPTO).");
  });

  it("sortLevels ordena pelo sistema e pela ordem; candidatesPath e erros", () => {
    expect(sortLevels(LEVELS).map((l) => l.name)).toEqual(["Corda Verde", "Corda Verde e Amarela", "Corda Azul"]);
    expect(candidatesPath({ eventId: 7 })).toBe("/certificates/prepare/candidates?eventId=7");
    expect(candidatesPath({ studentIds: [1, 2, 3] })).toBe("/certificates/prepare/candidates?studentIds=1,2,3");
    expect(bulkErrorMessage(new ApiError("x", 409, "BULK_LIMIT"))).toMatch(/300/);
    expect(bulkErrorMessage(new ApiError("Sem permissão", 403))).toMatch(/permissão/);
  });

  it("sortEventsForCertificates: batizados primeiro, mais recentes antes dentro de cada grupo", () => {
    const list = [
      { id: 1, type: "WORKSHOP", date: "2026-10-01T00:00:00.000Z" },
      { id: 2, type: "BATIZADO", date: "2026-05-01T00:00:00.000Z" },
      { id: 3, type: "BATIZADO", date: "2026-12-01T00:00:00.000Z" },
      { id: 4, type: "FESTIVAL", date: "2026-11-01T00:00:00.000Z" },
    ] as EventItem[];
    expect(sortEventsForCertificates(list).map((e) => e.id)).toEqual([3, 2, 4, 1]);
  });
});

describe("PrepararPage: escolher o evento", () => {
  it("lista os eventos com batizados primeiro (grupo próprio) e busca pelo nome no servidor", async () => {
    const calls = mockApi(base());
    renderPage();
    await waitFor(() => expect(within(screen.getByLabelText("Evento")).getAllByRole("option").length).toBeGreaterThan(1));
    const select = screen.getByLabelText("Evento");
    const groups = within(select).getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("label"))).toEqual(["Batizados", "Outros eventos"]);
    expect(within(groups[0]!).getByRole("option", { name: "Batizado 2026 — 05/12/2026" })).toBeInTheDocument();
    expect(within(groups[1]!).getByRole("option", { name: /Workshop de Angola — 01\/10\/2026 \(Workshop\)/ })).toBeInTheDocument();
    expect(screen.getByTestId("candidates-hint")).toHaveTextContent("Escolha um evento");

    fireEvent.change(screen.getByLabelText("Buscar evento"), { target: { value: "batiz" } });
    await waitFor(() => expect(calls.filter((c) => c.path === "/events").at(-1)!.query.get("q")).toBe("batiz"));
    expect(calls.filter((c) => c.path === "/events").every((c) => c.query.get("limit") === "200")).toBe(true);
  });

  it("ao escolher o evento busca os candidatos, preenche o título e mostra foto/nome/apelido/nome completo, corda atual e a corda sugerida", async () => {
    const calls = mockApi(base());
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    expect(calls.filter((c) => c.path === "/certificates/prepare/candidates").at(-1)!.query.get("eventId")).toBe("7");
    expect(screen.getByLabelText("Título")).toHaveValue("Batizado 2026");

    const rows = screen.getAllByTestId("candidate-row");
    expect(rows).toHaveLength(3);
    const ana = rows[0]!;
    expect(within(ana).getByText("Ana Souza")).toBeInTheDocument();
    expect(within(ana).getByTestId("candidate-nickname")).toHaveTextContent("Apelido: Aninha");
    expect(within(ana).getByTestId("candidate-fullname")).toHaveTextContent("Ana Maria de Souza");
    expect(within(ana).getByTestId("student-avatar")).toBeInTheDocument();
    expect(within(ana).getByTestId("rope-chip")).toHaveTextContent("Corda Verde"); // corda atual, desenhada
    expect(within(ana).getByTestId("rope-chip").querySelector("svg[data-rope]")).not.toBeNull();
    const levelSelect = within(ana).getByLabelText("Corda que vai receber: Ana Souza") as HTMLSelectElement;
    expect(levelSelect.value).toBe("11"); // default = suggestedNextLevel
    expect(within(levelSelect).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Sem corda",
      "Corda Verde",
      "Corda Verde e Amarela",
      "Corda Azul",
    ]);
    // Bia não tem corda sugerida: "Sem corda"
    expect((within(rows[1]!).getByLabelText("Corda que vai receber: Bia Lima") as HTMLSelectElement).value).toBe("");
    expect(within(rows[1]!).queryByTestId("candidate-nickname")).toBeNull();
  });

  it("'já existe' vem desabilitado, não marcado e fora da contagem", async () => {
    mockApi(base());
    renderPage();
    await chooseEvent();
    await screen.findByText("Caio Lopes");
    const caio = screen.getAllByTestId("candidate-row")[2]!;
    expect(within(caio).getByTestId("exists-badge")).toHaveTextContent("Já existe");
    const box = within(caio).getByRole("checkbox", { name: "Selecionar Caio Lopes" });
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute("aria-checked", "false");
    expect(within(caio).getByLabelText("Corda que vai receber: Caio Lopes")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Selecionar Ana Souza" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("selected-count")).toHaveTextContent("2 alunos marcados");
    expect(screen.getByText(/1 aluno já tem certificado deste evento/)).toBeInTheDocument();
  });

  it("evento sem participantes com cadastro de aluno mostra o aviso; erro dos candidatos mostra a mensagem e tenta de novo", async () => {
    let fail = true;
    mockApi({
      ...base([]),
      "GET /certificates/prepare/candidates": () =>
        fail ? json(500, { message: "Falha ao buscar candidatos." }) : json(200, { event: EVENT, items: [], levels: LEVELS }),
    });
    renderPage();
    await chooseEvent();
    expect(await screen.findByTestId("candidates-error")).toHaveTextContent("Falha ao buscar candidatos.");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByTestId("candidates-empty")).toHaveTextContent(/Convidados sem aluno ficam de fora/);
  });
});

describe("PrepararPage: criar rascunhos", () => {
  it("POST /certificates/bulk com o corpo EXATO (status DRAFT, só marcados, corda sugerida, sem modelo/data)", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk": () => json(201, { created: [{ id: 9, studentId: 1 }, { id: 10, studentId: 2 }], skipped: [] }) });
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    expect(createButton()).toHaveTextContent("Criar rascunhos");
    fireEvent.click(createButton());
    await waitFor(() => expect(bulkCalls(calls)).toHaveLength(1));
    expect(bulkCalls(calls)[0]!.body).toEqual({
      title: "Batizado 2026",
      eventId: 7,
      status: "DRAFT",
      items: [{ studentId: 1, toLevelId: 11 }, { studentId: 2 }],
    });
  });

  it("respeita o que o usuário mudou: desmarcar, trocar a corda, modelo, data e título", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk": () => json(201, { created: [{ id: 9, studentId: 1 }], skipped: [] }) });
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar Bia Lima" }));
    fireEvent.change(screen.getByLabelText("Corda que vai receber: Ana Souza"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "  Batizado de Natal " } });
    fireEvent.change(screen.getByLabelText("Data de emissão (opcional)"), { target: { value: "2026-12-05" } });
    await waitFor(() => expect(within(screen.getByLabelText(/Modelo do certificado/)).getAllByRole("option").length).toBeGreaterThan(1));
    fireEvent.change(screen.getByLabelText(/Modelo do certificado/), { target: { value: "3" } });
    expect(screen.getByTestId("selected-count")).toHaveTextContent("1 aluno marcado");
    fireEvent.click(createButton());
    await waitFor(() => expect(bulkCalls(calls)).toHaveLength(1));
    expect(bulkCalls(calls)[0]!.body).toEqual({
      title: "Batizado de Natal",
      eventId: 7,
      templateId: 3,
      issuedAt: "2026-12-05",
      status: "DRAFT",
      items: [{ studentId: 1, toLevelId: 12 }],
    });
  });

  it("'Marcar todos' desmarca e marca de novo; sem ninguém marcado o botão fica desabilitado com o motivo", async () => {
    mockApi(base());
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    const all = screen.getByRole("checkbox", { name: "Marcar todos" });
    expect(all).toHaveAttribute("aria-checked", "true");
    fireEvent.click(all);
    expect(screen.getByRole("checkbox", { name: "Selecionar Ana Souza" })).toHaveAttribute("aria-checked", "false");
    // 'já existe' continua desmarcado e desabilitado
    expect(screen.getByRole("checkbox", { name: "Selecionar Caio Lopes" })).toHaveAttribute("aria-checked", "false");
    expect(createButton()).toBeDisabled();
    expect(screen.getByTestId("prepare-problem")).toHaveTextContent("Marque ao menos um aluno.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Marcar todos" }));
    expect(screen.getByTestId("selected-count")).toHaveTextContent("2 alunos marcados");
    expect(createButton()).toBeEnabled();
  });

  it("título vazio e mais de 300 marcados bloqueiam o envio", async () => {
    const many = Array.from({ length: 301 }, (_, i) => candidate({ studentId: 100 + i, name: `Aluno ${String(i + 1).padStart(3, "0")}` }));
    mockApi(base(many));
    renderPage();
    await chooseEvent();
    await screen.findByText("Aluno 001");
    expect(screen.getByTestId("selected-count")).toHaveTextContent("301 alunos marcados");
    expect(createButton()).toBeDisabled();
    expect(screen.getByTestId("prepare-problem")).toHaveTextContent(/no máximo 300/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar Aluno 301" }));
    expect(createButton()).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: " " } });
    expect(createButton()).toBeDisabled();
    expect(screen.getByTestId("prepare-problem")).toHaveTextContent("Informe o título");
  }, 30_000); // 301 linhas renderizadas: sob a carga do gate passava de 5 s

  it("'Já liberar' começa DESMARCADO; ao ligar avisa e envia status RELEASED", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk": () => json(201, { created: [{ id: 9, studentId: 1 }], skipped: [] }) });
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    const toggle = screen.getByRole("switch", { name: "Já liberar para os alunos" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByTestId("release-warning")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId("release-warning")).toHaveTextContent(/aparecem no app dos alunos assim que forem criados/);
    expect(createButton()).toHaveTextContent("Criar e liberar");
    fireEvent.click(createButton());
    await waitFor(() => expect(bulkCalls(calls)).toHaveLength(1));
    expect((bulkCalls(calls)[0]!.body as { status: string }).status).toBe("RELEASED");
    expect(await screen.findByTestId("result-created")).toHaveTextContent("1 certificado criado e liberado.");
  });

  it("resultado: criados, ignorados com o motivo em português, link para a lista do evento e 'preparar outro lote'", async () => {
    const onOpenList = vi.fn();
    const calls = mockApi({
      ...base(),
      "POST /certificates/bulk": () =>
        json(201, {
          created: [{ id: 9, studentId: 1 }],
          skipped: [
            { studentId: 2, reason: "ALREADY_EXISTS" },
            { studentId: 99, reason: "Aluno fora da unidade do professor." },
          ],
        }),
    });
    renderPage({ onOpenList });
    await chooseEvent();
    await screen.findByText("Ana Souza");
    fireEvent.click(createButton());
    expect(await screen.findByTestId("result-created")).toHaveTextContent("1 certificado criado como rascunho.");
    const skipped = screen.getByTestId("result-skipped");
    expect(skipped).toHaveTextContent("2 alunos ignorados");
    expect(within(skipped).getByText(/Bia Lima/).closest("li")).toHaveTextContent("Já existe um certificado deste evento para o aluno.");
    expect(within(skipped).getByText(/Aluno #99/).closest("li")).toHaveTextContent("Aluno fora da unidade do professor.");
    fireEvent.click(screen.getByRole("button", { name: /Ver na lista deste evento/ }));
    expect(onOpenList).toHaveBeenCalledWith(7);

    const before = calls.filter((c) => c.path === "/certificates/prepare/candidates").length;
    fireEvent.click(screen.getByRole("button", { name: "Preparar outro lote" }));
    expect(await screen.findByTestId("selected-count")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.path === "/certificates/prepare/candidates").length).toBeGreaterThan(before));
  });

  it("erro 409 BULK_LIMIT e erro de rede viram mensagem em português e mantêm a tela", async () => {
    mockApi({ ...base(), "POST /certificates/bulk": () => json(409, { statusCode: 409, code: "BULK_LIMIT", message: "x" }) });
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    fireEvent.click(createButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/no máximo 300/)));
    expect(screen.getByTestId("selected-count")).toBeInTheDocument();
  });
});

describe("PrepararPage: alunos avulsos", () => {
  it("adiciona alunos, busca candidatos por studentIds ordenados e envia sem eventId (título obrigatório)", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/bulk": () => json(201, { created: [{ id: 9, studentId: 1 }, { id: 10, studentId: 2 }], skipped: [] }) });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Alunos avulsos" }));
    expect(screen.getByTestId("candidates-hint")).toHaveTextContent("Adicione alunos");
    const results = await screen.findByTestId("student-multi-results");
    fireEvent.click(await within(results).findByRole("checkbox", { name: /Bia Lima/ }));
    fireEvent.click(within(results).getByRole("checkbox", { name: /Ana Souza/ }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === "/certificates/prepare/candidates").at(-1)!.query.get("studentIds")).toBe("1,2"),
    );
    expect(calls.filter((c) => c.path === "/certificates/prepare/candidates").at(-1)!.query.has("eventId")).toBe(false);
    await screen.findAllByTestId("candidate-row");
    expect(createButton()).toBeDisabled(); // título vazio
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Participação" } });
    fireEvent.click(createButton());
    await waitFor(() => expect(bulkCalls(calls)).toHaveLength(1));
    expect(bulkCalls(calls)[0]!.body).toEqual({
      title: "Participação",
      status: "DRAFT",
      items: [{ studentId: 1, toLevelId: 11 }, { studentId: 2 }],
    });
  });
});

describe("PrepararPage: permissões e responsivo", () => {
  it("INSTRUTOR (só leitura) vê o aviso e nenhum formulário", () => {
    loginAs("INSTRUTOR");
    mockApi(base());
    renderPage();
    expect(screen.getByRole("note")).toHaveTextContent(/não tem permissão para criar certificados/);
    expect(screen.queryByLabelText("Evento")).toBeNull();
    expect(screen.queryByRole("button", { name: /Criar rascunhos/ })).toBeNull();
  });

  it("PROFESSOR cria", async () => {
    loginAs("PROFESSOR");
    mockApi(base());
    renderPage();
    expect(await screen.findByLabelText("Evento")).toBeInTheDocument();
  });

  it("desktop: tabela com cabeçalhos; celular (390): cartões, sem tabela, alvos de 44 px", async () => {
    mockApi(base());
    const desktop = renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["", "Aluno", "Corda atual", "Corda que vai receber", "Situação"]);
    desktop.unmount();

    // tablet com o menu lateral aberto (800 px): a tabela não cabe, então também são cartões
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 800 });
    const tablet = renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByTestId("candidate-card")).toHaveLength(3);
    tablet.unmount();

    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    renderPage();
    await chooseEvent();
    await screen.findByText("Ana Souza");
    expect(screen.queryByRole("table")).toBeNull();
    const cards = screen.getAllByTestId("candidate-card");
    expect(cards).toHaveLength(3);
    const ana = cards[0]!;
    expect(within(ana).getByText("Corda atual")).toBeInTheDocument();
    expect(within(ana).getByText("Corda que vai receber")).toBeInTheDocument();
    // alvos de toque: o seletor de corda e o botão principal têm 44 px (h-11) e a caixa de seleção mora num quadrado de 44 px
    expect(within(ana).getByLabelText("Corda que vai receber: Ana Souza").className).toContain("h-11");
    expect(within(ana).getByRole("checkbox", { name: "Selecionar Ana Souza" }).parentElement!.className).toContain("size-11");
    expect(screen.getByTestId("candidate-cards").className).toContain("grid-cols-[minmax(0,1fr)]"); // sem estourar a largura
    expect(createButton().className).toContain("w-full");
    expect(within(cards[2]!).getByTestId("exists-badge")).toBeInTheDocument();
    // continua tudo funcional no celular
    fireEvent.click(within(ana).getByRole("checkbox", { name: "Selecionar Ana Souza" }));
    expect(screen.getByTestId("selected-count")).toHaveTextContent("1 aluno marcado");
  });
});
