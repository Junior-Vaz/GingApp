/**
 * Nomes do ZIP de certificados (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §6) — funções PURAS, testadas em
 * test/certificate-preparation.spec.ts. Tudo ASCII: nada do que vem do aluno/evento chega ao nome sem passar por `slugify`
 * (sem `/`, `\`, `..`, controle nem acento) e a extensão vem de uma lista fixa.
 */

const ENTRY_EXTENSIONS = new Set(['pdf', 'jpg', 'png', 'webp']);

/** minúsculas ASCII, [a-z0-9] separados por um único "-", sem "-" nas pontas, até `max` caracteres. Vazio = `fallback`. */
export function slugify(value: string | null | undefined, max = 40, fallback = 'aluno'): string {
  const slug = (value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug || fallback;
}

/** Últimos 6 caracteres [a-z0-9] do código de verificação (completa com zeros se o código for mais curto). */
export function codeTail(verificationCode: string | null | undefined): string {
  const clean = (verificationCode ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean.slice(-6).padStart(6, '0');
}

/**
 * `<NNN>-<nome-do-aluno-slug>-<últimos-6-do-código>.<pdf|jpg|png|webp>`. `position` (1-based) garante que o nome nunca se repete
 * dentro do ZIP, mesmo com homônimos. Extensão fora da lista = `pdf`.
 */
export function zipEntryName(position: number, studentName: string | null | undefined, verificationCode: string | null | undefined, ext: string): string {
  const safeExt = ENTRY_EXTENSIONS.has(ext) ? ext : 'pdf';
  const n = String(Math.max(0, Math.trunc(position))).padStart(3, '0');
  return `${n}-${slugify(studentName)}-${codeTail(verificationCode)}.${safeExt}`;
}

/** `certificados-<slug-do-evento|grupo>-<aaaa-mm-dd>.zip` (a data é a do dia no fuso do grupo, passada pelo chamador). */
export function zipFileName(scopeName: string | null | undefined, isoDay: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(isoDay) ? isoDay : '0000-00-00';
  return `certificados-${slugify(scopeName, 40, 'grupo')}-${day}.zip`;
}
