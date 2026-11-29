import { StickerFrame } from "./sticker-frame";
import { Line, Shape } from "./parts";
import { C } from "./palette";

/** Trecho de corda trançada: contorno, base verde e "fios" amarelos por cima. */
function Rope({ d, w = 9 }: { d: string; w?: number }) {
  return (
    <g>
      <Line d={d} w={w} color={C.green2} extra={4.4} />
      <path d={d} fill="none" stroke={C.yellow} strokeWidth={w - 0.8} strokeDasharray="2.6 5.2" strokeLinecap="butt" />
    </g>
  );
}

/** Corda (cordão de graduação): laço em duas alças, nó central e pontas com franjas. */
export function Corda() {
  return (
    <StickerFrame>
      {/* pontas */}
      <Rope d="M64 62 C60 82 50 94 42 106" />
      <Rope d="M64 62 C68 82 78 94 86 106" />
      {/* franjas */}
      <Line d="M42 106 L36 115 M42 106 L42 117 M42 106 L48 115" w={2.8} color={C.cream} extra={2.6} />
      <Line d="M86 106 L80 115 M86 106 L86 117 M86 106 L92 115" w={2.8} color={C.cream} extra={2.6} />
      {/* alças */}
      <Rope d="M64 58 C46 24 16 30 20 54 C23 70 50 68 64 58" />
      <Rope d="M64 58 C82 24 112 30 108 54 C105 70 78 68 64 58" />
      {/* nó */}
      <Shape d="M54 52 h20 a5 5 0 0 1 5 5 v10 a5 5 0 0 1 -5 5 h-20 a5 5 0 0 1 -5 -5 v-10 a5 5 0 0 1 5 -5Z" fill={C.orange} w={4} />
      <path d="M56 60 L72 60" stroke={C.cream} strokeWidth="2.4" strokeLinecap="round" opacity="0.8" />
    </StickerFrame>
  );
}
