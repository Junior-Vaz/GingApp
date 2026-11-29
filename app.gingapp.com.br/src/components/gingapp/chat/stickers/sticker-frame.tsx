import { useId, type ReactNode } from "react";

/**
 * Moldura comum das ilustrações: viewBox 128x128, borda branca externa estilo adesivo + leve sombra
 * (filtro SVG: dilata o alfa, arredonda e compõe). O desenho deve ficar entre ~12 e ~116 para a borda caber.
 */
export function StickerFrame({ children }: { children: ReactNode }) {
  const fid = `stk${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      viewBox="0 0 128 128"
      width="100%"
      height="100%"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", overflow: "visible" }}
    >
      <defs>
        <filter id={fid} filterUnits="userSpaceOnUse" x="-8" y="-8" width="144" height="144" colorInterpolationFilters="sRGB">
          <feMorphology in="SourceAlpha" operator="dilate" radius="2.6" result="grow" />
          <feGaussianBlur in="grow" stdDeviation="1.4" result="soft" />
          <feComponentTransfer in="soft" result="round">
            <feFuncA type="linear" slope="7" intercept="-2.6" />
          </feComponentTransfer>
          <feOffset in="round" dy="2.4" result="off" />
          <feGaussianBlur in="off" stdDeviation="1.6" result="shadowBlur" />
          <feFlood floodColor="#0b2418" floodOpacity="0.3" result="shadowColor" />
          <feComposite in="shadowColor" in2="shadowBlur" operator="in" result="shadow" />
          <feFlood floodColor="#ffffff" result="white" />
          <feComposite in="white" in2="round" operator="in" result="border" />
          <feMerge>
            <feMergeNode in="shadow" />
            <feMergeNode in="border" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <g filter={`url(#${fid})`}>{children}</g>
    </svg>
  );
}
