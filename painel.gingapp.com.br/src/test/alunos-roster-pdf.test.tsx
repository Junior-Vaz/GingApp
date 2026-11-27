import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { clearSession, loginAs } from "./login-as";
import { AlunosPage } from "@/modules/alunos/alunos-page";
import { RosterPdfDialog } from "@/modules/alunos/roster-pdf-dialog";
import {
  DEFAULT_ROSTER_OPTIONS,
  ROSTER_PREFS_KEY,
  buildRosterParams,
  cleanTitle,
  describeFilters,
  normalizeFields,
  readRosterPrefs,
  rosterErrorMessage,
  rosterPath,
  rosterStatus,
  rosterSummary,
  writeRosterPrefs,
  type RosterFilters,
} from "@/modules/alunos/roster-pdf";
import { ApiError } from "@/lib/api";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

/** Testes de tela pesados flakam sob carga: timeout generoso em todos. */
const T = 30_000;

const NO_FILTERS: RosterFilters = { status: "", unitId: "", groupRoleId: "", q: "" };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const pdfResponse = (headers: Record<string, string> = {}) =>
  new Response("%PDF-1.4 relacao de teste", { status: 200, headers: { "Content-Type": "application/pdf", ...headers } });

/** fetch falso: registra as URLs e responde com `handler` (uma Response nova por chamada). */
function mockFetch(handler: (url: string) => Response | Promise<Response> = () => pdfResponse()) {
  const urls: string[] = [];
  const fn = vi.fn((url: string, _init?: RequestInit) => {
    urls.push(url);
    return Promise.resolve(handler(url));
  });
  vi.stubGlobal("fetch", fn);
  return { urls, fn };
}

/** Parâmetros da última chamada ao PDF, como objeto simples (a ordem das chaves não importa). */
function rosterQuery(urls: string[]): Record<string, string> {
  const url = urls.filter((u) => u.includes("/students/roster.pdf")).at(-1)!;
  return Object.fromEntries(new URLSearchParams(url.split("?")[1] ?? ""));
}
const rosterUrl = (urls: string[]) => urls.filter((u) => u.includes("/students/roster.pdf")).at(-1)!;

let downloads: string[] = [];

beforeEach(() => {
  localStorage.clear();
  downloads = [];
  URL.createObjectURL = vi.fn(() => "blob:relacao");
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  }) as unknown as () => void;
  loginAs("MESTRE");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  clearSession();
  localStorage.clear();
});

function setup(props: Partial<React.ComponentProps<typeof RosterPdfDialog>> = {}) {
  const onOpenChange = vi.fn();
  render(<RosterPdfDialog open onOpenChange={onOpenChange} total={25} filters={NO_FILTERS} {...props} />);
  return { onOpenChange };
}

const baixar = () => screen.getByRole("button", { name: /Baixar PDF|Gerando/ });
const imprimir = () => screen.getByRole("button", { name: /Abrir para imprimir|Gerando/ });
const check = (name: string) => screen.getByRole("checkbox", { name });

function fakeTab() {
  return { closed: false, close: vi.fn(), location: { href: "" }, document: { title: "", body: { textContent: "" } }, opener: {} };
}

