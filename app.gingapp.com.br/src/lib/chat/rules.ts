import { ApiError } from "@/lib/api";
import { fmt } from "@/lib/format";
import { imageSrc } from "@/lib/uploads";
import type { ChatMessage, ChatReportReason, ChatSettings, ChatStickerPayload } from "./api";
import { getBuiltinSticker } from "./stickers-catalog";

/* ---------------------------------------------------------------------------------------------
 * Regras puras do chat (testáveis sem React): agrupamento por autor/dia, "só emoji", mensagens de erro por `code`,
 * recentes de emoji (única coisa do chat que vai ao localStorage) e identificador de reenvio.
 * ------------------------------------------------------------------------------------------- */

/** Contador de caracteres aparece a partir daqui (contrato §9). */
export const COUNTER_FROM = 450;
/** Mensagens do mesmo autor com menos que isto entre elas ficam no mesmo bloco. */
export const GROUP_GAP_MS = 5 * 60_000;
/** Distância do fim (px) em que a lista ainda "gruda" no fim. */
export const STICK_DISTANCE_PX = 96;

export const REPORT_REASONS: readonly { value: ChatReportReason; label: string }[] = [
  { value: "OFENSIVO", label: "Ofensivo ou desrespeitoso" },
  { value: "IMPROPRIO", label: "Conteúdo impróprio" },
  { value: "SPAM", label: "Spam ou propaganda" },
  { value: "CONTATO", label: "Pediu telefone ou rede social" },
  { value: "OUTRO", label: "Outro motivo" },
];

export const MUTE_OPTIONS: readonly { label: string; minutes: number | null }[] = [
  { label: "1 hora", minutes: 60 },
  { label: "24 horas", minutes: 24 * 60 },
  { label: "7 dias", minutes: 7 * 24 * 60 },
  { label: "Até desfazer", minutes: null },
];

/** Cargos de equipe: só o MESTRE oculta/silencia quem tem um destes (contrato §2, hierarquia). */
export const STAFF_ROLE_LABELS: readonly string[] = ["Mestre", "Professor", "Instrutor"];

/** Selo de cargo: só equipe (Aluno e vazio não mostram selo). */
export function staffBadge(roleLabel: string | null): string | null {
  if (!roleLabel) return null;
  return roleLabel === "Aluno" ? null : roleLabel;
}

/** Uuid do envio (idempotência no servidor). `crypto.randomUUID` com fallback para navegadores/contextos sem ele. */
export function newClientMsgId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    /* cai no fallback */
  }
  const hex = (size: number): string => {
    let out = "";
    for (let i = 0; i < size; i += 1) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  };
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/* ---------- Texto ---------- */

const EMOJI_UNIT = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]️?⃣)/u;

/** Graphemes do texto (Intl.Segmenter quando existe; senão pontos de código). */
function graphemes(text: string): string[] {
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: "grapheme" }) => { segment: (input: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (Segmenter) return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment);
  return Array.from(text);
}

/** Quantos emojis tem a mensagem SE ela é só de emoji (1 a 3, espaços permitidos); senão `0`. */
export function emojiOnlyCount(text: string | null): number {
  if (!text) return 0;
  const parts = graphemes(text.trim()).filter((part) => part.trim() !== "");
  if (parts.length < 1 || parts.length > 3) return 0;
  return parts.every((part) => EMOJI_UNIT.test(part)) ? parts.length : 0;
}

export const isEmojiOnly = (text: string | null): boolean => emojiOnlyCount(text) > 0;

/* ---------- Datas ---------- */

export function dayKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** "Hoje", "Ontem" ou "28 de novembro de 2026". */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const key = dayKey(iso);
  if (key === dayKey(now.toISOString())) return "Hoje";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (key === dayKey(yesterday.toISOString())) return "Ontem";
  return fmt(date, "d 'de' MMMM 'de' yyyy");
}

/** Horário discreto do balão ("21:05"). */
export function timeLabel(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : fmt(date, "HH:mm");
}

/* ---------- Agrupamento ---------- */

/** Mensagem na tela: do servidor ou ainda local (envio otimista). `local` só existe no envio em curso/com falha. */
export interface DisplayMessage extends ChatMessage {
  local?: { status: "sending" | "failed"; error: string | null };
}

export type ListEntry =
  | { kind: "day"; key: string; label: string }
  | { kind: "message"; key: string; message: DisplayMessage; firstInGroup: boolean; lastInGroup: boolean };

export const isRemoved = (message: { status: ChatMessage["status"] }): boolean => message.status !== "PUBLISHED";

