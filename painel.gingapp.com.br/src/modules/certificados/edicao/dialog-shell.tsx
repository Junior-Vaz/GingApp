import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Casca dos diálogos de edição em lote: cabeçalho fixo, corpo que rola e rodapé (Cancelar/confirmar) sempre visível
 * (folha no celular, igual aos outros formulários do painel). Fechar é bloqueado enquanto o envio está em andamento.
 */
export function DialogShell({
  open,
  onOpenChange,
  title,
  description,
  busy = false,
  confirmLabel,
  busyLabel = "Aguarde…",
  confirmDisabled,
  confirmDescribedBy,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  busy?: boolean;
  confirmLabel: string;
  busyLabel?: string;
  confirmDisabled: boolean;
  confirmDescribedBy?: string | undefined;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden max-sm:overflow-hidden sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? "Confira e confirme."}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 grid min-h-0 content-start gap-3 overflow-y-auto px-1">{children}</div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" disabled={confirmDisabled || busy} aria-describedby={confirmDescribedBy} onClick={onConfirm}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
