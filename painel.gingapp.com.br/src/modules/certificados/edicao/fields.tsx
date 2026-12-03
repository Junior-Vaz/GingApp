import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { levelOptions, systems } from "@/modules/graduacoes/graduacoes-api";
import { NativeSelect } from "@/modules/aulas/native-select";
import { useCertificateEvents } from "../api";
import { formatEventDate } from "../certificate-utils";
import { useTemplates } from "../modelos/api";
import { TemplateThumb } from "../modelos/template-thumb";
import { PURPOSE_LABEL } from "../modelos/types";
import { NONE_VALUE } from "./edicao-utils";

/** Altura de toque (>= 44 px no celular) dos campos dos diálogos. */
const CONTROL = "h-11 md:h-9";

/** Uma linha "caixa de marcar + campo": o campo só vale (e só é enviado) quando a caixa está marcada. */
export function FieldRow({
  id,
  label,
  checked,
  onCheckedChange,
  error,
  children,
}: {
  id: string;
  /** Texto da caixa: "Alterar o título". */
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid gap-2 rounded-lg border p-3", checked ? "border-primary/40 bg-primary/5" : "bg-card")} data-testid={`field-${id}`}>
      <div className="flex items-center gap-3">
        <label htmlFor={`use-${id}`} className="-m-3 grid shrink-0 cursor-pointer place-items-center p-3">
          <Checkbox id={`use-${id}`} checked={checked} onCheckedChange={(next) => onCheckedChange(next === true)} />
        </label>
        <Label htmlFor={`use-${id}`} className="cursor-pointer py-2 text-sm font-medium">
          {label}
        </Label>
      </div>
      <div className={cn(!checked && "opacity-60")}>
        {children}
      </div>
      {checked && error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function QueryNote({ loading, failed, what }: { loading: boolean; failed: boolean; what: string }) {
  if (failed) {
    return (
      <p role="alert" className="text-xs text-destructive">
        Não foi possível carregar {what}. Feche e abra de novo.
      </p>
    );
  }
  return loading ? <p className="text-xs text-muted-foreground">Carregando {what}…</p> : null;
}

/** Evento: "Escolha…" · "Sem evento" · eventos do grupo (batizados primeiro). `current` garante a opção do evento atual. */
export function EventSelect({
  id,
  value,
  onChange,
  disabled,
  current,
  allowNone = true,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  current?: { id: number; title: string } | null | undefined;
  allowNone?: boolean;
}) {
  const query = useCertificateEvents();
  const events = query.data ?? [];
  const hasCurrent = !!current && events.some((e) => e.id === current.id);
  return (
    <div className="grid gap-1">
      <NativeSelect id={id} aria-label="Evento" className={CONTROL} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {value === "" && <option value="">Escolha o evento…</option>}
        {allowNone && <option value={NONE_VALUE}>Sem evento</option>}
        {current && !hasCurrent && <option value={String(current.id)}>{current.title}</option>}
        {events.map((e) => (
          <option key={e.id} value={String(e.id)}>
            {e.title} — {formatEventDate(e.date)}
          </option>
        ))}
      </NativeSelect>
      <QueryNote loading={query.isLoading} failed={query.isError} what="os eventos" />
    </div>
  );
}

/** Corda destino: níveis de todos os sistemas ativos ("Sistema — Nível"), mais "Sem corda destino". */
export function LevelSelect({
  id,
  value,
  onChange,
  disabled,
  current,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  current?: { id: number; name: string } | null | undefined;
}) {
  const query = systems.useList();
  const options = levelOptions(query.data);
  const hasCurrent = !!current && options.some((o) => o.id === current.id);
  return (
    <div className="grid gap-1">
      <NativeSelect id={id} aria-label="Corda destino" className={CONTROL} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {value === "" && <option value="">Escolha a corda…</option>}
        <option value={NONE_VALUE}>Sem corda destino</option>
        {current && !hasCurrent && <option value={String(current.id)}>{current.name}</option>}
        {options.map((o) => (
          <option key={o.id} value={String(o.id)}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
      <QueryNote loading={query.isLoading} failed={query.isError} what="as cordas" />
    </div>
  );
}

/**
 * Modelo do certificado. Com `keepLabel`, o valor "" significa "manter" (o modelo atual de cada certificado); sem ele,
 * "" é "ainda não escolheu". Mostra a miniatura do modelo escolhido.
 */
export function TemplateField({
  id,
  value,
  onChange,
  disabled,
  keepLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  keepLabel?: string | undefined;
}) {
  const query = useTemplates();
  const templates = query.data ?? [];
  const chosen = value ? templates.find((t) => String(t.id) === value) : undefined;
  return (
    <div className="grid gap-2">
      <NativeSelect id={id} aria-label="Modelo" className={CONTROL} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{keepLabel ?? "Escolha o modelo…"}</option>
        {templates.map((t) => (
          <option key={t.id} value={String(t.id)}>
            {t.name} — {PURPOSE_LABEL[t.purpose]}
            {t.isDefault ? " (padrão)" : ""}
          </option>
        ))}
      </NativeSelect>
      {chosen && (
        <div className="max-w-48" data-testid="template-preview">
          <TemplateThumb id={chosen.id} orientation={chosen.orientation} />
        </div>
      )}
      <QueryNote loading={query.isLoading} failed={query.isError} what="os modelos" />
    </div>
  );
}
