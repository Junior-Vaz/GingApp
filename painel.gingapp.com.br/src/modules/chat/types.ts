/** Tipos do chat do grupo no painel (contrato: docs/CONTRATO_CHAT.md, seções 4.1, 4.4 e 4.5). */
import { fmt, toDate } from "@/lib/format";

export type Id = number | string;

export type ReportStatus = "OPEN" | "DISMISSED" | "ACTIONED";
export type MessageStatus = "PUBLISHED" | "HIDDEN" | "DELETED";
export type MessageType = "TEXT" | "STICKER";
export type ReportReason = "OFENSIVO" | "IMPROPRIO" | "SPAM" | "CONTATO" | "OUTRO";
export type ReportAction = "DISMISS" | "HIDE";

/** Cursor opaco devolvido pelo servidor (o painel só o repassa em `?cursor=`). */
export type Cursor = string | number;

/** Autor como o contrato entrega (§4.2/§4.4): só `userId`, nome de exibição, foto e selo de papel. Nada além disso. */
export interface ChatAuthor {
  userId: Id;
  name: string;
  photo: string | null;
  roleLabel: string | null;
}

/** `GET/PUT /chat/settings` (§4.1): o painel usa só estes campos. */
export interface ChatSettings {
  enabled: boolean;
  slowModeSeconds: number;
  isMestre: boolean;
}

/** Figurinha da mensagem (§4.2): embutida (`key`) ou do grupo (`url` + `label`). */
export interface MessageSticker {
  ref: string;
  kind: "builtin" | "custom";
  key: string | null;
  url: string | null;
  label: string | null;
}

/** Conteúdo denunciado no momento da denúncia (`snapshot` do §4.4): texto OU referência de figurinha. */
export interface ReportSnapshot {
  type: MessageType;
  body: string | null;
  stickerRef: string | null;
}

/**
 * Evidência de uma mensagem apagada pelo AUTOR (só sai nas rotas de moderação): texto ou referência da figurinha,
 * guardados até o purge (90 dias). `null` = não há conteúdo guardado (apagada antes da regra ou já purgada).
 */
export interface ChatEvidence {
  type: MessageType;
  body: string | null;
  stickerRef: string | null;
}

export interface ChatReport {
  id: Id;
  messageId: Id;
  reason: ReportReason | string;
  note: string | null;
  status: ReportStatus;
  /** Denúncias OPEN da mesma mensagem. */
  count: number;
  snapshot: ReportSnapshot;
  author: ChatAuthor;
  /** `null` = a mensagem já não existe (purgada pela retenção). */
  messageStatus: MessageStatus | null;
  /** O autor apagou a mensagem depois de enviá-la. */
  deletedByAuthor: boolean;
  evidence: ChatEvidence | null;
  reportedAt: string;
}

export interface ReportsPage {
  items: ChatReport[];
  nextCursor: Cursor | null;
}

/** Mensagem do histórico recente (`GET /chat/moderation/messages`): o `Message` do §4.2 (sem reações no painel). */
export interface ModMessage {
  id: Id;
  type: MessageType;
  status: MessageStatus;
  body: string | null;
  sticker: MessageSticker | null;
  author: ChatAuthor;
  mine: boolean;
  createdAt: string;
  /** Só em `HIDDEN`: ocultada sozinha pelas denúncias ou por um moderador. */
  hiddenBy: "REPORTS" | "MODERATOR" | null;
  /** O servidor diz se ESTE moderador pode ocultar/restaurar (hierarquia); `null` = não informado (usa a regra local). */
  canHide: boolean | null;
  canRestore: boolean | null;
  /** O autor apagou a própria mensagem; o conteúdo, se guardado, vem em `evidence`. */
  deletedByAuthor: boolean;
  evidence: ChatEvidence | null;
}

export interface MessagesPage {
  items: ModMessage[];
  nextCursor: Cursor | null;
}

/** `GET /chat/mutes` (§4.4). `until: null` = sem prazo. */
export interface ChatMute {
  userId: Id;
  name: string;
  photo: string | null;
  until: string | null;
  reason: string | null;
  mutedByName: string | null;
  createdAt: string;
}

