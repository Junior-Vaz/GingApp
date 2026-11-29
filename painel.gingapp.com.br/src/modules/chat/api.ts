import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, errorMessage } from "@/lib/api";
import type {
  ChatAuthor,
  ChatEvidence,
  ChatMute,
  ChatReport,
  ChatSettings,
  ChatSticker,
  Cursor,
  Id,
  MessageSticker,
  MessageStatus,
  MessagesPage,
  ModMessage,
  ReportAction,
  ReportSnapshot,
  ReportStatus,
  ReportsPage,
} from "./types";

const ROOT = ["chat"] as const;

export const chatKeys = {
  settings: () => [...ROOT, "settings"] as const,
  reportsRoot: [...ROOT, "reports"] as const,
  reports: (status: ReportStatus) => [...ROOT, "reports", status] as const,
  mutes: () => [...ROOT, "mutes"] as const,
  messagesRoot: [...ROOT, "messages"] as const,
  messages: (q: string) => [...ROOT, "messages", q] as const,
  stickers: () => [...ROOT, "stickers"] as const,
  stickersAdmin: () => [...ROOT, "stickers", "admin"] as const,
};

export const PAGE_SIZE = 20;

// ---------------------------------------------------------------- mensagens

/**
 * Mensagem em português por `code` do servidor (contrato §2/§4) e, na falta dele, por status HTTP (403/404/413/429/rede).
 * Nunca devolve o texto cru do servidor para códigos conhecidos.
 */
export function chatErrorMessage(
  error: unknown,
  fallback = "Algo deu errado. Tente novamente.",
): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "CHAT_DISABLED":
        return "O chat está desligado neste grupo. O Mestre pode ligá-lo em Configurações.";
      case "CHAT_MODERATION_NOT_ALLOWED":
        return "Você não pode moderar esta mensagem ou pessoa. Só o Mestre modera a equipe e restaura o que ele mesmo ocultou.";
      case "CHAT_NOT_FOUND":
        return "Esta mensagem não existe mais (talvez já tenha sido apagada ou tratada por outro moderador). A lista foi atualizada.";
      case "CHAT_STICKER_LIMIT":
        return "O grupo já tem 40 figurinhas ativas. Exclua ou desative uma antes de enviar ou reativar outra.";
      case "CHAT_FORBIDDEN":
        return "Somente o Mestre do grupo pode fazer isso.";
      case "CHAT_INVALID_STATE":
        return "Esta mensagem mudou de estado (talvez outro moderador já a tenha tratado). A lista foi atualizada.";
      case "CHAT_FILE_TOO_LARGE":
        return "A imagem é grande demais ou não coube em 150 KB depois de reduzida. Envie uma imagem de até 5 MB, mais simples ou menor.";
      case "CHAT_FILE_TYPE_NOT_ALLOWED":
        return "Formato não suportado: envie uma imagem PNG, WebP ou JPEG.";
      case "CHAT_INVALID_CURSOR":
        return "A lista mudou. Recarregue a página e tente de novo.";
      case "CHAT_TOO_MANY_REQUESTS":
        return "Muitas tentativas seguidas. Aguarde um instante e tente de novo.";
      case "CHAT_VALIDATION":
        return "Confira os dados informados e tente de novo.";
      default:
        break;
    }
    if (error.status === 403) return "Você não tem permissão para fazer isso no chat deste grupo.";
    if (error.status === 404) return "Este item não existe mais. A lista foi atualizada.";
    if (error.status === 413) return "O arquivo é grande demais. Envie uma imagem de até 5 MB.";
    if (error.status === 429)
      return "Muitas tentativas seguidas. Aguarde um instante e tente de novo.";
    return error.message || fallback;
  }
  if (error instanceof TypeError)
    return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return errorMessage(error, fallback);
}

// ---------------------------------------------------------------- parsers
// Leem EXATAMENTE as chaves do contrato; ausente/inesperado vira um valor neutro (nunca `undefined`/`NaN` na tela).

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const idOf = (v: unknown): Id => (typeof v === "number" || typeof v === "string" ? v : 0);
const finite = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const cursorOf = (v: unknown): Cursor | null =>
  typeof v === "string" || typeof v === "number" ? v : null;