describe("utilitários da relação em PDF", () => {
  it("normalizeFields mantém só campos válidos, sem repetir, na ordem do contrato", () => {
    expect(normalizeFields(["email", "apelido", "xpto", "apelido", "idade"])).toEqual(["apelido", "idade", "email"]);
    expect(normalizeFields([])).toEqual([]);
  }, T);

  it("cleanTitle apara e limita a 80 caracteres", () => {
    expect(cleanTitle("   Turma A  ")).toBe("Turma A");
    expect(cleanTitle("   ")).toBe("");
    expect(cleanTitle("x".repeat(200))).toHaveLength(80);
  }, T);

  it("rosterStatus: 0 = vazio, 1..1000 = ok, 1001+ = excesso", () => {
    expect([0, 1, 1000, 1001].map(rosterStatus)).toEqual(["empty", "ok", "ok", "too-many"]);
  }, T);

  it("describeFilters e rosterSummary falam português e concordam o número", () => {
    expect(rosterSummary(1, NO_FILTERS)).toBe("1 aluno (sem filtros)");
    expect(rosterSummary(0, NO_FILTERS)).toBe("0 alunos (sem filtros)");
    const filters = { status: "SUSPENDED", unitId: "7", groupRoleId: "3", q: " ana " };
    expect(describeFilters(filters, { unitName: "Sede Centro", roleName: "Monitor" })).toEqual([
      "Situação: Suspenso",
      "Unidade: Sede Centro",
      "Cargo: Monitor",
      "Busca: “ana”",
    ]);
    // nomes ainda não carregados: cai no número, nunca em "undefined"
    expect(rosterSummary(12, filters)).toBe("12 alunos (filtros atuais: Situação: Suspenso · Unidade: #7 · Cargo: #3 · Busca: “ana”)");
  }, T);

  it("buildRosterParams usa exatamente os nomes do contrato", () => {
    expect(buildRosterParams(NO_FILTERS, DEFAULT_ROSTER_OPTIONS, "")).toEqual({
      q: "",
      status: "",
      unitId: "",
      groupRoleId: "",
      layout: "lista",
      fields: "apelido,corda,turma,situacao",
    });
    const all = buildRosterParams(
      { status: "ACTIVE", unitId: "7", groupRoleId: "3", q: "ana" },
      { layout: "cartoes", foto: false, fields: ["responsavel", "idade"] },
      " Meu título ",
    );
    expect(all).toEqual({
      q: "ana",
      status: "ACTIVE",
      unitId: "7",
      groupRoleId: "3",
      layout: "cartoes",
      fields: "idade,responsavel",
      foto: false,
      titulo: "Meu título",
    });
  }, T);

  it("rosterPath mantém fields= vazio (nenhum campo opcional) e descarta os demais vazios", () => {
    const path = rosterPath(NO_FILTERS, { layout: "lista", foto: true, fields: [] }, "");
    expect(path).toBe("/students/roster.pdf?layout=lista&fields=");
  }, T);

  it("rosterErrorMessage cobre código, status e rede", () => {
    const err = (status: number, code?: string, body?: Record<string, unknown>) => new ApiError("x", status, code, body);
    expect(rosterErrorMessage(err(404, "ROSTER_EMPTY"))).toMatch(/Nenhum aluno/);
    expect(rosterErrorMessage(err(409, "ROSTER_LIMIT", { total: 1234 }))).toMatch(/até 1\.000 alunos.*1\.234/);
    expect(rosterErrorMessage(err(409, "ROSTER_LIMIT"))).toMatch(/até 1\.000 alunos/);
    expect(rosterErrorMessage(err(403))).toMatch(/permissão/);
    expect(rosterErrorMessage(err(429))).toMatch(/Aguarde um minuto/);
    expect(rosterErrorMessage(err(400))).toMatch(/título/);
    expect(rosterErrorMessage(err(500))).toMatch(/servidor/);
    expect(rosterErrorMessage(new TypeError("Failed to fetch"))).toMatch(/Sem conexão/);
    expect(rosterErrorMessage(new Error("?"))).toMatch(/Não foi possível/);
  }, T);

  it("preferências: leitura tolera lixo, campo desconhecido e localStorage que lança", () => {
    expect(readRosterPrefs()).toEqual(DEFAULT_ROSTER_OPTIONS);
    localStorage.setItem(ROSTER_PREFS_KEY, "{lixo");
    expect(readRosterPrefs()).toEqual(DEFAULT_ROSTER_OPTIONS);
    localStorage.setItem(ROSTER_PREFS_KEY, JSON.stringify({ layout: "outro", foto: "sim", fields: ["cpf", "email", "idade"] }));
    expect(readRosterPrefs()).toEqual({ layout: "lista", foto: true, fields: ["idade", "email"] });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    expect(readRosterPrefs()).toEqual(DEFAULT_ROSTER_OPTIONS);
    expect(() => writeRosterPrefs({ layout: "cartoes", foto: false, fields: [] })).not.toThrow();
  }, T);
});

