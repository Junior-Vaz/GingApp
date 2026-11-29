import type { ComponentType } from "react";
import { Au } from "./au";
import { Atabaque } from "./atabaque";
import { Berimbau } from "./berimbau";
import { Corda } from "./corda";
import { Ginga } from "./ginga";
import { MeiaLua } from "./meia-lua";
import { Pandeiro } from "./pandeiro";
import { Roda } from "./roda";

/** Ilustrações SVG por chave do catálogo (`kind: "svg"`). */
export const STICKER_ILLUSTRATIONS: Readonly<Record<string, ComponentType>> = {
  berimbau: Berimbau,
  pandeiro: Pandeiro,
  atabaque: Atabaque,
  corda: Corda,
  roda: Roda,
  ginga: Ginga,
  au: Au,
  "meia-lua": MeiaLua,
};
