import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearSession, loginAs } from "./login-as";
import { AlunosPage } from "@/modules/alunos/alunos-page";
import { ImportarAlunosDialog } from "@/modules/alunos/importar-alunos-dialog";
import {
  FULL_NAME_MAX,
  NICKNAME_MAX,
  emptyStudentForm,
  studentSchema,
  studentToCreatePayload,
  studentToForm,
  studentToPayload,
  studentToUpdatePayload,
  type Student,
} from "@/modules/alunos/schema";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

type Call = { method: string; path: string; query: URLSearchParams; body: unknown };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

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

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AlunosPage />
    </QueryClientProvider>,
  );
}

const ANA: Student = {
  id: 1,
  unitId: null,
  name: "Ana Souza",
  nickname: "Aninha",
  fullName: "Ana Maria de Souza",
  birthDate: null,
  document: null,
  phone: null,
  email: null,
  status: "ACTIVE",
  joinedAt: null,
};

const base = (students: Student[] = [ANA]) => ({
  "GET /students": () => json(200, students, { "X-Total-Count": String(students.length) }),
  "GET /units": () => json(200, [], { "X-Total-Count": "0" }),
  "GET /classes": () => json(200, [], { "X-Total-Count": "0" }),
});

beforeEach(() => {
  localStorage.setItem("painel:alunos:view", "table");
  loginAs("MESTRE");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
});

describe("schema: Apelido e Nome completo", () => {
  it("POST omite vazios e aparas; PATCH manda null ao esvaziar (e só quando o formulário traz o campo)", () => {
    const empty = { ...emptyStudentForm, name: "Ana" };
    expect(studentToPayload(empty)).not.toHaveProperty("nickname", "");
    expect(studentToPayload({ ...empty, nickname: "  Mari ", fullName: " Maria da Silva " })).toMatchObject({
      nickname: "Mari",
      fullName: "Maria da Silva",
    });
    expect(studentToCreatePayload({ ...empty, nickname: " " }, { createAccess: false, classIds: [] }).nickname).toBeUndefined();

    expect(studentToUpdatePayload({ ...empty, nickname: "", fullName: " " })).toMatchObject({ nickname: null, fullName: null });
    expect(studentToUpdatePayload({ ...empty, nickname: " Mari ", fullName: "Maria" })).toMatchObject({ nickname: "Mari", fullName: "Maria" });
    // formulário sem os campos (undefined) NÃO apaga o que já existe no servidor
    const without: Partial<typeof empty> = { ...empty };
    delete without.nickname;
    delete without.fullName;
    const payload = studentToUpdatePayload(without as typeof empty);
    expect(payload).not.toHaveProperty("nickname");
    expect(payload).not.toHaveProperty("fullName");
  });

  it("studentToForm preenche; sem valor vira texto vazio", () => {
    expect(studentToForm(ANA)).toMatchObject({ nickname: "Aninha", fullName: "Ana Maria de Souza" });
    expect(studentToForm({ ...ANA, nickname: null, fullName: undefined })).toMatchObject({ nickname: "", fullName: "" });
  });

  it("limites do contrato §9: apelido até 40 e nome completo até 120", () => {
    expect([NICKNAME_MAX, FULL_NAME_MAX]).toEqual([40, 120]);
    const ok = { ...emptyStudentForm, name: "Ana" };
    expect(studentSchema.safeParse({ ...ok, nickname: "a".repeat(40), fullName: "b".repeat(120) }).success).toBe(true);
    const bad = studentSchema.safeParse({ ...ok, nickname: "a".repeat(41), fullName: "b".repeat(121) });
    expect(bad.success).toBe(false);
    const messages = bad.success ? [] : bad.error.issues.map((i) => i.message);
    expect(messages).toEqual(["O apelido pode ter no máximo 40 caracteres.", "O nome completo pode ter no máximo 120 caracteres."]);
  });
});

