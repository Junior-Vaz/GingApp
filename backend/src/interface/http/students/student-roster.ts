import { StudentStatus } from '@prisma/client';
import { fileDate } from '../../../shared/csv/csv';
import { slugify } from '../certificates/certificate-zip';
import { ageOn, normalizeUserText } from '../feed/feed-text';

/**
 * Regras PURAS da relação de alunos em PDF (docs/CONTRATO_RELACAO_ALUNOS_PDF.md) — sem banco e sem pdfkit, testáveis em unidade
 * (test/student-roster.spec.ts): campos aceitos, idade por data civil, nome do arquivo, iniciais, cor do avatar, chips de situação,
 * texto seguro para as fontes embutidas e o resumo dos filtros.
 */

/** Campos opcionais da relação (a foto e o nome sempre saem; `foto=false` tira a foto). NUNCA existe campo de documento/CPF. */
export const ROSTER_FIELDS = ['apelido', 'corda', 'turma', 'unidade', 'situacao', 'idade', 'nascimento', 'telefone', 'email', 'responsavel'] as const;
export type RosterField = (typeof ROSTER_FIELDS)[number];

/** Padrão do contrato (§1) quando `fields` não é enviado. */
export const DEFAULT_ROSTER_FIELDS: readonly RosterField[] = ['apelido', 'corda', 'turma', 'situacao'];

export const ROSTER_LAYOUTS = ['lista', 'cartoes'] as const;
export type RosterLayout = (typeof ROSTER_LAYOUTS)[number];

/** Teto de alunos por PDF: acima disso = 409 ROSTER_LIMIT (sem gerar nada). */
export const ROSTER_MAX_STUDENTS = 1000;

export const ROSTER_DEFAULT_TITLE = 'Relação de alunos';
export const ROSTER_TITLE_MAX = 80;

/**
 * `fields=apelido,corda` (ou o parâmetro repetido) -> tokens em minúsculas, sem vazios nem repetidos, na ordem em que vieram.
 * Não valida: quem chama confere cada token contra ROSTER_FIELDS (campo desconhecido = 400). `fields=` (vazio) = nenhum campo opcional.
 * Entrada que não é texto/lista (ex.: objeto) devolve o próprio valor para a validação rejeitar.
 */
export function parseRosterFields(raw: unknown): unknown {
  if (raw === undefined || raw === null) return raw;
  const parts = Array.isArray(raw) ? raw : [raw];
  if (!parts.every((p) => typeof p === 'string')) return raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts as string[]) {
    for (const token of part.split(',')) {
      const t = token.trim().toLowerCase();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/** Os campos pedidos na ordem canônica do contrato (a ordem das colunas no PDF não depende da ordem do pedido). */
export function canonicalFields(fields: readonly string[] | undefined): RosterField[] {
  const wanted = new Set(fields ?? DEFAULT_ROSTER_FIELDS);
  return ROSTER_FIELDS.filter((f) => wanted.has(f));
}

/** Idade completa HOJE (data civil, America/Sao_Paulo). Sem nascimento, no futuro ou > 120 anos = null (o PDF mostra "—"). */
export function studentAge(birthDate: Date | null | undefined, now: Date = new Date()): number | null {
  if (!birthDate || Number.isNaN(birthDate.getTime())) return null;
  const age = ageOn(birthDate, now);
  return age >= 0 && age <= 120 ? age : null;
}

export function formatAgeBR(age: number | null): string {
  if (age === null) return '—';
  return `${age} ${age === 1 ? 'ano' : 'anos'}`;
}

/** `relacao-de-alunos-<slug-do-grupo>-<aaaa-mm-dd>.pdf` — ASCII, sem aspas/CRLF/barras (o slug só tem [a-z0-9-]). */
export function rosterFileName(groupName: string | null | undefined, now: Date = new Date()): string {
  return `relacao-de-alunos-${slugify(groupName, 40, 'grupo')}-${fileDate(now)}.pdf`;
}

/** "27/11/2026 14:32" (America/Sao_Paulo) — o rodapé e o cabeçalho. */
export function formatGeneratedAtBR(date: Date): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Texto seguro para as fontes embutidas (subset latin do @fontsource) e para a Helvetica (WinAnsi)
// ---------------------------------------------------------------------------------------------------------------

/** Pontos de código com glifo nas fontes embutidas (latin) e na Helvetica: ASCII, Latin-1, œ/Œ/ı, aspas/travessões/reticências, •, €, ™. */
const GLYPH_OK = /^[ -~¡-ÿıŒœ–—‘’“”…•€™]$/u;
const SOFT_HYPHEN = '­';
/** Letras latinas sem decomposição Unicode que as fontes não têm: troca pela letra-base (Ł -> L...). */
const LATIN_FALLBACK: Record<string, string> = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', Ŧ: 'T', ŧ: 't', Ŀ: 'L', ŀ: 'l' };

/**
 * Texto do usuário como TEXTO PURO para o PDF: normalizeUserText (NFC, sem controle/invisíveis, 1 linha) e depois só o que as fontes
 * desenham. Letra fora das fontes (ă, ł, ñ...) tenta a forma sem acento; emoji, ZWJ, seletor de variação, CJK, cirílico etc. saem
 * (senão virariam caixinha). Espaço NBSP vira espaço comum. `{}` e HTML ficam como texto literal. Vazio = ''.
 */
export function pdfSafeText(value: string | null | undefined, maxLen = 400): string {
  const base = normalizeUserText(value ?? '', false);
  if (!base) return '';
  let out = '';
  for (const ch of base.slice(0, maxLen * 4)) {
    if (ch === ' ') {
      out += ' ';
    } else if (ch === SOFT_HYPHEN) {
      continue;
    } else if (GLYPH_OK.test(ch)) {
      out += ch;
    } else {
      const plain = LATIN_FALLBACK[ch] ?? ch.normalize('NFD').replace(/\p{M}/gu, '');
      if (plain && [...plain].every((c) => GLYPH_OK.test(c))) out += plain;
    }
  }
  return out.replace(/ {2,}/g, ' ').trim().slice(0, maxLen).trim();
}

/** `titulo` do pedido: texto seguro; vazio depois da limpeza (só emoji) = o título padrão. */
export function rosterTitle(raw: string | null | undefined): string {
  return pdfSafeText(raw, ROSTER_TITLE_MAX) || ROSTER_DEFAULT_TITLE;
}

const NAME_PARTICLES = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'du', 'del', 'della', 'van', 'von', 'la', 'le']);

