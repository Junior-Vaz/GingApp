import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, errorMessage, type QueryParams } from "@/lib/api";
import { createCrud } from "@/lib/crud";
import type { EventItem } from "@/modules/eventos/types";
import {
  signedErrorMessage,
  uploadSignedCertificate,
  type Certificate,
  type CertificateRope,
  type CertificateStatus,
} from "./certificate-utils";
import {
  editErrorMessage,
  parseBatchResult,
  type BatchAction,
  type BatchOutcome,
  type BulkChanges,
  type DraftPatch,
  type RegenerateBody,
} from "./edicao/edicao-utils";

type CertificateInput = Record<string, unknown>;

/** CRUD de /certificates (lista paginada no servidor + emitir/editar/apagar). */
export const certificates = createCrud<Certificate, CertificateInput>("/certificates", {
  created: "Certificado emitido.",
  updated: "Certificado atualizado.",
  removed: "Certificado apagado.",
});

/** Qualquer mutação de certificado refaz lista, contagens e candidatos. */
const ROOT = certificates.rootKey;

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ROOT });
}

// ------------------------------------------------------------------ contagens (barra de lote)

/** Total de certificados que casam com `params` (1 item por página; o total vem do header X-Total-Count). */
export function useCertificateCount(params: QueryParams, enabled: boolean) {
  return useQuery({
    queryKey: [...ROOT, "count", params],
    queryFn: async () => (await api.getPage<Certificate>("/certificates", { ...params, limit: 1, offset: 0 })).total,
    enabled,
  });
}

// ------------------------------------------------------------------ liberar / retirar liberação

export function useReleaseCertificate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: number) => api.post<Certificate>(`/certificates/${id}/release`),
    onSuccess: () => {
      void invalidate();
      toast.success("Certificado liberado: o aluno já pode ver e baixar no app.");
    },
    onError: (error) => toast.error(errorMessage(error, "Não foi possível liberar o certificado.")),
  });
}

export function useUnreleaseCertificate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: number) => api.post<Certificate>(`/certificates/${id}/unrelease`),
    onSuccess: () => {
      void invalidate();
      toast.success("Liberação retirada: o certificado voltou a ser rascunho.");
    },
    onError: (error) => toast.error(errorMessage(error, "Não foi possível retirar a liberação.")),
  });
}

export interface ReleaseResult {
  released: number;
  skipped: number;
}

/** POST /certificates/release com `{ eventId }` (todos os rascunhos do evento) ou `{ ids }` (exatamente um dos dois). */
export function useReleaseMany() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (target: { eventId: number } | { ids: number[] }) => api.post<ReleaseResult>("/certificates/release", target),
    onSuccess: (result) => {
      void invalidate();
      const skipped = result.skipped > 0 ? ` ${result.skipped} já estavam liberados.` : "";
      toast.success(
        `${result.released} ${result.released === 1 ? "certificado liberado" : "certificados liberados"}.${skipped}`,
      );
    },
    onError: (error) => toast.error(errorMessage(error, "Não foi possível liberar os certificados.")),
  });
}

// ------------------------------------------------------------------ assinado

export function useUploadSigned() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) => uploadSignedCertificate(id, file),
    onSuccess: () => {
      void invalidate();
      toast.success("Arquivo assinado enviado.");
    },
    onError: (error) => toast.error(signedErrorMessage(error)),
  });
}

export function useRemoveSigned() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: number) => api.delete<void>(`/certificates/${id}/signed`),
    onSuccess: () => {
      void invalidate();
      toast.success("Arquivo assinado removido.");
    },
    onError: (error) => toast.error(signedErrorMessage(error, "Não foi possível remover o arquivo assinado.")),
  });
}

// ------------------------------------------------------------------ eventos (filtro e seleção)

/** Eventos para os seletores: batizados primeiro, depois os demais; dentro de cada grupo, o mais recente antes. */
export function sortEventsForCertificates(items: EventItem[]): EventItem[] {
  return [...items].sort((a, b) => {
    const batizadoA = a.type === "BATIZADO" ? 0 : 1;
    const batizadoB = b.type === "BATIZADO" ? 0 : 1;
    if (batizadoA !== batizadoB) return batizadoA - batizadoB;
    return b.date.localeCompare(a.date);
  });
}

/** GET /events (até 200, busca `q` no servidor) já ordenado para os seletores de certificado. */
export function useCertificateEvents(q = "", enabled = true) {
  const params = { q: q.trim(), limit: 200 };
  return useQuery({
    queryKey: ["certificate-events", params],
    queryFn: async () => sortEventsForCertificates((await api.getPage<EventItem>("/events", params)).items),
    enabled,
    staleTime: 30_000,
  });
}

// ------------------------------------------------------------------ preparação em lote (contrato §5)

