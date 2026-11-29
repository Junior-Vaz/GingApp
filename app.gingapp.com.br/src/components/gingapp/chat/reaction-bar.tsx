import type { ReactNode } from "react";
import { CHAT_REACTIONS_MAX_PER_USER, type ChatReaction } from "@/lib/chat/api";
import { myReactionCount } from "@/lib/chat/rules";

/**
 * Barra com as 6 reações (aparece ao tocar/clicar na mensagem) e chips de reação abaixo do balão.
 * Contador e "pop" são CSS (`chat-pop` reinicia quando o `key` muda); `prefers-reduced-motion` já corta as animações.
 */
export function ReactionPicker({
  emojis,
  reactions,
  onPick,
  trailing,
}: {
  emojis: readonly string[];
  reactions: readonly ChatReaction[];
  onPick: (emoji: string) => void;
  /** Botão extra no fim da barra (o "⋯" do menu da mensagem). */
  trailing?: ReactNode;
}) {
  const mineCount = myReactionCount(reactions);
  return (
    <div className="chat-reactbar" role="group" aria-label={emojis.length > 0 ? "Reagir à mensagem" : "Ações da mensagem"} data-testid="reaction-bar">
      {emojis.map((emoji) => {
        const mine = reactions.some((item) => item.emoji === emoji && item.mine);
        const blocked = !mine && mineCount >= CHAT_REACTIONS_MAX_PER_USER;
        return (
          <button
            key={emoji}
            type="button"
            className="chat-react-btn"
            aria-pressed={mine}
            aria-label={mine ? `Remover reação ${emoji}` : `Reagir com ${emoji}`}
            title={blocked ? `Você pode usar até ${CHAT_REACTIONS_MAX_PER_USER} reações por mensagem` : undefined}
            data-blocked={blocked ? "1" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              onPick(emoji);
            }}
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        );
      })}
      {trailing}
    </div>
  );
}

export function ReactionChips({
  reactions,
  interactive,
  onToggle,
}: {
  reactions: readonly ChatReaction[];
  interactive: boolean;
  onToggle: (emoji: string) => void;
}) {
  if (reactions.length === 0) return null;
  return (
    <div className="chat-chips" role="group" aria-label="Reações" data-testid="reaction-chips">
      {reactions.map((reaction) => {
        const label = `${reaction.emoji} ${reaction.count} ${reaction.count === 1 ? "reação" : "reações"}${reaction.mine ? ", incluindo a sua" : ""}`;
        return interactive ? (
          <button
            key={reaction.emoji}
            type="button"
            className="chat-chip"
            aria-pressed={reaction.mine}
            aria-label={label}
            data-mine={reaction.mine ? "1" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(reaction.emoji);
            }}
          >
            <span aria-hidden="true">{reaction.emoji}</span>
            <span key={reaction.count} className="chat-count" aria-hidden="true">
              {reaction.count}
            </span>
          </button>
        ) : (
          <span key={reaction.emoji} className="chat-chip" data-mine={reaction.mine ? "1" : undefined} role="img" aria-label={label}>
            <span aria-hidden="true">{reaction.emoji}</span>
            <span className="chat-count" aria-hidden="true">
              {reaction.count}
            </span>
          </span>
        );
      })}
    </div>
  );
}
