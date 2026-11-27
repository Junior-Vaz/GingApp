import { ApiError, type QueryParams } from "@/lib/api";
import { plural } from "@/lib/plural";
import { STUDENT_STATUS_LABEL, type StudentStatus } from "./schema";

/**
 * Relação de alunos em PDF (contrato `docs/CONTRATO_RELACAO_ALUNOS_PDF.md`): utilitários puros do diálogo.
 * Rota: GET /students/roster.pdf (mesmos filtros da lista, sem paginação).
 */

export const ROSTER_PATH = "/students/roster.pdf";
/** Teto do servidor: acima disso o PDF não é gerado (409 ROSTER_LIMIT). */
export const ROSTER_LIMIT = 1000;
export const ROSTER_TITLE_MAX = 80;
/** Chave do localStorage com as últimas escolhas do diálogo (modelo, foto e campos). */
export const ROSTER_PREFS_KEY = "painel:alunos:roster-pdf";

export type RosterLayout = "lista" | "cartoes";

/** Campos opcionais do `fields` (a foto tem parâmetro próprio e o nome sempre sai). Ordem = a do contrato. */
export const ROSTER_FIELDS = [
  "apelido",
  "corda",
  "turma",
  "unidade",
  "situacao",
  "idade",
  "nascimento",
  "telefone",
  "email",
  "responsavel",
] as const;
export type RosterField = (typeof ROSTER_FIELDS)[number];

export const ROSTER_FIELD_LABEL: Record<RosterField, string> = {
  apelido: "Apelido",
  corda: "Corda",
  turma: "Turma",
  unidade: "Unidade",
  situacao: "Situação",
  idade: "Idade",
  nascimento: "Nascimento",
  telefone: "Telefone",
  email: "E-mail",
  responsavel: "Responsável",
};

export const ROSTER_LAYOUTS: { value: RosterLayout; label: string; hint: string }[] = [
  { value: "lista", label: "Lista", hint: "1 coluna, cerca de 12 alunos por página" },
  { value: "cartoes", label: "Cartões", hint: "2 colunas, foto maior, cerca de 10 por página" },
];

/** Dados pessoais de contato: marcá-los dispara o aviso da LGPD. */
export const ROSTER_SENSITIVE_FIELDS: readonly RosterField[] = ["telefone", "email", "responsavel", "nascimento"];
export const ROSTER_LGPD_NOTICE = "Dados de contato são pessoais (LGPD): imprima só o necessário.";

export interface RosterOptions {
  layout: RosterLayout;
  /** `false` envia `foto=false` (sem foto de perfil na relação). */
  foto: boolean;
  fields: RosterField[];
}

/** Padrões do contrato: lista, com foto, `apelido,corda,turma,situacao`. */
export const DEFAULT_ROSTER_OPTIONS: RosterOptions = {
  layout: "lista",
  foto: true,
  fields: ["apelido", "corda", "turma", "situacao"],
};

/** Filtros da tela de Alunos (os mesmos de `GET /students`): textos vazios = sem filtro. */
export interface RosterFilters {
  status: string;
  unitId: string;
  groupRoleId: string;
  q: string;
}

const isField = (value: unknown): value is RosterField => ROSTER_FIELDS.includes(value as RosterField);

/** Mantém só campos válidos, sem repetir, na ordem canônica do contrato. */
export function normalizeFields(fields: readonly unknown[]): RosterField[] {
  return ROSTER_FIELDS.filter((field) => fields.includes(field));
}

export const hasSensitiveField = (fields: readonly RosterField[]): boolean =>
  fields.some((field) => ROSTER_SENSITIVE_FIELDS.includes(field));

/** Título para o servidor: sem espaços nas pontas e limitado a 80; vazio = não envia (vale o padrão). */
export function cleanTitle(raw: string): string {
  return raw.trim().slice(0, ROSTER_TITLE_MAX).trim();
}

/**
 * Parâmetros EXATOS do contrato: `q/status/unitId/groupRoleId` (só os preenchidos), `layout`, `fields` em lista separada
 * por vírgula, `foto=false` só quando a foto está desligada e `titulo` só quando preenchido.
 * Sem nenhum campo opcional, `fields` vai vazio (`fields=`): o diálogo precisa dizer "nenhum" e não o padrão do servidor.
 */
export function buildRosterParams(filters: RosterFilters, options: RosterOptions, titulo: string): QueryParams {
  const title = cleanTitle(titulo);
  return {
    q: filters.q.trim(),
    status: filters.status,
    unitId: filters.unitId,
    groupRoleId: filters.groupRoleId,
    layout: options.layout,
    fields: normalizeFields(options.fields).join(","),
    ...(options.foto ? {} : { foto: false }),
    ...(title ? { titulo: title } : {}),
  };
}

/** Monta `/students/roster.pdf?...` mantendo `fields=` mesmo vazio (o `buildQuery` genérico descartaria). */
export function rosterPath(filters: RosterFilters, options: RosterOptions, titulo: string): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(buildRosterParams(filters, options, titulo))) {
    if (key === "fields" || (value !== undefined && value !== null && value !== "")) search.set(key, String(value));
  }
  return `${ROSTER_PATH}?${search.toString()}`;
}

