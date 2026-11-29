import { StickerFrame } from "./sticker-frame";
import { C } from "./palette";

/** Pandeiro visto de cima: aro de madeira, pele creme e platinelas douradas. */
export function Pandeiro() {
  const slots = [0, 72, 144, 216, 288];
  return (
    <StickerFrame>
      <g transform="rotate(-14 64 64)">
        <circle cx="64" cy="64" r="49" fill={C.wood} stroke={C.ink} strokeWidth="4" />
        <circle cx="64" cy="64" r="39" fill={C.woodDark} />
        {slots.map((a) => (
          <g key={a} transform={`rotate(${a} 64 64)`}>
            <rect x="55.5" y="17.5" width="17" height="11" rx="3.5" fill={C.ink} />
            <circle cx="60.4" cy="23" r="3.9" fill={C.yellow} stroke={C.woodDark} strokeWidth="1.3" />
            <circle cx="67.6" cy="23" r="3.9" fill={C.yellow} stroke={C.woodDark} strokeWidth="1.3" />
          </g>
        ))}
        <circle cx="64" cy="64" r="33" fill={C.cream} stroke={C.ink} strokeWidth="4" />
        <circle cx="64" cy="64" r="22" fill="none" stroke={C.green3} strokeWidth="3" strokeDasharray="1 7" strokeLinecap="round" />
        <circle cx="64" cy="64" r="6" fill={C.orange} stroke={C.ink} strokeWidth="3" />
        <path d="M44 48 A24 24 0 0 1 58 38" fill="none" stroke={C.white} strokeWidth="4" strokeLinecap="round" opacity="0.9" />
      </g>
    </StickerFrame>
  );
}
