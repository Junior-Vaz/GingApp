import type { BulkItem, BulkPayload, Candidate, PrepareLevel } from "../api";
import { BULK_LIMIT } from "../certificate-utils";

/** Edição do usuário sobre um candidato (só o que ele mexeu; o resto vem do padrão). */
export interface RowOverride {
  selected?: boolean;
  /** `null` = "Sem corda". */
  toLevelId?: number | null;
}

export type RowOverrides = Record<number, RowOverride>;

/** Estado efetivo de um candidato: marcado por padrão (menos "já existe") e a corda sugerida como padrão. */
export interface RowState {
  selectable: boolean;
  selected: boolean;
  toLevelId: number | null;
}

export function rowStateOf(item: Candidate, overrides: RowOverrides): RowState {
  const selectable = item.existingCertificateId === null;
  const override = overrides[item.studentId];
  return {
    selectable,
    selected: selectable && (override?.selected ?? true),
    toLevelId: override && "toLevelId" in override ? (override.toLevelId ?? null) : (item.suggestedNextLevel?.id ?? null),
  };
}

export const selectableItems = (items: Candidate[]): Candidate[] => items.filter((i) => i.existingCertificateId === null);

export const selectedItems = (items: Candidate[], overrides: RowOverrides): Candidate[] =>
  items.filter((i) => rowStateOf(i, overrides).selected);

export interface PayloadInput {
  title: string;
  eventId: number | null;
  /** "" = modelo padrão do grupo (não envia `templateId`). */
  templateId: string;
  /** yyyy-MM-dd ou "" (o servidor usa hoje). */
  issuedAt: string;
  /** `true` = já liberar (`RELEASED`); padrão `false` = rascunho (`DRAFT`). */
  release: boolean;
  items: Candidate[];
  overrides: RowOverrides;
}

/** Corpo exato do POST /certificates/bulk (contrato §5): só os marcados; `toLevelId` só quando há corda escolhida. */
export function buildBulkPayload(input: PayloadInput): BulkPayload {
  const items: BulkItem[] = selectedItems(input.items, input.overrides).map((item) => {
    const { toLevelId } = rowStateOf(item, input.overrides);
    return { studentId: item.studentId, ...(toLevelId !== null ? { toLevelId } : {}) };
  });
  return {
    title: input.title.trim(),
    ...(input.eventId !== null ? { eventId: input.eventId } : {}),
    ...(input.templateId && Number.isInteger(Number(input.templateId)) ? { templateId: Number(input.templateId) } : {}),
    ...(input.issuedAt ? { issuedAt: input.issuedAt } : {}),
    status: input.release ? "RELEASED" : "DRAFT",
    items,
  };
}

export type PrepareProblem = "title" | "event" | "none" | "limit";

/** Por que ainda não dá para criar (ou `null`). */
export function prepareProblem(args: { title: string; needsEvent: boolean; eventId: number | null; selected: number }): PrepareProblem | null {
  if (args.title.trim().length < 2) return "title";
  if (args.needsEvent && args.eventId === null) return "event";
  if (args.selected === 0) return "none";
  if (args.selected > BULK_LIMIT) return "limit";
  return null;
}

export const PROBLEM_TEXT: Record<PrepareProblem, string> = {
  title: "Informe o título do certificado (mínimo 2 caracteres).",
  event: "Escolha o evento.",
  none: "Marque ao menos um aluno.",
  limit: `São no máximo ${BULK_LIMIT} certificados por vez. Desmarque alguns alunos e crie em partes.`,
};

const SKIP_TEXT: Record<string, string> = {
  ALREADY_EXISTS: "Já existe um certificado deste evento para o aluno.",
  CERTIFICATE_EXISTS: "Já existe um certificado deste evento para o aluno.",
  DUPLICATE: "Aluno repetido na lista.",
  STUDENT_NOT_FOUND: "Aluno não encontrado neste grupo.",
  NOT_FOUND: "Aluno não encontrado neste grupo.",
  LEVEL_NOT_FOUND: "Corda não encontrada neste grupo.",
  INVALID_LEVEL: "Corda inválida para este aluno.",
  OUT_OF_SCOPE: "Aluno fora da sua unidade.",
  FORBIDDEN_UNIT: "Aluno fora da sua unidade.",
  INACTIVE: "Aluno inativo.",
  STUDENT_INACTIVE: "Aluno inativo.",
};

/** Motivo do `skipped` em português: código conhecido vira frase; texto já em português passa direto; o resto cita o código. */
export function skipReasonLabel(reason: string): string {
  const known = SKIP_TEXT[reason.trim().toUpperCase()];
  if (known) return known;
  if (/\s/.test(reason.trim())) return reason.trim();
  return `Não foi possível criar (${reason}).`;
}

/** Níveis ordenados pela ordem de graduação (para o select "Corda que vai receber"). */
export const sortLevels = (levels: PrepareLevel[]): PrepareLevel[] =>
  [...levels].sort((a, b) => (a.graduationSystemId ?? 0) - (b.graduationSystemId ?? 0) || (a.order ?? 0) - (b.order ?? 0));
