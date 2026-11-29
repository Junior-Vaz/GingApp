import { StickerFrame } from "./sticker-frame";
import { Line, Shape } from "./parts";
import { C } from "./palette";

/** Berimbau: arco (verga) com arame, cabaça e baqueta. */
export function Berimbau() {
  return (
    <StickerFrame>
      {/* baqueta (atrás) */}
      <Line d="M112 30 L66 78" w={4.4} color={C.woodLight} extra={3.6} />
      {/* verga */}
      <Line d="M86 12 C32 34 30 94 86 116" w={8} color={C.wood} extra={4.6} />
      {/* cabaça */}
      <circle cx="72" cy="88" r="20" fill={C.gourd} stroke={C.ink} strokeWidth="4" />
      <path d="M58 74 Q72 66 86 74" fill="none" stroke={C.woodDark} strokeWidth="3" strokeLinecap="round" />
      <path d="M54 98 Q72 108 90 98" fill="none" stroke={C.woodDark} strokeWidth="3" strokeLinecap="round" />
      <path d="M61 84 Q72 92 83 84" fill="none" stroke={C.orange} strokeWidth="3.4" strokeLinecap="round" />
      <ellipse cx="72" cy="88" rx="6" ry="6" fill={C.ink} />
      <path d="M62 78 Q58 86 61 94" fill="none" stroke={C.cream} strokeWidth="3" strokeLinecap="round" opacity="0.75" />
      {/* arame */}
      <path d="M86 12 L86 116" stroke={C.ink} strokeWidth="3.4" strokeLinecap="round" />
      <path d="M86 12 L86 116" stroke={C.cream} strokeWidth="1.2" strokeLinecap="round" />
      {/* dobrão (moeda) */}
      <Shape d="M86 56 m-6 0 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0" fill={C.cream} w={3} />
      <path d="M82 55 L90 55" stroke={C.ink} strokeWidth="1.6" strokeLinecap="round" />
      {/* ponta da baqueta (na frente do arame) */}
      <Line d="M112 30 L96 46" w={4.4} color={C.woodLight} extra={3.6} />
    </StickerFrame>
  );
}