/** Intercala separadores de dia e marca início/fim de bloco (mesmo autor, mesmo dia, intervalo curto, não removida). */
export function buildEntries(messages: readonly DisplayMessage[], now: Date = new Date()): ListEntry[] {
  const entries: ListEntry[] = [];
  let previous: DisplayMessage | null = null;
  let previousEntry: Extract<ListEntry, { kind: "message" }> | null = null;
  for (const message of messages) {
    const day = dayKey(message.createdAt);
    if (!previous || dayKey(previous.createdAt) !== day) {
      entries.push({ kind: "day", key: `day-${day || message.id}`, label: dayLabel(message.createdAt, now) });
      previousEntry = null;
    }
    const joins =
      previous !== null &&
      previousEntry !== null &&
      !isRemoved(previous) &&
      !isRemoved(message) &&
      previous.author.userId === message.author.userId &&
      new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() < GROUP_GAP_MS;
    if (joins && previousEntry) previousEntry.lastInGroup = false;
    const entry: Extract<ListEntry, { kind: "message" }> = {
      kind: "message",
      key: message.clientMsgId ? `m-${message.clientMsgId}` : `m-${message.id}`,
      message,
      firstInGroup: !joins,
      lastInGroup: true,
    };
    entries.push(entry);
    previous = message;
    previousEntry = entry;
  }
  return entries;
}

/* ---------- Reações (otimista) ---------- */

/** Aplica localmente o toggle da minha reação (o servidor devolve a lista oficial depois). */
export function toggleReactionLocal(reactions: readonly { emoji: string; count: number; mine: boolean }[], emoji: string) {
  const current = reactions.find((item) => item.emoji === emoji);
  if (current?.mine) {
    return reactions.flatMap((item) => (item.emoji !== emoji ? [item] : item.count <= 1 ? [] : [{ ...item, count: item.count - 1, mine: false }]));
  }
  if (current) return reactions.map((item) => (item.emoji === emoji ? { ...item, count: item.count + 1, mine: true } : item));
  return [...reactions, { emoji, count: 1, mine: true }];
}

export const myReactionCount = (reactions: readonly { mine: boolean }[]): number => reactions.filter((item) => item.mine).length;

/* ---------- Hierarquia de moderação (espelho do servidor; o servidor decide de verdade) ---------- */

/**
 * O moderador pode ocultar/silenciar o autor? PROFESSOR/INSTRUTOR não moderam equipe (Mestre/Professor/Instrutor); o MESTRE
 * modera todos, menos ele mesmo (não se silencia). Mensagem própria nunca é "moderada" (a pessoa apaga a sua).
 */
export function canModerateAuthor(opts: { canModerate: boolean; isMestre: boolean; mine: boolean; authorRoleLabel: string | null }): boolean {
  if (!opts.canModerate || opts.mine) return false;
  if (opts.isMestre) return true;
  return !(opts.authorRoleLabel && STAFF_ROLE_LABELS.includes(opts.authorRoleLabel));
}

export type MessageAction =
  | { kind: "react" }
  | { kind: "report" }
  | { kind: "delete" }
  | { kind: "hide" }
  | { kind: "mute"; minutes: number | null; label: string }
  | { kind: "restore" };

/** O que o menu da mensagem oferece (a mesma regra decide se o botão "⋯" existe). O servidor continua decidindo de verdade. */
export function menuOptions(message: Pick<ChatMessage, "mine" | "status" | "author">, settings: ChatSettings) {
  const published = message.status === "PUBLISHED";
  const moderate = published && canModerateAuthor({ canModerate: settings.canModerate, isMestre: settings.isMestre, mine: message.mine, authorRoleLabel: message.author.roleLabel });
  return {
    react: published && settings.canPost,
    // Denunciar não é escrever: o responsável (somente leitura) e quem está silenciado também denunciam (contrato §14, item 19).
    report: published && settings.canRead && !message.mine,
    remove: published && message.mine,
    hide: moderate,
    mute: moderate,
    restore: message.status === "HIDDEN" && settings.canModerate,
  };
}

export const hasMenu = (options: ReturnType<typeof menuOptions>): boolean => Object.values(options).some(Boolean);

/* ---------- Erros em português ---------- */

function untilText(until: unknown): string | null {
  if (typeof until !== "string") return null;
  const date = new Date(until);
  return Number.isNaN(date.getTime()) ? null : fmt(date, "dd/MM 'às' HH:mm");
}

export const mutedMessage = (until: string | null): string => {
  const text = untilText(until);
  return text ? `Você está sem poder escrever até ${text}.` : "Você está sem poder escrever neste chat até um moderador liberar.";
};

