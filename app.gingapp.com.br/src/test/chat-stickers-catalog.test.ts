import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN_STICKERS, getBuiltinSticker } from "@/lib/chat/stickers-catalog";
import { StickerView } from "@/components/gingapp/chat/sticker-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** As 28 chaves do contrato (docs/CONTRATO_CHAT.md §8), na ordem. */
const CONTRACT_KEYS = [
  // capoeira (SVG)
  "berimbau",
  "pandeiro",
  "atabaque",
  "corda",
  "roda",
  "ginga",
  "au",
  "meia-lua",
  // emojis grandes
  "palmas",
  "fogo",
  "coracao",
  "risada",
  "forca",
  "parabens",
  "festa",
  "trofeu",
  "estrela",
  "joia",
  "uau",
  "tchau",
  "bora",
  "axe",
  "saudade",
  "pensando",
  "choro",
  "legal",
  "oss",
  "vitoria",
];

const BACKEND_FILE = path.resolve(__dirname, "../../../backend/src/interface/http/chat/chat-builtin-stickers.ts");

/** Extrai as chaves literais dos arrays `BUILTIN_*STICKER_KEYS = [...]` do backend (ignora comentários). */
function readBackendKeys(source: string): string[] {
  const noComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const keys: string[] = [];
  for (const m of noComments.matchAll(/export const BUILTIN_\w*STICKER_KEYS[^=]*=\s*\[([\s\S]*?)\]/g)) {
    for (const k of (m[1] ?? "").matchAll(/['"]([a-z0-9-]+)['"]/g)) keys.push(k[1] ?? "");
  }
  return keys;
}

describe("catálogo de figurinhas embutidas", () => {
  it("(a) tem exatamente as 28 chaves únicas do contrato, na ordem", () => {
    const keys = BUILTIN_STICKERS.map((s) => s.key);
    expect(keys).toHaveLength(28);
    expect(new Set(keys).size).toBe(28);
    expect(keys).toEqual(CONTRACT_KEYS);
  });

  it("8 de capoeira (svg) e depois 20 de festa (emoji), com rótulo, emoji e movimento válidos", () => {
    const motions = new Set(["pulse", "wiggle", "bounce", "spin-slow", "float"]);
    BUILTIN_STICKERS.forEach((s, i) => {
      expect(s.label.trim().length, s.key).toBeGreaterThan(0);
      expect(motions.has(s.motion), s.key).toBe(true);
      if (i < 8) {
        expect(s.group, s.key).toBe("capoeira");
        expect(s.kind, s.key).toBe("svg");
        expect(s.emoji, s.key).toBeUndefined();
      } else {
        expect(s.group, s.key).toBe("festa");
        expect(s.kind, s.key).toBe("emoji");
        expect((s.emoji ?? "").length, s.key).toBeGreaterThan(0);
      }
    });
  });

  it("getBuiltinSticker acha por chave e devolve undefined para chave fora da lista", () => {
    expect(getBuiltinSticker("berimbau")?.label).toBe("Berimbau");
    expect(getBuiltinSticker("palmas")?.emoji).toBe("👏");
    expect(getBuiltinSticker("nao-existe")).toBeUndefined();
  });

  it("(b) cada chave renderiza no StickerView com o rótulo em português", () => {
    for (const s of BUILTIN_STICKERS) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      act(() => root.render(createElement(StickerView, { sticker: { kind: "builtin", key: s.key }, size: 96, animate: false })));
      const el = container.querySelector('[role="img"]');
      expect(el, s.key).not.toBeNull();
      expect(el!.getAttribute("aria-label"), s.key).toBe(s.label);
      if (s.kind === "svg") {
        expect(container.querySelector("svg"), s.key).not.toBeNull();
      } else {
        expect(container.textContent, s.key).toContain(s.emoji);
      }
      act(() => root.unmount());
      container.remove();
    }
  });

  it("(c) paridade com o backend: conjuntos de chaves IDÊNTICOS", (ctx) => {
    if (!fs.existsSync(BACKEND_FILE)) {
      console.warn(`[paridade] ${BACKEND_FILE} ainda não existe: comparação com o backend PULADA.`);
      ctx.skip();
      return;
    }
    const backend = readBackendKeys(fs.readFileSync(BACKEND_FILE, "utf8"));
    expect(backend.length, "nenhuma chave extraída do backend (regex desatualizada?)").toBeGreaterThan(0);
    expect(new Set(backend).size, "chave repetida no backend").toBe(backend.length);
    const app = BUILTIN_STICKERS.map((s) => s.key);
    expect([...backend].sort()).toEqual([...app].sort());
    expect(backend).toEqual(CONTRACT_KEYS);
  });
});
