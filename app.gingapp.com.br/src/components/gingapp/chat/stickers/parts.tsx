import { C } from "./palette";

/** Traço grosso arredondado com contorno escuro (dois traços sobrepostos: tinta por baixo, cor por cima). */
export function Line({
  d,
  w = 6,
  color,
  ink = C.ink,
  extra = 4,
}: {
  d: string;
  w?: number;
  color: string;
  ink?: string;
  /** Espessura extra do contorno (somando os dois lados). */
  extra?: number;
}) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={ink} strokeWidth={w + extra} />
      <path d={d} stroke={color} strokeWidth={w} />
    </g>
  );
}

/** Forma preenchida com contorno escuro arredondado. */
export function Shape({
  d,
  fill,
  w = 4,
  ink = C.ink,
}: {
  d: string;
  fill: string;
  w?: number;
  ink?: string;
}) {
  return <path d={d} fill={fill} stroke={ink} strokeWidth={w} strokeLinejoin="round" strokeLinecap="round" />;
}

/** Estrelinha de 4 pontas (brilho). */
export function Sparkle({ cx, cy, r = 7, fill = C.yellow }: { cx: number; cy: number; r?: number; fill?: string }) {
  const k = r * 0.28;
  const d = `M${cx} ${cy - r} Q${cx + k} ${cy - k} ${cx + r} ${cy} Q${cx + k} ${cy + k} ${cx} ${cy + r} Q${cx - k} ${cy + k} ${cx - r} ${cy} Q${cx - k} ${cy - k} ${cx} ${cy - r}Z`;
  return <Shape d={d} fill={fill} w={2.4} />;
}
