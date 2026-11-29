import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { m } from "motion/react";
import { Ban, Loader2, MoreHorizontal, RotateCw, Undo2, X } from "lucide-react";
import { Avatar } from "@/components/gingapp/avatar";
import type { ChatMessage, ChatSettings } from "@/lib/chat/api";
import { emojiOnlyCount, hasMenu, menuOptions, staffBadge, stickerViewSource, timeLabel, type DisplayMessage, type MessageAction } from "@/lib/chat/rules";
import { fmt } from "@/lib/format";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { MessageMenu } from "./mod-menu";
import { ReactionChips, ReactionPicker } from "./reaction-bar";
import { StickerView } from "./sticker-view";

/** Pressão longa (toque) que abre o menu da mensagem. */
const LONG_PRESS_MS = 450;
/** Figurinhas mais velhas que isto ficam paradas na lista (só as recentes animam). */
const STICKER_ANIMATE_MS = 10 * 60_000;

export interface BubbleProps {
  message: DisplayMessage;
  firstInGroup: boolean;
  lastInGroup: boolean;
  settings: ChatSettings;
  /** Barra de reações/menu aberta para esta mensagem. */
  active: boolean;
  /** Mensagem que chegou agora (ou enviada por mim): entra com animação; as do histórico aparecem paradas. */
  animateIn: boolean;
  onActivate: (mode: "toggle" | "open") => void;
  onReact: (message: ChatMessage, emoji: string) => void;
  onAction: (action: MessageAction, message: ChatMessage) => void;
  onRetry: (clientMsgId: string) => void;
  onDiscard: (clientMsgId: string) => void;
}

