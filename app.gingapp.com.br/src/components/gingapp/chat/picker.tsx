import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Loader2, Search } from "lucide-react";
import type { ChatCustomSticker, ChatStickerPayload } from "@/lib/chat/api";
import { loadRecentEmojis, pushRecentEmoji } from "@/lib/chat/rules";
import { BUILTIN_STICKERS, type BuiltinSticker } from "@/lib/chat/stickers-catalog";
import { imageSrc } from "@/lib/uploads";
import { StickerView } from "./sticker-view";

type EmojiModule = typeof import("@/lib/chat/emoji-data");
type PickerTab = "emojis" | "stickers";

/** Carrega o chunk dos emojis (~300, em português) só quando a aba Emojis é aberta pela primeira vez. */
function useEmojiData(enabled: boolean) {
  const [data, setData] = useState<EmojiModule | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || data) return;
    let live = true;
    setFailed(false);
    import("@/lib/chat/emoji-data").then(
      (module) => live && setData(module),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [enabled, data, attempt]);
  return { data, failed, retry: () => setAttempt((value) => value + 1) };
}

/** Setas movem o foco entre os botões da grade (esquerda/direita = 1; cima/baixo = uma linha, pela posição na tela). */
function gridKeyDown(event: KeyboardEvent<HTMLElement>) {
  const key = event.key;
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-picker-item]")];
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  let next = index;
  if (key === "ArrowRight") next = index + 1;
  else if (key === "ArrowLeft") next = index - 1;
  else if (key === "Home") next = 0;
  else if (key === "End") next = items.length - 1;
  else {
    // Colunas = quantos botões estão na mesma linha (mesma posição vertical) que o primeiro da grade atual.
    const grid = items[index]!.parentElement;
    const siblings = grid ? [...grid.querySelectorAll<HTMLElement>("[data-picker-item]")] : items;
    const top = siblings[0]!.getBoundingClientRect().top;
    const columns = Math.max(1, siblings.filter((item) => Math.abs(item.getBoundingClientRect().top - top) < 2).length);
    next = key === "ArrowDown" ? index + columns : index - columns;
  }
  items[Math.max(0, Math.min(items.length - 1, next))]?.focus();
}

function EmojiButton({ char, name, onPick }: { char: string; name: string; onPick: (char: string) => void }) {
  return (
    <button type="button" className="chat-emoji" data-picker-item aria-label={name} title={name} onClick={() => onPick(char)}>
      <span aria-hidden="true">{char}</span>
    </button>
  );
}

