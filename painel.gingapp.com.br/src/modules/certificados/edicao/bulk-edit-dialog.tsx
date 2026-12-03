import { useState } from "react";
import { Input } from "@/components/ui/input";
import { fmt, dayOnly } from "@/lib/format";
import { plural } from "@/lib/plural";
import { levelOptions, systems } from "@/modules/graduacoes/graduacoes-api";
import { useBulkUpdate, useCertificateEvents } from "../api";
import { useTemplates } from "../modelos/api";
import { DialogShell } from "./dialog-shell";
import {
  describeChanges,
  emptyBulkEditForm,
  releasedIgnoredText,
  validateBulkEdit,
  type BatchOutcome,
  type BulkEditForm,
  type EditField,
} from "./edicao-utils";
import { EventSelect, FieldRow, LevelSelect, TemplateField } from "./fields";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Ids dos RASCUNHOS marcados (os liberados nem são enviados). */
  draftIds: number[];
  /** Liberados marcados: ignorados (o resumo avisa). */
  releasedCount: number;
  onDone: (outcome: BatchOutcome) => void;
}

/**
 * "Editar selecionados…": cada campo tem a sua caixa "Alterar"; só o que está marcado vai em `changes`
 * (POST /certificates/bulk-update). Sem nenhum campo marcado, o botão fica desabilitado.
 */
export function BulkEditDialog({ open, ...rest }: Props) {
  // Montado só enquanto aberto: os campos recomeçam vazios a cada abertura.
  return open ? <BulkEditContent open {...rest} /> : null;
}

function BulkEditContent({ onOpenChange, draftIds, releasedCount, onDone }: Props) {
  const [form, setForm] = useState<BulkEditForm>(emptyBulkEditForm);
  const mutation = useBulkUpdate();
  const events = useCertificateEvents().data ?? [];
  const levels = levelOptions(systems.useList().data);
  const templates = useTemplates().data ?? [];

  const { changes, errors, marked, valid } = validateBulkEdit(form);
  const count = draftIds.length;
  const ignored = releasedIgnoredText(releasedCount);

  const mark = (field: EditField) => (on: boolean) => setForm((f) => ({ ...f, use: { ...f.use, [field]: on } }));
  const set = <K extends keyof BulkEditForm>(key: K, value: BulkEditForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const lines = describeChanges(
    changes,
    {
      event: (id) => events.find((e) => e.id === id)?.title ?? `Evento ${id}`,
      level: (id) => levels.find((l) => l.id === id)?.label ?? `Corda ${id}`,
      template: (id) => templates.find((t) => t.id === id)?.name ?? `Modelo ${id}`,
    },
    (iso) => fmt(dayOnly(iso), "dd/MM/yyyy"),
  );

  async function submit() {
    try {
      const outcome = await mutation.mutateAsync({ ids: draftIds, changes });
      onOpenChange(false);
      onDone(outcome);
    } catch {
      // O toast de erro já saiu (hook); o diálogo continua aberto para ajustar e tentar de novo.
    }
  }

  return (
    <DialogShell
      open
      onOpenChange={onOpenChange}
      title="Editar selecionados"
      description={`Marque o que quer alterar. O valor vale para ${plural(count, "rascunho")}; o que ficar desmarcado não muda.`}
      busy={mutation.isPending}
      busyLabel="Aplicando…"
      confirmLabel={`Aplicar em ${plural(count, "rascunho")}`}
      confirmDisabled={!valid || count === 0}
      confirmDescribedBy="bulk-edit-summary"
      onConfirm={() => void submit()}
    >
      <FieldRow id="title" label="Alterar o título" checked={form.use.title} onCheckedChange={mark("title")} error={errors.title}>
        <Input
          aria-label="Novo título"
          className="h-11 md:h-9"
          maxLength={120}
          placeholder="ex.: Batizado 2026"
          disabled={!form.use.title}
          value={form.title}
          onChange={(e) => set("title", e.target.value)}
        />
      </FieldRow>

      <FieldRow id="issuedAt" label="Alterar a data de emissão" checked={form.use.issuedAt} onCheckedChange={mark("issuedAt")} error={errors.issuedAt}>
        <Input
          type="date"
          aria-label="Nova data de emissão"
          className="h-11 md:h-9"
          disabled={!form.use.issuedAt}
          value={form.issuedAt}
          onChange={(e) => set("issuedAt", e.target.value)}
        />
      </FieldRow>

      <FieldRow id="eventId" label="Alterar o evento" checked={form.use.eventId} onCheckedChange={mark("eventId")} error={errors.eventId}>
        <EventSelect id="bulk-event" value={form.eventId} onChange={(v) => set("eventId", v)} disabled={!form.use.eventId} />
      </FieldRow>

      <FieldRow id="toLevelId" label="Alterar a corda destino" checked={form.use.toLevelId} onCheckedChange={mark("toLevelId")} error={errors.toLevelId}>
        <LevelSelect id="bulk-level" value={form.toLevelId} onChange={(v) => set("toLevelId", v)} disabled={!form.use.toLevelId} />
      </FieldRow>

      <FieldRow id="templateId" label="Alterar o modelo (refaz o desenho)" checked={form.use.templateId} onCheckedChange={mark("templateId")} error={errors.templateId}>
        <TemplateField id="bulk-template" value={form.templateId} onChange={(v) => set("templateId", v)} disabled={!form.use.templateId} />
      </FieldRow>

      <div id="bulk-edit-summary" data-testid="bulk-edit-summary" className="rounded-lg bg-muted/60 p-3 text-sm" aria-live="polite">
        <p className="font-medium">
          {marked === 0
            ? "Marque ao menos um campo para alterar."
            : `Será aplicado em ${plural(count, "rascunho")}${ignored ? ` · ${ignored}` : ""}.`}
        </p>
        {marked === 0 && ignored && <p className="mt-1 text-xs text-muted-foreground">{ignored}.</p>}
        {lines.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {typeof changes.eventId === "number" && (
          <p className="mt-2 text-xs text-muted-foreground">Quem já tiver outro certificado no mesmo evento é ignorado e aparece no resultado.</p>
        )}
      </div>
    </DialogShell>
  );
}
