import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUpdateDraft } from "../api";
import type { Certificate } from "../certificate-utils";
import { DialogShell } from "./dialog-shell";
import { draftToForm, validateDraftEdit, type DraftEditForm } from "./edicao-utils";
import { EventSelect, LevelSelect, TemplateField } from "./fields";

/**
 * "Editar" de UM rascunho: título, data, evento, corda destino e modelo (e o link do arquivo, que já existia).
 * PATCH /certificates/:id só com o que mudou; sem mudança o botão fica desabilitado.
 * Escolher outro modelo refaz o desenho do rascunho.
 */
export function EditDraftDialog({
  certificate,
  onOpenChange,
}: {
  certificate: Certificate | null;
  onOpenChange: (open: boolean) => void;
}) {
  return certificate ? <EditDraftContent key={certificate.id} certificate={certificate} onOpenChange={onOpenChange} /> : null;
}

function EditDraftContent({ certificate, onOpenChange }: { certificate: Certificate; onOpenChange: (open: boolean) => void }) {
  const [form, setForm] = useState<DraftEditForm>(() => draftToForm(certificate));
  const mutation = useUpdateDraft();
  const { patch, errors, valid } = validateDraftEdit(certificate, form);
  const set = <K extends keyof DraftEditForm>(key: K, value: DraftEditForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function submit() {
    try {
      await mutation.mutateAsync({ id: certificate.id, patch });
      onOpenChange(false);
    } catch {
      // Toast de erro já saiu (hook); o diálogo fica aberto.
    }
  }

  const error = (message: string | undefined) =>
    message ? (
      <p role="alert" className="text-xs text-destructive">
        {message}
      </p>
    ) : null;

  return (
    <DialogShell
      open
      onOpenChange={onOpenChange}
      title="Editar rascunho"
      description={`Aluno: ${certificate.student.name} (não pode ser alterado). Só o que você mudar é enviado.`}
      busy={mutation.isPending}
      busyLabel="Salvando…"
      confirmLabel="Salvar"
      confirmDisabled={!valid}
      onConfirm={() => void submit()}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="draft-title">Título</Label>
        <Input id="draft-title" className="h-11 md:h-9" maxLength={120} value={form.title} onChange={(e) => set("title", e.target.value)} />
        {error(errors.title)}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="draft-date">Data de emissão</Label>
        <Input id="draft-date" type="date" className="h-11 md:h-9" value={form.issuedAt} onChange={(e) => set("issuedAt", e.target.value)} />
        {error(errors.issuedAt)}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="draft-event">Evento</Label>
        <EventSelect id="draft-event" value={form.eventId} onChange={(v) => set("eventId", v)} current={certificate.event} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="draft-level">Corda destino</Label>
        <LevelSelect id="draft-level" value={form.toLevelId} onChange={(v) => set("toLevelId", v)} current={certificate.toLevel} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="draft-template">Modelo</Label>
        <TemplateField
          id="draft-template"
          value={form.templateId}
          onChange={(v) => set("templateId", v)}
          keepLabel="Manter o modelo atual"
        />
        <p className="text-xs text-muted-foreground">Escolher outro modelo refaz o desenho deste rascunho.</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="draft-file">Link do arquivo (opcional)</Label>
        <Input id="draft-file" className="h-11 md:h-9" placeholder="https://…" value={form.fileUrl} onChange={(e) => set("fileUrl", e.target.value)} />
        {error(errors.fileUrl)}
      </div>
    </DialogShell>
  );
}
