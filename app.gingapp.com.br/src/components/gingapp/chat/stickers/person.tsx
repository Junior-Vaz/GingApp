import { Line } from "./parts";
import { C, type Pt } from "./palette";

export type Pose = {
  head: Pt;
  /** Direção do rosto (vetor); o cabelo fica do lado oposto. */
  face: Pt;
  neck: Pt;
  hip: Pt;
  /** Perna/braço "de trás" (desenhados antes do tronco) e "da frente" (depois). */
  backLeg: readonly [Pt, Pt];
  frontLeg: readonly [Pt, Pt];
  /** Braços: [ombro, cotovelo, mão]. */
  backArm: readonly [Pt, Pt, Pt];
  frontArm: readonly [Pt, Pt, Pt];
};

const p = (pt: Pt) => `${pt[0]} ${pt[1]}`;

/** Figura humana geométrica (sem rosto): camisa verde, abadá creme, cordão laranja. Os joelhos/cotovelos vêm em `[meio, ponta]`. */
export function Person({
  pose,
  skin = C.skin2,
  scale = 1,
}: {
  pose: Pose;
  skin?: string;
  scale?: number;
}) {
  const { head, face, neck, hip, backLeg, frontLeg, backArm, frontArm } = pose;
  const headR = 10 * scale;
  const legW = 11 * scale;
  const armW = 7 * scale;
  const leg = (l: readonly [Pt, Pt]) => (
    <>
      <Line d={`M${p(hip)} L${p(l[0])} L${p(l[1])}`} w={legW} color={C.cream} />
      <circle cx={l[1][0]} cy={l[1][1]} r={5.2 * scale} fill={skin} stroke={C.ink} strokeWidth={3} />
    </>
  );
  const arm = (a: readonly [Pt, Pt, Pt]) => (
    <>
      <Line d={`M${p(a[0])} L${p(a[1])} L${p(a[2])}`} w={armW} color={skin} />
      <circle cx={a[2][0]} cy={a[2][1]} r={4.4 * scale} fill={skin} stroke={C.ink} strokeWidth={3} />
    </>
  );
  const len = Math.hypot(face[0], face[1]) || 1;
  const fx = (face[0] / len) * headR * 0.22;
  const fy = (face[1] / len) * headR * 0.22;
  // cordão: pequeno traço atravessando o quadril, perpendicular ao tronco
  const tx = hip[0] - neck[0];
  const ty = hip[1] - neck[1];
  const tl = Math.hypot(tx, ty) || 1;
  const nx = -ty / tl;
  const ny = tx / tl;
  const half = 8.5 * scale;
  const cord = `M${hip[0] - nx * half} ${hip[1] - ny * half} L${hip[0] + nx * half} ${hip[1] + ny * half}`;
  return (
    <g>
      {leg(backLeg)}
      {arm(backArm)}
      <Line d={`M${p(neck)} L${p(hip)}`} w={15 * scale} color={C.green2} />
      <Line d={cord} w={4.6 * scale} color={C.orange} extra={3} />
      {leg(frontLeg)}
      <circle cx={head[0]} cy={head[1]} r={headR + 2} fill={C.ink} />
      <circle cx={head[0]} cy={head[1]} r={headR} fill={C.hair} />
      <circle cx={head[0] + fx} cy={head[1] + fy} r={headR * 0.86} fill={skin} />
      {arm(frontArm)}
    </g>
  );
}