export function parseAuthor(raw: unknown): ChatAuthor {
  const a = isObject(raw) ? raw : {};
  return {
    userId: idOf(a["userId"]),
    name: str(a["name"]) ?? "Participante",
    photo: str(a["photo"]),
    roleLabel: str(a["roleLabel"]),
  };
}

export function parseSettings(raw: unknown): ChatSettings {
  const s = isObject(raw) ? raw : {};
  return {
    enabled: s["enabled"] !== false,
    slowModeSeconds: finite(s["slowModeSeconds"], 2),
    isMestre: s["isMestre"] === true,
  };
}

function parseSnapshot(raw: unknown): ReportSnapshot {
  const s = isObject(raw) ? raw : {};
  return {
    type: s["type"] === "STICKER" ? "STICKER" : "TEXT",
    body: str(s["body"]),
    stickerRef: str(s["stickerRef"]),
  };
}

/** `{type:"TEXT", body}` | `{type:"STICKER", stickerRef}` | `null`. */
export function parseEvidence(raw: unknown): ChatEvidence | null {
  if (!isObject(raw)) return null;
  return {
    type: raw["type"] === "STICKER" ? "STICKER" : "TEXT",
    body: str(raw["body"]),
    stickerRef: str(raw["stickerRef"]),
  };
}

const messageStatus = (v: unknown): MessageStatus =>
  v === "HIDDEN" || v === "DELETED" ? v : "PUBLISHED";
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export function parseReport(raw: unknown): ChatReport {
  const r = isObject(raw) ? raw : {};
  const status = r["status"];
  return {
    id: idOf(r["id"]),
    messageId: idOf(r["messageId"]),
    reason: str(r["reason"]) ?? "OUTRO",
    note: str(r["note"]),
    status: status === "DISMISSED" || status === "ACTIONED" ? status : "OPEN",
    count: finite(r["count"], 1),
    snapshot: parseSnapshot(r["snapshot"]),
    author: parseAuthor(r["author"]),
    // `null` = a mensagem já não existe (purgada pela retenção): só a denúncia sobrou.
    messageStatus:
      r["messageStatus"] === null || r["messageStatus"] === undefined
        ? null
        : messageStatus(r["messageStatus"]),
    deletedByAuthor: r["deletedByAuthor"] === true,
    evidence: parseEvidence(r["evidence"]),
    reportedAt: str(r["reportedAt"]) ?? "",
  };
}

export function parseReportsPage(raw: unknown): ReportsPage {
  const p = isObject(raw) ? raw : {};
  return {
    items: Array.isArray(p["items"]) ? p["items"].map(parseReport) : [],
    nextCursor: cursorOf(p["nextCursor"]),
  };
}

function parseMessageSticker(raw: unknown): MessageSticker | null {
  if (!isObject(raw)) return null;
  return {
    ref: str(raw["ref"]) ?? "",
    kind: raw["kind"] === "custom" ? "custom" : "builtin",
    key: str(raw["key"]),
    url: str(raw["url"]),
    label: str(raw["label"]),
  };
}

export function parseMessage(raw: unknown): ModMessage {
  const m = isObject(raw) ? raw : {};
  return {
    id: idOf(m["id"]),
    type: m["type"] === "STICKER" ? "STICKER" : "TEXT",
    status: messageStatus(m["status"]),
    body: str(m["body"]),
    sticker: parseMessageSticker(m["sticker"]),
    author: parseAuthor(m["author"]),
    mine: m["mine"] === true,
    createdAt: str(m["createdAt"]) ?? "",
    hiddenBy: m["hiddenBy"] === "REPORTS" || m["hiddenBy"] === "MODERATOR" ? m["hiddenBy"] : null,
    canHide: bool(m["canHide"]),
    canRestore: bool(m["canRestore"]),
    deletedByAuthor: m["deletedByAuthor"] === true,
    evidence: parseEvidence(m["evidence"]),
  };
}

