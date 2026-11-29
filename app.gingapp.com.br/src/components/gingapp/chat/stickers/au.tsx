import { StickerFrame } from "./sticker-frame";
import { Person, type Pose } from "./person";
import { Sparkle } from "./parts";
import { C } from "./palette";

const POSE: Pose = {
  head: [64, 96],
  face: [0, 1],
  neck: [64, 78],
  hip: [64, 50],
  backLeg: [
    [46, 33],
    [32, 16],
  ],
  frontLeg: [
    [82, 33],
    [96, 16],
  ],
  backArm: [
    [58, 78],
    [45, 93],
    [32, 108],
  ],
  frontArm: [
    [70, 78],
    [83, 93],
    [96, 108],
  ],
};

/** Aú (estrela): figura de ponta-cabeça, mãos no chão e pernas abertas. */
export function Au() {
  return (
    <StickerFrame>
      <ellipse cx="64" cy="111" rx="44" ry="5.5" fill={C.green3} stroke={C.ink} strokeWidth="3.4" />
      <Person pose={POSE} skin={C.skin2} />
      <Sparkle cx={18} cy={58} r={8} />
      <Sparkle cx={110} cy={54} r={9} />
      <Sparkle cx={104} cy={86} r={5.5} fill={C.orange} />
    </StickerFrame>
  );
}
