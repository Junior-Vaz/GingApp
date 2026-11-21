import { api } from "@/lib/api";

/** Extensão por tipo MIME do arquivo devolvido pelo backend. Desconhecido cai em .pdf (padrão do gerado). */
const EXTENSION_BY_MIME = new Map<string, string>([
  ["application/pdf", "pdf"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

/** Tipo MIME puro (sem parâmetros tipo `; charset=...`, sem maiúsculas). */
const baseMime = (mime: string | null | undefined): string => (mime ?? "").replace(/;.*$/s, "").trim().toLowerCase();

/** Extensão a partir do Content-Type. Desconhecido ou ausente = pdf. */
export function certificateFileExtension(mime: string | null | undefined): string {
  return EXTENSION_BY_MIME.get(baseMime(mime)) ?? "pdf";
}

/** Nome do arquivo baixado: certificado-<id>.<ext>, com a extensão do tipo real (pdf, jpg, png ou webp). */
export const certificatePdfFilename = (id: number, mime?: string | null): string =>
  `certificado-${id}.${certificateFileExtension(mime)}`;

/**
 * Baixa o arquivo de um certificado PRÓPRIO (GET /certificates/:id/pdf, com o token do app). O backend devolve
 * o assinado quando existir (senão o gerado); a extensão segue o Content-Type da resposta. O blob vira um
 * link temporário clicado em memória; o backend responde 404 se o certificado não for do usuário.
 */
export async function downloadCertificatePdf(id: number): Promise<void> {
  const source = await api.getBlob(`/certificates/${id}/pdf`);
  // Tipo conhecido: mantém o blob (o tipo vai no link). Desconhecido: trata como PDF, como antes.
  const blob = EXTENSION_BY_MIME.has(baseMime(source.type)) ? source : new Blob([source], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = certificatePdfFilename(id, blob.type);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