/** O contrato (§4.4) não detalha o corpo: aceita `{ items, nextCursor }` e, por tolerância, um array puro. */
export function parseMessagesPage(raw: unknown): MessagesPage {
  if (Array.isArray(raw)) return { items: raw.map(parseMessage), nextCursor: null };
  const p = isObject(raw) ? raw : {};
  return {
    items: Array.isArray(p["items"]) ? p["items"].map(parseMessage) : [],
    nextCursor: cursorOf(p["nextCursor"]),
  };
}

export function parseMute(raw: unknown): ChatMute {
  const m = isObject(raw) ? raw : {};
  const mutedBy = isObject(m["mutedBy"]) ? m["mutedBy"] : {};
  return {
    userId: idOf(m["userId"]),
    name: str(m["name"]) ?? "Participante",
    photo: str(m["photo"]),
    until: str(m["until"]),
    reason: str(m["reason"]),
    mutedByName: str(mutedBy["name"]),
    createdAt: str(m["createdAt"]) ?? "",
  };
}

export function parseSticker(raw: unknown): ChatSticker {
  const s = isObject(raw) ? raw : {};
  return {
    id: idOf(s["id"]),
    label: str(s["label"]) ?? "",
    url: str(s["url"]) ?? "",
    active: s["active"] !== false,
    sortOrder:
      typeof s["sortOrder"] === "number" && Number.isFinite(s["sortOrder"]) ? s["sortOrder"] : null,
  };
}

const arrayOf = <T>(raw: unknown, parse: (item: unknown) => T): T[] =>
  Array.isArray(raw) ? raw.map(parse) : [];

const withCursor = (params: URLSearchParams, cursor: Cursor | undefined) => {
  if (cursor !== undefined) params.set("cursor", String(cursor));
};

// ------------------------------------------------------------ configurações

/** `GET /chat/settings` (qualquer papel; responde 200 mesmo com o chat desligado). */
export function useChatSettings() {
  return useQuery({
    queryKey: chatKeys.settings(),
    queryFn: async (): Promise<ChatSettings> =>
      parseSettings(await api.get<unknown>("/chat/settings")),
  });
}

/** `PUT /chat/settings` (só MESTRE): devolve o mesmo corpo do GET, que vai direto para o cache. */
export function useSaveChatSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      enabled: boolean;
      slowModeSeconds: number;
    }): Promise<ChatSettings> => parseSettings(await api.put<unknown>("/chat/settings", payload)),
    onSuccess: (saved) => {
      client.setQueryData(chatKeys.settings(), saved);
      void client.invalidateQueries({ queryKey: chatKeys.settings() });
      toast.success("Configurações do chat salvas.");
    },
    onError: (error) =>
      toast.error(
        error instanceof ApiError && error.status === 403 && error.code !== "CHAT_DISABLED"
          ? "Somente o Mestre pode alterar as configurações do chat."
          : chatErrorMessage(error, "Não foi possível salvar as configurações."),
      ),
  });
}

// ----------------------------------------------------------------- denúncias

type ReportsData = InfiniteData<ReportsPage, Cursor | undefined>;

/** `GET /chat/moderation/reports?status=&cursor=` paginado por cursor. */
export function useReports(status: ReportStatus) {
  return useInfiniteQuery({
    queryKey: chatKeys.reports(status),
    initialPageParam: undefined as Cursor | undefined,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ status });
      withCursor(params, pageParam);
      return parseReportsPage(
        await api.get<unknown>(`/chat/moderation/reports?${params.toString()}`),
      );
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export const flattenReports = (data: { pages: ReportsPage[] } | undefined): ChatReport[] =>
  data?.pages.flatMap((page) => page.items) ?? [];

/**
 * `POST /chat/moderation/reports/:messageId/resolve { action }`. O item sai da fila "Abertas" na hora e volta se o
 * servidor recusar; no fim as filas e o histórico são refeitos (a mensagem pode ter mudado de status).
 */
export function useResolveReport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, action }: { messageId: Id; action: ReportAction }) =>
      api.post(`/chat/moderation/reports/${encodeURIComponent(String(messageId))}/resolve`, {
        action,
      }),
    onMutate: async ({ messageId }) => {
      await client.cancelQueries({ queryKey: chatKeys.reportsRoot });
      const snapshot = client.getQueriesData<ReportsData>({ queryKey: chatKeys.reportsRoot });
      client.setQueryData<ReportsData>(chatKeys.reports("OPEN"), (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                items: page.items.filter((item) => String(item.messageId) !== String(messageId)),
              })),
            }
          : old,
      );
      return { snapshot };
    },
    onError: (error, _vars, context) => {
      if (context) for (const [key, data] of context.snapshot) client.setQueryData(key, data);
      toast.error(chatErrorMessage(error, "Não foi possível tratar a denúncia."));
    },
    onSuccess: (_data, { action }) =>
      toast.success(
        action === "HIDE" ? "Mensagem ocultada." : "Denúncia dispensada. A mensagem foi mantida.",
      ),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: chatKeys.reportsRoot });
      void client.invalidateQueries({ queryKey: chatKeys.messagesRoot });
    },
  });
}

