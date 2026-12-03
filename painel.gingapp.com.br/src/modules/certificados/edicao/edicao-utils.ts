import { ApiError } from "@/lib/api";
import { plural } from "@/lib/plural";
import { BULK_LIMIT, isReleased, type Certificate, type CertificateStatus } from "../certificate-utils";

/**
 * Edição, regeneração e exclusão de RASCUNHOS em lote (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md).
 * Tudo aqui é puro (sem React, sem rede): tipos do contrato §2, leitura estrita das respostas, agrupamento dos
 * "ignorados" por motivo, validação dos campos e mensagens em português por `code`/status.
 */

// ------------------------------------------------------------------ seleção

/** O que a lista guarda de cada certificado marcado (nome e título servem para o resultado dizer QUEM foi ignorado). */
export interface SelectedCertificate {
  id: number;
  status: CertificateStatus;
  studentName: string;
  title: string;
}

export const toSelected = (c: Certificate): SelectedCertificate => ({
  id: c.id,
  status: isReleased(c) ? "RELEASED" : "DRAFT",
  studentName: c.student.name,
  title: c.title,
});

export interface SelectionSummary {
  total: number;
  /** Ids dos rascunhos: só estes vão para editar/regenerar/excluir. */
  draftIds: number[];
  draftCount: number;
  /** Liberados marcados: contam como "ignorados" nas ações de rascunho (continuam valendo no ZIP). */
  releasedCount: number;
  allIds: number[];
  /** Mais marcados que o teto de uma chamada (300). */
  overLimit: boolean;
  /** Rascunhos acima do teto de uma chamada (300). */
  draftsOverLimit: boolean;
}

export function summarizeSelection(selected: Iterable<SelectedCertificate>): SelectionSummary {
  const draftIds: number[] = [];
  const allIds: number[] = [];
  let releasedCount = 0;
  for (const item of selected) {
    allIds.push(item.id);
    if (item.status === "DRAFT") draftIds.push(item.id);
    else releasedCount += 1;
  }
  return {
    total: allIds.length,
    draftIds,
    draftCount: draftIds.length,
    releasedCount,
    allIds,
    overLimit: allIds.length > BULK_LIMIT,
    draftsOverLimit: draftIds.length > BULK_LIMIT,
  };
}

/** "3 liberados serão ignorados" / "1 liberado será ignorado" ("" quando não há liberados). */
export function releasedIgnoredText(releasedCount: number): string {
  if (releasedCount <= 0) return "";
  return releasedCount === 1 ? "1 liberado será ignorado" : `${releasedCount} liberados serão ignorados`;
}

// ------------------------------------------------------------------ corpo e resposta (contrato §2)

export type SkipReason = "RELEASED" | "NOT_FOUND" | "LEVEL_INVALID" | "DUPLICATE_EVENT" | "TEMPLATE_INVALID";

/** Ordem em que os motivos aparecem no resultado. */
export const SKIP_REASONS: readonly SkipReason[] = ["RELEASED", "NOT_FOUND", "LEVEL_INVALID", "DUPLICATE_EVENT", "TEMPLATE_INVALID"];

export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  RELEASED: "já liberados",
  NOT_FOUND: "não encontrados",
  LEVEL_INVALID: "corda de outro sistema de graduação",
  DUPLICATE_EVENT: "aluno já tem certificado neste evento",
  TEMPLATE_INVALID: "modelo inválido",
};

export interface SkippedItem {
  id: number;
  reason: string;
  message: string;
}

export type BatchAction = "update" | "delete" | "regenerate";

/** O que o servidor devolveu, já lido: a contagem (`updated`/`deleted`/`regenerated`) e os `skipped`. */
export interface BatchOutcome {
  action: BatchAction;
  count: number;
  skipped: SkippedItem[];
}

