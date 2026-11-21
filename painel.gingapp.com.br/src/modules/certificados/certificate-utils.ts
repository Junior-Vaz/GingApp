import { z } from "zod";
import { ApiError, api } from "@/lib/api";
import { dayOnly, fmt, toDate, verificationUrl } from "@/lib/format";
import type { RopeStyle } from "@/lib/rope";

/** Situação do certificado (contrato de preparação §1/§4): rascunho só a equipe vê; liberado aparece para o aluno. */
export type CertificateStatus = "DRAFT" | "RELEASED";

/** Corda como o backend devolve (contrato de preparação §5: `{id,name,order,color,style,colors}`). */
export interface CertificateRope {
  id: number;
  name: string;
  order?: number | undefined;
  /** Cor única legada (`#RRGGBB`). */
  color?: string | null | undefined;
  style?: RopeStyle | null | undefined;
  colors?: string[] | null | undefined;
  tipStart?: string | null | undefined;
  tipEnd?: string | null | undefined;
}

export type SignedKind = "pdf" | "image";

/**
 * Contrato real de GET /certificates (Certificate + student {id,name}) + campos da preparação (§5.1).
 * Os campos novos são opcionais: resposta de um backend antigo vale como certificado liberado, sem assinado.
 */
export interface Certificate {
  id: number;
  studentId: number;
  studentGraduationId: number | null;
  title: string;
  issuedAt: string | null;
  verificationCode: string;
  fileUrl: string | null;
  /** Modelo usado na emissão (contrato §7); null/ausente = modelo padrão/clássico ou modelo já excluído. */
  templateId?: number | null | undefined;
  student: { id: number; name: string; /** Foto (ainda não enviada pelo backend): cai nas iniciais. */ photo?: string | null | undefined };
  /** Ausente = `RELEASED` (certificados antigos). */
  status?: CertificateStatus | undefined;
  releasedAt?: string | null | undefined;
  eventId?: number | null | undefined;
  event?: { id: number; title: string; date: string } | null | undefined;
  fromLevel?: CertificateRope | null | undefined;
  toLevel?: CertificateRope | null | undefined;
  hasSigned?: boolean | undefined;
  signedAt?: string | null | undefined;
  signedKind?: SignedKind | null | undefined;
}

export interface StudentRef {
  id: number;
  name: string;
}

export const formatIssuedAt = (iso: string | null): string =>
  iso ? fmt(dayOnly(iso), "dd/MM/yyyy") : "—";

/** Data de um evento (instante, não "data civil"): dd/mm/aaaa no fuso local. */
export const formatEventDate = (iso: string): string => fmt(toDate(iso), "dd/MM/yyyy");

export const certificateLink = (code: string): string => verificationUrl(code);

/** Certificado sem `status` (antigo) conta como liberado. */
export const isReleased = (c: Pick<Certificate, "status">): boolean => c.status !== "DRAFT";

export const STATUS_LABEL: Record<CertificateStatus, string> = { DRAFT: "Rascunho", RELEASED: "Liberado" };

/** Filtros da lista no servidor. Valor vazio = sem filtro (nao vai para a query string). */
export type CertificateFilters = {
  /** id do aluno ("" = todos). */
  studentId: string;
  /** yyyy-MM-dd (emissao), inclusivo. */
  from: string;
  to: string;
  /** "" = todas, "DRAFT" ou "RELEASED". */
  status: "" | CertificateStatus;
  /** id do evento ("" = todos). */
  eventId: string;
  /** "" = todos, "true" = só com assinado, "false" = só sem assinado. */
  signed: "" | "true" | "false";
};

export const emptyCertificateFilters = (): CertificateFilters => ({
  studentId: "",
  from: "",
  to: "",
  status: "",
  eventId: "",
  signed: "",
});
const optionalUrl = z
  .string()
  .trim()
  .refine((v) => v === "" || /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(v), "Informe uma URL válida (http/https).");

export const issueSchema = z.object({
  studentId: z.string().min(1, "Selecione o aluno."),
  title: z.string().trim().min(2, "Informe o título (mínimo 2 caracteres)."),
  issuedAt: z.string(),
  fileUrl: optionalUrl,
  /** id do modelo ("" = o padrão do grupo, escolhido pelo servidor). */
  templateId: z.string().optional(),
});
export type IssueValues = z.infer<typeof issueSchema>;

/** Edicao: aluno nunca muda num certificado emitido (UpdateCertificateDto). */
export const editSchema = z.object({
  title: z.string().trim().min(2, "Informe o título (mínimo 2 caracteres)."),
  issuedAt: z.string(),
  fileUrl: optionalUrl,
});
export type EditValues = z.infer<typeof editSchema>;

export const emptyIssue = (): IssueValues => ({ studentId: "", title: "", issuedAt: "", fileUrl: "", templateId: "" });

export const certificateToEdit = (c: Certificate): EditValues => ({
  title: c.title,
  issuedAt: c.issuedAt ? c.issuedAt.slice(0, 10) : "",
  fileUrl: c.fileUrl ?? "",
});