describe("RosterPdfDialog: padrões, resumo e avisos", () => {
  it("abre com os padrões do contrato e semântica acessível", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: "Relação de alunos em PDF" });
    expect(dialog).toBeInTheDocument();
    // Modelo: dois cartões selecionáveis (rádios nativos), Lista por padrão
    const group = within(dialog).getByRole("group", { name: "Modelo" });
    expect(within(group).getByRole("radio", { name: "Lista" })).toBeChecked();
    expect(within(group).getByRole("radio", { name: "Cartões" })).not.toBeChecked();
    // campos: Foto, Apelido, Corda, Turma e Situação ligados; o resto desligado
    for (const on of ["Foto", "Apelido", "Corda", "Turma", "Situação"]) expect(check(on), on).toBeChecked();
    for (const off of ["Unidade", "Idade", "Nascimento", "Telefone", "E-mail", "Responsável"]) {
      expect(check(off), off).not.toBeChecked();
    }
    expect(screen.getByLabelText("Título (opcional)")).toHaveValue("");
    expect(screen.getByLabelText("Título (opcional)")).toHaveAttribute("maxlength", "80");
    expect(baixar()).toBeEnabled();
    expect(imprimir()).toBeEnabled();
    expect(screen.queryByTestId("roster-lgpd")).not.toBeInTheDocument();
    expect(screen.queryByTestId("roster-notice")).not.toBeInTheDocument();
  }, T);

  it("o resumo usa o total e os filtros da tela", () => {
    setup({
      total: 128,
      filters: { status: "ACTIVE", unitId: "7", groupRoleId: "3", q: "ana" },
      names: { unitName: "Sede Centro", roleName: "Monitor" },
    });
    expect(screen.getByTestId("roster-summary")).toHaveTextContent(
      "128 alunos (filtros atuais: Situação: Ativo · Unidade: Sede Centro · Cargo: Monitor · Busca: “ana”)",
    );
  }, T);

  it("sem filtros e no singular", () => {
    setup({ total: 1 });
    expect(screen.getByTestId("roster-summary")).toHaveTextContent("1 aluno (sem filtros)");
  }, T);

  it("aviso da LGPD aparece com Telefone, E-mail, Responsável ou Nascimento e some ao desmarcar", () => {
    setup();
    for (const name of ["Telefone", "E-mail", "Responsável", "Nascimento"]) {
      fireEvent.click(check(name));
      expect(screen.getByTestId("roster-lgpd"), name).toHaveTextContent("Dados de contato são pessoais (LGPD): imprima só o necessário.");
      fireEvent.click(check(name));
      expect(screen.queryByTestId("roster-lgpd"), name).not.toBeInTheDocument();
    }
    // Unidade e Idade não são dados de contato
    fireEvent.click(check("Unidade"));
    fireEvent.click(check("Idade"));
    expect(screen.queryByTestId("roster-lgpd")).not.toBeInTheDocument();
  }, T);

  it("'Restaurar padrões' volta modelo, foto e campos ao contrato", () => {
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Cartões" }));
    fireEvent.click(check("Foto"));
    fireEvent.click(check("Telefone"));
    fireEvent.click(screen.getByRole("button", { name: "Restaurar padrões" }));
    expect(screen.getByRole("radio", { name: "Lista" })).toBeChecked();
    expect(check("Foto")).toBeChecked();
    expect(check("Telefone")).not.toBeChecked();
  }, T);
});

describe("RosterPdfDialog: limites 0 / 1000 / 1001", () => {
  it("0 alunos: mensagem e os dois botões desabilitados, sem chamar o servidor", () => {
    const { fn } = mockFetch();
    setup({ total: 0 });
    expect(screen.getByTestId("roster-notice")).toHaveTextContent(/Nenhum aluno com os filtros atuais/);
    expect(baixar()).toBeDisabled();
    expect(imprimir()).toBeDisabled();
    fireEvent.click(baixar());
    fireEvent.click(imprimir());
    expect(fn).not.toHaveBeenCalled();
  }, T);

  it("1000 alunos ainda pode gerar (sem aviso)", () => {
    setup({ total: 1000 });
    expect(screen.queryByTestId("roster-notice")).not.toBeInTheDocument();
    expect(baixar()).toBeEnabled();
    expect(imprimir()).toBeEnabled();
  }, T);

  it("1001 alunos: aviso com o total e botões desabilitados", () => {
    const { fn } = mockFetch();
    setup({ total: 1001 });
    expect(screen.getByTestId("roster-notice")).toHaveTextContent(/até 1\.000 alunos por PDF e a lista atual tem 1\.001/);
    expect(baixar()).toBeDisabled();
    expect(imprimir()).toBeDisabled();
    fireEvent.click(imprimir());
    expect(fn).not.toHaveBeenCalled();
  }, T);

  it("enquanto a lista recarrega, mostra 'Contando alunos…' e segura os botões", () => {
    setup({ total: 25, counting: true });
    expect(screen.getByTestId("roster-summary")).toHaveTextContent("Contando alunos…");
    expect(baixar()).toBeDisabled();
  }, T);
});