describe("Formulário de aluno", () => {
  it("cadastro: Apelido e Nome completo ficam em 'Mais dados' e vão no POST /students", async () => {
    const calls = mockApi({ ...base(), "POST /students": () => json(201, { ...ANA, id: 5, name: "Carlos Lima" }) });
    renderPage();
    await screen.findByText("Ana Souza");
    fireEvent.click(screen.getByRole("button", { name: /Novo aluno/ }));
    const sheet = await screen.findByRole("dialog", { name: "Novo aluno" });
    expect(within(sheet).queryByLabelText("Apelido (opcional)")).toBeNull(); // recolhido
    fireEvent.click(within(sheet).getByRole("button", { name: "Mais dados" }));
    fireEvent.change(within(sheet).getByLabelText("Nome"), { target: { value: "Carlos Lima" } });
    fireEvent.change(within(sheet).getByLabelText("Apelido (opcional)"), { target: { value: "Carlão" } });
    fireEvent.change(within(sheet).getByLabelText("Nome completo (opcional)"), { target: { value: "Carlos Eduardo Lima" } });
    expect(within(sheet).getByLabelText("Apelido (opcional)")).toHaveAttribute("maxlength", "40");
    expect(within(sheet).getByLabelText("Nome completo (opcional)")).toHaveAttribute("maxlength", "120");
    fireEvent.click(within(sheet).getByRole("button", { name: "Cadastrar" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/students")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/students")!.body).toMatchObject({
      name: "Carlos Lima",
      nickname: "Carlão",
      fullName: "Carlos Eduardo Lima",
    });
  });

  it("edição: campos vêm preenchidos e o PATCH leva os novos valores; esvaziar manda null", async () => {
    const calls = mockApi({ ...base(), "PATCH /students/1": () => json(200, ANA) });
    renderPage();
    await screen.findByText("Ana Souza");
    fireEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]!);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText("Apelido (opcional)")).toHaveValue("Aninha");
    expect(within(sheet).getByLabelText("Nome completo (opcional)")).toHaveValue("Ana Maria de Souza");
    fireEvent.change(within(sheet).getByLabelText("Apelido (opcional)"), { target: { value: "Ani" } });
    fireEvent.change(within(sheet).getByLabelText("Nome completo (opcional)"), { target: { value: "" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({ nickname: "Ani", fullName: null });
  });

  it("apelido com mais de 40 caracteres é recusado com mensagem e não envia", async () => {
    const calls = mockApi({ ...base(), "PATCH /students/1": () => json(200, ANA) });
    renderPage();
    await screen.findByText("Ana Souza");
    fireEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]!);
    const sheet = await screen.findByRole("dialog");
    fireEvent.change(within(sheet).getByLabelText("Apelido (opcional)"), { target: { value: "a".repeat(41) } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Salvar" }));
    expect(await within(sheet).findByText("O apelido pode ter no máximo 40 caracteres.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });
});

describe("Ficha do aluno", () => {
  const FICHA = (nickname: string | null) => ({
    person: { id: 10, gingappCode: "GING-7K3Q-9XPM", name: "Ana Souza", nickname, birthDate: null, photo: null, documentMasked: null, documentKind: null },
    enrollments: [],
    graduations: [],
    attendanceByGroup: [],
    certificates: [],
    sharedFromOtherGroups: [],
    scope: "OWN_GROUP",
  });

  async function openFicha(student: Student, ficha: ReturnType<typeof FICHA>) {
    mockApi({ ...base([student]), "GET /students/1/ficha": () => json(200, ficha) });
    renderPage();
    await screen.findByText("Ana Souza");
    fireEvent.click(screen.getByRole("button", { name: "Ficha de Ana Souza" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByTestId("ficha-content");
    return dialog;
  }

  it("mostra o nome completo quando existe e o apelido do aluno", async () => {
    const dialog = await openFicha(ANA, FICHA(null));
    expect(within(dialog).getByTestId("ficha-fullname")).toHaveTextContent("Nome completo: Ana Maria de Souza");
    expect(dialog).toHaveTextContent("(Aninha)"); // apelido do aluno no grupo, mesmo sem apelido na ficha única
  });

  it("sem nome completo (ou igual ao nome) não mostra a linha; sem apelido do aluno vale o da ficha única", async () => {
    const dialog = await openFicha({ ...ANA, fullName: null, nickname: null }, FICHA("Ani da Ficha"));
    expect(within(dialog).queryByTestId("ficha-fullname")).toBeNull();
    expect(dialog).toHaveTextContent("(Ani da Ficha)");
  });

  it("nome completo igual ao nome não repete", async () => {
    const dialog = await openFicha({ ...ANA, fullName: "Ana Souza" }, FICHA(null));
    expect(within(dialog).queryByTestId("ficha-fullname")).toBeNull();
  });
});

describe("Importação CSV: Apelido e Nome completo", () => {
  it("as colunas vão em cada linha do POST /students/import e não aparecem como ignoradas", async () => {
    const calls = mockApi({
      "POST /students/import": () =>
        json(200, { dryRun: true, total: 1, created: 1, ignored: 0, failed: 0, plan: null, items: [{ line: 2, name: "Ana Souza", action: "CREATE", messages: [] }] }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ImportarAlunosDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Colunas: Nome \(obrigatório\), Apelido, Nome completo,/)).toBeInTheDocument();
    const file = new File(["Nome;Apelido;Nome completo\nAna Souza;Aninha;Ana Maria de Souza\n"], "alunos.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText("Arquivo CSV"), { target: { files: [file] } });
    await screen.findByTestId("import-preview");
    expect(calls[0]!.body).toMatchObject({
      dryRun: true,
      rows: [{ line: 2, name: "Ana Souza", nickname: "Aninha", fullName: "Ana Maria de Souza" }],
    });
    expect(screen.queryByText(/Colunas ignoradas/)).toBeNull();
  });
});
