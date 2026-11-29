import { StickerFrame } from "./sticker-frame";
import { Person, type Pose } from "./person";
import { Shape } from "./parts";
import { C } from "./palette";

const POSE: Pose = {
  head: [34, 84],
  face: [0, 1],
  neck: [48, 80],
  hip: [80, 68],
  backLeg: [
    [100, 54],
    [114, 38],
  ],
  frontLeg: [
    [78, 90],
    [84, 106],
  ],
  backArm: [
    [48, 80],
    [32, 64],
    [22, 48],
  ],
  frontArm: [
    [50, 82],
    [50, 95],
    [50, 106],
  ],
};

/** Meia-lua de compasso: meia-lua amarela ao fundo e figura com a mão no chão girando a perna. */
export function MeiaLua() {
  return (
    <StickerFrame>
      <Shape
        d="M62 12 A52 52 0 1 0 116 82 A40 40 0 1 1 62 12 Z"
        fill={C.yellow}
        w={4}
      />
      <ellipse cx="64" cy="111" rx="44" ry="5.5" fill={C.green3} stroke={C.ink} strokeWidth="3.4" />
      <Person pose={POSE} skin={C.skin4} />
    </StickerFrame>
  );
}