/** Chave da contagem em cada resposta (§2.1, §2.2, §2.3). */
export const COUNT_KEY: Record<BatchAction, "updated" | "deleted" | "regenerated"> = {
  update: "updated",
  delete: "deleted",
  regenerate: "regenerated",
};

/** Corpo de POST /certificates/bulk-update: `changes` leva só as chaves marcadas (`null` = limpar evento/corda). */
export interface BulkChanges {
  title?: string;
  issuedAt?: string;
  eventId?: number | null;
  toLevelId?: number | null;
  templateId?: number;
}

export interface RegenerateBody {
  ids: number[];
  templateId?: number;
  recalculateLevels: boolean;
}

/** Corpo do POST /certificates/regenerate: `templateId` só quando se escolheu um modelo; `recalculateLevels` sempre explícito. */
export function regenerateBody(ids: number[], templateId: string, recalculateLevels: boolean): RegenerateBody {
  return { ids, ...(templateId ? { templateId: Number(templateId) } : {}), recalculateLevels };
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Resposta fora do formato do contrato: nunca vira `undefined`/`NaN` na tela; a ação falha com mensagem genérica. */
export class UnexpectedResponseError extends Error {
  constructor(what: string) {
    super(`Resposta inesperada do servidor (${what}).`);
    this.name = "UnexpectedResponseError";
  }
}

function parseSkipped(raw: unknown): SkippedItem[] {
  if (!Array.isArray(raw)) throw new UnexpectedResponseError("skipped");
  return raw.map((item) => {
    if (!isRecord(item)) throw new UnexpectedResponseError("skipped[]");
    const { id, reason, message } = item;
    if (typeof id !== "number" || !Number.isInteger(id)) throw new UnexpectedResponseError("skipped[].id");
    if (typeof reason !== "string") throw new UnexpectedResponseError("skipped[].reason");
    return { id, reason, message: typeof message === "string" ? message : "" };
  });
}

/** Lê EXATAMENTE as chaves do servidor: `{ updated | deleted | regenerated: number, skipped: [{ id, reason, message }] }`. */
export function parseBatchResult(action: BatchAction, raw: unknown): BatchOutcome {
  if (!isRecord(raw)) throw new UnexpectedResponseError(COUNT_KEY[action]);
  const count = raw[COUNT_KEY[action]];
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) throw new UnexpectedResponseError(COUNT_KEY[action]);
  return { action, count, skipped: parseSkipped(raw["skipped"]) };
}

// ------------------------------------------------------------------ resultado agrupado por motivo

export interface SkippedGroup {
  reason: string;
  /** Motivo em português; motivo desconhecido (servidor novo) usa a mensagem do próprio servidor. */
  label: string;
  items: SkippedItem[];
}

const isKnownReason = (reason: string): reason is SkipReason => (SKIP_REASONS as readonly string[]).includes(reason);

export function groupSkipped(skipped: readonly SkippedItem[]): SkippedGroup[] {
  const byReason = new Map<string, SkippedItem[]>();
  for (const item of skipped) {
    const list = byReason.get(item.reason) ?? [];
    list.push(item);
    byReason.set(item.reason, list);
  }
  const known = SKIP_REASONS.filter((r) => byReason.has(r)).map((r) => ({ reason: r, label: SKIP_REASON_LABEL[r], items: byReason.get(r)! }));
  const unknown = [...byReason.keys()]
    .filter((r) => !isKnownReason(r))
    .map((reason) => {
      const items = byReason.get(reason)!;
      return { reason, label: items.find((i) => i.message)?.message ?? "outros motivos", items };
    });
  return [...known, ...unknown];
}

const DONE_TEXT: Record<
  BatchAction,
  { one: string; many: string; none: string; skippedOne: string; skippedMany: (n: number) => string }
