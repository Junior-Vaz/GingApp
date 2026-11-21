import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { clearSession, loginAs } from "./login-as";
import { clickMenuAction, expectMenuAction, queryMenuAction } from "./row-menu";
import { CertificadosPage } from "@/modules/certificados/certificados-page";
import {
  BULK_LIMIT,
  emptyCertificateFilters,
  extensionFromMime,
  fallbackZipName,
  fileNameFromDisposition,
  signedErrorMessage,
  validateSignedFile,
  zipErrorMessage,
  zipPath,
  zipSummary,
  type Certificate,
} from "@/modules/certificados/certificate-utils";
import { ApiError } from "@/lib/api";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const EVENT = { id: 7, title: "Batizado 2026", date: "2026-12-05T13:00:00.000Z", type: "BATIZADO" };
const OTHER_EVENT = { id: 8, title: "Workshop de Angola", date: "2026-10-01T13:00:00.000Z", type: "WORKSHOP" };

const GREEN_YELLOW = { id: 11, name: "Corda Verde e Amarela", order: 3, style: "SPLIT" as const, colors: ["#16a34a", "#facc15"] };

const certs: Certificate[] = [
  {
    id: 1, studentId: 1, studentGraduationId: null, title: "Batizado", issuedAt: "2026-12-05T00:00:00.000Z",
    verificationCode: "cabc123", fileUrl: null, student: { id: 1, name: "Ana Souza" },
    status: "DRAFT", releasedAt: null, eventId: 7, event: { id: 7, title: "Batizado 2026", date: EVENT.date },
    fromLevel: null, toLevel: GREEN_YELLOW, hasSigned: false, signedAt: null, signedKind: null,
  },
  {
    id: 2, studentId: 2, studentGraduationId: null, title: "Batizado", issuedAt: "2026-12-05T00:00:00.000Z",
    verificationCode: "cxyz789", fileUrl: null, student: { id: 2, name: "Bia Lima" },
    status: "RELEASED", releasedAt: "2026-12-06T10:00:00.000Z", eventId: 7, event: { id: 7, title: "Batizado 2026", date: EVENT.date },
    fromLevel: null, toLevel: null, hasSigned: true, signedAt: "2026-12-06T09:00:00.000Z", signedKind: "image",
  },
  // certificado antigo: sem nenhum campo da preparação = liberado, sem assinado
  {
    id: 3, studentId: 3, studentGraduationId: null, title: "Workshop", issuedAt: "2024-03-10T00:00:00.000Z",
    verificationCode: "cold001", fileUrl: null, student: { id: 3, name: "Caio Antigo" },
  },
];

type Call = { method: string; path: string; query: URLSearchParams; body: unknown; form: FormData | null; headers: Record<string, string> };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** fetch falso roteado por "METHOD /caminho" (sem prefixo da API nem query); registra corpo JSON, FormData e cabeçalhos. */
function mockApi(routes: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const [path = "", search = ""] = url.replace(/^https?:\/\/[^/]+\/api/, "").split("?");
      const method = init.method ?? "GET";
      const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
      const call: Call = {
        method,
        path,
        query: new URLSearchParams(search),
        body: init.body && !isForm ? JSON.parse(init.body as string) : undefined,
        form: isForm ? (init.body as FormData) : null,
        headers: (init.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      const handler = routes[`${method} ${path}`];
      return Promise.resolve(handler ? handler(call) : json(404, { message: `sem rota ${method} ${path}` }));
    }),
  );
  return calls;
}

/** Contagens da barra de lote: GET /certificates?limit=1 com os filtros dela. */
function countFor(rows: Certificate[], c: Call): number {
  return rows.filter(
    (x) =>
      (!c.query.get("eventId") || String(x.eventId) === c.query.get("eventId")) &&
      (!c.query.get("status") || (x.status ?? "RELEASED") === c.query.get("status")) &&
      (!c.query.get("signed") || String(!!x.hasSigned) === c.query.get("signed")),
  ).length;
}