/** Uma mensagem: balão (texto), só-emoji grande, figurinha ou "Mensagem removida"; reações e menu embaixo/acima. */
export function MessageBubble({ message, firstInGroup, lastInGroup, settings, active, animateIn, onActivate, onReact, onAction, onRetry, onDiscard }: BubbleProps) {
  const reduced = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longFired = useRef(false);
  useEffect(() => () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
  }, []);
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) {
      setMenuOpen(false);
      return;
    }
    // A barra de reações abre acima do balão: se ele está colado na borda, traz tudo para a área visível.
    rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const local = message.local;
  const removed = message.status !== "PUBLISHED";
  const options = menuOptions(message, settings);
  const hasMenuButton = !local && hasMenu(options);
  const canReact = !local && !removed && settings.canPost;
  const interactive = !local && !removed && (canReact || hasMenuButton);
  const badge = staffBadge(message.author.roleLabel);
  const big = message.type === "TEXT" ? emojiOnlyCount(message.body) : 0;
  const recentSticker = Date.now() - new Date(message.createdAt).getTime() < STICKER_ANIMATE_MS;

  if (removed) {
    return (
      <div className="chat-removed" data-testid="chat-removed" data-status={message.status}>
        <Ban size={14} aria-hidden="true" />
        <span>Mensagem removida</span>
        {message.status === "HIDDEN" && options.restore && (
          <button type="button" className="chat-link-btn" onClick={() => onAction({ kind: "restore" }, message)}>
            <Undo2 size={13} aria-hidden="true" /> Restaurar
          </button>
        )}
      </div>
    );
  }

  const clearPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!interactive || event.pointerType === "mouse") return;
    longFired.current = false;
    clearPress();
    pressTimer.current = setTimeout(() => {
      longFired.current = true;
      onActivate("open");
      setMenuOpen(true);
    }, LONG_PRESS_MS);
  };
  const onClick = () => {
    if (longFired.current) {
      longFired.current = false;
      return;
    }
    if (interactive) onActivate("toggle");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!interactive || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    onActivate("toggle");
  };

  const pointerProps = interactive
    ? {
        role: "button" as const,
        tabIndex: 0,
        "aria-expanded": active,
        onClick,
        onKeyDown,
        onPointerDown,
        onPointerUp: clearPress,
        onPointerCancel: clearPress,
        onPointerLeave: clearPress,
        onContextMenu: (event: { preventDefault: () => void }) => {
          event.preventDefault();
          clearPress();
          onActivate("open");
          setMenuOpen(true);
        },
      }
    : {};

  const time = (
    <span className="chat-time">
      {local?.status === "sending" ? (
        <>
          <Loader2 size={11} className="animate-spin" aria-hidden="true" /> enviando…
        </>
      ) : (
        <time dateTime={message.createdAt} title={fmt(new Date(message.createdAt), "dd/MM/yyyy HH:mm")}>
          {timeLabel(message.createdAt)}
        </time>
      )}
    </span>
  );

  // Figurinha do grupo apagada (o servidor manda url/label nulos) ou ref inválida: mostra um aviso em vez de um balão vazio.
  const stickerGone = message.type === "STICKER" && (!message.sticker || (message.sticker.kind === "custom" && !message.sticker.url));
  let content;
  if (stickerGone) {
    content = (
      <div className="chat-bubble chat-unavailable" data-testid="chat-sticker-gone" data-first={firstInGroup ? "1" : undefined} data-last={lastInGroup ? "1" : undefined} {...pointerProps}>
        <p className="chat-text">Figurinha indisponível</p>
        {time}
      </div>
    );
  } else if (message.sticker) {
    content = (
      <div className="chat-stickerwrap" data-testid="chat-sticker" {...pointerProps}>
        <StickerView sticker={stickerViewSource(message.sticker)} size={120} animate={animateIn || recentSticker} />
        <div className="chat-sticker-time">{time}</div>
      </div>
    );
  } else if (big > 0) {
    content = (
      <div className="chat-bigwrap" data-testid="chat-bigemoji" {...pointerProps}>
        <p className="chat-bigemoji" data-count={big}>
          {message.body}
        </p>
        <div className="chat-sticker-time">{time}</div>
      </div>
    );
  } else {
    content = (
      <div className="chat-bubble" data-testid="chat-bubble" data-first={firstInGroup ? "1" : undefined} data-last={lastInGroup ? "1" : undefined} {...pointerProps}>
        <p className="chat-text">{message.body}</p>
        {time}
      </div>
    );
  }

  const trigger = (
    <button type="button" className="chat-react-btn chat-more" aria-label="Mais ações da mensagem" onClick={(event) => event.stopPropagation()}>
      <MoreHorizontal size={20} aria-hidden="true" />
    </button>
  );

  return (
    <m.div
      ref={rowRef}
      className="chat-row"
      data-mine={message.mine ? "true" : "false"}
      data-first={firstInGroup ? "true" : "false"}
      data-message-id={message.id}
      data-active={active ? "true" : undefined}
      initial={animateIn ? (reduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }) : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 420, damping: 30 }}
    >
      {!message.mine && (
        <div className="chat-av">{firstInGroup && <Avatar decorative name={message.author.name} src={message.author.photo} size={32} />}</div>
      )}
      <div className="chat-col">
        {!message.mine && firstInGroup && (
          <div className="chat-meta">
            <span className="chat-author">{message.author.name}</span>
            {badge && <span className="chat-role">{badge}</span>}
          </div>
        )}
        {active && interactive && (
          <ReactionPicker
            emojis={canReact ? settings.reactions : []}
            reactions={message.reactions}
            onPick={(emoji) => {
              onReact(message, emoji);
              onActivate("toggle");
            }}
            trailing={
              hasMenuButton ? (
                <MessageMenu
                  message={message}
                  settings={settings}
                  open={menuOpen}
                  onOpenChange={setMenuOpen}
                  trigger={trigger}
                  onAction={(action) => {
                    if (action.kind === "react") return;
                    onAction(action, message);
                    onActivate("toggle");
                  }}
                />
              ) : undefined
            }
          />
        )}
        {content}
        <ReactionChips reactions={message.reactions} interactive={canReact} onToggle={(emoji) => onReact(message, emoji)} />
        {local?.status === "failed" && (
          <div className="chat-failed" role="alert" data-testid="chat-failed">
            <span>Não enviada{local.error ? `: ${local.error}` : ""}</span>
            <span className="chat-failed-actions">
              <button type="button" className="chat-link-btn" onClick={() => message.clientMsgId && onRetry(message.clientMsgId)}>
                <RotateCw size={13} aria-hidden="true" /> Tentar de novo
              </button>
              <button type="button" className="chat-link-btn" onClick={() => message.clientMsgId && onDiscard(message.clientMsgId)}>
                <X size={13} aria-hidden="true" /> Descartar
              </button>
            </span>
          </div>
        )}
      </div>
    </m.div>
  );
}