/** Mensagem amigável por `code` do servidor; sem rede e outros casos têm texto próprio. */
export function chatErrorMessage(error: unknown, fallback = "Não foi possível concluir. Tente de novo."): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "CHAT_SLOW_MODE":
        return "Calma! Espere um instante.";
      case "CHAT_DUPLICATE":
        return "Você acabou de enviar isso. Espere um pouco.";
      case "CHAT_CONTACT_INFO":
        return "Por segurança, não envie telefone, e-mail ou links.";
      case "CHAT_BLOCKED_WORD":
        return "Sua mensagem tem uma palavra que não é permitida neste grupo.";
      case "CHAT_MUTED": {
        const until = (error.body as { until?: unknown } | undefined)?.until;
        return mutedMessage(typeof until === "string" ? until : null);
      }
      case "CHAT_READ_ONLY":
        return "Você acompanha este chat como responsável e não pode escrever.";
      case "CHAT_DISABLED":
        return "O chat deste grupo está desligado no momento.";
      case "CHAT_VALIDATION":
        return error.message || "Mensagem inválida.";
      case "CHAT_NOT_FOUND":
        return "Esta mensagem não está mais disponível.";
      case "CHAT_REACTION_LIMIT":
        return "Você pode usar até 3 reações por mensagem. Remova uma para escolher outra.";
      case "CHAT_FORBIDDEN":
        return "Você não tem permissão para fazer isso.";
      case "CHAT_INVALID_STATE":
        return "Esta mensagem mudou enquanto você mexia nela. Atualize o chat.";
      case "CHAT_TOO_MANY_REQUESTS":
        return "Muitas tentativas seguidas. Aguarde um pouco e tente de novo.";
      case "CHAT_MODERATION_NOT_ALLOWED":
        return "Você não tem permissão para moderar esta pessoa ou mensagem.";
      case "CHAT_INVALID_CURSOR":
        return "Não foi possível carregar mensagens anteriores.";
      default:
        break;
    }
    if (error.status === 429) return "Muitas tentativas seguidas. Aguarde um pouco e tente de novo.";
    return error.message || fallback;
  }
  // fetch() rejeita com TypeError quando não há rede.
  if (error instanceof TypeError) return "Sem conexão. Verifique sua internet e tente de novo.";
  return fallback;
}

/** Erros depois dos quais as permissões mudaram: o app recarrega as configurações. */
export const SETTINGS_STALE_CODES: readonly string[] = ["CHAT_DISABLED", "CHAT_MUTED", "CHAT_READ_ONLY"];

/** Erros que repetir não resolve (o texto precisaria mudar). Só orienta o texto do balão com falha. */
export const NON_RETRYABLE_CODES: readonly string[] = ["CHAT_CONTACT_INFO", "CHAT_BLOCKED_WORD", "CHAT_VALIDATION", "CHAT_READ_ONLY", "CHAT_DISABLED"];

/* ---------- Recentes de emoji (único dado do chat em localStorage) ---------- */

export const RECENT_EMOJIS_KEY = "gingapp:chat:recent-emojis";
export const RECENT_EMOJIS_MAX = 24;

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadRecentEmojis(): string[] {
  try {
    const raw = store()?.getItem(RECENT_EMOJIS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 16).slice(0, RECENT_EMOJIS_MAX) : [];
  } catch {
    return [];
  }
}

/** Põe o emoji no topo dos recentes (sem repetir) e devolve a lista nova. Falha de armazenamento é ignorada. */
export function pushRecentEmoji(char: string): string[] {
  const next = [char, ...loadRecentEmojis().filter((item) => item !== char)].slice(0, RECENT_EMOJIS_MAX);
  try {
    store()?.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
  } catch {
    /* sem armazenamento: só não lembra */
  }
  return next;
}

/* ---------- Figurinha ---------- */

/** Figurinha no formato do `StickerView` (url de upload resolvida para a origem da API). */
export function stickerViewSource(sticker: ChatStickerPayload) {
  return sticker.kind === "custom" ? ({ kind: "custom", url: imageSrc(sticker.url), label: sticker.label } as const) : ({ kind: "builtin", key: sticker.key } as const);
}

/** Texto curto da mensagem (leitura de tela/denúncia): corpo ou rótulo da figurinha. */
export function messageSummary(message: Pick<ChatMessage, "body" | "sticker" | "status">): string {
  if (message.status !== "PUBLISHED") return "Mensagem removida";
  if (message.sticker) {
    const label = message.sticker.kind === "custom" ? message.sticker.label : (getBuiltinSticker(message.sticker.key)?.label ?? message.sticker.key);
    return `Figurinha ${label}`;
  }
  return message.body ?? "";
}
