import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Empilhamento dos botões flutuantes (contrato seção 9): o do chat ocupa o canto e o de publicar sobe
 * `--fab-stack-offset` (72 px) quando os dois existem. É CSS puro (`:has`), então o jsdom não calcula layout:
 * aqui só se garante que as regras existem e continuam ligadas entre si.
 */
const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

describe("empilhamento dos FABs", () => {
  it("o botão de publicar soma --fab-stack-offset no celular e no desktop", () => {
    expect(css).toMatch(/\.post-fab\s*\{[^}]*bottom:calc\(var\(--bottom-nav-h\) \+ 16px \+ var\(--fab-stack-offset, 0px\)\)/);
    expect(css).toMatch(/@media\(min-width:768px\)\s*\{\s*\.post-fab\s*\{[^}]*bottom:calc\(28px \+ var\(--fab-stack-offset, 0px\)\)/);
  });

  it("o deslocamento de 72 px só vale quando o botão do chat existe", () => {
    expect(css).toMatch(/\.app-shell:has\(\.chat-fab\)\s*\{\s*--fab-stack-offset:72px;/);
    expect(css).not.toMatch(/:root\s*\{[^}]*--fab-stack-offset/);
  });

  it("o chat ocupa a posição original do botão de publicar e some no mapa em tela cheia", () => {
    expect(css).toMatch(/\.chat-fab\s*\{[^}]*right:16px;[^}]*bottom:calc\(var\(--bottom-nav-h\) \+ 16px\)/);
    expect(css).toMatch(/@media\(min-width:768px\)\s*\{\s*\.chat-fab\s*\{\s*right:28px;\s*bottom:28px;/);
    expect(css).toMatch(/\.app-shell:has\(\.map-fullscreen\) \.chat-fab\s*\{\s*display:none;/);
    expect(css).toMatch(/\.chat-fab\[data-open="true"\]\s*\{\s*visibility:hidden;/);
  });
});