// ------------------------------------------------------------------ resumo dos filtros

export interface RosterFilterNames {
  /** Nome da unidade do filtro (quando já carregado). */
  unitName?: string | undefined;
  /** Nome do cargo do filtro (quando já carregado). */
  roleName?: string | undefined;
}

/** Frases dos filtros atuais em português: ["Situação: Ativo", "Unidade: Sede", "Cargo: Monitor", "Busca: “ana”"]. */
export function describeFilters(filters: RosterFilters, names: RosterFilterNames = {}): string[] {
  const parts: string[] = [];
  if (filters.status) parts.push(`Situação: ${STUDENT_STATUS_LABEL[filters.status as StudentStatus] ?? filters.status}`);
  if (filters.unitId) parts.push(`Unidade: ${names.unitName ?? `#${filters.unitId}`}`);
  if (filters.groupRoleId) parts.push(`Cargo: ${names.roleName ?? `#${filters.groupRoleId}`}`);
  const query = filters.q.trim();
  if (query) parts.push(`Busca: “${query}”`);
  return parts;
}

/** "128 alunos (filtros atuais: Situação: Ativo · Busca: “ana”)" ou "128 alunos (sem filtros)". */
export function rosterSummary(total: number, filters: RosterFilters, names: RosterFilterNames = {}): string {
  const parts = describeFilters(filters, names);
  return `${plural(total, "aluno")} (${parts.length > 0 ? `filtros atuais: ${parts.join(" · ")}` : "sem filtros"})`;
}

/** Estado do botão pela contagem: `ok`, `empty` (0 alunos) ou `too-many` (acima de 1000). */
export function rosterStatus(total: number): "ok" | "empty" | "too-many" {
  if (total <= 0) return "empty";
  return total > ROSTER_LIMIT ? "too-many" : "ok";
}

export const formatCount = (n: number): string => n.toLocaleString("pt-BR");

export const rosterTooManyMessage = (total: number): string =>
  `A relação aceita até ${formatCount(ROSTER_LIMIT)} alunos por PDF e a lista atual tem ${formatCount(total)}. Use a busca ou os filtros de situação, unidade e cargo para reduzir.`;

export const ROSTER_EMPTY_MESSAGE = "Nenhum aluno com os filtros atuais. Ajuste os filtros da tela para gerar a relação.";

// ------------------------------------------------------------------ erros em português

const bodyCount = (error: ApiError): number | null => {
  for (const key of ["total", "count"]) {
    const value = error.body?.[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
};

/** Mensagem em português por código de negócio (404 `ROSTER_EMPTY`, 409 `ROSTER_LIMIT`) e depois por status. */
export function rosterErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "ROSTER_EMPTY") return ROSTER_EMPTY_MESSAGE;
    if (error.code === "ROSTER_LIMIT" || error.status === 409) {
      const count = bodyCount(error);
      return count !== null ? rosterTooManyMessage(count) : `A relação aceita até ${formatCount(ROSTER_LIMIT)} alunos por PDF. Use a busca ou os filtros para reduzir.`;
    }
    if (error.status === 403) return "Você não tem permissão para imprimir a relação de alunos.";
    if (error.status === 404) return "Não foi possível encontrar a relação de alunos. Atualize a página e tente de novo.";
    if (error.status === 429) return "Muitas relações geradas em pouco tempo. Aguarde um minuto e tente de novo.";
    if (error.status === 400) return "O pedido não foi aceito. Revise o título e os campos escolhidos.";
    if (error.status >= 500) return "O servidor não conseguiu gerar o PDF agora. Tente de novo em instantes.";
    return "Não foi possível gerar a relação em PDF.";
  }
  if (error instanceof TypeError) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return "Não foi possível gerar a relação em PDF.";
}

// ------------------------------------------------------------------ últimas escolhas (localStorage)

/** Lê as últimas escolhas; valor ausente, corrompido ou com campos desconhecidos cai no padrão. Nunca lança. */
export function readRosterPrefs(): RosterOptions {
  try {
    const raw = localStorage.getItem(ROSTER_PREFS_KEY);
    if (!raw) return DEFAULT_ROSTER_OPTIONS;
    const data = JSON.parse(raw) as Partial<Record<keyof RosterOptions, unknown>> | null;
    if (!data || typeof data !== "object") return DEFAULT_ROSTER_OPTIONS;
    return {
      layout: data.layout === "cartoes" ? "cartoes" : "lista",
      foto: typeof data.foto === "boolean" ? data.foto : DEFAULT_ROSTER_OPTIONS.foto,
      fields: Array.isArray(data.fields) ? normalizeFields(data.fields.filter(isField)) : DEFAULT_ROSTER_OPTIONS.fields,
    };
  } catch {
    return DEFAULT_ROSTER_OPTIONS;
  }
}

/** Guarda as escolhas. Armazenamento bloqueado/cheio: a escolha vale só nesta sessão. */
export function writeRosterPrefs(options: RosterOptions): void {
  try {
    localStorage.setItem(
      ROSTER_PREFS_KEY,
      JSON.stringify({ layout: options.layout, foto: options.foto, fields: normalizeFields(options.fields) }),
    );
  } catch {
    // sem armazenamento: nada a fazer
  }
}