describe("RosterPdfDialog: parâmetros enviados", () => {
  it("padrão: layout e fields do contrato, sem foto=false e sem titulo", async () => {
    const { urls } = mockFetch();
    setup({ total: 25 });
    fireEvent.click(baixar());
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(rosterUrl(urls)).toMatch(/\/api\/students\/roster\.pdf\?/);
    expect(rosterQuery(urls)).toEqual({ layout: "lista", fields: "apelido,corda,turma,situacao" });
  }, T);

  it("filtros da tela + escolhas: cartoes, foto=false, fields em lista por vírgula na ordem do contrato, titulo aparado", async () => {
    const { urls } = mockFetch();
    setup({ total: 40, filters: { status: "ACTIVE", unitId: "7", groupRoleId: "3", q: " ana " } });
    fireEvent.click(screen.getByRole("radio", { name: "Cartões" }));
    fireEvent.click(check("Foto"));
    fireEvent.click(check("Telefone"));
    fireEvent.click(check("Idade"));
    fireEvent.click(check("Apelido")); // desliga
    fireEvent.change(screen.getByLabelText("Título (opcional)"), { target: { value: "  Turma Adulta 2026  " } });
    fireEvent.click(baixar());
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(rosterQuery(urls)).toEqual({
      q: "ana",
      status: "ACTIVE",
      unitId: "7",
      groupRoleId: "3",
      layout: "cartoes",
      fields: "corda,turma,situacao,idade,telefone",
      foto: "false",
      titulo: "Turma Adulta 2026",
    });
  }, T);

  it("título só com espaços não é enviado; sem nenhum campo opcional vai fields= vazio", async () => {
    const { urls } = mockFetch();
    setup();
    for (const on of ["Apelido", "Corda", "Turma", "Situação"]) fireEvent.click(check(on));
    fireEvent.change(screen.getByLabelText("Título (opcional)"), { target: { value: "   " } });
    fireEvent.click(baixar());
    await waitFor(() => expect(downloads).toHaveLength(1));
    const query = rosterQuery(urls);
    expect(query).toEqual({ layout: "lista", fields: "" });
    expect(rosterUrl(urls)).toContain("fields=");
    expect("titulo" in query).toBe(false);
  }, T);
});

describe("RosterPdfDialog: baixar e abrir para imprimir", () => {
  it("Baixar: blob autenticado, nome pelo Content-Disposition, aviso e fecha", async () => {
    const { fn } = mockFetch(() => pdfResponse({ "Content-Disposition": 'attachment; filename="relacao-de-alunos-sede-2026-11-27.pdf"' }));
    const { onOpenChange } = setup();
    fireEvent.click(baixar());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(downloads).toEqual(["relacao-de-alunos-sede-2026-11-27.pdf"]);
    expect(toast.success).toHaveBeenCalledWith("Relação baixada: relacao-de-alunos-sede-2026-11-27.pdf");
    const init = fn.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer tok");
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob;
    expect(blob.type).toBe("application/pdf");
    expect(blob.size).toBeGreaterThan(0);
  }, T);

  it("Baixar sem Content-Disposition usa relacao-de-alunos-<data>.pdf", async () => {
    mockFetch(() => pdfResponse());
    setup();
    fireEvent.click(baixar());
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]).toMatch(/^relacao-de-alunos-\d{4}-\d{2}-\d{2}\.pdf$/);
  }, T);

  it("mostra 'Gerando…' e trava os dois botões enquanto espera o servidor", async () => {
    let release!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (release = resolve))));
    setup();
    fireEvent.click(baixar());
    await waitFor(() => expect(screen.getByRole("button", { name: /Gerando/ })).toBeDisabled());
    expect(screen.getByRole("button", { name: /Abrir para imprimir/ })).toBeDisabled();
    release(pdfResponse());
    await waitFor(() => expect(downloads).toHaveLength(1));
  }, T);

  it("Abrir para imprimir: a aba abre NO CLIQUE (antes da resposta) e depois aponta para o blob; revoga a URL depois", async () => {
    const tab = fakeTab();
    const open = vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    let release!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (release = resolve))));
    const timers = vi.spyOn(globalThis, "setTimeout");
    const { onOpenChange } = setup();
    fireEvent.click(imprimir());
    // síncrono: a aba já existe e o servidor ainda não respondeu
    expect(open).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe("");
    expect(tab.document.title).toMatch(/Gerando/);
    release(pdfResponse());
    await waitFor(() => expect(tab.location.href).toBe("blob:relacao"));
    expect(downloads).toHaveLength(0);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toast.success).toHaveBeenCalled();
    // a URL do blob é revogada mais tarde (não imediatamente)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    const revoke = timers.mock.calls.find(([, delay]) => typeof delay === "number" && delay >= 60_000);
    expect(revoke).toBeTruthy();
    (revoke![0] as () => void)();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:relacao");
  }, T);

  it("aba bloqueada (window.open devolve null): cai no download e avisa", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    mockFetch(() => pdfResponse({ "Content-Disposition": 'attachment; filename="relacao.pdf"' }));
    const { onOpenChange } = setup();
    fireEvent.click(imprimir());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(downloads).toEqual(["relacao.pdf"]);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/bloqueou a nova aba.*baixado/));
  }, T);

  it("aba fechada pelo usuário durante a geração: também cai no download", async () => {
    const tab = { ...fakeTab(), closed: true };
    vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    mockFetch();
    setup();
    fireEvent.click(imprimir());
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(toast.warning).toHaveBeenCalled();
  }, T);
});

