import { Suspense, lazy, useEffect, useId, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import { chatAvailable, useChatBadge, useChatSettings } from "@/lib/chat/queries";

// O modal (lista, composer, picker, motion) só é baixado quando a pessoa chega perto do botão ou o abre.
const loadModal = () => import("./chat-modal");
const ChatModal = lazy(() => loadModal().then((module) => ({ default: module.ChatModal })));

/**
 * Botão flutuante do chat do grupo: aparece só com o chat ligado e leitura permitida (carregando, erro ou desligado =
 * nada). Fica na posição do botão de publicar (que sobe 72 px quando os dois existem, ver `--fab-stack-offset`).
 * Mostra o contador de não lidas (`99+`) com "pop" e pulsa quando chega mensagem nova com o modal fechado.
 */
export function ChatFab() {
  const settings = useChatSettings();
  const data = settings.data;
  const available = chatAvailable(data);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pulse, setPulse] = useState(0);
  const fab = useRef<HTMLButtonElement>(null);
  const badgeId = useId();
  const unread = useChatBadge(available && !open, data?.poll.badgeMs ?? 45_000);
  const count = unread?.count ?? 0;
  const previous = useRef<number | null>(null);

  // Pulso: só quando o contador SOBE com o modal fechado (a carga inicial não pulsa).
  useEffect(() => {
    if (unread === undefined) return;
    if (previous.current !== null && count > previous.current && !open) setPulse((value) => value + 1);
    previous.current = count;
  }, [unread, count, open]);

  // Chat desligado/sem leitura de repente (ex.: o MESTRE desligou): fecha o modal.
  useEffect(() => {
    if (!available && open) setOpen(false);
  }, [available, open]);

  if (!available || !data) return null;

  const openModal = () => {
    setMounted(true);
    setOpen(true);
  };

  return (
    <>
      <button
        ref={fab}
        type="button"
        className="chat-fab"
        aria-label="Abrir o chat do grupo"
        aria-describedby={count > 0 ? badgeId : undefined}
        aria-haspopup="dialog"
        data-testid="chat-fab"
        data-open={open ? "true" : undefined}
        onPointerEnter={() => void loadModal()}
        onFocus={() => void loadModal()}
        onClick={openModal}
      >
        {pulse > 0 && <span key={pulse} className="chat-fab-ring" aria-hidden="true" data-testid="chat-fab-pulse" />}
        <MessageCircle aria-hidden="true" />
        {count > 0 && (
          <span key={count} id={badgeId} className="chat-fab-badge" data-testid="chat-fab-badge">
            <span aria-hidden="true">{count > 99 || unread?.more ? "99+" : count}</span>
            <span className="sr-only">{count} {count === 1 ? "mensagem não lida" : "mensagens não lidas"}</span>
          </span>
        )}
      </button>
      {mounted && (
        <Suspense fallback={null}>
          <ChatModal open={open} onOpenChange={setOpen} settings={data} returnFocusRef={fab} />
        </Suspense>
      )}
    </>
  );
}