function EmojiPanel({ onEmoji }: { onEmoji: (char: string) => void }) {
  const { data, failed, retry } = useEmojiData(true);
  const [query, setQuery] = useState("");
  const [recents, setRecents] = useState<string[]>(() => loadRecentEmojis());
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of data?.EMOJI_CATEGORIES ?? []) for (const emoji of category.emojis) map.set(emoji.char, emoji.name);
    return map;
  }, [data]);
  const results = useMemo(() => (data && query.trim() ? data.searchEmojis(query) : null), [data, query]);
  const body = useRef<HTMLDivElement>(null);

  const pick = (char: string) => {
    setRecents(pushRecentEmoji(char));
    onEmoji(char);
  };

  return (
    <div className="chat-picker-body" ref={body}>
      <div className="chat-picker-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar emoji (ex.: fogo, rir, coração)"
          aria-label="Buscar emoji"
          autoComplete="off"
          enterKeyHint="search"
        />
      </div>
      {failed && (
        <p className="chat-picker-note" role="alert">
          Não foi possível carregar os emojis.{" "}
          <button type="button" className="chat-link-btn" onClick={retry}>
            Tentar de novo
          </button>
        </p>
      )}
      {!data && !failed && (
        <p className="chat-picker-note" role="status">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Carregando emojis…
        </p>
      )}
      {data && (
        <div onKeyDown={gridKeyDown} data-testid="emoji-grid">
          {results ? (
            results.length === 0 ? (
              <p className="chat-picker-note">Nenhum emoji encontrado.</p>
            ) : (
              <section aria-label="Resultados da busca">
                <div className="chat-emoji-grid">
                  {results.map((emoji) => (
                    <EmojiButton key={emoji.char} char={emoji.char} name={emoji.name} onPick={pick} />
                  ))}
                </div>
              </section>
            )
          ) : (
            <>
              {recents.length > 0 && (
                <section aria-labelledby="chat-emoji-recent">
                  <h3 id="chat-emoji-recent" className="chat-picker-title">
                    Recentes
                  </h3>
                  <div className="chat-emoji-grid" data-testid="emoji-recents">
                    {recents.map((char) => (
                      <EmojiButton key={char} char={char} name={names.get(char) ?? char} onPick={pick} />
                    ))}
                  </div>
                </section>
              )}
              {data.EMOJI_CATEGORIES.map((category) => (
                <section key={category.id} aria-label={category.label}>
                  <h3 className="chat-picker-title">{category.label}</h3>
                  <div className="chat-emoji-grid">
                    {category.emojis.map((emoji) => (
                      <EmojiButton key={emoji.char} char={emoji.char} name={emoji.name} onPick={pick} />
                    ))}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function StickerButton({ label, source, onPick }: { label: string; source: Parameters<typeof StickerView>[0]["sticker"]; onPick: () => void }) {
  const [hot, setHot] = useState(false);
  return (
    <button
      type="button"
      className="chat-sticker-btn"
      data-picker-item
      aria-label={label}
      title={label}
      onClick={onPick}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={() => setHot(false)}
    >
      <StickerView sticker={source} size={60} animate={hot} />
    </button>
  );
}

const builtinPayload = (sticker: BuiltinSticker): ChatStickerPayload => ({ ref: `builtin:${sticker.key}`, kind: "builtin", key: sticker.key });
const customPayload = (sticker: ChatCustomSticker): ChatStickerPayload => ({ ref: `custom:${sticker.id}`, kind: "custom", url: sticker.url, label: sticker.label });

function StickerPanel({ custom, onSticker }: { custom: readonly ChatCustomSticker[]; onSticker: (sticker: ChatStickerPayload) => void }) {
  const capoeira = BUILTIN_STICKERS.filter((sticker) => sticker.group === "capoeira");
  const festa = BUILTIN_STICKERS.filter((sticker) => sticker.group === "festa");
  return (
    <div className="chat-picker-body" onKeyDown={gridKeyDown} data-testid="sticker-grid">
      <section aria-labelledby="chat-st-capoeira">
        <h3 id="chat-st-capoeira" className="chat-picker-title">
          Capoeira
        </h3>
        <div className="chat-sticker-grid">
          {capoeira.map((sticker) => (
            <StickerButton key={sticker.key} label={sticker.label} source={{ kind: "builtin", key: sticker.key }} onPick={() => onSticker(builtinPayload(sticker))} />
          ))}
        </div>
      </section>
      <section aria-labelledby="chat-st-festa">
        <h3 id="chat-st-festa" className="chat-picker-title">
          Carinhas e festa
        </h3>
        <div className="chat-sticker-grid">
          {festa.map((sticker) => (
            <StickerButton key={sticker.key} label={sticker.label} source={{ kind: "builtin", key: sticker.key }} onPick={() => onSticker(builtinPayload(sticker))} />
          ))}
        </div>
      </section>
      {custom.length > 0 && (
        <section aria-labelledby="chat-st-custom">
          <h3 id="chat-st-custom" className="chat-picker-title">
            Do grupo
          </h3>
          <div className="chat-sticker-grid">
            {custom.map((sticker) => (
              <StickerButton key={sticker.id} label={sticker.label} source={{ kind: "custom", url: imageSrc(sticker.url), label: sticker.label }} onPick={() => onSticker(customPayload(sticker))} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * Seletor Emojis | Figurinhas. Emoji insere no texto (e entra nos recentes, em localStorage); figurinha envia direto.
 * Abas com `role="tablist"` e setas; a grade de cada aba navega por setas (teclado completo).
 */
export function Picker({
  id,
  customStickers,
  onEmoji,
  onSticker,
  initialTab = "emojis",
}: {
  id: string;
  customStickers: readonly ChatCustomSticker[];
  onEmoji: (char: string) => void;
  onSticker: (sticker: ChatStickerPayload) => void;
  initialTab?: PickerTab;
}) {
  const [tab, setTab] = useState<PickerTab>(initialTab);
  const uid = useId();
  const tabs: { id: PickerTab; label: string }[] = [
    { id: "emojis", label: "Emojis" },
    { id: "stickers", label: "Figurinhas" },
  ];
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next: PickerTab = tab === "emojis" ? "stickers" : "emojis";
    setTab(next);
    requestAnimationFrame(() => document.getElementById(`${uid}-tab-${next}`)?.focus());
  };

  return (
    <div className="chat-picker" id={id} data-testid="chat-picker">
      <div className="chat-picker-tabs" role="tablist" aria-label="Emojis e figurinhas" onKeyDown={onTabKey}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${uid}-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`${uid}-panel-${item.id}`}
            tabIndex={tab === item.id ? 0 : -1}
            className="chat-picker-tab"
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${uid}-panel-${tab}`} aria-labelledby={`${uid}-tab-${tab}`} className="chat-picker-panel">
        {tab === "emojis" ? <EmojiPanel onEmoji={onEmoji} /> : <StickerPanel custom={customStickers} onSticker={onSticker} />}
      </div>
    </div>
  );
}