describe("RosterPdfDialog: erros em português", () => {
  const cases: [string, () => Response | Promise<Response>, RegExp][] = [
    ["403", () => json(403, { message: "Forbidden" }), /não tem permissão/],
    ["404 ROSTER_EMPTY", () => json(404, { code: "ROSTER_EMPTY", message: "Empty" }), /Nenhum aluno com os filtros atuais/],
    ["409 ROSTER_LIMIT", () => json(409, { code: "ROSTER_LIMIT", total: 1500, message: "limit" }), /até 1\.000 alunos.*1\.500/],
    ["429", () => json(429, { message: "ThrottlerException" }), /Aguarde um minuto/],
    ["400", () => json(400, { message: ["titulo must be shorter"] }), /Revise o título/],
    ["500", () => json(500, { message: "boom" }), /servidor não conseguiu/],
    ["rede", () => Promise.reject(new TypeError("Failed to fetch")), /Sem conexão/],
  ];
  for (const [name, handler, expected] of cases) {
    it(`${name}: mensagem inline (role=alert), diálogo continua aberto e os botões voltam`, async () => {
      mockFetch(handler);
      const { onOpenChange } = setup();
      fireEvent.click(baixar());
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      expect(toast.error).not.toHaveBeenCalled(); // aberto: o erro fica na folha, sem toast duplicado
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(downloads).toHaveLength(0);
      await waitFor(() => expect(baixar()).toBeEnabled());
      expect(imprimir()).toBeEnabled();
    }, T);
  }

  it("se o diálogo for fechado durante a geração e der erro, o aviso vira toast", async () => {
    let fail!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (fail = resolve))));
    const onOpenChange = vi.fn();
    const props = { onOpenChange, total: 25, filters: NO_FILTERS };
    const view = render(<RosterPdfDialog open {...props} />);
    fireEvent.click(baixar());
    await waitFor(() => expect(screen.getByRole("button", { name: /Gerando/ })).toBeDisabled());
    view.rerender(<RosterPdfDialog open={false} {...props} />);
    fail(json(429, { message: "x" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Aguarde um minuto/)));
  }, T);

  it("erro ao imprimir fecha a aba em branco que tinha sido aberta", async () => {
    const tab = fakeTab();
    vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    mockFetch(() => json(429, { message: "x" }));
    setup();
    fireEvent.click(imprimir());
    await screen.findByRole("alert");
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe("");
  }, T);

  it("o erro some ao tentar de novo com sucesso", async () => {
    let first = true;
    mockFetch(() => {
      if (first) {
        first = false;
        return json(429, { message: "x" });
      }
      return pdfResponse();
    });
    setup();
    fireEvent.click(baixar());
    await screen.findByRole("alert");
    fireEvent.click(baixar());
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  }, T);
});

