import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { plural } from "@/lib/plural";
import { useRegenerateDrafts } from "../api";
import { DialogShell } from "./dialog-shell";
import { regenerateBody, releasedIgnoredText, type BatchOutcome } from "./edicao-utils";
import { TemplateField } from "./fields";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Ids dos RASCUNHOS a regenerar (um só quando vem da ação da linha). */
  draftIds: number[];
  /** Liberados marcados: ignorados. */
  releasedCount: number;
  onDone: (outcome: BatchOutcome) => void;
}

/**
 * "Regenerar…": refaz o desenho (do modelo do próprio certificado ou de outro, à escolha) e recalcula a corda atual e a
 * próxima pelos dados de hoje do aluno. Título, data e evento ficam como estão.
 */
export function RegenerateDialog({ open, ...rest }: Props) {
  return open ? <RegenerateContent open {...rest} /> : null;
}

function RegenerateContent({ onOpenChange, draftIds, releasedCount, onDone }: Props) {
  const [templateId, setTemplateId] = useState("");
  const [recalculate, setRecalculate] = useState(true);
  const mutation = useRegenerateDrafts();
  const count = draftIds.length;
  const ignored = releasedIgnoredText(releasedCount);

  async function submit() {
    try {
      const outcome = await mutation.mutateAsync(regenerateBody(draftIds, templateId, recalculate));
      onOpenChange(false);
      onDone(outcome);
    } catch {
      // Toast de erro já saiu (hook); o diálogo fica aberto.
    }
  }

  return (
    <DialogShell
      open
      onOpenChange={onOpenChange}
      title={count === 1 ? "Regenerar rascunho" : "Regenerar rascunhos"}
      description={`Atualiza ${plural(count, "rascunho")} sem perder o que foi editado à mão.${ignored ? ` ${ignored}.` : ""}`}
      busy={mutation.isPending}
      busyLabel="Regenerando…"
      confirmLabel={`Regenerar ${plural(count, "rascunho")}`}
      confirmDisabled={count === 0}
      onConfirm={() => void submit()}
    >
      <div className="grid gap-2 rounded-lg border bg-card p-3">
        <Label htmlFor="regen-template" className="text-sm font-medium">
          Modelo do desenho
        </Label>
        <TemplateField
          id="regen-template"
          value={templateId}
          onChange={setTemplateId}
          keepLabel="Manter o modelo de cada certificado"
        />
        <p className="text-xs text-muted-foreground">
          Sem escolher, cada certificado usa o seu modelo; se ele foi excluído, entra o modelo padrão do uso.
        </p>
      </div>

      <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
        <label htmlFor="regen-levels" className="-m-3 grid shrink-0 cursor-pointer place-items-center p-3">
          <Checkbox id="regen-levels" checked={recalculate} onCheckedChange={(next) => setRecalculate(next === true)} />
        </label>
        <div className="grid gap-1">
          <Label htmlFor="regen-levels" className="cursor-pointer py-2 text-sm font-medium leading-snug">
            Recalcular corda atual e próxima corda pelos dados de hoje
          </Label>
          {!recalculate && (
            <p className="text-xs text-muted-foreground" data-testid="regen-levels-off">
              A corda destino de cada rascunho é mantida; só a corda atual é atualizada.
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-1.5 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground" data-testid="regen-explain">
        <p>
          <span className="font-semibold text-foreground">O que muda:</span> o desenho do certificado é refeito a partir do modelo
          {recalculate ? " e a corda atual e a próxima são recalculadas" : " e a corda atual é atualizada"}.
        </p>
        <p>
          <span className="font-semibold text-foreground">O que não muda:</span> título, data de emissão, evento, aluno e código de
          verificação. O nome e o apelido já saem sempre atuais no PDF.
        </p>
      </div>
    </DialogShell>
  );
}