// ------------------------------------------------------------------ silêncios

/** `GET /chat/mutes` (array). Silêncio vencido vale como inexistente (§2): some da lista. */
export function useMutes() {
  return useQuery({
    queryKey: chatKeys.mutes(),
    queryFn: async (): Promise<ChatMute[]> =>
      arrayOf(await api.get<unknown>("/chat/mutes"), parseMute),
  });
}

/** `POST /chat/mutes { userId, minutes (5..43200 | null), reason? }`. */
export function useMuteUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: { userId: Id; minutes: number | null; reason?: string }) =>
      api.post("/chat/mutes", payload),
    onSuccess: () => {
      toast.success("Aluno silenciado. Ele continua lendo o chat, mas não consegue escrever.");
      void client.invalidateQueries({ queryKey: chatKeys.mutes() });
    },
    onError: (error) => toast.error(chatErrorMessage(error, "Não foi possível silenciar o aluno.")),
  });
}

/** `DELETE /chat/mutes/:userId`. */
export function useUnmuteUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (userId: Id) => api.delete(`/chat/mutes/${encodeURIComponent(String(userId))}`),
    onSuccess: () => toast.success("Silêncio removido. O aluno já pode escrever de novo."),
    onError: (error) =>
      toast.error(chatErrorMessage(error, "Não foi possível remover o silêncio.")),
    onSettled: () => void client.invalidateQueries({ queryKey: chatKeys.mutes() }),
  });
}

// ------------------------------------------------------- mensagens recentes

/** `GET /chat/moderation/messages?cursor=&q=` (últimas 200, inclui ocultas/apagadas sem corpo). */
export function useRecentMessages(q: string) {
  return useInfiniteQuery({
    queryKey: chatKeys.messages(q),
    initialPageParam: undefined as Cursor | undefined,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      withCursor(params, pageParam);
      const qs = params.toString();
      return parseMessagesPage(
        await api.get<unknown>(`/chat/moderation/messages${qs ? `?${qs}` : ""}`),
      );
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export const flattenMessages = (data: { pages: MessagesPage[] } | undefined): ModMessage[] =>
  data?.pages.flatMap((page) => page.items) ?? [];

/** Ocultar (`DELETE /chat/messages/:id`) ou restaurar (`POST /chat/messages/:id/restore`) uma mensagem. */
export function useModerateMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: Id; action: "hide" | "restore" }) => {
      const path = `/chat/messages/${encodeURIComponent(String(id))}`;
      return action === "hide" ? api.delete(path) : api.post(`${path}/restore`);
    },
    onSuccess: (_data, { action }) =>
      toast.success(action === "hide" ? "Mensagem ocultada." : "Mensagem restaurada."),
    onError: (error) => toast.error(chatErrorMessage(error, "Não foi possível concluir a ação.")),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: chatKeys.messagesRoot });
      void client.invalidateQueries({ queryKey: chatKeys.reportsRoot });
    },
  });
}

// ---------------------------------------------------------------- figurinhas

