/**
 * Catálogo das figurinhas embutidas do chat (SSOT no app).
 *
 * As MESMAS 28 chaves existem no backend (`backend/src/interface/http/chat/chat-builtin-stickers.ts`,
 * `BUILTIN_STICKER_KEYS`) e o teste de paridade `src/test/chat-stickers-catalog.test.ts` exige conjuntos idênticos.
 * Ao mudar uma chave, mude nos dois lados (contrato: docs/CONTRATO_CHAT.md §8).
 */

export type BuiltinStickerMotion = "pulse" | "wiggle" | "bounce" | "spin-slow" | "float";

export type BuiltinSticker = {
  key: string;
  /** Rótulo em português (aria-label / tooltip). */
  label: string;
  group: "capoeira" | "festa";
  /** `svg` = ilustração própria em `components/gingapp/chat/stickers/*`; `emoji` = emoji grande. */
  kind: "svg" | "emoji";
  emoji?: string;
  motion: BuiltinStickerMotion;
};

export const BUILTIN_STICKERS: readonly BuiltinSticker[] = [
  // Capoeira (ilustrações SVG)
  { key: "berimbau", label: "Berimbau", group: "capoeira", kind: "svg", motion: "wiggle" },
  { key: "pandeiro", label: "Pandeiro", group: "capoeira", kind: "svg", motion: "bounce" },
  { key: "atabaque", label: "Atabaque", group: "capoeira", kind: "svg", motion: "pulse" },
  { key: "corda", label: "Corda", group: "capoeira", kind: "svg", motion: "float" },
  { key: "roda", label: "Roda de capoeira", group: "capoeira", kind: "svg", motion: "spin-slow" },
  { key: "ginga", label: "Ginga", group: "capoeira", kind: "svg", motion: "wiggle" },
  { key: "au", label: "Aú", group: "capoeira", kind: "svg", motion: "bounce" },
  { key: "meia-lua", label: "Meia-lua de compasso", group: "capoeira", kind: "svg", motion: "wiggle" },
  // Carinhas e festa (emojis grandes)
  { key: "palmas", label: "Palmas", group: "festa", kind: "emoji", emoji: "👏", motion: "pulse" },
  { key: "fogo", label: "Fogo", group: "festa", kind: "emoji", emoji: "🔥", motion: "pulse" },
  { key: "coracao", label: "Coração", group: "festa", kind: "emoji", emoji: "❤️", motion: "pulse" },
  { key: "risada", label: "Risada", group: "festa", kind: "emoji", emoji: "😂", motion: "wiggle" },
  { key: "forca", label: "Força", group: "festa", kind: "emoji", emoji: "💪", motion: "bounce" },
  { key: "parabens", label: "Parabéns", group: "festa", kind: "emoji", emoji: "🎉", motion: "wiggle" },
  { key: "festa", label: "Festa", group: "festa", kind: "emoji", emoji: "🥳", motion: "bounce" },
  { key: "trofeu", label: "Troféu", group: "festa", kind: "emoji", emoji: "🏆", motion: "float" },
  { key: "estrela", label: "Estrela", group: "festa", kind: "emoji", emoji: "⭐", motion: "spin-slow" },
  { key: "joia", label: "Joia", group: "festa", kind: "emoji", emoji: "👍", motion: "bounce" },
  { key: "uau", label: "Uau", group: "festa", kind: "emoji", emoji: "🤩", motion: "pulse" },
  { key: "tchau", label: "Tchau", group: "festa", kind: "emoji", emoji: "👋", motion: "wiggle" },
  { key: "bora", label: "Bora", group: "festa", kind: "emoji", emoji: "🚀", motion: "float" },
  { key: "axe", label: "Axé", group: "festa", kind: "emoji", emoji: "✨", motion: "float" },
  { key: "saudade", label: "Saudade", group: "festa", kind: "emoji", emoji: "🥺", motion: "float" },
  { key: "pensando", label: "Pensando", group: "festa", kind: "emoji", emoji: "🤔", motion: "wiggle" },
  { key: "choro", label: "Choro", group: "festa", kind: "emoji", emoji: "😭", motion: "pulse" },
  { key: "legal", label: "Legal", group: "festa", kind: "emoji", emoji: "😎", motion: "bounce" },
  { key: "oss", label: "Oss", group: "festa", kind: "emoji", emoji: "🥋", motion: "pulse" },
  { key: "vitoria", label: "Vitória", group: "festa", kind: "emoji", emoji: "🥇", motion: "bounce" },
];

const BY_KEY: ReadonlyMap<string, BuiltinSticker> = new Map(BUILTIN_STICKERS.map((s) => [s.key, s]));

/** Busca uma figurinha embutida pela chave (`undefined` se a chave não existe neste app). */
export function getBuiltinSticker(key: string): BuiltinSticker | undefined {
  return BY_KEY.get(key);
}
