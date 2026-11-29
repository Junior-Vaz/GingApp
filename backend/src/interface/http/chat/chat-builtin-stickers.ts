/**
 * Catalogo das figurinhas EMBUTIDAS do chat (docs/CONTRATO_CHAT.md secao 8). O backend so conhece as CHAVES validas (a imagem/animacao
 * mora no app: app.gingapp.com.br/src/lib/chat/stickers-catalog.ts, com a MESMA lista; ha teste de paridade). Mensagem de
 * figurinha embutida grava `stickerRef = "builtin:<chave>"`. Chave fora desta lista = 400 CHAT_VALIDATION.
 */

/** Capoeira (ilustracoes SVG). */
export const BUILTIN_CAPOEIRA_STICKER_KEYS = ['berimbau', 'pandeiro', 'atabaque', 'corda', 'roda', 'ginga', 'au', 'meia-lua'] as const;

/** Emojis grandes animados. */
export const BUILTIN_EMOJI_STICKER_KEYS = [
  'palmas',
  'fogo',
  'coracao',
  'risada',
  'forca',
  'parabens',
  'festa',
  'trofeu',
  'estrela',
  'joia',
  'uau',
  'tchau',
  'bora',
  'axe',
  'saudade',
  'pensando',
  'choro',
  'legal',
  'oss',
  'vitoria',
] as const;

/** SSOT: as 28 chaves (8 de capoeira + 20 emojis), nesta ordem. */
export const BUILTIN_STICKER_KEYS: readonly string[] = [...BUILTIN_CAPOEIRA_STICKER_KEYS, ...BUILTIN_EMOJI_STICKER_KEYS];

const KEY_SET: ReadonlySet<string> = new Set(BUILTIN_STICKER_KEYS);

export function isBuiltinStickerKey(key: string): boolean {
  return KEY_SET.has(key);
}
