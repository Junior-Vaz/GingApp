import { StickerFrame } from "./sticker-frame";
import { Person, type Pose } from "./person";
import { Shape } from "./parts";
import { C } from "./palette";

const POSE: Pose = {
  head: [60, 22],
  face: [0.6, 0.2],
  neck: [61, 36],
  hip: [64, 64],
  backLeg: [
    [88, 85],
    [100, 107],
  ],
  frontLeg: [
    [41, 83],
    [31, 107],
  ],
  backArm: [
    [62, 41],
    [84, 54],
    [96, 70],
  ],
  frontArm: [
    [60, 41],
    [43, 56],
    [50, 40],
  ],
};

/** Ginga: figura em posição de ginga (pernas abertas, braço de guarda). */
export function Ginga() {
  return (
    <StickerFrame>
      <ellipse cx="64" cy="111" rx="44" ry="5.5" fill={C.green3} stroke={C.ink} strokeWidth="3.4" />
      <Person pose={POSE} skin={C.skin1} />
      {/* marcas de movimento */}
      <Shape d="M20 44 Q14 54 20 64" fill="none" w={3} ink={C.orange} />
      <Shape d="M108 40 Q114 50 108 60" fill="none" w={3} ink={C.orange} />
    </StickerFrame>
  );
}
