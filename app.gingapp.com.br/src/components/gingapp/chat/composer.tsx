import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Eye, SendHorizontal, Smile, Keyboard, VolumeX } from "lucide-react";
import type { ChatCustomSticker, ChatSettings, ChatStickerPayload } from "@/lib/chat/api";
import { COUNTER_FROM, mutedMessage } from "@/lib/chat/rules";
import { useSessionUser } from "@/lib/session";
import { Picker } from "./picker";

/** Celular/tablet (ponteiro "grosso"): Enter quebra linha e o botão envia; no desktop Enter envia e Shift+Enter quebra. */
function isCoarsePointer(): boolean {
  try {
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

/** No lugar do campo quando a pessoa não pode escrever: responsável (só lê), silenciada ou sem permissão. */
function ReadOnlyNote({ settings }: { settings: ChatSettings }) {
  const user = useSessionUser();
  const guardian = user?.role === "RESPONSAVEL";
  const muted = !guardian && settings.muted;
  return (
    <div className="chat-composer chat-readonly" role="note" data-testid="chat-readonly">
      {muted ? <VolumeX size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      <span>
        {guardian
          ? "Você acompanha este chat como responsável"
          : muted
            ? mutedMessage(settings.mutedUntil)
            : "Você não pode escrever neste chat no momento."}
      </span>
    </div>
  );
}

/**
 * Campo de mensagem: cresce até 4 linhas, contador a partir de 450/500, Enter/Shift+Enter, botão de emoji/figurinha
 * (abre o `Picker` acima do campo) e botão de enviar. O rascunho vive só em memória (no pai), nunca em localStorage.
 */
export function Composer({
  settings,
  value,
  onChange,
  onSendText,
  onSendSticker,
  customStickers,
}: {
  settings: ChatSettings;
  value: string;
  onChange: (value: string) => void;
  onSendText: (body: string) => void;
  onSendSticker: (sticker: ChatStickerPayload) => void;
  customStickers: readonly ChatCustomSticker[];
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerId = useId();
  const max = settings.bodyMax;
  const trimmed = value.trim();
  const canSend = trimmed.length > 0 && value.length <= max;

  // Cresce com o texto (até 4 linhas; depois rola dentro do campo).
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  }, [value]);

  if (!settings.canPost) return <ReadOnlyNote settings={settings} />;

  const submit = () => {
    if (!canSend) return;
    onSendText(trimmed);
    onChange("");
    setPickerOpen(false);
    if (!isCoarsePointer()) field.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (isCoarsePointer()) return; // celular: Enter quebra linha
    event.preventDefault();
    submit();
  };

  /** Insere o emoji na posição do cursor (sem roubar o foco: no celular reabriria o teclado). */
  const insertEmoji = (char: string) => {
    const el = field.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${char}${value.slice(end)}`;
    if (next.length > max) return;
    onChange(next);
    const caret = start + char.length;
    requestAnimationFrame(() => el?.setSelectionRange(caret, caret));
  };

  const counter = value.length >= COUNTER_FROM;

  return (
    <div className="chat-composer" data-testid="chat-composer">
      {pickerOpen && (
        <Picker
          id={pickerId}
          customStickers={customStickers}
          onEmoji={insertEmoji}
          onSticker={(sticker) => {
            onSendSticker(sticker);
            setPickerOpen(false);
          }}
        />
      )}
      <div className="chat-composer-row">
        <button
          type="button"
          className="chat-icon-btn chat-emoji-toggle"
          aria-label={pickerOpen ? "Fechar emojis e figurinhas" : "Abrir emojis e figurinhas"}
          aria-expanded={pickerOpen}
          aria-controls={pickerOpen ? pickerId : undefined}
          data-testid="chat-picker-toggle"
          onClick={() => setPickerOpen((open) => !open)}
        >
          {pickerOpen ? <Keyboard size={22} aria-hidden="true" /> : <Smile size={22} aria-hidden="true" />}
        </button>
        <label htmlFor="chat-message-field" className="sr-only">
          Escreva uma mensagem
        </label>
        <textarea
          id="chat-message-field"
          ref={field}
          className="chat-field"
          rows={1}
          value={value}
          maxLength={max}
          placeholder="Escreva uma mensagem…"
          enterKeyHint={isCoarsePointer() ? "enter" : "send"}
          autoComplete="off"
          data-testid="chat-field"
          onChange={(event) => onChange(event.target.value.slice(0, max))}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="chat-send" aria-label="Enviar mensagem" disabled={!canSend} onClick={submit} data-testid="chat-send">
          <SendHorizontal size={20} aria-hidden="true" />
        </button>
      </div>
      {counter && (
        <p className="chat-counter" data-near={value.length >= max ? "1" : undefined} aria-live="polite" data-testid="chat-counter">
          {value.length}/{max}
        </p>
      )}
    </div>
  );
}
