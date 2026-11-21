import { useEffect } from "react";
import type { CertificateLayout, FontKey } from "./types";

/**
 * Fontes da prévia do canvas (as MESMAS famílias do PDF, pacotes @fontsource, subset latin = acentos do português).
 * Carregadas SOB DEMANDA (import dinâmico por fonte usada) para não inflar o bundle principal do painel.
 */
const LOADERS: Record<FontKey, (() => Promise<unknown>)[]> = {
  helvetica: [],
  playfair: [
    () => import("@fontsource/playfair-display/latin-400.css"),
    () => import("@fontsource/playfair-display/latin-700.css"),
    () => import("@fontsource/playfair-display/latin-400-italic.css"),
    () => import("@fontsource/playfair-display/latin-700-italic.css"),
  ],
  cinzel: [() => import("@fontsource/cinzel/latin-400.css"), () => import("@fontsource/cinzel/latin-700.css")],
  lora: [
    () => import("@fontsource/lora/latin-400.css"),
    () => import("@fontsource/lora/latin-700.css"),
    () => import("@fontsource/lora/latin-400-italic.css"),
    () => import("@fontsource/lora/latin-700-italic.css"),
  ],
  montserrat: [
    () => import("@fontsource/montserrat/latin-400.css"),
    () => import("@fontsource/montserrat/latin-700.css"),
    () => import("@fontsource/montserrat/latin-400-italic.css"),
    () => import("@fontsource/montserrat/latin-700-italic.css"),
  ],
  greatvibes: [() => import("@fontsource/great-vibes/latin-400.css")],
  cormorant: [
    () => import("@fontsource/cormorant-garamond/latin-400.css"),
    () => import("@fontsource/cormorant-garamond/latin-700.css"),
    () => import("@fontsource/cormorant-garamond/latin-400-italic.css"),
    () => import("@fontsource/cormorant-garamond/latin-700-italic.css"),
  ],
  ebgaramond: [
    () => import("@fontsource/eb-garamond/latin-400.css"),
    () => import("@fontsource/eb-garamond/latin-700.css"),
    () => import("@fontsource/eb-garamond/latin-400-italic.css"),
    () => import("@fontsource/eb-garamond/latin-700-italic.css"),
  ],
  baskerville: [
    () => import("@fontsource/libre-baskerville/latin-400.css"),
    () => import("@fontsource/libre-baskerville/latin-700.css"),
    () => import("@fontsource/libre-baskerville/latin-400-italic.css"),
    () => import("@fontsource/libre-baskerville/latin-700-italic.css"),
  ],
  merriweather: [
    () => import("@fontsource/merriweather/latin-400.css"),
    () => import("@fontsource/merriweather/latin-700.css"),
    () => import("@fontsource/merriweather/latin-400-italic.css"),
    () => import("@fontsource/merriweather/latin-700-italic.css"),
  ],
  cinzeldecorative: [
    () => import("@fontsource/cinzel-decorative/latin-400.css"),
    () => import("@fontsource/cinzel-decorative/latin-700.css"),
  ],
  pinyon: [
    () => import("@fontsource/pinyon-script/latin-400.css"),
  ],
  alexbrush: [
    () => import("@fontsource/alex-brush/latin-400.css"),
  ],
  dancing: [
    () => import("@fontsource/dancing-script/latin-400.css"),
    () => import("@fontsource/dancing-script/latin-700.css"),
  ],
  parisienne: [
    () => import("@fontsource/parisienne/latin-400.css"),
  ],
  poppins: [
    () => import("@fontsource/poppins/latin-400.css"),
    () => import("@fontsource/poppins/latin-700.css"),
    () => import("@fontsource/poppins/latin-400-italic.css"),
    () => import("@fontsource/poppins/latin-700-italic.css"),
  ],
  oswald: [
    () => import("@fontsource/oswald/latin-400.css"),
    () => import("@fontsource/oswald/latin-700.css"),
  ],
  bebas: [
    () => import("@fontsource/bebas-neue/latin-400.css"),
  ],
};

const loading = new Map<FontKey, Promise<void>>();

/** Carrega (uma vez só) os arquivos das fontes pedidas. Falha de rede não quebra a tela: cai na fonte genérica. */
export function loadFonts(keys: Iterable<FontKey>): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const key of new Set(keys)) {
    let task = loading.get(key);
    if (!task) {
      task = Promise.all(LOADERS[key].map((load) => load())).then(
        () => undefined,
        () => {
          loading.delete(key); // permite tentar de novo depois
        },
      );
      loading.set(key, task);
    }
    tasks.push(task);
  }
  return Promise.all(tasks).then(() => undefined);
}

export function fontKeysOf(layout: CertificateLayout): FontKey[] {
  const keys = new Set<FontKey>();
  for (const el of layout.elements) if (el.type === "text") keys.add(el.fontKey);
  return [...keys];
}

/** Pede ao navegador as fontes que o desenho usa (chamado pelo canvas; barato depois da 1ª vez). */
export function useLayoutFonts(layout: CertificateLayout): void {
  const signature = fontKeysOf(layout).sort().join(",");
  useEffect(() => {
    if (signature) void loadFonts(signature.split(",") as FontKey[]);
  }, [signature]);
}
