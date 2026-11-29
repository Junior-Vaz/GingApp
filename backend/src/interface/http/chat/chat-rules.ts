import { OrgRole } from '@prisma/client';
import { normalizeUserText } from '../feed/feed-text';
import { isBuiltinStickerKey } from './chat-builtin-stickers';

/**
 * Regras PURAS do chat (sem banco, sem Nest): deteccao de contato, mensagem so de emoji, figurinha, reacoes, ETag do polling,
 * nome de exibicao e hierarquia da moderacao. Testadas em test/chat.spec.ts. O que depende do banco fica em chat*.service.ts.
 */

// ---------------------------------------------------------------------------------------------------------------
// Constantes do contrato (docs/CONTRATO_CHAT.md)
// ---------------------------------------------------------------------------------------------------------------

/** Tamanho maximo do texto (depois de normalizar). */
export const CHAT_BODY_MAX = 500;
/** Teto do texto BRUTO aceito pelo DTO (antes de normalizar: espacos/linhas em branco viram menos). */
export const CHAT_BODY_INPUT_MAX = 4000;
export const CHAT_SLOW_MODE_MAX_SECONDS = 60;
export const CHAT_SLOW_MODE_DEFAULT_SECONDS = 2;

/** Conjunto FIXO de reacoes (a ordem tambem e a de exibicao). U+2764 U+FE0F = coracao vermelho. */
export const CHAT_REACTIONS: readonly string[] = ['\u{1F44D}', '❤️', '\u{1F602}', '\u{1F525}', '\u{1F44F}', '\u{1F62E}'];
export const CHAT_MAX_REACTIONS_PER_USER = 3;

/** Mesma mensagem (texto/figurinha identicos) do mesmo autor dentro desta janela = CHAT_DUPLICATE. */
export const CHAT_DUPLICATE_WINDOW_MS = 10_000;
/** Denuncias DISTINTAS abertas que ocultam a mensagem sozinhas. */
export const CHAT_AUTO_HIDE_REPORTS = 3;
export const CHAT_MUTE_MINUTES_MIN = 5;
export const CHAT_MUTE_MINUTES_MAX = 43_200;
export const CHAT_STICKER_MAX_ACTIVE = 40;
export const CHAT_STICKER_LABEL_MAX = 40;
export const CHAT_REPORT_NOTE_MAX = 300;
export const CHAT_MUTE_REASON_MAX = 120;

export const CHAT_LIVE_LIMIT_DEFAULT = 50;
export const CHAT_LIVE_LIMIT_MAX = 60;
export const CHAT_BEFORE_LIMIT_DEFAULT = 40;
export const CHAT_UNREAD_CAP = 99;
/** Intervalos de polling sugeridos ao app (GET /chat/settings). */
export const CHAT_POLL = { openMs: 4000, idleMs: 8000, badgeMs: 45_000 } as const;

// ---------------------------------------------------------------------------------------------------------------
// Contato (todos, menos MESTRE/PROFESSOR/INSTRUTOR): URL, e-mail, rede social, telefone
// ---------------------------------------------------------------------------------------------------------------

export type ContactKind = 'URL' | 'EMAIL' | 'PHONE' | 'HANDLE';

/**
 * Dominios de topo que contam como "endereco" mesmo sem http (lista enxuta: o resto passa; o moderador cobre o que escapar). Sem os de 2 letras que
 * sao palavras comuns de texto digitado sem espaco depois do ponto (in, to, so, it, at, la, es, im, is, am, as, no, my).
 */
const TLDS =
  'com|net|org|br|io|me|gg|ly|app|link|xyz|info|co|tv|dev|page|site|online|shop|store|click|top|cc|us|pt|ru|cn|tk|ml|ga|cf|gq|pw|ws|vc|sh|ee|' +
  'social|biz|club|live|art|ai|fm|eu|uk|de|fr|lat|blog|wiki|news|zone|world|cloud|tech|email|chat|bio|bond|cyou|icu|rest|sbs|cam|vip|fun|website|space|ink|lol|wtf';
const SHORTENERS =
  'bit\\.ly|t\\.co|goo\\.gl|tinyurl\\.com|linktr\\.ee|is\\.gd|cutt\\.ly|ow\\.ly|rb\\.gy|shorturl\\.at|youtu\\.be|instagr\\.am|lnkd\\.in|bit\\.do|fb\\.me|wa\\.me|t\\.me|discord\\.gg';
const L = '\\p{L}\\p{N}';