/** Iniciais do avatar sem foto: 1ª letra do primeiro e do último nome (sem partículas "de/da/dos..."); nome único = 1 letra. Sem letra = "?". */
export function initialsOf(name: string | null | undefined): string {
  const words = pdfSafeText(name, 120)
    .split(' ')
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
  const significant = words.filter((w) => !NAME_PARTICLES.has(w.toLowerCase()));
  const use = significant.length > 0 ? significant : words;
  if (use.length === 0) return '?';
  const first = (w: string): string => (/[\p{L}\p{N}]/u.exec(w)?.[0] ?? '').toLocaleUpperCase('pt-BR');
  const a = first(use[0]!);
  const b = use.length > 1 ? first(use[use.length - 1]!) : '';
  return `${a}${b}` || '?';
}

/** Paleta do avatar sem foto (tons escuros da marca: o texto branco sempre passa de 4,5:1). */
export const AVATAR_COLORS = ['#194931', '#2F6B4F', '#3E7C6E', '#1F5C7A', '#5B4B8A', '#8A4B6B', '#9A5B1E', '#6B5A2E'] as const;

/** Cor ESTÁVEL do avatar a partir do id do aluno (a mesma pessoa sempre sai com a mesma cor). */
export function avatarColor(id: number): string {
  const n = Math.abs(Math.trunc(Number.isFinite(id) ? id : 0));
  return AVATAR_COLORS[(n * 7 + 3) % AVATAR_COLORS.length]!;
}

export interface StatusChip {
  label: string;
  bg: string;
  fg: string;
}

/** Chip de situação (rótulos em português, como o CSV): Ativo verde, Inativo cinza, Suspenso âmbar, Ex-aluno rosado. */
export const STATUS_CHIPS: Record<StudentStatus, StatusChip> = {
  ACTIVE: { label: 'Ativo', bg: '#D8F0E0', fg: '#14673A' },
  INACTIVE: { label: 'Inativo', bg: '#E5E7EB', fg: '#4B5563' },
  SUSPENDED: { label: 'Suspenso', bg: '#FCE9C4', fg: '#8A4F06' },
  FORMER: { label: 'Ex-aluno', bg: '#F4DDDD', fg: '#8A2E2E' },
};

export function statusChip(status: StudentStatus | string): StatusChip {
  return STATUS_CHIPS[status as StudentStatus] ?? { label: pdfSafeText(String(status), 20) || '—', bg: '#E5E7EB', fg: '#4B5563' };
}

const STATUS_PLURAL_BR: Record<StudentStatus, string> = {
  ACTIVE: 'Ativos',
  INACTIVE: 'Inativos',
  SUSPENDED: 'Suspensos',
  FORMER: 'Ex-alunos',
};

const ROLE_LABEL_BR: Record<string, string> = { MESTRE: 'Mestre', PROFESSOR: 'Professor', INSTRUTOR: 'Instrutor', MONITOR: 'Monitor' };

export interface RosterFilterInfo {
  status?: StudentStatus | null;
  unitName?: string | null;
  role?: string | null;
  groupRoleName?: string | null;
  q?: string | null;
}

/**
 * Subtítulo do cabeçalho: "Situação: Ativos · Unidade: X · Cargo: Professor · Busca: Y". Sem filtro = "Todos os alunos". Uma busca que
 * parece documento/telefone (3+ dígitos: o CPF é gravado formatado e a busca casa por trecho, ex. "982.24") NUNCA é impressa — o PDF
 * não leva CPF nem pedaço dele pelo subtítulo.
 */
export function filtersSummary(filters: RosterFilterInfo): string {
  const parts: string[] = [];
  if (filters.status) parts.push(`Situação: ${STATUS_PLURAL_BR[filters.status] ?? pdfSafeText(String(filters.status), 20)}`);
  if (filters.unitName) parts.push(`Unidade: ${pdfSafeText(filters.unitName, 80) || '—'}`);
  if (filters.groupRoleName) parts.push(`Cargo: ${pdfSafeText(filters.groupRoleName, 60) || '—'}`);
  else if (filters.role) parts.push(`Cargo: ${ROLE_LABEL_BR[filters.role] ?? pdfSafeText(filters.role, 30)}`);
  const q = pdfSafeText(filters.q, 60);
  if (q) {
    const digits = (q.match(/\d/g) ?? []).length;
    parts.push(digits >= 3 ? 'Busca: (número omitido)' : `Busca: ${q}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Todos os alunos';
}