const base = (rows: Certificate[] = certs) => ({
  "GET /certificates": (c: Call) => {
    const filtered = rows.filter(
      (x) =>
        (!c.query.get("eventId") || String(x.eventId) === c.query.get("eventId")) &&
        (!c.query.get("status") || (x.status ?? "RELEASED") === c.query.get("status")) &&
        (!c.query.get("signed") || String(!!x.hasSigned) === c.query.get("signed")),
    );
    const limit = Number(c.query.get("limit") ?? 50);
    return json(200, filtered.slice(0, limit), { "X-Total-Count": String(countFor(rows, c)) });
  },
  "GET /students": () => json(200, [], { "X-Total-Count": "0" }),
  "GET /events": () => json(200, [OTHER_EVENT, EVENT], { "X-Total-Count": "2" }),
  "GET /certificate-templates": () => json(200, []),
});

function renderPage(props: { initialEventId?: number; onPrepare?: () => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CertificadosPage {...props} />
    </QueryClientProvider>,
  );
}

const rowOf = async (name: string) => {
  const table = await screen.findByRole("table");
  return (await within(table).findByText(name)).closest("tr")!;
};
const lastOf = (calls: Call[], path: string, pick: (c: Call) => boolean = () => true) =>
  calls.filter((c) => c.method === "GET" && c.path === path && pick(c)).at(-1)!;
const posts = (calls: Call[], path: string) => calls.filter((c) => c.method === "POST" && c.path === path);

let downloads: string[] = [];

beforeEach(() => {
  loginAs("MESTRE");
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 }); // tabela (>= 1100 px)
  downloads = [];
  URL.createObjectURL = vi.fn(() => "blob:teste");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
});

describe("certificate-utils (preparação)", () => {
  it("validateSignedFile: aceita pdf/jpg/png/webp até 10 MB e recusa o resto com mensagem em português", () => {
    const ok = (name: string, type: string, size = 1000) => validateSignedFile({ name, type, size });
    expect(ok("a.pdf", "application/pdf")).toBeNull();
    expect(ok("a.JPG", "image/jpeg")).toBeNull();
    expect(ok("a.png", "image/png")).toBeNull();
    expect(ok("a.webp", "image/webp")).toBeNull();
    expect(ok("a.pdf", "")).toBeNull(); // alguns navegadores não informam o tipo: vale a extensão
    expect(ok("a.pdf", "application/pdf", 10 * 1024 * 1024)).toBeNull(); // exatamente 10 MB passa
    expect(ok("a.pdf", "application/pdf", 10 * 1024 * 1024 + 1)).toMatch(/passa de 10 MB/);
    expect(ok("a.txt", "text/plain")).toMatch(/Formato não aceito/);
    expect(ok("a.gif", "image/gif")).toMatch(/Formato não aceito/);
    expect(ok("a.exe", "application/pdf")).toMatch(/Formato não aceito/); // tipo mentiroso, extensão manda
    expect(ok("a.pdf", "application/pdf", 0)).toMatch(/vazio/);
  });

  it("signedErrorMessage: um texto por código (413/415/409/503) e por status quando o corpo não é JSON", () => {
    const err = (status: number, code?: string) => new ApiError("x", status, code);
    expect(signedErrorMessage(err(413, "SIGNED_FILE_TOO_LARGE"))).toMatch(/10 MB/);
    expect(signedErrorMessage(err(413))).toMatch(/10 MB/); // 413 do proxy, sem corpo
    expect(signedErrorMessage(err(415, "SIGNED_FILE_UNSUPPORTED"))).toMatch(/PDF, JPG, PNG ou WebP/);
    expect(signedErrorMessage(err(409, "SIGNED_QUOTA_EXCEEDED"))).toMatch(/limite de armazenamento/);
    expect(signedErrorMessage(err(503, "SIGNED_PROCESSING_UNAVAILABLE"))).toMatch(/processar a imagem/);
    expect(signedErrorMessage(err(429))).toMatch(/Aguarde/);
    expect(signedErrorMessage(err(403))).toMatch(/permissão/);
    expect(signedErrorMessage(new TypeError("fetch"))).toMatch(/Sem conexão/);
    expect(signedErrorMessage(new Error("x"), "Falhou.")).toBe("Falhou.");
  });

  it("extensão do arquivo baixado pelo Content-Type", () => {
    expect(extensionFromMime("application/pdf")).toBe("pdf");
    expect(extensionFromMime("image/jpeg")).toBe("jpg");
    expect(extensionFromMime("image/png; charset=binary")).toBe("png");
    expect(extensionFromMime("image/webp")).toBe("webp");
    expect(extensionFromMime("")).toBe("pdf");
    expect(extensionFromMime(null)).toBe("pdf");
  });

  it("zipPath, resumo e nome do ZIP", () => {
    expect(zipPath({ eventId: 7, versao: "gerado" })).toBe("/certificates/export?eventId=7&versao=gerado");
    expect(zipPath({ eventId: 7, status: "DRAFT", versao: "assinado" })).toBe("/certificates/export?eventId=7&status=DRAFT&versao=assinado");
    expect(zipPath({ ids: [1, 2, 3], versao: "gerado" })).toBe("/certificates/export?ids=1%2C2%2C3&versao=gerado");
    expect(zipSummary({ included: 12, skipped: 3 })).toBe("ZIP baixado: 12 incluídos, 3 ficaram de fora.");
    expect(zipSummary({ included: 1, skipped: 1 })).toBe("ZIP baixado: 1 incluído, 1 ficou de fora.");
    expect(zipSummary({ included: 5, skipped: 0 })).toBe("ZIP baixado: 5 incluídos, nenhum ficou de fora.");
    expect(zipSummary({ included: null, skipped: null })).toBe("ZIP baixado.");
    expect(fileNameFromDisposition('attachment; filename="certificados-batizado-2026-12-05.zip"')).toBe("certificados-batizado-2026-12-05.zip");
    expect(fileNameFromDisposition(null)).toBeNull();
    expect(fileNameFromDisposition('attachment; filename="../x.zip"')).toBeNull();
    expect(fallbackZipName({ eventId: 7, versao: "assinado" }, new Date(2026, 11, 5))).toBe("certificados-assinados-evento-7-2026-12-05.zip");
    expect(zipErrorMessage(new ApiError("x", 409, "BULK_LIMIT"))).toContain(String(BULK_LIMIT));
    expect(zipErrorMessage(new ApiError("x", 429))).toMatch(/Aguarde um minuto/);
  });

  it("filtros novos nascem vazios", () => {
    expect(emptyCertificateFilters()).toEqual({ studentId: "", from: "", to: "", status: "", eventId: "", signed: "" });
  });
});