> = {
  update: {
    one: "certificado editado",
    many: "certificados editados",
    none: "Nenhum certificado foi editado.",
    skippedOne: "1 não foi alterado.",
    skippedMany: (n) => `${n} não foram alterados.`,
  },
  delete: {
    one: "rascunho excluído",
    many: "rascunhos excluídos",
    none: "Nenhum rascunho foi excluído.",
    skippedOne: "1 não foi excluído.",
    skippedMany: (n) => `${n} não foram excluídos.`,
  },
  regenerate: {
    one: "rascunho regenerado",
    many: "rascunhos regenerados",
    none: "Nenhum rascunho foi regenerado.",
    skippedOne: "1 não foi regenerado.",
    skippedMany: (n) => `${n} não foram regenerados.`,
  },
};

/** "3 certificados editados. 2 não foram alterados." (usado no toast e no topo do resultado). */
export function outcomeSummary(outcome: BatchOutcome): string {
  const text = DONE_TEXT[outcome.action];
  const done = outcome.count === 0 ? text.none : `${outcome.count} ${outcome.count === 1 ? text.one : text.many}.`;
  const n = outcome.skipped.length;
  if (n === 0) return done;
  return `${done} ${n === 1 ? text.skippedOne : text.skippedMany(n)}`;
}

// ------------------------------------------------------------------ erros em português (sem texto técnico)

const ACTION_FALLBACK: Record<BatchAction | "edit", string> = {
  update: "Não foi possível editar os certificados.",
  delete: "Não foi possível excluir os rascunhos.",
  regenerate: "Não foi possível regenerar os rascunhos.",
  edit: "Não foi possível salvar o certificado.",
};

/** Mensagem por `code` de negócio, depois por status HTTP; nunca o texto cru do servidor. */
export function editErrorMessage(error: unknown, action: BatchAction | "edit"): string {
  if (error instanceof ApiError) {
    if (error.code === "BULK_LIMIT") return `São no máximo ${BULK_LIMIT} certificados por vez. Desmarque alguns e tente de novo.`;
    if (error.code === "BULK_CONFLICT") return "Outra pessoa mexeu nos mesmos certificados ao mesmo tempo. Atualize a lista e tente de novo.";
    if (error.code === "CERTIFICATE_RELEASED") return "Este certificado já foi liberado: a corda, o evento e o modelo só podem ser alterados em rascunho. Atualize a lista.";
    if (error.status === 400 && action === "edit") {
      return "Alguma informação não foi aceita. A corda destino precisa ser do mesmo sistema de graduação da corda atual do aluno; confira também o evento e o modelo.";
    }
    if (error.status === 400) return "Alguma informação não foi aceita (evento, corda ou modelo inválido). Confira os campos e tente de novo.";
    if (error.status === 403) return "Você não tem permissão para esta ação.";
    if (error.status === 404) return "Certificado não encontrado. Atualize a lista.";
    if (error.status === 409) return "Este certificado mudou enquanto você editava. Atualize a lista e tente de novo.";
    if (error.status === 429) return "Muitas ações em lote seguidas. Aguarde um minuto e tente de novo.";
    if (error.status >= 500) return "O servidor não conseguiu concluir agora. Tente de novo em instantes.";
    return ACTION_FALLBACK[action];
  }
  if (error instanceof TypeError) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return ACTION_FALLBACK[action];
}

// ------------------------------------------------------------------ editar em lote (campos opcionais)

export type EditField = "title" | "issuedAt" | "eventId" | "toLevelId" | "templateId";

/** Valor do <select> de evento/corda para "sem evento"/"sem corda destino" (`null` no corpo). */
export const NONE_VALUE = "none";

export interface BulkEditForm {
  use: Record<EditField, boolean>;
  title: string;
  issuedAt: string;
  /** "" = ainda não escolheu · NONE_VALUE = sem evento · "<id>". */
  eventId: string;
  /** "" = ainda não escolheu · NONE_VALUE = sem corda destino · "<id>". */
  toLevelId: string;
  /** "" = ainda não escolheu · "<id>". */
  templateId: string;
}

