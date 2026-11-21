import { RopeSwatch } from "@/components/painel/rope-swatch";
import { ropeOf } from "@/lib/rope";
import { cn } from "@/lib/utils";
import type { CertificateRope } from "./certificate-utils";

/** Corda desenhada (horizontal) + nome. Sem corda: o `empty` (padrão "—"). O nome vem escrito, então o desenho é decorativo. */
export function RopeChip({
  rope,
  empty = "—",
  className,
}: {
  rope: CertificateRope | null | undefined;
  empty?: string;
  className?: string;
}) {
  if (!rope) return <span className="text-muted-foreground">{empty}</span>;
  const spec = ropeOf(rope);
  return (
    <span className={cn("inline-flex min-w-0 max-w-full items-center gap-2", className)} data-testid="rope-chip">
      <RopeSwatch style={spec.style} colors={spec.colors} tipStart={spec.tipStart} tipEnd={spec.tipEnd} orientation="horizontal" size="sm" decorative />
      <span className="min-w-0 truncate" title={rope.name}>{rope.name}</span>
    </span>
  );
}