/** Corpo do POST /certificates. `templateId` só vai quando o usuário escolheu um modelo (senão o servidor usa o padrão). */
export function toIssuePayload(v: IssueValues) {
  return {
    studentId: Number(v.studentId),
    title: v.title.trim(),
    ...(v.issuedAt ? { issuedAt: v.issuedAt } : {}),
    ...(v.fileUrl.trim() ? { fileUrl: v.fileUrl.trim() } : {}),
    ...(v.templateId && Number.isInteger(Number(v.templateId)) ? { templateId: Number(v.templateId) } : {}),
  };
}

/**
 * Corpo do PATCH /certificates/:id. `fileUrl` esvaziado vai como `null` (limpa a coluna; '' daria
 * 400 em @IsUrl). `title` e `issuedAt` NAO sao limpaveis (null = 400): issuedAt vazio e omitido.
 */
export function toEditPayload(v: EditValues) {
  return {
    title: v.title.trim(),
    ...(v.issuedAt ? { issuedAt: v.issuedAt } : {}),
    fileUrl: v.fileUrl.trim() || null,
  };
}
/** Nome do arquivo baixado: certificado-<codigo de verificacao ou id>.pdf. */
export const certificatePdfFileName = (c: Pick<Certificate, "id" | "verificationCode">): string =>
  `certificado-${c.verificationCode || c.id}.pdf`;

// ------------------------------------------------------------------ download (sempre por blob autenticado)

/** Dispara o download de um blob no navegador (link temporário; o objeto é revogado depois). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoga depois: alguns navegadores iniciam o download de forma assíncrona.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** GET /certificates/:id/pdf (autenticado, blob) e dispara o download no navegador. Erros sobem como ApiError. */
export async function downloadCertificatePdf(c: Pick<Certificate, "id" | "verificationCode">): Promise<void> {
  const blob = await api.getBlob(`/certificates/${c.id}/pdf`);
  saveBlob(blob, certificatePdfFileName(c));
}

/** Extensão do arquivo pelo Content-Type (o assinado pode ser PDF ou imagem). Desconhecido = `pdf`. */
export function extensionFromMime(mime: string | null | undefined): "pdf" | "jpg" | "png" | "webp" {
  const type = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (type === "image/jpeg" || type === "image/jpg") return "jpg";
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  return "pdf";
}

export const signedFileName = (c: Pick<Certificate, "id" | "verificationCode">, mime: string | null | undefined): string =>
  `certificado-assinado-${c.verificationCode || c.id}.${extensionFromMime(mime)}`;

/** GET /certificates/:id/signed (autenticado, blob); a extensão sai do Content-Type da resposta. */
export async function downloadSignedCertificate(c: Pick<Certificate, "id" | "verificationCode">): Promise<void> {
  const blob = await api.getBlob(`/certificates/${c.id}/signed`);
  saveBlob(blob, signedFileName(c, blob.type));
}

// ------------------------------------------------------------------ certificado assinado: envio

/** Limite do assinado (contrato §7): 10 MB. O servidor confere de novo (413). */
export const SIGNED_MAX_BYTES = 10 * 1024 * 1024;
export const SIGNED_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";
const SIGNED_EXTENSIONS = ["pdf", "jpg", "jpeg", "png", "webp"];
const SIGNED_MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

/** Confere o arquivo antes de enviar. Devolve a mensagem do problema ou `null` se estiver tudo certo. */
export function validateSignedFile(file: Pick<File, "name" | "size" | "type">): string | null {
  const extension = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  const typeOk = SIGNED_MIMES.includes(file.type.toLowerCase()) || (file.type === "" && SIGNED_EXTENSIONS.includes(extension));
  if (!typeOk || (extension && !SIGNED_EXTENSIONS.includes(extension))) {
    return "Formato não aceito. Envie um PDF, JPG, PNG ou WebP.";
  }
  if (file.size === 0) return "O arquivo está vazio.";
  if (file.size > SIGNED_MAX_BYTES) return "O arquivo passa de 10 MB. Reduza o tamanho e tente de novo.";
  return null;
}

/** Mensagem em português para cada erro do envio/remoção do assinado (por código de negócio, depois por status). */
export function signedErrorMessage(error: unknown, fallback = "Não foi possível enviar o arquivo assinado."): string {
  if (error instanceof ApiError) {
    if (error.code === "SIGNED_FILE_TOO_LARGE" || error.status === 413) {
      return "O arquivo passa de 10 MB. Reduza o tamanho e tente de novo.";
    }
    if (error.code === "SIGNED_FILE_UNSUPPORTED" || error.status === 415) {
      return "Formato não aceito. Envie um PDF, JPG, PNG ou WebP.";
    }
    if (error.code === "SIGNED_QUOTA_EXCEEDED" || error.status === 409) {
      return "O grupo atingiu o limite de armazenamento de certificados assinados. Remova algum arquivo assinado e tente de novo.";
    }
    if (error.code === "SIGNED_PROCESSING_UNAVAILABLE" || error.status === 503) {
      return "O servidor não conseguiu processar a imagem agora. Envie o arquivo em PDF ou tente de novo mais tarde.";
    }
    if (error.status === 429) return "Muitos envios seguidos. Aguarde um minuto e tente de novo.";
    if (error.status === 403) return "Você não tem permissão para alterar o arquivo assinado.";
    if (error.status === 404) return "Certificado não encontrado. Atualize a lista.";
    return error.message || fallback;
  }
  if (error instanceof TypeError) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return fallback;
}

