import { Archive, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { plural } from "@/lib/plural";
import { cn } from "@/lib/utils";
import { BULK_LIMIT } from "../certificate-utils";
import { releasedIgnoredText, type SelectionSummary } from "./edicao-utils";

/** Botões da barra: no celular ficam em 2 colunas e o texto pode quebrar de linha (alvo >= 44 px). */
const ACTION = "h-auto min-h-11 whitespace-normal py-2 text-center leading-tight sm:whitespace-nowrap md:min-h-9";

/**
 * Seleção da lista + ações em lote sobre os marcados: Editar selecionados…, Regenerar…, Excluir rascunhos e Baixar ZIP
 * dos selecionados. As três primeiras valem só para RASCUNHOS (liberados marcados são ignorados e a barra diz quantos);
 * sem rascunho marcado ficam desabilitadas com a explicação. O ZIP leva todos os marcados (até 300).
 */
export function SelectionBar({
  summary,
  pageRows,
  pageSelected,
  onTogglePage,
  onClear,
  canEdit,
  canDelete,
  zipping,
  onEdit,
  onRegenerate,
  onDelete,
  onZip,
}: {
  summary: SelectionSummary;
  /** Quantas linhas a página mostra e quantas delas estão marcadas. */
  pageRows: number;
  pageSelected: number;
  onTogglePage: (checked: boolean) => void;
  onClear: () => void;
  canEdit: boolean;
  canDelete: boolean;
  zipping: boolean;
  onEdit: () => void;
  onRegenerate: () => void;
  onDelete: () => void;
  onZip: () => void;
}) {
  const { total, draftCount, releasedCount } = summary;
  const allOnPage = pageRows > 0 && pageSelected === pageRows;
  const someOnPage = pageSelected > 0 && !allOnPage;
  const noDrafts = draftCount === 0;
  const ignored = releasedIgnoredText(releasedCount);
  const draftActionsBlocked = noDrafts || summary.draftsOverLimit;

  const hint = summary.draftsOverLimit
    ? `Há ${plural(draftCount, "rascunho")} marcados e cada ação aceita até ${BULK_LIMIT} por vez. Desmarque alguns e faça em partes.`
    : noDrafts
      ? "Nenhum rascunho marcado: só rascunhos podem ser editados, regenerados ou excluídos."
      : "";

  return (
    <section aria-label="Seleção de certificados" data-testid="selection-bar" className="mb-3 space-y-3 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium md:min-h-8">
          <Checkbox
            checked={allOnPage ? true : someOnPage ? "indeterminate" : false}
            onCheckedChange={(next) => onTogglePage(next === true)}
            disabled={pageRows === 0}
            aria-label="Selecionar todos desta página"
            className="size-5"
          />
          Selecionar todos desta página
        </label>
        {total > 0 && (
          <>
            <p className="text-sm" data-testid="selection-count" role="status">
              <span className="font-semibold">{plural(total, "selecionado")}</span>
              <span className="text-muted-foreground">
                {" · "}
                {plural(draftCount, "rascunho")}
                {" · "}
                {plural(releasedCount, "liberado")}
              </span>
            </p>
            <Button type="button" variant="ghost" size="sm" onClick={onClear}>
              Limpar seleção
            </Button>
          </>
        )}
      </div>

      {total > 0 && (
        <>
          {hint && (
            <p id="selection-hint" role={summary.draftsOverLimit ? "alert" : "note"} className="text-xs text-muted-foreground" data-testid="selection-hint">
              {hint}
            </p>
          )}
          {!noDrafts && ignored && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900" data-testid="released-ignored">
              {ignored} (só rascunhos mudam). O ZIP leva todos os marcados.
            </p>
          )}
          {summary.overLimit && (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="zip-limit">
              Há {total} certificados marcados e o ZIP aceita no máximo {BULK_LIMIT} por vez. Desmarque alguns e baixe em partes.
            </p>
          )}

          {/* Celular: 2 colunas (os textos quebram de linha) em vez de 4 botões empilhados. */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" data-testid="selection-actions">
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                className={ACTION}
                disabled={draftActionsBlocked}
                aria-describedby={hint ? "selection-hint" : undefined}
                title={hint || undefined}
                onClick={onEdit}
              >
                <Pencil /> Editar selecionados…
              </Button>
            )}
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                className={ACTION}
                disabled={draftActionsBlocked}
                aria-describedby={hint ? "selection-hint" : undefined}
                title={hint || undefined}
                onClick={onRegenerate}
              >
                <RefreshCw /> Regenerar…
              </Button>
            )}
            {canDelete && (
              <Button
                type="button"
                variant="outline"
                className={cn(ACTION, "text-destructive hover:text-destructive")}
                disabled={draftActionsBlocked}
                aria-describedby={hint ? "selection-hint" : undefined}
                title={hint || undefined}
                onClick={onDelete}
              >
                <Trash2 /> Excluir rascunhos
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className={ACTION}
              disabled={summary.overLimit || zipping}
              title={summary.overLimit ? `Passa de ${BULK_LIMIT} certificados` : undefined}
              onClick={onZip}
            >
              <Archive /> {zipping ? "Gerando ZIP…" : "Baixar ZIP dos selecionados"}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
