import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, History, Loader2, MessagesSquare, WifiOff } from "lucide-react";
import type { ChatMessage, ChatSettings } from "@/lib/chat/api";
import { STICK_DISTANCE_PX, buildEntries, type DisplayMessage, type ListEntry, type MessageAction } from "@/lib/chat/rules";
import { MessageBubble } from "./message-bubble";

export type ListStatus = "loading" | "error" | "ready";

export interface MessageListProps {
  /** Crescente por id; os envios em curso (`local`) vêm no fim. */
  messages: DisplayMessage[];
  settings: ChatSettings;
  status: ListStatus;
  onReload: () => void;
  hasOlder: boolean;
  loadingOlder: boolean;
  olderError: string | null;
  onLoadOlder: () => void;
  onReact: (message: ChatMessage, emoji: string) => void;
  onAction: (action: MessageAction, message: ChatMessage) => void;
  onRetry: (clientMsgId: string) => void;
  onDiscard: (clientMsgId: string) => void;
  /** Avisa se o usuário está perto do fim (o modal só marca como lido nesse caso). */
  onAtBottomChange?: (atBottom: boolean) => void;
}

function Skeleton() {
  return (
    <div className="chat-skel" aria-hidden="true" data-testid="chat-skeleton">
      {[62, 40, 74, 48, 58].map((width, index) => (
        <div key={index} className="chat-skel-row" data-mine={index % 3 === 1 ? "true" : "false"}>
          {index % 3 !== 1 && <span className="chat-skel-av" />}
          <span className="chat-skel-bubble" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="chat-empty" data-testid="chat-empty">
      <span className="chat-empty-art" aria-hidden="true">
        <MessagesSquare size={34} />
      </span>
      <strong>Seja o primeiro a mandar um axé!</strong>
      <p>Mande uma mensagem, um emoji ou uma figurinha para o grupo.</p>
    </div>
  );
}

/**
 * Lista de mensagens (`role="log"`): agrupada por dia/autor, "grudada" no fim quando o usuário já está perto do fim,
 * com o botão "Novas mensagens" quando ele está lendo acima e "Carregar mensagens anteriores" no topo (a posição de
 * leitura é preservada ao carregar). As mensagens do histórico aparecem paradas; só as novas entram com animação.
 */
export function MessageList({
  messages,
  settings,
  status,
  onReload,
  hasOlder,
  loadingOlder,
  olderError,
  onLoadOlder,
  onReact,
  onAction,
  onRetry,
  onDiscard,
  onAtBottomChange,
}: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [newCount, setNewCount] = useState(0);
  const [activeId, setActiveId] = useState<number | null>(null);
  const baselineRef = useRef<number | null>(null);
  const anchorRef = useRef<{ height: number; top: number } | null>(null);
  const prevRef = useRef({ maxId: 0, firstId: 0, length: 0, started: false });

  const confirmed = useMemo(() => messages.filter((message) => !message.local), [messages]);
  if (baselineRef.current === null && status === "ready") baselineRef.current = confirmed.at(-1)?.id ?? 0;
  const baseline = baselineRef.current ?? 0;
  const days = useMemo(() => {
    const groups: { key: string; label: string; items: Extract<ListEntry, { kind: "message" }>[] }[] = [];
    for (const entry of buildEntries(messages)) {
      if (entry.kind === "day") groups.push({ key: entry.key, label: entry.label, items: [] });
      else groups.at(-1)?.items.push(entry);
    }
    return groups;
  }, [messages]);

  const goToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setAtBottom(true);
    setNewCount(0);
    onAtBottomChange?.(true);
  }, [onAtBottomChange]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || status !== "ready") return;
    const previous = prevRef.current;
    const maxId = confirmed.at(-1)?.id ?? 0;
    const firstId = confirmed[0]?.id ?? 0;
    const last = messages.at(-1);
    if (!previous.started) {
      previous.started = true;
      el.scrollTop = el.scrollHeight;
    } else if (anchorRef.current && firstId < previous.firstId) {
      // Mensagens anteriores entraram no topo: mantém o que o usuário estava lendo no mesmo lugar.
      el.scrollTop = anchorRef.current.top + (el.scrollHeight - anchorRef.current.height);
      anchorRef.current = null;
    } else if (last && (maxId > previous.maxId || messages.length > previous.length)) {
      if (last.mine || atBottomRef.current) {
        el.scrollTop = el.scrollHeight;
      } else {
        const fresh = confirmed.filter((message) => message.id > previous.maxId && !message.mine).length;
        if (fresh > 0) setNewCount((count) => count + fresh);
      }
    }
    previous.maxId = maxId;
    previous.firstId = firstId;
    previous.length = messages.length;
  }, [messages, confirmed, status]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_DISTANCE_PX;
    if (near === atBottomRef.current) return;
    atBottomRef.current = near;
    setAtBottom(near);
    if (near) setNewCount(0);
    onAtBottomChange?.(near);
  };

  const loadOlder = () => {
    const el = listRef.current;
    if (el) anchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
    onLoadOlder();
  };

  const activate = (id: number, mode: "toggle" | "open") => setActiveId((current) => (mode === "toggle" && current === id ? null : id));

  return (
    <div className="chat-stage">
      <div
        ref={listRef}
        className="chat-list"
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label="Mensagens do chat"
        tabIndex={0}
        data-testid="chat-list"
        onScroll={onScroll}
        onClick={(event) => {
          if (event.target === event.currentTarget) setActiveId(null);
        }}
      >
        {status === "loading" && <Skeleton />}
        {status === "error" && (
          <div className="chat-empty" role="alert" data-testid="chat-load-error">
            <span className="chat-empty-art" aria-hidden="true">
              <WifiOff size={30} />
            </span>
            <strong>Não foi possível carregar o chat.</strong>
            <p>Verifique sua conexão e tente de novo.</p>
            <button type="button" className="chat-pill-btn" onClick={onReload}>
              Tentar de novo
            </button>
          </div>
        )}
        {status === "ready" && hasOlder && (
          <div className="chat-older">
            <button type="button" className="chat-pill-btn" onClick={loadOlder} disabled={loadingOlder} data-testid="chat-load-older">
              {loadingOlder ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <History size={14} aria-hidden="true" />}
              Carregar mensagens anteriores
            </button>
            {olderError && (
              <p className="chat-older-error" role="alert">
                {olderError}
              </p>
            )}
          </div>
        )}
        {status === "ready" && messages.length === 0 && <EmptyState />}
        {days.map((day) => (
          // Um bloco por dia: o rótulo do dia "gruda" no topo só enquanto o bloco dele está na tela (não empilha com os outros).
          <section key={day.key} className="chat-day-group" aria-label={day.label}>
            <div className="chat-day" data-testid="chat-day">
              <span>{day.label}</span>
            </div>
            {day.items.map((entry) => (
              <MessageBubble
                key={entry.key}
                message={entry.message}
                firstInGroup={entry.firstInGroup}
                lastInGroup={entry.lastInGroup}
                settings={settings}
                active={activeId === entry.message.id}
                animateIn={entry.message.local !== undefined || entry.message.id > baseline}
                onActivate={(mode) => activate(entry.message.id, mode)}
                onReact={onReact}
                onAction={onAction}
                onRetry={onRetry}
                onDiscard={onDiscard}
              />
            ))}
          </section>
        ))}
      </div>
      {!atBottom && newCount > 0 && (
        <button type="button" className="chat-jump" onClick={goToBottom} data-testid="chat-new-messages">
          <ArrowDown size={15} aria-hidden="true" /> Novas mensagens ({newCount})
        </button>
      )}
    </div>
  );
}