export interface PrepareLevel extends CertificateRope {
  graduationSystemId?: number | undefined;
}

export interface Candidate {
  studentId: number;
  name: string;
  nickname: string | null;
  fullName: string | null;
  photo: string | null;
  participantStatus: string | null;
  currentLevel: CertificateRope | null;
  suggestedNextLevel: CertificateRope | null;
  /** Já existe certificado deste evento para o aluno (a tela marca "já existe" e não deixa escolher). */
  existingCertificateId: number | null;
}

export interface CandidatesResponse {
  event: { id: number; title: string; date: string; type: string } | null;
  items: Candidate[];
  levels: PrepareLevel[];
}

/** Máximo de alunos soltos por consulta de candidatos (contrato §5). */
export const MAX_LOOSE_STUDENTS = 100;

export type CandidatesSource = { eventId: number } | { studentIds: number[] } | null;

export function candidatesPath(source: Exclude<CandidatesSource, null>): string {
  return "eventId" in source
    ? `/certificates/prepare/candidates?eventId=${source.eventId}`
    : `/certificates/prepare/candidates?studentIds=${source.studentIds.join(",")}`;
}

/** GET /certificates/prepare/candidates?eventId= | ?studentIds=1,2,3 */
export function useCandidates(source: CandidatesSource) {
  return useQuery({
    queryKey: ["certificate-candidates", source],
    queryFn: () => api.get<CandidatesResponse>(candidatesPath(source!)),
    enabled: source !== null,
    // A seleção do usuário (marcados e cordas) vive no estado da tela: não refazer a consulta por foco/reconexão.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export interface BulkItem {
  studentId: number;
  toLevelId?: number;
}

export interface BulkPayload {
  title: string;
  eventId?: number;
  templateId?: number;
  issuedAt?: string;
  status: CertificateStatus;
  items: BulkItem[];
}

export interface BulkResult {
  created: { id: number; studentId: number }[];
  skipped: { studentId: number; reason: string; message?: string }[];
}

/** POST /certificates/bulk (transação única; 1..300 itens). */
export function useBulkCreate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (payload: BulkPayload) => api.post<BulkResult>("/certificates/bulk", payload),
    onSuccess: () => void invalidate(),
    onError: (error) => toast.error(bulkErrorMessage(error)),
  });
}

export function bulkErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "BULK_LIMIT") return "São no máximo 300 certificados por vez. Desmarque alguns alunos e crie em partes.";
    if (error.status === 403) return "Você não tem permissão para criar certificados.";
    return error.message || "Não foi possível criar os certificados.";
  }
  if (error instanceof TypeError) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return "Não foi possível criar os certificados.";
}

// ------------------------------------------------------------------ editar, regenerar e excluir rascunhos (contrato de edição em lote §2)

/**
 * POST de um lote de rascunhos. A resposta é lida pelas chaves EXATAS do servidor (`parseBatchResult`); o erro vira toast
 * em português por `code`/status. Quem chama decide o resto (fechar diálogo, limpar seleção, mostrar o resultado).
 */
function useBatchMutation<TVars>(action: BatchAction, path: string, toBody: (vars: TVars) => unknown) {
  const invalidate = useInvalidate();
  return useMutation<BatchOutcome, unknown, TVars>({
    mutationFn: async (vars) => parseBatchResult(action, await api.post<unknown>(path, toBody(vars))),
    onSuccess: () => void invalidate(),
    onError: (error) => toast.error(editErrorMessage(error, action)),
  });
}

/** POST /certificates/bulk-update { ids, changes } -> { updated, skipped }. */
export const useBulkUpdate = () =>
  useBatchMutation<{ ids: number[]; changes: BulkChanges }>("update", "/certificates/bulk-update", (v) => v);

/** POST /certificates/bulk-delete { ids } -> { deleted, skipped } (só rascunhos; liberados viram skipped). */
export const useBulkDeleteDrafts = () =>
  useBatchMutation<{ ids: number[] }>("delete", "/certificates/bulk-delete", (v) => ({ ids: v.ids }));

/** POST /certificates/regenerate { ids, templateId?, recalculateLevels } -> { regenerated, skipped }. */
export const useRegenerateDrafts = () =>
  useBatchMutation<RegenerateBody>("regenerate", "/certificates/regenerate", (v) => v);

/** PATCH /certificates/:id de UM rascunho, com só o que mudou (title, issuedAt, eventId, toLevelId, templateId, fileUrl). */
export function useUpdateDraft() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: DraftPatch }) => api.patch<Certificate>(`/certificates/${id}`, patch),
    onSuccess: () => {
      void invalidate();
      toast.success("Certificado atualizado.");
    },
    onError: (error) => toast.error(editErrorMessage(error, "edit")),
  });
}
