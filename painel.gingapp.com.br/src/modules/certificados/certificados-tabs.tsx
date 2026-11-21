import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

// Celular: as 3 abas dividem a largura (flex-1) e o texto quebra de linha em vez de estourar a tela (320 px).
const TAB_CLASS =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-md px-2 py-1 text-center text-[13px] font-medium leading-tight text-muted-foreground transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none sm:whitespace-nowrap sm:px-3 sm:text-sm md:min-h-0";
const ACTIVE_CLASS = "bg-background text-foreground shadow";

/** Abas "Certificados" | "Modelos" | "Preparar em lote" (rotas /certificados, /certificados/modelos e /certificados/preparar). */
export function CertificadosTabs({ active }: { active: "certificados" | "modelos" | "preparar" }) {
  return (
    <nav aria-label="Seções de certificados" className="mb-4">
      <div className="flex w-full max-w-full items-center rounded-lg bg-muted p-1 sm:inline-flex sm:w-auto md:h-9">
        <Link
          to="/certificados"
          activeOptions={{ exact: true }}
          aria-current={active === "certificados" ? "page" : undefined}
          className={cn(TAB_CLASS, active === "certificados" && ACTIVE_CLASS)}
        >
          Certificados
        </Link>
        <Link
          to="/certificados/modelos"
          activeOptions={{ exact: true }}
          aria-current={active === "modelos" ? "page" : undefined}
          className={cn(TAB_CLASS, active === "modelos" && ACTIVE_CLASS)}
        >
          Modelos
        </Link>
        <Link
          to="/certificados/preparar"
          activeOptions={{ exact: true }}
          aria-current={active === "preparar" ? "page" : undefined}
          className={cn(TAB_CLASS, active === "preparar" && ACTIVE_CLASS)}
        >
          Preparar em lote
        </Link>
      </div>
    </nav>
  );
}