export const emptyBulkEditForm = (): BulkEditForm => ({
  use: { title: false, issuedAt: false, eventId: false, toLevelId: false, templateId: false },
  title: "",
  issuedAt: "",
  eventId: "",
  toLevelId: "",
  templateId: "",
});

export const TITLE_MIN = 2;
export const TITLE_MAX = 120;

export const isIsoDay = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const validateTitle = (raw: string): string | null => {
  const value = raw.trim();
  if (value.length < TITLE_MIN) return `Informe o título (mínimo ${TITLE_MIN} caracteres).`;
  if (value.length > TITLE_MAX) return `O título aceita até ${TITLE_MAX} caracteres.`;
  return null;
};

const toIdOrNull = (value: string): number | null => (value === NONE_VALUE ? null : Number(value));
const isChoice = (value: string): boolean => value === NONE_VALUE || (value !== "" && Number.isInteger(Number(value)) && Number(value) >= 1);

export interface BulkEditValidation {
  changes: BulkChanges;
  errors: Partial<Record<EditField, string>>;
  /** Quantos campos estão marcados. */
  marked: number;
  /** Pode enviar: ao menos um marcado e nenhum marcado com erro. */
  valid: boolean;
}

/** Só as caixas marcadas entram em `changes`; cada marcada precisa de um valor válido. */
export function validateBulkEdit(form: BulkEditForm): BulkEditValidation {
  const changes: BulkChanges = {};
  const errors: Partial<Record<EditField, string>> = {};
  let marked = 0;

  if (form.use.title) {
    marked += 1;
    const problem = validateTitle(form.title);
    if (problem) errors.title = problem;
    else changes.title = form.title.trim();
  }
  if (form.use.issuedAt) {
    marked += 1;
    if (!isIsoDay(form.issuedAt)) errors.issuedAt = "Informe uma data válida.";
    else changes.issuedAt = form.issuedAt;
  }
  if (form.use.eventId) {
    marked += 1;
    if (!isChoice(form.eventId)) errors.eventId = "Escolha o evento ou “Sem evento”.";
    else changes.eventId = toIdOrNull(form.eventId);
  }
  if (form.use.toLevelId) {
    marked += 1;
    if (!isChoice(form.toLevelId)) errors.toLevelId = "Escolha a corda ou “Sem corda destino”.";
    else changes.toLevelId = toIdOrNull(form.toLevelId);
  }
  if (form.use.templateId) {
    marked += 1;
    if (!isChoice(form.templateId) || form.templateId === NONE_VALUE) errors.templateId = "Escolha o modelo.";
    else changes.templateId = Number(form.templateId);
  }
  return { changes, errors, marked, valid: marked > 0 && Object.keys(errors).length === 0 };
}

/** Linhas do resumo antes de confirmar ("Título → Batizado 2026", "Evento → Sem evento"...). */
export function describeChanges(
  changes: BulkChanges,
  names: { event: (id: number) => string; level: (id: number) => string; template: (id: number) => string },
  formatDay: (iso: string) => string,
): string[] {
  const lines: string[] = [];
  if (changes.title !== undefined) lines.push(`Título → ${changes.title}`);
  if (changes.issuedAt !== undefined) lines.push(`Data de emissão → ${formatDay(changes.issuedAt)}`);
  if (changes.eventId !== undefined) lines.push(`Evento → ${changes.eventId === null ? "Sem evento" : names.event(changes.eventId)}`);
  if (changes.toLevelId !== undefined) lines.push(`Corda destino → ${changes.toLevelId === null ? "Sem corda destino" : names.level(changes.toLevelId)}`);
  if (changes.templateId !== undefined) lines.push(`Modelo → ${names.template(changes.templateId)} (o desenho é refeito)`);
  return lines;
}

// ------------------------------------------------------------------ editar UM rascunho (PATCH /certificates/:id)