/** `GET /chat/stickers` (§4.5): `active`/`sortOrder` só existem se o servidor os enviar. */
export interface ChatSticker {
  id: Id;
  label: string;
  url: string;
  active: boolean;
  sortOrder: number | null;
}

export const STICKER_LIMIT = 40;
export const STICKER_LABEL_MAX = 40;
export const STICKER_INPUT_MAX_BYTES = 5 * 1024 * 1024;
export const SLOW_MODE_MIN = 0;
export const SLOW_MODE_MAX = 60;
export const MUTE_REASON_MAX = 120;

export const REASON_LABEL: Record<string, string> = {
  OFENSIVO: "Ofensivo",
  IMPROPRIO: "Impróprio",
  SPAM: "Spam",
  CONTATO: "Pediu telefone/rede social",
  OUTRO: "Outro",
};

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  OPEN: "Aberta",
  DISMISSED: "Dispensada",
  ACTIONED: "Mensagem ocultada",
};

export const MESSAGE_STATUS_LABEL: Record<MessageStatus, string> = {
  PUBLISHED: "Publicada",
  HIDDEN: "Oculta",
  DELETED: "Apagada pelo autor",
};

/** Filtros da fila de denúncias: o servidor filtra por UM status; "Resolvidas" vira duas opções (dispensadas/ocultadas). */
export const REPORT_FILTERS: readonly { value: ReportStatus; label: string; empty: string }[] = [
  { value: "OPEN", label: "Abertas", empty: "Nenhuma denúncia aberta." },
  { value: "DISMISSED", label: "Dispensadas", empty: "Nenhuma denúncia dispensada." },
  {
    value: "ACTIONED",
    label: "Ocultadas",
    empty: "Nenhuma denúncia que resultou em mensagem ocultada.",
  },
];

export const MUTE_DURATIONS: readonly { value: string; label: string; minutes: number | null }[] = [
  { value: "1h", label: "1 hora", minutes: 60 },
  { value: "24h", label: "24 horas", minutes: 24 * 60 },
  { value: "7d", label: "7 dias", minutes: 7 * 24 * 60 },
  { value: "forever", label: "Sem prazo (até remover)", minutes: null },
];

/** Selos de papel da equipe que PROFESSOR/INSTRUTOR não podem ocultar nem silenciar (§2, hierarquia). */
const PROTECTED_ROLE_LABELS = ["Mestre", "Professor", "Instrutor"];

export const isStaffAuthor = (author: ChatAuthor): boolean =>
  author.roleLabel !== null && PROTECTED_ROLE_LABELS.includes(author.roleLabel);

/**
 * Barreira de UX da hierarquia: ninguém modera a si mesmo; o MESTRE modera todos os demais; PROFESSOR/INSTRUTOR não
 * moderam a equipe. O backend continua sendo quem decide (`403 CHAT_MODERATION_NOT_ALLOWED`).
 */
export function canModerateAuthor(
  viewerRole: string | undefined,
  viewerId: Id | undefined,
  author: ChatAuthor,
): boolean {
  if (viewerId !== undefined && String(viewerId) === String(author.userId)) return false;
  if (viewerRole === "MESTRE") return true;
  return !isStaffAuthor(author);
}

/** `builtin:<chave>` / `custom:<id>` -> partes; qualquer outra coisa devolve `null`. */
export function parseStickerRef(
  ref: string | null | undefined,
): { kind: "builtin" | "custom"; value: string } | null {
  if (!ref) return null;
  const match = /^(builtin|custom):(.+)$/.exec(ref);
  return match ? { kind: match[1] as "builtin" | "custom", value: match[2] as string } : null;
}

export const formatDateTime = (iso: string): string =>
  iso ? fmt(toDate(iso), "dd/MM/yyyy 'às' HH:mm") : "";

/** `""` ou fora de 0..60 / não inteiro -> `null` (inválido). */
export function parseSlowMode(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const n = Number(text);
  return n >= SLOW_MODE_MIN && n <= SLOW_MODE_MAX ? n : null;
}