describe("Lista: situação, evento, corda e assinado", () => {
  it("mostra Rascunho/Liberado, evento, corda desenhada e o indicador de assinado; certificado antigo = Liberado", async () => {
    mockApi(base());
    renderPage();
    const ana = await rowOf("Ana Souza");
    expect(within(ana).getByTestId("status-badge")).toHaveTextContent("Rascunho");
    expect(within(ana).getByText("Batizado 2026")).toBeInTheDocument();
    expect(within(ana).getByText("Corda Verde e Amarela")).toBeInTheDocument();
    expect(within(ana).getByTestId("rope-chip").querySelector("svg[data-rope]")).not.toBeNull();
    expect(within(ana).queryByTestId("signed-indicator")).toBeNull();

    const bia = await rowOf("Bia Lima");
    expect(within(bia).getByTestId("status-badge")).toHaveTextContent("Liberado");
    expect(within(bia).getByTestId("signed-indicator")).toHaveTextContent("Assinado");

    const caio = await rowOf("Caio Antigo");
    expect(within(caio).getByTestId("status-badge")).toHaveTextContent("Liberado");
    expect(within(caio).queryByTestId("signed-indicator")).toBeNull();
    expect(within(caio).queryByTestId("rope-chip")).toBeNull();
  });

  it("filtros de situação, evento e assinado vão ao SERVIDOR; Limpar volta tudo", async () => {
    const calls = mockApi(base());
    renderPage();
    await rowOf("Ana Souza");

    fireEvent.change(screen.getByLabelText("Situação"), { target: { value: "DRAFT" } });
    await waitFor(() => expect(lastOf(calls, "/certificates").query.get("status")).toBe("DRAFT"));
    fireEvent.change(screen.getByRole("combobox", { name: "Assinado" }), { target: { value: "false" } });
    await waitFor(() => expect(lastOf(calls, "/certificates").query.get("signed")).toBe("false"));
    await screen.findByLabelText("Evento");
    await waitFor(() => expect(within(screen.getByLabelText("Evento")).getAllByRole("option")).toHaveLength(3));
    fireEvent.change(screen.getByLabelText("Evento"), { target: { value: "7" } });
    await waitFor(() => expect(lastOf(calls, "/certificates").query.get("eventId")).toBe("7"));
    expect(Object.fromEntries(lastOf(calls, "/certificates", (c) => c.query.get("limit") === "10").query)).toMatchObject({
      status: "DRAFT",
      signed: "false",
      eventId: "7",
      limit: "10",
      offset: "0",
    });

    fireEvent.click(screen.getByText("Limpar"));
    await waitFor(() => expect(lastOf(calls, "/certificates", (c) => c.query.get("limit") === "10").query.has("eventId")).toBe(false));
    const query = lastOf(calls, "/certificates", (c) => c.query.get("limit") === "10").query;
    for (const key of ["status", "signed", "eventId"]) expect(query.has(key)).toBe(false);
  });

  it("o seletor de evento lista os eventos com a data e os batizados primeiro", async () => {
    mockApi(base());
    renderPage();
    await rowOf("Ana Souza");
    await waitFor(() => expect(within(screen.getByLabelText("Evento")).getAllByRole("option")).toHaveLength(3));
    const labels = within(screen.getByLabelText("Evento")).getAllByRole("option").map((o) => o.textContent);
    expect(labels).toEqual(["Todos os eventos", "Batizado 2026 — 05/12/2026", "Workshop de Angola — 01/10/2026"]);
  });

  it("botão 'Preparar em lote' só aparece com permissão de criar e com a rota ligada", async () => {
    mockApi(base());
    const onPrepare = vi.fn();
    const first = renderPage({ onPrepare });
    await rowOf("Ana Souza");
    fireEvent.click(screen.getByRole("button", { name: /Preparar em lote/ }));
    expect(onPrepare).toHaveBeenCalledTimes(1);
    first.unmount();

    renderPage(); // sem a rota (testes antigos): sem botão
    await rowOf("Ana Souza");
    expect(screen.queryByRole("button", { name: /Preparar em lote/ })).toBeNull();
  });
});