const URL_PATTERNS: RegExp[] = [
  // http, https, ftp e a ofuscacao "hxxp" / "hxxps" (com ou sem as barras)
  /\b(?:h(?:t|x){2}ps?|ftp)\s*:/iu,
  /\bwww\s*\./iu,
  new RegExp(`(?<![${L}@-])(?:${SHORTENERS})(?![${L}])`, 'iu'),
  // host.tld (subdominios e caminho opcionais): "instagram.com/fulano", "meusite.com.br", "evil.social"
  new RegExp(`(?<![${L}@._-])[${L}](?:[${L}-]*[${L}])?(?:\\.[${L}](?:[${L}-]*[${L}])?)*\\.(?:${TLDS})(?![${L}])`, 'iu'),
  // QUALQUER dominio seguido de barra e caminho ("evil.xyz/x", "x.qq/abc"): a barra denuncia o endereco mesmo com TLD fora da lista
  new RegExp(`(?<![${L}@._-])[${L}][${L}-]*(?:\\.[${L}-]+)*\\.[a-z]{2,24}/\\S`, 'iu'),
  // "pontocom", "gmaildotcom" (sem espaco) e "fulano ponto com" no FIM da frase / seguido de pontuacao (nunca "ponto com certeza")
  /(?:ponto|dot)(?:com|net|org|br)/iu,
  /(?:ponto|dot)\s+(?:com|net|org|br)(?:\s+(?:(?:ponto|dot)\s+)?br)?(?![\p{L}])(?!\s+\p{L})/iu,
];