/** `GET /chat/stickers`: figurinhas ativas por `sortOrder` (qualquer participante; usada para mostrar a imagem de uma denúncia). */
export function useStickers() {
  return useQuery({
    queryKey: chatKeys.stickers(),
    queryFn: async (): Promise<ChatSticker[]> =>
      arrayOf(await api.get<unknown>("/chat/stickers"), parseSticker),
  });
}

/**
 * `GET /chat/stickers?includeInactive=true` (só MESTRE; extensão do backend ao contrato §4.5): traz também as
 * desativadas, com `active` e `sortOrder`, para o gerenciador.
 */
export function useStickersAdmin() {
  return useQuery({
    queryKey: chatKeys.stickersAdmin(),
    queryFn: async (): Promise<ChatSticker[]> =>
      arrayOf(await api.get<unknown>("/chat/stickers?includeInactive=true"), parseSticker),
  });
}

/** Refaz as duas listas de figurinhas (a pública, de ativas, e a do gerenciador). */
const refreshStickers = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: chatKeys.stickers() });

/** `POST /chat/stickers` multipart (`file` + `label`), só MESTRE. */
export function useUploadSticker() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, label }: { file: File; label: string }) => {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("label", label);
      return api.postForm<unknown>("/chat/stickers", form);
    },
    onSuccess: () => toast.success("Figurinha enviada."),
    onError: (error) =>
      toast.error(chatErrorMessage(error, "Não foi possível enviar a figurinha.")),
    onSettled: () => void refreshStickers(client),
  });
}

type StickerPatch = { label?: string; sortOrder?: number; active?: boolean };

/** `PATCH /chat/stickers/:id` (rótulo, ordem, ativa). O cache do gerenciador é atualizado na hora e depois refeito. */
export function useUpdateSticker() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: Id; patch: StickerPatch }) =>
      api.patch(`/chat/stickers/${encodeURIComponent(String(id))}`, patch),
    onSuccess: (_data, { id, patch }) =>
      client.setQueryData<ChatSticker[]>(chatKeys.stickersAdmin(), (old) =>
        old?.map((s) => (String(s.id) === String(id) ? { ...s, ...patch } : s)),
      ),
    onError: (error) =>
      toast.error(chatErrorMessage(error, "Não foi possível salvar a figurinha.")),
    onSettled: () => void refreshStickers(client),
  });
}

/** Reordena: grava `sortOrder = posição` só nas figurinhas cuja ordem mudou (os valores iguais do padrão 0 não ordenam). */
export function useReorderStickers() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (ordered: ChatSticker[]) => {
      const changes = ordered
        .map((sticker, index) => ({ sticker, index }))
        .filter(({ sticker, index }) => sticker.sortOrder !== index);
      await Promise.all(
        changes.map(({ sticker, index }) =>
          api.patch(`/chat/stickers/${encodeURIComponent(String(sticker.id))}`, {
            sortOrder: index,
          }),
        ),
      );
      return ordered.map((sticker, index) => ({ ...sticker, sortOrder: index }));
    },
    onSuccess: (reordered) => client.setQueryData(chatKeys.stickersAdmin(), reordered),
    onError: (error) =>
      toast.error(chatErrorMessage(error, "Não foi possível reordenar as figurinhas.")),
    onSettled: () => void refreshStickers(client),
  });
}

/** `DELETE /chat/stickers/:id`: o servidor apaga o registro ou, se alguma mensagem o usa, só o desativa (a lista é refeita). */
export function useDeleteSticker() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: Id) => api.delete(`/chat/stickers/${encodeURIComponent(String(id))}`),
    onSuccess: () => toast.success("Figurinha excluída."),
    onError: (error) =>
      toast.error(chatErrorMessage(error, "Não foi possível excluir a figurinha.")),
    onSettled: () => void refreshStickers(client),
  });
}

/** Quantas denúncias abertas já foram carregadas (selo da aba; o servidor não oferece contagem). */
export function useOpenReportsLabel(): string | null {
  const query = useReports("OPEN");
  const count = flattenReports(query.data).length;
  if (query.isPending || query.isError || count === 0) return null;
  return `${String(count)}${query.hasNextPage ? "+" : ""}`;
}
