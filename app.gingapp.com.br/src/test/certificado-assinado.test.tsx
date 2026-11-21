import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JourneyPage } from "@/components/gingapp/journey";
import { certificateFileExtension, certificatePdfFilename, downloadCertificatePdf } from "@/lib/certificate-pdf";
import { saveSession } from "@/lib/session";

// Selo "Assinado" na seção "Meus certificados" + extensão do download pelo Content-Type (contrato §4, §5, §11).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

type Call = { method: string; path: string; auth: string | null };
let calls: Call[] = [];
let fileResponse: () => Response = () => new Response(new Blob(["%PDF-1.4"]), { status: 200 });

function mockApi(certificates: unknown[]) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = url.replace(/^https?:\/\/[^/]+\/api/, "");
      const method = init.method ?? "GET";
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({ method, path, auth: headers["Authorization"] ?? null });
      if (path === "/certificates/me") return json(200, certificates);
      if (path === "/students/me") return json(200, [{ id: 5, name: "Aluno" }]);
      if (path === "/graduations/students/5") return json(200, []);
      if (/^\/certificates\/\d+\/pdf$/.test(path)) return fileResponse();
      return json(404, { message: `sem rota ${method} ${path}` });
    }),
  );
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

async function mountJourney() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<QueryClientProvider client={queryClient}><JourneyPage /></QueryClientProvider>));
  await settle();
  // sob carga (gate completo) a lista pode demorar: espera o titulo da secao aparecer
  for (let i = 0; i < 50 && !container!.textContent?.includes("Meus certificados"); i++) await settle();
  for (let i = 0; i < 50 && !container!.querySelector("h3"); i++) await settle();
}

const item = (over: Partial<Record<string, unknown>>) => ({
  id: 42,
  studentId: 5,
  title: "Certificado de Batizado",
  issuedAt: null,
  verificationCode: "ABC",
  hasSigned: false,
  signedKind: null,
  ...over,
});

beforeEach(() => {
  saveSession("tok", {
    id: 1, name: "A", email: "a@b.c", userType: "MEMBER", isSuperAdmin: false,
    organizationId: 1, organizationSlug: "g", role: "ALUNO",
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("extensao do arquivo por tipo (certificate-pdf)", () => {
  it.each([
    ["application/pdf", "pdf"],
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
    ["application/octet-stream", "pdf"],
    ["", "pdf"],
    ["image/gif", "pdf"],
    ["image/jpeg; charset=binary", "jpg"],
    ["IMAGE/PNG", "png"],
  ])("tipo %j -> .%s", (mime, ext) => {
    expect(certificateFileExtension(mime)).toBe(ext);
  });

  it("nome do arquivo usa id e extensao (certificado-<id>.<ext>)", () => {
    expect(certificatePdfFilename(42, "image/png")).toBe("certificado-42.png");
    expect(certificatePdfFilename(7)).toBe("certificado-7.pdf");
  });
});

describe("download pelo Content-Type (blob autenticado)", () => {
  async function downloadWith(mime: string) {
    fileResponse = () => new Response(new Blob(["bytes"]), { status: 200, headers: { "Content-Type": mime } });
    const createObjectURL = vi.fn((_blob: Blob) => "blob:fake");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
    await downloadCertificatePdf(42);
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    return { clicked, blob, revokeObjectURL };
  }

  it.each([
    ["image/jpeg", "certificado-42.jpg"],
    ["image/png", "certificado-42.png"],
    ["image/webp", "certificado-42.webp"],
    ["application/pdf", "certificado-42.pdf"],
  ])("resposta %s -> baixa %s e mantem o tipo do blob", async (mime, name) => {
    mockApi([]);
    const { clicked, blob, revokeObjectURL } = await downloadWith(mime);
    expect(clicked).toEqual([name]);
    expect(blob.type).toBe(mime);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake");
    const call = calls.find((c) => c.path === "/certificates/42/pdf")!;
    expect(call).toMatchObject({ method: "GET", auth: "Bearer tok" });
  });

  it("tipo desconhecido -> baixa como .pdf com blob application/pdf", async () => {
    mockApi([]);
    const { clicked, blob } = await downloadWith("application/octet-stream");
    expect(clicked).toEqual(["certificado-42.pdf"]);
    expect(blob.type).toBe("application/pdf");
  });
});

describe("selo Assinado na lista de certificados", () => {
  it("aparece so no certificado com hasSigned=true", async () => {
    mockApi([
      item({ id: 1, title: "Certificado Assinado", hasSigned: true, signedKind: "pdf" }),
      item({ id: 2, title: "Certificado Gerado", hasSigned: false, signedKind: null }),
    ]);
    await mountJourney();

    const titles = [...container!.querySelectorAll("h3")];
    const signedItem = titles.find((h) => h.textContent === "Certificado Assinado")!.closest("div.flex-wrap")!;
    const plainItem = titles.find((h) => h.textContent === "Certificado Gerado")!.closest("div.flex-wrap")!;
    expect(signedItem.textContent).toContain("Assinado");
    expect(plainItem.textContent).not.toContain("Assinado");
    expect([...container!.querySelectorAll("*")].filter((el) => el.children.length === 0 && el.textContent === "Assinado")).toHaveLength(1);
  });

  it("nao aparece quando hasSigned=false, mesmo com signedKind preenchido", async () => {
    mockApi([item({ id: 3, title: "Sem assinado", hasSigned: false, signedKind: "image" })]);
    await mountJourney();
    expect(container!.querySelector("h3")?.textContent).toBe("Sem assinado");
    expect(container!.textContent).not.toContain("Assinado");
  });

  it("o botao Baixar PDF continua presente no item assinado", async () => {
    mockApi([item({ id: 4, title: "Com selo", hasSigned: true, signedKind: "image" })]);
    await mountJourney();
    const buttons = [...container!.querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(buttons.some((t) => t.includes("Baixar PDF"))).toBe(true);
  });
});