const EMAIL_PATTERNS: RegExp[] = [
  // qualquer arroba colada/entre palavras: "fulano@gmail.com", "fulano @ gmail . com", "fulano@gmail" (sem TLD)
  new RegExp(`[${L}_.+-]\\s*@\\s*[${L}]`, 'u'),
  // "fulano arroba gmail", "fulano (arroba) gmail", "fulano (at) gmail", "fulano [at] gmail"
  new RegExp(`[${L}]\\s*(?:\\(\\s*arroba\\s*\\)|\\[\\s*arroba\\s*\\]|\\barroba\\b|\\(\\s*at\\s*\\)|\\[\\s*at\\s*\\])\\s*[${L}]`, 'iu'),
];
/** "@fulano_2012" no comeco ou depois de espaco/dois-pontos/parenteses: usuario de rede social. */
const HANDLE_PATTERN = /(?:^|[\s:([])@[\p{L}\p{N}_.]{3,}/u;

/**
 * Telefone: 8+ digitos Unicode (\p{Nd}: arabe-indicos, devanagari, largura total...) SEGUIDOS, ou 9+ com ate 3 caracteres que nao sao letra entre eles
 * (espaco, ponto, traco, virgula, barra, underline, asterisco...). Datas "10/12/2026" (8 digitos com barras) e "2026-11-28" passam.
 */
const PHONE_CONTIGUOUS = /\p{Nd}{8,}/u;
const PHONE_SEPARATED = /\p{Nd}(?:[^\p{L}]{0,3}\p{Nd}){8,}/u;
/** 7+ numeros por extenso em sequencia ("nove nove nove ..."): texto sem acento. */
const NUMBER_WORDS = '(?:zero|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|one|two|three|four|five|six|seven|eight|nine)';
const SPOKEN_PHONE = new RegExp(`(?<![a-z])(?:${NUMBER_WORDS}(?![a-z])[^a-z0-9]{0,3}){7,}`, 'iu');

/**
 * Formatacao e caracteres invisiveis que escondem o conteudo: soft hyphen, CGJ, marca de arabe, preenchimentos Hangul, Mongol, espacos e marcas de
 * largura zero e de direcao, separadores/invisiveis do bloco U+2060..206F, seletores de variacao, keycap U+20E3, BOM e tags U+E0000.
 */
const HIDDEN_CHARS = /[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ⃣\u{E0000}-\u{E007F}]/gu;

/** NFKC (largura total, circulados, ligaduras) e sem invisiveis, so para a DETECCAO. Minusculas. */
function foldForContact(text: string): string {
  return text.normalize('NFKC').replace(HIDDEN_CHARS, '').toLowerCase();
}

/** Dominio com ponto ofuscado -> ponto: "meusite[.]com", "meusite(.)com", "meusite [dot] com", "meusite . com" (so antes de um TLD da lista). */
function deobfuscateDots(text: string): string {
  return text
    .replace(/\s*[[({]\s*(?:\.|dot|ponto)\s*[\])}]\s*/giu, '.')
    .replace(new RegExp(`\\s+\\.\\s+(?=(?:${TLDS})(?![${L}]))`, 'giu'), '.');
}

/**
 * O texto traz URL, e-mail, usuario de rede social ou telefone? Devolve o 1o tipo achado (ou null). Vale para quem NAO e MESTRE/PROFESSOR/INSTRUTOR.
 * Conservadora de proposito (menores). Risco residual conhecido: numero por extenso fora do padrao, texto dividido em varias mensagens, homoglifos
 * (letras de outro alfabeto parecidas) e telefone de 8 digitos com separadores. Falso positivo conhecido: 9+ digitos soltos em lista de precos
 * ("R$ 150,00 - 2024").
 */
export function detectContactInfo(text: string | null | undefined): ContactKind | null {
  if (!text) return null;
  const folded = foldForContact(text);
  const plain = deobfuscateDots(folded);
  if (EMAIL_PATTERNS.some((re) => re.test(plain))) return 'EMAIL';
  if (URL_PATTERNS.some((re) => re.test(plain))) return 'URL';
  if (HANDLE_PATTERN.test(plain)) return 'HANDLE';
  if (PHONE_CONTIGUOUS.test(plain) || PHONE_SEPARATED.test(plain)) return 'PHONE';
  const spoken = plain.normalize('NFD').replace(/\p{M}/gu, '');
  if (SPOKEN_PHONE.test(spoken)) return 'PHONE';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// So emoji
// ---------------------------------------------------------------------------------------------------------------

const EMOJI_UNIT = '\\p{Extended_Pictographic}[\\uFE0F\\u{1F3FB}-\\u{1F3FF}]?';
const EMOJI_ONLY = new RegExp(`^(?:${EMOJI_UNIT}(?:\\u200D${EMOJI_UNIT})*){1,3}$`, 'u');

/** A mensagem e SO 1 a 3 emojis (o app mostra grande)? Espacos entre eles sao ignorados. */
export function isEmojiOnly(text: string | null | undefined): boolean {
  if (!text) return false;
  return EMOJI_ONLY.test(text.replace(/\s+/g, ''));
}

// ---------------------------------------------------------------------------------------------------------------
// Figurinhas
// ---------------------------------------------------------------------------------------------------------------

export type ParsedSticker = { kind: 'builtin'; key: string } | { kind: 'custom'; id: number };

/**
 * "builtin:<chave>" (chave do catalogo embutido) ou "custom:<id>" (id inteiro positivo, sem zeros a esquerda). Qualquer outra coisa
 * = null. Se o id custom existe, e do grupo e esta ativo, quem confere e o service (banco).
 */
export function parseStickerRef(ref: unknown): ParsedSticker | null {
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > 80) return null;
  const builtin = /^builtin:([a-z0-9-]{1,40})$/.exec(ref);
  if (builtin) return isBuiltinStickerKey(builtin[1]) ? { kind: 'builtin', key: builtin[1] } : null;
  const custom = /^custom:([1-9]\d{0,9})$/.exec(ref);
  if (custom) {
    const id = Number(custom[1]);
    return id <= 2_147_483_647 ? { kind: 'custom', id } : null;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reacoes
// ---------------------------------------------------------------------------------------------------------------

const stripVariation = (value: string): string => value.replace(/️/g, '');

/** O emoji recebido (com ou sem U+FE0F) -> o emoji CANONICO do conjunto fixo, ou null se nao pertence. */
export function canonicalReaction(emoji: unknown): string | null {
  if (typeof emoji !== 'string' || emoji.length === 0 || emoji.length > 16) return null;
  const plain = stripVariation(emoji.normalize('NFC'));
  return CHAT_REACTIONS.find((r) => stripVariation(r) === plain) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// ETag do polling (janela ao vivo)
// ---------------------------------------------------------------------------------------------------------------

/** ETag FRACA `W/"<maxUpdatedAtEpochMs>-<maxId>"` (grupo sem mensagem: `W/"0-0"`). */
export function chatEtag(maxUpdatedAt: Date | null | undefined, maxId: number | null | undefined): string {
  return `W/"${maxUpdatedAt ? maxUpdatedAt.getTime() : 0}-${maxId ?? 0}"`;
}

/** `If-None-Match` casa com a ETag (comparacao fraca, lista separada por virgula e `*`)? */
export function etagMatches(ifNoneMatch: string | undefined | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const header = ifNoneMatch.trim();
  if (header === '*') return true;
  const strip = (tag: string): string => tag.trim().replace(/^W\//, '');
  const wanted = strip(etag);
  return header.split(',').some((tag) => strip(tag) === wanted);
}

// ---------------------------------------------------------------------------------------------------------------
// Cursor numerico (id da mensagem)
// ---------------------------------------------------------------------------------------------------------------

/** `before`/`cursor` = inteiro positivo (string de digitos, sem zeros a esquerda). Invalido = null (o chamador responde 400). */
export function parseIdCursor(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw)) return null;
  const id = Number(raw);
  return id <= 2_147_483_647 ? id : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Nome de exibicao e rotulo do papel
// ---------------------------------------------------------------------------------------------------------------

/**
 * Nome mostrado no chat: o APELIDO, ou o PRIMEIRO nome. Nunca o sobrenome (contrato secao 0). Sem nada = "Participante".
 */
export function chatDisplayName(nickname: string | null | undefined, fullName: string | null | undefined): string {
  // Texto puro: sem invisiveis nem marcas de direcao (bidi/tags) que fariam o nome "aparecer" diferente do que e.
  const nick = normalizeUserText(nickname, false);
  if (nick) return nick.slice(0, 40);
  const first = normalizeUserText(fullName, false)?.split(' ')[0];
  return first ? first.slice(0, 40) : 'Participante';
}

const ROLE_LABEL: Partial<Record<OrgRole, string>> = {
  [OrgRole.MESTRE]: 'Mestre',
  [OrgRole.PROFESSOR]: 'Professor',
  [OrgRole.INSTRUTOR]: 'Instrutor',
  [OrgRole.MONITOR]: 'Monitor',
  [OrgRole.ALUNO]: 'Aluno',
};

/** Rotulo do papel no grupo (RESPONSAVEL e papeis desconhecidos = null). */
export function chatRoleLabel(role: OrgRole | null | undefined): string | null {
  return role ? (ROLE_LABEL[role] ?? null) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Papeis e hierarquia da moderacao
// ---------------------------------------------------------------------------------------------------------------

/** Moderam (apagar/silenciar): MESTRE, PROFESSOR, INSTRUTOR. */
export const CHAT_MODERATOR_ROLES: readonly OrgRole[] = [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR];
/** Equipe para o chat (isenta de slow mode; da regra de contato so MESTRE/PROFESSOR/INSTRUTOR): tudo que nao e ALUNO/RESPONSAVEL. */
export const CHAT_STAFF_ROLES: readonly OrgRole[] = [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR, OrgRole.MONITOR];
/** So o MESTRE modera estes papeis (PROFESSOR/INSTRUTOR nao ocultam nem silenciam MESTRE/PROFESSOR/INSTRUTOR). */
const ONLY_MESTRE_MODERATES: readonly OrgRole[] = [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR];

export const isChatModerator = (role: OrgRole | null | undefined): boolean => !!role && CHAT_MODERATOR_ROLES.includes(role);
export const isChatStaff = (role: OrgRole | null | undefined): boolean => !!role && CHAT_STAFF_ROLES.includes(role);
/** Isentos da regra de contato: SO quem modera (MESTRE/PROFESSOR/INSTRUTOR). MONITOR e ALUNO seguem a regra. */
export const isContactExempt = (role: OrgRole | null | undefined): boolean => isChatModerator(role);

/**
 * `actor` pode ocultar a mensagem / silenciar o usuario cujo papel ATUAL no grupo e `targetRole` (null = ja nao esta no grupo)?
 * MESTRE: todos (o "nem a si mesmo" e conferido a parte, por id). PROFESSOR/INSTRUTOR: so quem nao e MESTRE/PROFESSOR/INSTRUTOR.
 */
export function canModerateRole(actor: OrgRole, targetRole: OrgRole | null | undefined): boolean {
  if (actor === OrgRole.MESTRE) return true;
  if (actor !== OrgRole.PROFESSOR && actor !== OrgRole.INSTRUTOR) return false;
  return !targetRole || !ONLY_MESTRE_MODERATES.includes(targetRole);
}

/** Quem foi ocultado/silenciado por MESTRE so o MESTRE restaura/libera; o resto, qualquer moderador. */
export function canUndoModerationBy(actor: OrgRole, doerRole: OrgRole | null | undefined): boolean {
  if (!isChatModerator(actor)) return false;
  return doerRole !== OrgRole.MESTRE || actor === OrgRole.MESTRE;
}