describe("RosterPdfDialog: lembra as últimas escolhas", () => {
  it("grava modelo, foto e campos (não o título) e os restaura na próxima abertura", () => {
    const first = render(<RosterPdfDialog open onOpenChange={vi.fn()} total={5} filters={NO_FILTERS} />);
    fireEvent.click(screen.getByRole("radio", { name: "Cartões" }));
    fireEvent.click(check("Foto"));
    fireEvent.click(check("E-mail"));
    fireEvent.change(screen.getByLabelText("Título (opcional)"), { target: { value: "Só desta vez" } });
    expect(JSON.parse(localStorage.getItem(ROSTER_PREFS_KEY)!)).toEqual({
      layout: "cartoes",
      foto: false,
      fields: ["apelido", "corda", "turma", "situacao", "email"],
    });
    first.unmount();

    render(<RosterPdfDialog open onOpenChange={vi.fn()} total={5} filters={NO_FILTERS} />);
    expect(screen.getByRole("radio", { name: "Cartões" })).toBeChecked();
    expect(check("Foto")).not.toBeChecked();
    expect(check("E-mail")).toBeChecked();
    expect(screen.getByTestId("roster-lgpd")).toBeInTheDocument();
    expect(screen.getByLabelText("Título (opcional)")).toHaveValue("");
  }, T);

  it("localStorage bloqueado não derruba o diálogo", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    setup();
    expect(screen.getByRole("radio", { name: "Lista" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Cartões" }));
    expect(screen.getByRole("radio", { name: "Cartões" })).toBeChecked();
  }, T);
});

describe("AlunosPage: botão Imprimir PDF", () => {
  const students = [
    { id: 1, unitId: 7, name: "Ana Souza", birthDate: "1990-05-10T00:00:00.000Z", document: null, phone: "11999", email: null, status: "ACTIVE", joinedAt: null },
    { id: 2, unitId: null, name: "José Álvaro", birthDate: null, document: null, phone: null, email: "j@x.com", status: "INACTIVE", joinedAt: null },
  ];

  function renderPage() {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        urls.push(url);
        const [path = "", search = ""] = url.replace(/^https?:\/\/[^/]+\/api/, "").split("?");
        if (path === "/students") {
          const status = new URLSearchParams(search).get("status");
          const rows = students.filter((s) => !status || s.status === status);
          return Promise.resolve(json(200, rows, { "X-Total-Count": String(rows.length) }));
        }
        if (path === "/students/roster.pdf") return Promise.resolve(pdfResponse());
        if (path === "/units") return Promise.resolve(json(200, [{ id: 7, name: "Sede Centro" }], { "X-Total-Count": "1" }));
        if (path === "/units/7") return Promise.resolve(json(200, { id: 7, name: "Sede Centro" }));
        return Promise.resolve(json(404, { message: `sem rota ${path}` }));
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AlunosPage />
      </QueryClientProvider>,
    );
    return urls;
  }

  beforeEach(() => localStorage.setItem("painel:alunos:view", "table"));

  it("fica ao lado do Exportar CSV e abre o diálogo com o total da lista", async () => {
    renderPage();
    await screen.findByText("Ana Souza");
    const print = screen.getByRole("button", { name: "Imprimir PDF" });
    const csv = screen.getByRole("button", { name: /Exportar CSV/ });
    expect(print.parentElement).toBe(csv.parentElement);
    expect(csv.nextElementSibling).toBe(print);
    fireEvent.click(print);
    const dialog = await screen.findByRole("dialog", { name: "Relação de alunos em PDF" });
    expect(within(dialog).getByTestId("roster-summary")).toHaveTextContent("2 alunos (sem filtros)");
  }, T);

  it("usa os filtros atuais da tela no resumo e na chamada ao PDF", async () => {
    const urls = renderPage();
    await screen.findByText("Ana Souza");
    fireEvent.change(screen.getByLabelText("Filtrar por status"), { target: { value: "INACTIVE" } });
    await waitFor(() => expect(screen.queryByText("Ana Souza")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("table-count")).toHaveTextContent("1 registro"));
    fireEvent.click(screen.getByRole("button", { name: "Imprimir PDF" }));
    const dialog = await screen.findByRole("dialog", { name: "Relação de alunos em PDF" });
    await waitFor(() =>
      expect(within(dialog).getByTestId("roster-summary")).toHaveTextContent("1 aluno (filtros atuais: Situação: Inativo)"),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Baixar PDF" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(rosterQuery(urls)).toEqual({ status: "INACTIVE", layout: "lista", fields: "apelido,corda,turma,situacao" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Relação de alunos em PDF" })).not.toBeInTheDocument());
  }, T);

  it("o professor (mesmo público do CSV) também vê o botão", async () => {
    loginAs("PROFESSOR");
    renderPage();
    await screen.findByText("Ana Souza");
    expect(screen.getByRole("button", { name: /Exportar CSV/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Imprimir PDF" })).toBeInTheDocument();
  }, T);
});