export interface DraftEditForm {
  title: string;
  issuedAt: string;
  /** "" ou NONE_VALUE = sem evento · "<id>". */
  eventId: string;
  /** "" ou NONE_VALUE = sem corda destino · "<id>". */
  toLevelId: string;
  /** "" = manter o modelo atual · "<id>". */
  templateId: string;
  fileUrl: string;
}

export const draftToForm = (c: Certificate): DraftEditForm => ({
  title: c.title,
  issuedAt: c.issuedAt ? c.issuedAt.slice(0, 10) : "",
  eventId: c.eventId ? String(c.eventId) : c.event ? String(c.event.id) : NONE_VALUE,
  toLevelId: c.toLevel ? String(c.toLevel.id) : NONE_VALUE,
  templateId: "",
  fileUrl: c.fileUrl ?? "",
});

/** Corpo do PATCH com SÓ o que mudou. */
export interface DraftPatch {
  title?: string;
  issuedAt?: string;
  eventId?: number | null;
  toLevelId?: number | null;
  templateId?: number;
  fileUrl?: string | null;
}

export interface DraftEditValidation {
  patch: DraftPatch;
  errors: Partial<Record<"title" | "issuedAt" | "fileUrl", string>>;
  /** Há ao menos uma mudança e nenhum erro. */
  valid: boolean;
}

const sameId = (value: string, current: number | null | undefined): boolean =>
  (value === "" || value === NONE_VALUE ? null : Number(value)) === (current ?? null);

const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;

export function validateDraftEdit(original: Certificate, form: DraftEditForm): DraftEditValidation {
  const before = draftToForm(original);
  const patch: DraftPatch = {};
  const errors: DraftEditValidation["errors"] = {};

  const title = form.title.trim();
  if (title !== before.title.trim()) {
    const problem = validateTitle(title);
    if (problem) errors.title = problem;
    else patch.title = title;
  } else {
    const problem = validateTitle(title);
    if (problem) errors.title = problem;
  }
  if (form.issuedAt !== before.issuedAt) {
    // `issuedAt` não pode ser limpo (o servidor responde 400 com null): vazio = não muda.
    if (form.issuedAt === "") errors.issuedAt = "A data de emissão não pode ficar vazia.";
    else if (!isIsoDay(form.issuedAt)) errors.issuedAt = "Informe uma data válida.";
    else patch.issuedAt = form.issuedAt;
  }
  if (!sameId(form.eventId, original.eventId ?? original.event?.id ?? null)) patch.eventId = form.eventId === "" || form.eventId === NONE_VALUE ? null : Number(form.eventId);
  if (!sameId(form.toLevelId, original.toLevel?.id ?? null)) patch.toLevelId = form.toLevelId === "" || form.toLevelId === NONE_VALUE ? null : Number(form.toLevelId);
  if (form.templateId !== "" && Number(form.templateId) !== (original.templateId ?? null)) patch.templateId = Number(form.templateId);
  const fileUrl = form.fileUrl.trim();
  if (fileUrl !== before.fileUrl.trim()) {
    if (fileUrl !== "" && !URL_RE.test(fileUrl)) errors.fileUrl = "Informe uma URL válida (http/https).";
    else patch.fileUrl = fileUrl === "" ? null : fileUrl;
  }
  return { patch, errors, valid: Object.keys(patch).length > 0 && Object.keys(errors).length === 0 };
}

// ------------------------------------------------------------------ textos dos diálogos

export const deleteDescription = (draftCount: number, releasedCount: number): string => {
  const kept =
    releasedCount > 0
      ? ` ${releasedCount === 1 ? "1 liberado será mantido" : `${releasedCount} liberados serão mantidos`}.`
      : "";
  return `Não dá para desfazer. Os arquivos assinados enviados para ${draftCount === 1 ? "este rascunho" : "estes rascunhos"} também são apagados.${kept}`;
};

export const deleteTitle = (draftCount: number): string => `Excluir ${plural(draftCount, "rascunho")}?`;
