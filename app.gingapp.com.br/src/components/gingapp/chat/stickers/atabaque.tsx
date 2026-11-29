import { StickerFrame } from "./sticker-frame";
import { Shape } from "./parts";
import { C } from "./palette";

/** Atabaque: tambor alto de madeira, pele no topo e cordas em zigue-zague. */
export function Atabaque() {
  const xl = (y: number) => 34 + ((y - 28) * 12) / 76 + 1.5;
  const xr = (y: number) => 94 - ((y - 28) * 12) / 76 - 1.5;
  const ys = [46, 58, 70, 82, 94];
  const zig = ys.map((y, i) => `${i === 0 ? "M" : "L"}${i % 2 === 0 ? xl(y).toFixed(1) : xr(y).toFixed(1)} ${y}`).join(" ");
  const zag = ys.map((y, i) => `${i === 0 ? "M" : "L"}${i % 2 === 0 ? xr(y).toFixed(1) : xl(y).toFixed(1)} ${y}`).join(" ");
  return (
    <StickerFrame>
      <ellipse cx="64" cy="110" rx="22" ry="5" fill={C.woodDark} stroke={C.ink} strokeWidth="3.5" />
      <Shape
        d="M34 28 C36 56 40 84 46 104 Q64 114 82 104 C88 84 92 56 94 28 A30 10 0 0 1 34 28 Z"
        fill={C.wood}
      />
      {/* faixa colorida na base */}
      <path d="M45 92 Q64 102 83 92 L82 104 Q64 114 46 104 Z" fill={C.green2} stroke={C.ink} strokeWidth="3" strokeLinejoin="round" />
      <path d="M44.4 87 Q64 97 83.6 87" fill="none" stroke={C.yellow} strokeWidth="3.4" strokeLinecap="round" />
      {/* cordas */}
      <path d={zig} fill="none" stroke={C.ink} strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
      <path d={zag} fill="none" stroke={C.ink} strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
      <path d={zig} fill="none" stroke={C.cream} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      <path d={zag} fill="none" stroke={C.cream} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      {/* aro de tensão */}
      <path d="M34.6 34 A29.6 9.5 0 0 0 93.4 34" fill="none" stroke={C.ink} strokeWidth="8" strokeLinecap="round" />
      <path d="M34.6 34 A29.6 9.5 0 0 0 93.4 34" fill="none" stroke={C.green2} strokeWidth="4.4" strokeLinecap="round" />
      {/* pele */}
      <ellipse cx="64" cy="28" rx="30" ry="10" fill={C.cream} stroke={C.ink} strokeWidth="4" />
      <ellipse cx="64" cy="28" rx="21" ry="5.6" fill="none" stroke={C.woodLight} strokeWidth="2.4" />
      <path d="M46 25 Q56 21 66 22" fill="none" stroke={C.white} strokeWidth="2.6" strokeLinecap="round" />
    </StickerFrame>
  );
}
