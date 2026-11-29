import { useEffect, useMemo, useState, type RefObject } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { LazyMotion, domAnimation } from "motion/react";
import { ExternalLink, MessagesSquare, ShieldCheck, WifiOff, X } from "lucide-react";
import { Avatar } from "@/components/gingapp/avatar";
import { ConfirmDialog } from "@/components/gingapp/feed/feed-sheet";
import { useOnline } from "@/lib/chaveamento/page-state";
import type { ChatMessage, ChatSettings, ChatStickerPayload } from "@/lib/chat/api";
import {
  pendingToMessage,
  useChatFeed,
  useChatLive,
  useChatSender,
  useChatStickers,
  useLoadOlder,
  useMarkRead,
  useMuteUser,
  useRemoveMessage,
  useRestoreMessage,
  useToggleReaction,
  visiblePending,
} from "@/lib/chat/queries";
import type { DisplayMessage, MessageAction } from "@/lib/chat/rules";
import { useMyIdentity } from "@/lib/queries";
import { PAINEL_URL } from "@/lib/roles";
import { useSessionUser } from "@/lib/session";
import { Composer } from "./composer";
import { MessageList, type ListStatus } from "./message-list";
import { ChatReportSheet } from "./report-sheet";

type Confirm =
  | { kind: "delete"; message: ChatMessage }
  | { kind: "hide"; message: ChatMessage }
  | { kind: "mute"; message: ChatMessage; minutes: number | null; label: string };

const NO_MESSAGES: ChatMessage[] = [];

