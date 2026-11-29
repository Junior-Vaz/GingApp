import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { LazyMotion, domAnimation, m } from "motion/react";
import { getBuiltinSticker, type BuiltinStickerMotion } from "@/lib/chat/stickers-catalog";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { STICKER_ILLUSTRATIONS } from "./stickers";

type StickerSource =
  | { kind: "builtin"; key: string }
  | { kind: "custom"; url: string; label: string };

type LoopSpec = {
  /** Keyframes (em fração do tamanho para `y`). */
  keyframes: { scale?: number[]; rotate?: number[]; y?: number[] };
  duration: number;
  repeatDelay: number;
  ease: "easeInOut" | "linear";
};

/** Movimento próprio de cada `motion` do catálogo. Loops discretos: pausa entre repetições (menos spin-slow e float). */
function loopFor(motion: BuiltinStickerMotion, size: number): LoopSpec {
  switch (motion) {
    case "pulse":
      return { keyframes: { scale: [1, 1.09, 1] }, duration: 1.1, repeatDelay: 1.8, ease: "easeInOut" };
    case "wiggle":
      return { keyframes: { rotate: [0, -8, 8, -5, 5, 0] }, duration: 1.1, repeatDelay: 2.2, ease: "easeInOut" };
    case "bounce":
      return { keyframes: { y: [0, -size * 0.1, 0, -size * 0.04, 0] }, duration: 0.9, repeatDelay: 2, ease: "easeInOut" };
    case "spin-slow":
      return { keyframes: { rotate: [0, 360] }, duration: 14, repeatDelay: 0, ease: "linear" };
    case "float":
      return { keyframes: { y: [0, -size * 0.05, 0] }, duration: 2.8, repeatDelay: 0.3, ease: "easeInOut" };
  }
}

/** Só anima o loop enquanto a figurinha está na tela (sem IntersectionObserver, considera visível). */
function useOnScreen(ref: RefObject<Element | null>, enabled: boolean): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setVisible(last.isIntersecting);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, enabled]);
  return visible;
}

const REST = { scale: 1, rotate: 0, y: 0 };

export function StickerView({
  sticker,
  size = 128,
  animate = true,
}: {
  sticker: StickerSource;
  /** Lado em px (quadrado, fixo — evita salto de layout). */
  size?: number;
  /** `false` = figurinha parada (sem entrada nem loop). */
  animate?: boolean;
}) {
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLSpanElement>(null);
  const onScreen = useOnScreen(rootRef, animate && !reduced);

  const builtin = sticker.kind === "builtin" ? getBuiltinSticker(sticker.key) : undefined;
  const loopSpec = builtin ? loopFor(builtin.motion, size) : null;
  const looping = animate && !reduced && onScreen && loopSpec !== null;
  const mode = !animate ? "static" : reduced ? "reduced" : (builtin?.motion ?? "pop");

  const boxStyle = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: size,
    height: size,
    flex: "none",
    lineHeight: 1,
    userSelect: "none",
  } as const;

  let label = "Figurinha";
  let content: ReactNode;
  if (sticker.kind === "custom") {
    label = sticker.label;
    content = (
      <img
        src={sticker.url}
        alt={sticker.label}
        loading="lazy"
        draggable={false}
        width={size}
        height={size}
        style={{ width: size, height: size, objectFit: "contain", display: "block" }}
      />
    );
  } else if (builtin) {
    label = builtin.label;
    if (builtin.kind === "svg") {
      const Illustration = STICKER_ILLUSTRATIONS[builtin.key];
      content = Illustration ? <Illustration /> : null;
    } else {
      content = (
        <span aria-hidden="true" style={{ fontSize: Math.round(size * 0.8), lineHeight: 1, display: "block" }}>
          {builtin.emoji}
        </span>
      );
    }
  } else {
    // chave desconhecida (backend mais novo que o app): caixa neutra, sem quebrar o layout
    content = (
      <span
        aria-hidden="true"
        style={{
          width: "70%",
          height: "70%",
          borderRadius: "22%",
          background: "var(--muted, #eee)",
          color: "var(--muted-foreground, #666)",
          display: "grid",
          placeItems: "center",
          fontSize: Math.round(size * 0.36),
          fontWeight: 700,
        }}
      >
        ?
      </span>
    );
  }

  const entrance = !animate
    ? { initial: false as const }
    : reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.16 } }
      : {
          initial: { opacity: 0, scale: 0.6, rotate: -6 },
          animate: { opacity: 1, scale: 1, rotate: 0 },
          transition: { type: "spring" as const, stiffness: 380, damping: 18 },
        };

  const loopProps =
    looping && loopSpec
      ? {
          animate: loopSpec.keyframes,
          transition: {
            duration: loopSpec.duration,
            ease: loopSpec.ease,
            repeat: Infinity,
            repeatDelay: loopSpec.repeatDelay,
          },
        }
      : { animate: REST, transition: { duration: 0.2 } };

  const isImg = sticker.kind === "custom";
  return (
    <LazyMotion features={domAnimation} strict>
      <m.span
        ref={rootRef}
        data-sticker-motion={mode}
        role={isImg ? undefined : "img"}
        aria-label={isImg ? undefined : label}
        style={boxStyle}
        {...entrance}
      >
        {isImg ? (
          content
        ) : (
          <m.span aria-hidden="true" style={{ ...boxStyle, willChange: looping ? "transform" : undefined }} {...loopProps}>
            {content}
          </m.span>
        )}
      </m.span>
    </LazyMotion>
  );
}
