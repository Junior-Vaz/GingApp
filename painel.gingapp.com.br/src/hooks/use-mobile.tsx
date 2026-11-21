import * as React from "react";

export const MOBILE_BREAKPOINT = 768;

const isNarrow = (breakpoint: number) => typeof window !== "undefined" && window.innerWidth < breakpoint;

/**
 * Largura de celular (< md = 768px). Já nasce com o valor certo (sem piscar a tabela antes dos cards).
 * `breakpoint` opcional: "estreito" para telas onde uma tabela larga não cabe (ex.: 1100 px com o menu lateral aberto).
 */
export function useIsMobile(breakpoint: number = MOBILE_BREAKPOINT) {
  const [isMobile, setIsMobile] = React.useState<boolean>(() => isNarrow(breakpoint));

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const onChange = () => {
      setIsMobile(isNarrow(breakpoint));
    };
    mql.addEventListener("change", onChange);
    setIsMobile(isNarrow(breakpoint));
    return () => mql.removeEventListener("change", onChange);
  }, [breakpoint]);

  return isMobile;
}