/** POST /certificates/:id/signed (multipart `file`). Reenviar substitui o anterior. */
export function uploadSignedCertificate(id: number, file: File): Promise<Certificate> {
  const form = new FormData();
  form.append("file", file);
  return api.postForm<Certificate>(`/certificates/${id}/signed`, form);
}

// ------------------------------------------------------------------ ZIP (contrato §6)

/** Teto de certificados por ZIP e por criação em lote (contrato §5/§6). */
export const BULK_LIMIT = 300;

export type ZipVersion = "gerado" | "assinado";

export interface ZipSelection {
  eventId?: number | undefined;
  status?: CertificateStatus | undefined;
  ids?: number[] | undefined;
  versao: ZipVersion;
}

/** Caminho do GET /certificates/export (parâmetros vazios não vão). */
export function zipPath(sel: ZipSelection): string {
  const search = new URLSearchParams();
  if (sel.ids?.length) search.set("ids", sel.ids.join(","));
  if (sel.eventId) search.set("eventId", String(sel.eventId));
  if (sel.status) search.set("status", sel.status);
  search.set("versao", sel.versao);
  return `/certificates/export?${search.toString()}`;
}

export interface ZipResult {
  /** Certificados que entraram no ZIP (`X-Certificates-Included`); `null` se o servidor não expôs o cabeçalho. */
  included: number | null;
  /** Certificados que ficaram de fora (`X-Certificates-Skipped`); `null` se não veio. */
  skipped: number | null;
  fileName: string;
}

const headerNumber = (headers: Headers, name: string): number | null => {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/** `filename="..."` do Content-Disposition (quando o servidor o expõe) ou `null`. */
export function fileNameFromDisposition(header: string | null): string | null {
  const match = header?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const name = match?.[1]?.trim();
  return name && !/[\\/]/.test(name) ? name : null;
}

/** Nome local do ZIP quando o cabeçalho não está disponível: certificados-<evento|grupo>-<aaaa-mm-dd>.zip. */
export function fallbackZipName(sel: ZipSelection, now: Date = new Date()): string {
  const day = fmt(now, "yyyy-MM-dd");
  const part = sel.eventId ? `evento-${sel.eventId}` : "grupo";
  return `certificados${sel.versao === "assinado" ? "-assinados" : ""}-${part}-${day}.zip`;
}

/** Baixa o ZIP (blob autenticado) e lê `X-Certificates-Included/Skipped` da resposta. Erros sobem como ApiError. */
export async function downloadCertificatesZip(sel: ZipSelection): Promise<ZipResult> {
  const { blob, headers } = await api.getBlobResponse(zipPath(sel));
  const fileName = fileNameFromDisposition(headers.get("Content-Disposition")) ?? fallbackZipName(sel);
  saveBlob(blob, fileName);
  return {
    included: headerNumber(headers, "X-Certificates-Included"),
    skipped: headerNumber(headers, "X-Certificates-Skipped"),
    fileName,
  };
}

/** "12 incluídos, 3 ficaram de fora." (os cabeçalhos podem não vir: aí só confirma o download). */
export function zipSummary(result: Pick<ZipResult, "included" | "skipped">): string {
  if (result.included === null && result.skipped === null) return "ZIP baixado.";
  const parts: string[] = [];
  if (result.included !== null) parts.push(`${result.included} ${result.included === 1 ? "incluído" : "incluídos"}`);
  if (result.skipped !== null) {
    parts.push(
      result.skipped === 0
        ? "nenhum ficou de fora"
        : `${result.skipped} ${result.skipped === 1 ? "ficou" : "ficaram"} de fora`,
    );
  }
  return `ZIP baixado: ${parts.join(", ")}.`;
}

export function zipErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "BULK_LIMIT" || error.status === 409) {
      return `O ZIP aceita até ${BULK_LIMIT} certificados por vez. Filtre por situação ou assinado para baixar em partes.`;
    }
    if (error.status === 429) return "Muitos downloads em ZIP seguidos. Aguarde um minuto e tente de novo.";
    if (error.status === 404) return "Nenhum certificado encontrado para baixar.";
    if (error.status === 403) return "Você não tem permissão para baixar os certificados.";
    return error.message || "Não foi possível gerar o ZIP.";
  }
  if (error instanceof TypeError) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return "Não foi possível gerar o ZIP.";
}