describe("Lista: liberar e retirar liberação", () => {
  it("Liberar (rascunho) faz POST /release e Retirar liberação (liberado) faz POST /unrelease", async () => {
    const calls = mockApi({
      ...base(),
      "POST /certificates/1/release": () => json(200, { ...certs[0], status: "RELEASED" }),
      "POST /certificates/2/unrelease": () => json(200, { ...certs[1], status: "DRAFT" }),
    });
    renderPage();
    const ana = await rowOf("Ana Souza");
    expect(within(ana).queryByRole("button", { name: "Retirar liberação" })).toBeNull();
    fireEvent.click(within(ana).getByRole("button", { name: "Liberar" }));
    await waitFor(() => expect(posts(calls, "/certificates/1/release")).toHaveLength(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Certificado liberado")));

    const bia = await rowOf("Bia Lima");
    expect(within(bia).queryByRole("button", { name: "Liberar" })).toBeNull();
    fireEvent.click(within(bia).getByRole("button", { name: "Retirar liberação" }));
    await waitFor(() => expect(posts(calls, "/certificates/2/unrelease")).toHaveLength(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("voltou a ser rascunho")));
  });

  it("erro ao liberar mostra a mensagem do servidor", async () => {
    mockApi({ ...base(), "POST /certificates/1/release": () => json(404, { message: "Certificado não encontrado." }) });
    renderPage();
    fireEvent.click(within(await rowOf("Ana Souza")).getByRole("button", { name: "Liberar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Certificado não encontrado."));
  });

  it("depois de liberar, a lista é recarregada (invalida o cache)", async () => {
    let released = false;
    const calls = mockApi({
      ...base(),
      "GET /certificates": () =>
        json(200, [{ ...certs[0], status: released ? "RELEASED" : "DRAFT" }], { "X-Total-Count": "1" }),
      "POST /certificates/1/release": () => {
        released = true;
        return json(200, {});
      },
    });
    renderPage();
    const ana = await rowOf("Ana Souza");
    expect(within(ana).getByTestId("status-badge")).toHaveTextContent("Rascunho");
    const before = calls.filter((c) => c.path === "/certificates" && c.query.get("limit") === "10").length;
    fireEvent.click(within(ana).getByRole("button", { name: "Liberar" }));
    await waitFor(() => expect(within(screen.getByRole("table")).getByTestId("status-badge")).toHaveTextContent("Liberado"));
    expect(calls.filter((c) => c.path === "/certificates" && c.query.get("limit") === "10").length).toBeGreaterThan(before);
  });
});

describe("Lista: arquivo assinado", () => {
  const pick = async (name: string, file: File) => {
    await clickMenuAction("Enviar assinado", await rowOf(name));
    fireEvent.change(screen.getByTestId("signed-input"), { target: { files: [file] } });
  };
  const pdf = () => new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" });

  it("envia o arquivo como multipart `file` para POST /certificates/:id/signed", async () => {
    const calls = mockApi({ ...base(), "POST /certificates/1/signed": () => json(200, { ...certs[0], hasSigned: true }) });
    renderPage();
    const input = await screen.findByTestId("signed-input");
    expect(input).toHaveAttribute("accept", expect.stringContaining("application/pdf"));
    expect(input).toHaveAttribute("accept", expect.stringContaining("image/webp"));
    await pick("Ana Souza", pdf());
    await waitFor(() => expect(posts(calls, "/certificates/1/signed")).toHaveLength(1));
    const sent = posts(calls, "/certificates/1/signed")[0]!;
    expect(sent.form?.get("file")).toBeInstanceOf(File);
    expect((sent.form?.get("file") as File).name).toBe("scan.pdf");
    // multipart: o navegador define o boundary, sem Content-Type manual
    expect(sent.headers["Content-Type"]).toBeUndefined();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Arquivo assinado enviado."));
  });

  it("recusa no navegador arquivo grande demais ou de formato errado (nenhum POST)", async () => {
    const calls = mockApi(base());
    renderPage();
    await pick("Ana Souza", new File([new Uint8Array(10 * 1024 * 1024 + 1)], "grande.pdf", { type: "application/pdf" }));
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringMatching(/passa de 10 MB/));
    await pick("Ana Souza", new File(["x"], "nota.txt", { type: "text/plain" }));
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringMatching(/Formato não aceito/));
    expect(posts(calls, "/certificates/1/signed")).toHaveLength(0);
  });

  it.each([
    [413, "SIGNED_FILE_TOO_LARGE", /passa de 10 MB/],
    [415, "SIGNED_FILE_UNSUPPORTED", /PDF, JPG, PNG ou WebP/],
    [409, "SIGNED_QUOTA_EXCEEDED", /limite de armazenamento/],
    [503, "SIGNED_PROCESSING_UNAVAILABLE", /processar a imagem/],
  ])("erro %i (%s) do servidor vira mensagem em português", async (status, code, expected) => {
    mockApi({ ...base(), "POST /certificates/1/signed": () => json(status, { statusCode: status, error: "x", code, message: "msg do servidor" }) });
    renderPage();
    await pick("Ana Souza", pdf());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(expected)));
  });

  it("baixa o assinado por blob autenticado e escolhe a extensão pelo Content-Type", async () => {
    const calls = mockApi({
      ...base(),
      "GET /certificates/2/signed": () =>
        new Response(new Blob(["png"], { type: "image/png" }), { status: 200, headers: { "Content-Type": "image/png" } }),
    });
    renderPage();
    await clickMenuAction("Baixar assinado", await rowOf("Bia Lima"));
    await waitFor(() => expect(downloads).toEqual(["certificado-assinado-cxyz789.png"]));
    const call = calls.find((c) => c.path === "/certificates/2/signed")!;
    expect(call.headers["Authorization"]).toBe("Bearer tok"); // blob autenticado, nunca <a href> direto
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("'Baixar assinado' e 'Remover assinado' só existem para quem tem assinado", async () => {
    mockApi(base());
    renderPage();
    await expectMenuAction("Baixar assinado", await rowOf("Bia Lima"));
    expect(queryMenuAction("Baixar assinado", await rowOf("Ana Souza"))).toBeNull();
    expect(queryMenuAction("Remover assinado", await rowOf("Ana Souza"))).toBeNull();
    expect(queryMenuAction("Enviar assinado", await rowOf("Ana Souza"))).not.toBeNull();
  });

  it("remover assinado só depois de confirmar (DELETE /certificates/:id/signed)", async () => {
    const calls = mockApi({ ...base(), "DELETE /certificates/2/signed": () => new Response(null, { status: 204 }) });
    renderPage();
    await clickMenuAction("Remover assinado", await rowOf("Bia Lima"));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Bia Lima/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remover" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(1));
    expect(calls.find((c) => c.method === "DELETE")!.path).toBe("/certificates/2/signed");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Arquivo assinado removido."));
  });

  it("o PDF gerado continua baixando por blob autenticado como .pdf", async () => {
    const calls = mockApi({
      ...base(),
      "GET /certificates/1/pdf": () => new Response(new Blob(["%PDF"], { type: "application/pdf" }), { headers: { "Content-Type": "application/pdf" } }),
    });
    renderPage();
    fireEvent.click(within(await rowOf("Ana Souza")).getByRole("button", { name: "Baixar PDF" }));
    await waitFor(() => expect(downloads).toEqual(["certificado-cabc123.pdf"]));
    expect(calls.find((c) => c.path === "/certificates/1/pdf")!.headers["Authorization"]).toBe("Bearer tok");
  });
});

describe("Lista: permissões (useCan)", () => {
  it("INSTRUTOR (só leitura): sem liberar, sem enviar/remover assinado, sem lote de liberação; mas baixa PDF e assinado", async () => {
    loginAs("INSTRUTOR");
    mockApi(base());
    renderPage({ initialEventId: 7, onPrepare: vi.fn() });
    const bia = await rowOf("Bia Lima");
    expect(within(bia).queryByRole("button", { name: /Liberar|Retirar liberação/ })).toBeNull();
    expect(within(bia).getByRole("button", { name: "Baixar PDF" })).toBeInTheDocument();
    expect(queryMenuAction("Enviar assinado", bia)).toBeNull();
    expect(queryMenuAction("Remover assinado", bia)).toBeNull();
    await expectMenuAction("Baixar assinado", bia);
    expect(screen.queryByRole("button", { name: /Preparar em lote/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Emitir certificado" })).toBeNull();
    // a barra de lote aparece (ver/baixar), mas sem "Liberar todos do evento"
    expect(await screen.findByTestId("batch-bar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Liberar todos do evento/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Baixar todos \(ZIP\)/ })).toBeInTheDocument();
  });

  it("PROFESSOR (view/create/edit): libera e envia assinado, mas não apaga", async () => {
    loginAs("PROFESSOR");
    mockApi(base());
    renderPage({ onPrepare: vi.fn() });
    const ana = await rowOf("Ana Souza");
    expect(within(ana).getByRole("button", { name: "Liberar" })).toBeInTheDocument();
    expect(queryMenuAction("Enviar assinado", ana)).not.toBeNull();
    expect(queryMenuAction("Apagar", ana)).toBeNull();
    expect(screen.getByRole("button", { name: /Preparar em lote/ })).toBeInTheDocument();
  });
});

describe("Barra de lote (filtro de evento)", () => {
  const zipResponse = (headers: Record<string, string>) =>
    new Response(new Blob(["PK"], { type: "application/zip" }), {
      status: 200,
      headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="certificados-batizado-2026-2026-12-05.zip"', ...headers },
    });

  it("só aparece com um evento filtrado; mostra os totais (contagens por X-Total-Count)", async () => {
    mockApi(base());
    renderPage();
    await rowOf("Ana Souza");
    expect(screen.queryByTestId("batch-bar")).toBeNull();
    await waitFor(() => expect(within(screen.getByLabelText("Evento")).getAllByRole("option")).toHaveLength(3));
    fireEvent.change(screen.getByLabelText("Evento"), { target: { value: "7" } });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("2 certificados · 1 rascunho · 1 assinado"));
    expect(within(bar).getByText(/Batizado 2026/)).toBeInTheDocument();
  });

  it("Liberar todos do evento: confirma com a QUANTIDADE e faz POST /certificates/release { eventId }", async () => {
    const calls = mockApi({
      ...base(),
      "POST /certificates/release": () => json(200, { released: 1, skipped: 0 }),
    });
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("1 rascunho"));
    fireEvent.click(within(bar).getByRole("button", { name: /Liberar todos do evento/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Liberar 1 certificado?")).toBeInTheDocument();
    expect(within(dialog).getByText(/Batizado 2026/)).toBeInTheDocument();
    expect(posts(calls, "/certificates/release")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Liberar 1" }));
    await waitFor(() => expect(posts(calls, "/certificates/release")).toHaveLength(1));
    expect(posts(calls, "/certificates/release")[0]!.body).toEqual({ eventId: 7 });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 certificado liberado."));
  });

  it("sem rascunhos o botão de liberar fica desabilitado", async () => {
    mockApi(base(certs.filter((c) => c.id !== 1)));
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("0 rascunhos"));
    expect(within(bar).getByRole("button", { name: /Liberar todos do evento/ })).toBeDisabled();
  });

  it("Baixar todos (ZIP) usa blob autenticado e mostra 'N incluídos, M ficaram de fora' (cabeçalhos X-Certificates-*)", async () => {
    const calls = mockApi({
      ...base(),
      "GET /certificates/export": () => zipResponse({ "X-Certificates-Included": "2", "X-Certificates-Skipped": "1" }),
    });
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("2 certificados"));
    fireEvent.click(within(bar).getByRole("button", { name: /Baixar todos \(ZIP\)/ }));
    await waitFor(() => expect(within(bar).getByTestId("zip-result")).toHaveTextContent("ZIP baixado: 2 incluídos, 1 ficou de fora."));
    const call = calls.find((c) => c.path === "/certificates/export")!;
    expect(Object.fromEntries(call.query)).toEqual({ eventId: "7", versao: "gerado" });
    expect(call.headers["Authorization"]).toBe("Bearer tok");
    expect(downloads).toEqual(["certificados-batizado-2026-2026-12-05.zip"]);
    expect(toast.success).toHaveBeenCalledWith("ZIP baixado: 2 incluídos, 1 ficou de fora.");
  });

  it("ZIP dos assinados pede versao=assinado e respeita o filtro de situação; sem cabeçalhos só confirma o download", async () => {
    const calls = mockApi({
      ...base(),
      "GET /certificates/export": () =>
        new Response(new Blob(["PK"], { type: "application/zip" }), { headers: { "Content-Type": "application/zip" } }),
    });
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("1 assinado"));
    fireEvent.click(within(bar).getByRole("button", { name: /ZIP dos assinados/ }));
    await waitFor(() => expect(within(bar).getByTestId("zip-result")).toHaveTextContent("ZIP baixado."));
    expect(Object.fromEntries(calls.find((c) => c.path === "/certificates/export")!.query)).toEqual({ eventId: "7", versao: "assinado" });
    expect(downloads[0]).toBe(fallbackZipName({ eventId: 7, versao: "assinado" }));

    // com o filtro de situação ativo, o ZIP leva o status
    fireEvent.change(screen.getByLabelText("Situação"), { target: { value: "RELEASED" } });
    await waitFor(() => expect(within(screen.getByTestId("batch-bar")).getByTestId("batch-summary")).toHaveTextContent("1 certificado"));
    fireEvent.click(within(screen.getByTestId("batch-bar")).getByRole("button", { name: /Baixar todos \(ZIP\)/ }));
    await waitFor(() => expect(calls.filter((c) => c.path === "/certificates/export")).toHaveLength(2));
    expect(Object.fromEntries(calls.filter((c) => c.path === "/certificates/export")[1]!.query)).toEqual({
      eventId: "7",
      status: "RELEASED",
      versao: "gerado",
    });
  });

  it("passou de 300 (X-Total-Count): aviso e botões do ZIP desabilitados; nenhum download", async () => {
    const calls = mockApi({
      ...base(),
      "GET /certificates": (c) => json(200, [], { "X-Total-Count": c.query.get("signed") === "true" ? "5" : "301" }),
    });
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByRole("alert")).toHaveTextContent(/301 certificados.*no máximo 300/));
    expect(within(bar).getByRole("button", { name: /Baixar todos \(ZIP\)/ })).toBeDisabled();
    // os assinados (5) ainda cabem
    expect(within(bar).getByRole("button", { name: /ZIP dos assinados/ })).toBeEnabled();
    expect(calls.filter((c) => c.path === "/certificates/export")).toHaveLength(0);
  });

  it("exatamente 300 ainda pode baixar", async () => {
    mockApi({ ...base(), "GET /certificates": () => json(200, [], { "X-Total-Count": "300" }) });
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("300 certificados"));
    expect(within(bar).queryByRole("alert")).toBeNull();
    expect(within(bar).getByRole("button", { name: /Baixar todos \(ZIP\)/ })).toBeEnabled();
  });

  it.each([
    [409, { code: "BULK_LIMIT", message: "Limite." }, /até 300 certificados/],
    [429, { message: "Muitas." }, /Aguarde um minuto/],
  ])("erro %i do ZIP vira mensagem em português", async (status, body, expected) => {
    mockApi({ ...base(), "GET /certificates/export": () => json(status, body) });
    renderPage({ initialEventId: 7 });
    const bar = await screen.findByTestId("batch-bar");
    await waitFor(() => expect(within(bar).getByTestId("batch-summary")).toHaveTextContent("2 certificados"));
    fireEvent.click(within(bar).getByRole("button", { name: /Baixar todos \(ZIP\)/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(expected)));
    expect(downloads).toHaveLength(0);
  });
});

describe("Lista no celular", () => {
  it("vira cartões; as ações principais são botões com texto que QUEBRAM de linha e o resto fica em 'Mais ações'", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    mockApi(base());
    renderPage({ onPrepare: vi.fn() });
    const cards = await screen.findAllByTestId("auto-card");
    expect(cards).toHaveLength(3);
    expect(screen.queryByRole("table")).toBeNull();

    const ana = cards.find((c) => within(c).queryByText("Ana Souza"))!;
    expect(within(ana).getByText("Rascunho")).toBeInTheDocument();
    expect(within(ana).getByText("Corda Verde e Amarela")).toBeInTheDocument();
    const actions = within(ana).getByTestId("auto-card-actions");
    expect(actions.className).toContain("flex-wrap"); // regra recente: ações do cartão quebram de linha
    expect(within(actions).getByRole("button", { name: "Liberar" })).toHaveTextContent("Liberar");
    expect(within(actions).getByRole("button", { name: "Baixar PDF" })).toHaveTextContent("Baixar PDF");
    expect(within(actions).getByRole("button", { name: "Editar" })).toHaveTextContent("Editar");
    expect(within(actions).getByRole("button", { name: "Mais ações de Ana Souza" })).toBeInTheDocument();
    await expectMenuAction("Enviar assinado", ana);
  });

  it("tablet com o menu lateral aberto (800 px): a tabela larga não cabe, então também vira cartões, com os filtros recolhidos", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 800 });
    mockApi(base());
    renderPage();
    expect(await screen.findAllByTestId("auto-card")).toHaveLength(3);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByTestId("filters-toggle")).toBeInTheDocument();
    // a partir de 1100 px volta a tabela
    cleanup();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1100 });
    renderPage();
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByTestId("auto-card")).toBeNull();
  });

  it("a paginação continua reservando a coluna dos botões flutuantes", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    mockApi(base());
    renderPage();
    await screen.findAllByTestId("auto-card");
    expect(screen.getByTestId("table-pagination").className).toContain("pr-[calc(4.25rem+env(safe-area-inset-right))]");
  });
});
