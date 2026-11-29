import { StickerFrame } from "./sticker-frame";
import { Line } from "./parts";
import { C } from "./palette";

const SKINS = [C.skin1, C.skin3, C.skin4, C.skin2, C.skin1, C.skin3, C.skin2, C.skin4, C.skin3, C.skin2];
const SHIRTS = [C.white, C.cream, C.white, C.lime, C.white, C.cream, C.yellow, C.white, C.cream, C.lime];
const COUNT = 10;
const R = 42;

/** Roda de capoeira vista de cima: pessoas em círculo (cabeças para dentro) e dois jogadores no centro. */
export function Roda() {
  const people = Array.from({ length: COUNT }, (_, i) => {
    const a = (i / COUNT) * 360 + 18;
    return (
      <g key={i} transform={`rotate(${a} 64 64) translate(64 ${64 - R})`}>
        {/* ombros e cabeça; neste referencial +y aponta para o centro da roda */}
        <ellipse cx="0" cy="0" rx="9.4" ry="4.6" fill={SHIRTS[i]} stroke={C.ink} strokeWidth="2.6" />
        <circle cx="0" cy="5.6" r="5.2" fill={SKINS[i]} stroke={C.ink} strokeWidth="2.6" />
      </g>
    );
  });
  return (
    <StickerFrame>
      <circle cx="64" cy="64" r="52" fill={C.green2} stroke={C.ink} strokeWidth="4" />
      <circle cx="64" cy="64" r="29" fill={C.cream} stroke={C.ink} strokeWidth="3.4" />
      {people}
      {/* jogador 1 (laranja) com a perna no ar */}
      <g transform="translate(50 68) rotate(-28)">
        <Line d="M-8 0 L-17 -9" w={5} color={C.white} extra={3} />
        <ellipse cx="0" cy="0" rx="10" ry="5.6" fill={C.orange} stroke={C.ink} strokeWidth="2.8" />
        <circle cx="8" cy="0" r="5" fill={C.skin1} stroke={C.ink} strokeWidth="2.6" />
      </g>
      {/* jogador 2 (verde) em ginga */}
      <g transform="translate(79 60) rotate(152)">
        <Line d="M-8 0 L-17 9" w={5} color={C.white} extra={3} />
        <ellipse cx="0" cy="0" rx="10" ry="5.6" fill={C.green} stroke={C.ink} strokeWidth="2.8" />
        <circle cx="8" cy="0" r="5" fill={C.skin3} stroke={C.ink} strokeWidth="2.6" />
      </g>
    </StickerFrame>
  );
}
