import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { groupSkipped, outcomeSummary, type BatchAction, type BatchOutcome, type SelectedCertificate } from "./edicao-utils";

/** Resultado de uma ação em lote guardado pela página até o usuário fechar o diálogo. */
export interface BatchResult {
  outcome: BatchOutcome;
  /** Quem era cada id marcado (para o resultado dizer o NOME de quem foi ignorado). */
  names: ReadonlyMap<number, SelectedCertificate>;
}

const TITLE: Record<BatchAction, string> = {
  update: "Resultado da edição em lote",
  delete: "Resultado da exclusão",
  regenerate: "Resultado da regeneração",
};

/**
 * Resultado com os ignorados AGRUPADOS por motivo, em português. Só abre quando houve `skipped`; sem ignorados o
 * toast basta.
 */
export function ResultDialog({ result, onClose }: { result: BatchResult | null; onClose: () => void }) {
  if (!result) return null;
  const { outcome, names } = result;
  const groups = groupSkipped(outcome.skipped);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden max-sm:overflow-hidden sm:max-w-xl" data-testid="batch-result">
        <DialogHeader>
          <DialogTitle>{TITLE[outcome.action]}</DialogTitle>
          <DialogDescription className="flex items-start gap-2 text-foreground">
            {outcome.count > 0 ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
            ) : (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
            )}
            <span data-testid="batch-result-summary">{outcomeSummary(outcome)}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-1 grid min-h-0 content-start gap-3 overflow-y-auto px-1">
          {groups.map((group) => (
            <section key={group.reason} data-testid={`skipped-${group.reason}`} className="rounded-lg border bg-card p-3">
              <h3 className="text-sm font-semibold">
                {group.label.charAt(0).toUpperCase() + group.label.slice(1)}{" "}
                <span className="font-normal text-muted-foreground">({group.items.length})</span>
              </h3>
              <ul className="mt-2 grid gap-1 text-sm">
                {group.items.map((item) => {
                  const who = names.get(item.id);
                  return (
                    <li key={item.id} className="min-w-0 break-words">
                      <span className="font-medium">{who ? who.studentName : `Certificado ${item.id}`}</span>
                      {who && <span className="text-muted-foreground"> — {who.title}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