/** No celular o teclado virtual encolhe a área visível: a altura do modal acompanha `visualViewport` (iOS inclusive). */
function useVisualViewport(active: boolean) {
  useEffect(() => {
    const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
    if (!active || !viewport) return;
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty("--chat-vvh", `${viewport.height}px`);
      root.style.setProperty("--chat-vvtop", `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      root.style.removeProperty("--chat-vvh");
      root.style.removeProperty("--chat-vvtop");
    };
  }, [active]);
}

/**
 * Modal do chat do grupo (canal geral). Radix Dialog: foco preso, `Esc` fecha, restaura o foco no botão flutuante.
 * Tela cheia no celular (dvh + safe areas); centralizado no desktop. O polling só roda com o modal ABERTO
 * (e a aba visível); o rascunho e os envios em curso vivem só em memória.
 */
export function ChatModal({
  open,
  onOpenChange,
  settings,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: ChatSettings;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const user = useSessionUser();
  const identity = useMyIdentity();
  const online = useOnline();
  const feed = useChatFeed(open);
  const live = useChatLive(open, settings.poll);
  const sender = useChatSender(live.kick);
  const older = useLoadOlder();
  const toggleReaction = useToggleReaction();
  const removeMessage = useRemoveMessage();
  const restoreMessage = useRestoreMessage();
  const muteUser = useMuteUser();
  const stickers = useChatStickers(open);
  const [atBottom, setAtBottom] = useState(true);
  const [draft, setDraft] = useState("");
  const [reportTarget, setReportTarget] = useState<ChatMessage | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirming, setConfirming] = useState(false);

  useVisualViewport(open);

  const items = feed.data?.items ?? NO_MESSAGES;
  const lastId = items.at(-1)?.id ?? 0;
  useMarkRead(open && atBottom, lastId);

  const messages = useMemo<DisplayMessage[]>(() => {
    const me = { userId: user?.id ?? 0, name: user?.name ?? "" };
    const locals = visiblePending(sender.pending, items).map((pending, index) => pendingToMessage(pending, me, index));
    return [...items, ...locals];
  }, [items, sender.pending, user?.id, user?.name]);

  const status: ListStatus = feed.data ? "ready" : feed.isError ? "error" : "loading";
  const groupName = identity.groupName;

  function onAction(action: MessageAction, message: ChatMessage) {
    switch (action.kind) {
      case "report":
        setReportTarget(message);
        break;
      case "delete":
        setConfirm({ kind: "delete", message });
        break;
      case "hide":
        setConfirm({ kind: "hide", message });
        break;
      case "mute":
        setConfirm({ kind: "mute", message, minutes: action.minutes, label: action.label });
        break;
      case "restore":
        void restoreMessage(message);
        break;
      default:
        break;
    }
  }

  async function runConfirm() {
    if (!confirm || confirming) return;
    setConfirming(true);
    try {
      if (confirm.kind === "delete") await removeMessage(confirm.message, false);
      else if (confirm.kind === "hide") await removeMessage(confirm.message, true);
      else await muteUser(confirm.message.author.userId, confirm.minutes, confirm.message.author.name);
    } finally {
      setConfirming(false);
      setConfirm(null);
    }
  }

  const confirmCopy = confirm
    ? confirm.kind === "delete"
      ? { title: "Apagar esta mensagem?", description: "Ela some para todo o grupo.", label: "Apagar" }
      : confirm.kind === "hide"
        ? { title: "Ocultar esta mensagem?", description: "Ela some para todo o grupo. Você pode restaurá-la depois.", label: "Ocultar" }
        : { title: `Silenciar ${confirm.message.author.name}?`, description: `A pessoa continua lendo o chat, mas não escreve nem reage (${confirm.label.toLowerCase()}).`, label: "Silenciar" }
    : null;

  const sendSticker = (sticker: ChatStickerPayload) => sender.send({ type: "STICKER", sticker });
  const showOffline = !online || live.failing;

  return (
    <>
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="chat-overlay" />
          <DialogPrimitive.Content
            className="chat-modal"
            aria-modal="true"
            data-testid="chat-modal"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              returnFocusRef.current?.focus();
            }}
          >
            <LazyMotion features={domAnimation}>
              <header className="chat-head">
                {groupName ? (
                  <Avatar decorative name={groupName} src={identity.groupLogoUrl} size={40} className="chat-head-av" />
                ) : (
                  <span className="chat-head-icon" aria-hidden="true">
                    <MessagesSquare size={22} />
                  </span>
                )}
                <div className="chat-head-text">
                  <DialogPrimitive.Title className="chat-head-title">Chat do grupo</DialogPrimitive.Title>
                  <DialogPrimitive.Description className="chat-head-sub">
                    {groupName ? `${groupName} · ` : ""}Canal geral
                  </DialogPrimitive.Description>
                </div>
                {settings.canModerate && (
                  <a
                    className="chat-head-link"
                    href={`${PAINEL_URL}/chat-moderacao`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={settings.isMestre ? "Abrir moderação e configurações do chat no painel (nova aba)" : "Abrir a moderação do chat no painel (nova aba)"}
                    data-testid="chat-moderation-link"
                  >
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>Moderação</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
                <DialogPrimitive.Close className="chat-icon-btn" aria-label="Fechar o chat" data-testid="chat-close">
                  <X size={22} aria-hidden="true" />
                </DialogPrimitive.Close>
              </header>
              {showOffline && (
                <div className="chat-offline" role="status" data-testid="chat-offline">
                  <WifiOff size={14} aria-hidden="true" /> Sem conexão. Tentando de novo…
                </div>
              )}
              <MessageList
                messages={messages}
                settings={settings}
                status={status}
                onReload={() => void feed.refetch()}
                hasOlder={feed.data?.olderCursor != null}
                loadingOlder={older.loading}
                olderError={older.error}
                onLoadOlder={() => void older.load()}
                onReact={(message, emoji) => void toggleReaction(message, emoji)}
                onAction={onAction}
                onRetry={sender.retry}
                onDiscard={sender.discard}
                onAtBottomChange={setAtBottom}
              />
              <Composer
                settings={settings}
                value={draft}
                onChange={setDraft}
                onSendText={(body) => sender.send({ type: "TEXT", body })}
                onSendSticker={sendSticker}
                customStickers={stickers.data ?? []}
              />
            </LazyMotion>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <ChatReportSheet target={reportTarget} onClose={() => setReportTarget(null)} />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={confirmCopy?.title ?? ""}
        description={confirmCopy?.description ?? ""}
        confirmLabel={confirmCopy?.label ?? ""}
        pending={confirming}
        onConfirm={() => void runConfirm()}
      />
    </>
  );
}
