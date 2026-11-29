import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StickerView } from "@/components/gingapp/chat/sticker-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const render = (node: ReactNode) => {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root!.render(node));
};
const byLabel = (label: string) => document.body.querySelector<HTMLElement>(`[role="img"][aria-label="${label}"]`);
const motionRoot = () => document.body.querySelector<HTMLElement>("[data-sticker-motion]")!;

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("StickerView", () => {
  it("figurinha SVG: role=img com rótulo em português, svg inline e tamanho fixo", () => {
    render(<StickerView sticker={{ kind: "builtin", key: "berimbau" }} size={96} />);
    const el = byLabel("Berimbau")!;
    expect(el).not.toBeNull();
    expect(el).toHaveStyle({ width: "96px", height: "96px" });
    const svg = el.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });

  it("tamanho padrão de 128px", () => {
    render(<StickerView sticker={{ kind: "builtin", key: "roda" }} />);
    expect(byLabel("Roda de capoeira")).toHaveStyle({ width: "128px", height: "128px" });
  });

  it("cada instância de SVG usa um id de filtro próprio (sem colisão entre figurinhas na lista)", () => {
    render(
      <>
        <StickerView sticker={{ kind: "builtin", key: "berimbau" }} animate={false} />
        <StickerView sticker={{ kind: "builtin", key: "berimbau" }} animate={false} />
      </>,
    );
    const ids = [...document.body.querySelectorAll("filter")].map((f) => f.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(document.body.querySelector(`g[filter="url(#${id})"]`)).not.toBeNull();
  });

  it("figurinha emoji: emoji grande (0,8 x tamanho) com role=img e aria-label", () => {
    render(<StickerView sticker={{ kind: "builtin", key: "palmas" }} size={100} />);
    const el = byLabel("Palmas")!;
    expect(el).toHaveTextContent("👏");
    const glyph = [...el.querySelectorAll<HTMLElement>("span")].find((s) => s.childElementCount === 0 && s.textContent === "👏")!;
    expect(glyph.style.fontSize).toBe("80px");
  });

  it("figurinha do grupo (custom): <img> com alt, lazy, sem arrastar e tamanho fixo", () => {
    render(<StickerView sticker={{ kind: "custom", url: "/api/uploads/x.webp", label: "Gol do Mestre" }} size={80} />);
    const img = document.body.querySelector("img")!;
    expect(img).toHaveAttribute("alt", "Gol do Mestre");
    expect(img).toHaveAttribute("src", "/api/uploads/x.webp");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveAttribute("draggable", "false");
    expect(img).toHaveStyle({ width: "80px", height: "80px" });
  });

  it("chave desconhecida: caixa neutra com rótulo genérico, sem quebrar", () => {
    render(<StickerView sticker={{ kind: "builtin", key: "chave-nova" }} size={64} />);
    expect(byLabel("Figurinha")).not.toBeNull();
  });

  it("anima com o movimento próprio do catálogo quando não há redução de movimento", () => {
    stubReducedMotion(false);
    render(<StickerView sticker={{ kind: "builtin", key: "palmas" }} />);
    expect(motionRoot()).toHaveAttribute("data-sticker-motion", "pulse");
    render(<StickerView sticker={{ kind: "builtin", key: "roda" }} />);
    expect(motionRoot()).toHaveAttribute("data-sticker-motion", "spin-slow");
    render(<StickerView sticker={{ kind: "builtin", key: "ginga" }} />);
    expect(motionRoot()).toHaveAttribute("data-sticker-motion", "wiggle");
  });

  it("com prefers-reduced-motion NÃO faz loop (no máximo fade): modo 'reduced', conteúdo visível", () => {
    stubReducedMotion(true);
    render(<StickerView sticker={{ kind: "builtin", key: "palmas" }} />);
    expect(motionRoot()).toHaveAttribute("data-sticker-motion", "reduced");
    expect(byLabel("Palmas")).toHaveTextContent("👏");
    // sem rotação/escala/deslocamento em nenhum elemento (só opacidade na entrada)
    for (const el of Array.from(motionRoot().querySelectorAll<HTMLElement>("*"))) {
      expect(el.style.transform || "", el.tagName).not.toMatch(/rotate|scale|translate/);
    }
    expect(motionRoot().style.transform || "").not.toMatch(/rotate|scale|translate/);
  });

  it("reduced-motion também vale para as ilustrações SVG (spin-slow não gira)", () => {
    stubReducedMotion(true);
    render(<StickerView sticker={{ kind: "builtin", key: "roda" }} />);
    expect(motionRoot()).toHaveAttribute("data-sticker-motion", "reduced");
    expect(byLabel("Roda de capoeira")!.querySelector("svg")).not.toBeNull();
  });

  it("animate={false}: figurinha parada (modo 'static'), mesmo sem redução de movimento", () => {
    stubReducedMotion(false);
    render(<StickerView sticker={{ kind: "builtin", key: "au" }} animate={false} />);
    expect(motionRoot()).toHaveAttribute("data-sticker-motion", "static");
    expect(byLabel("Aú")).not.toBeNull();
  });

  it("suspende o loop quando a figurinha sai da tela e retoma ao voltar (IntersectionObserver)", () => {
    stubReducedMotion(false);
    let callback: IntersectionObserverCallback | null = null;
    class FakeIO {
      constructor(cb: IntersectionObserverCallback) {
        callback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeIO);
    render(<StickerView sticker={{ kind: "builtin", key: "forca" }} />);
    expect(callback).not.toBeNull();
    const inner = () => motionRoot().firstElementChild as HTMLElement;
    // `will-change: transform` só existe enquanto o loop está ativo
    expect(inner().style.willChange).toBe("transform");
    act(() => callback!([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(inner().style.willChange).toBe("");
    act(() => callback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(inner().style.willChange).toBe("transform");
  });
});
