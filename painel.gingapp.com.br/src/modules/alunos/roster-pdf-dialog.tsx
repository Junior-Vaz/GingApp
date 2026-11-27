import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, Download, Printer, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { todayStamp } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { fileNameFromDisposition, saveBlob } from "@/modules/certificados/certificate-utils";
import {
  DEFAULT_ROSTER_OPTIONS,
  ROSTER_EMPTY_MESSAGE,
  ROSTER_FIELDS,
  ROSTER_FIELD_LABEL,
  ROSTER_LAYOUTS,
  ROSTER_LGPD_NOTICE,
  ROSTER_TITLE_MAX,
  hasSensitiveField,
  normalizeFields,
  readRosterPrefs,
  rosterErrorMessage,
  rosterPath,
  rosterStatus,
  rosterSummary,
  rosterTooManyMessage,
  writeRosterPrefs,
  type RosterField,
  type RosterFilterNames,
  type RosterFilters,
  type RosterLayout,
  type RosterOptions,
} from "./roster-pdf";

/** Quanto tempo o endereço do PDF aberto na nova aba continua válido (depois ele é revogado). */
const TAB_URL_LIFETIME_MS = 5 * 60 * 1000;

/** Abre a aba AGORA (dentro do clique, antes de qualquer `await`: depois disso o navegador bloquearia). `null` = bloqueada. */
function openPlaceholderTab(): Window | null {
  try {
    const tab = window.open("", "_blank");
    if (!tab) return null;
    try {
      tab.opener = null; // a aba do PDF não precisa controlar o painel
    } catch {
      // alguns navegadores não deixam alterar
    }
    try {
      tab.document.title = "Gerando a relação de alunos…";
      tab.document.body.textContent = "Gerando a relação de alunos…";
    } catch {
      // aba ainda sem documento acessível: segue só com o endereço depois
    }
    return tab;
  } catch {
    return null;
  }
}

/** Aponta a aba já aberta para o PDF. `false` = a aba foi fechada/bloqueada (quem chama cai no download). */
function showBlobInTab(tab: Window | null, blob: Blob): boolean {
  if (!tab || tab.closed) return false;
  const url = URL.createObjectURL(blob);
  try {
    tab.location.href = url;
  } catch {
    URL.revokeObjectURL(url);
    return false;
  }
  setTimeout(() => URL.revokeObjectURL(url), TAB_URL_LIFETIME_MS);
  return true;
}

/** Mini-prévia de uma página A4 desenhada em CSS (faixa de marca + linhas ou cartões). Decorativa. */
function LayoutPreview({ layout }: { layout: RosterLayout }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-24 w-[68px] shrink-0 flex-col overflow-hidden rounded-[3px] border bg-white shadow-sm"
    >
      <span className="relative block h-3 shrink-0 bg-primary">
        <span className="absolute inset-x-0 bottom-0 h-[2px] bg-orange-400" />
      </span>
      {layout === "lista" ? (
        <span className="flex flex-1 flex-col justify-evenly px-[3px] py-[2px]">
          {[0, 1, 2, 3, 4].map((row) => (
            <span key={row} className={cn("flex items-center gap-[3px] rounded-[2px] px-[2px] py-[1px]", row % 2 === 0 && "bg-muted")}>
              <span className="size-2.5 shrink-0 rounded-full bg-primary/35" />
              <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                <span className="h-[3px] w-6 rounded-full bg-foreground/55" />
                <span className="h-[2px] w-4 rounded-full bg-muted-foreground/45" />
              </span>
              <span className="h-[4px] w-3 shrink-0 rounded-full bg-primary/25" />
            </span>
          ))}
        </span>
      ) : (
        <span className="grid flex-1 grid-cols-2 content-evenly gap-[3px] p-[3px]">
          {[0, 1, 2, 3, 4, 5].map((card) => (
            <span key={card} className="flex flex-col items-center gap-[2px] rounded-[3px] border bg-card px-[2px] py-[3px]">
              <span className="size-3.5 rounded-full bg-primary/35" />
              <span className="h-[3px] w-5 rounded-full bg-foreground/55" />
              <span className="h-[2px] w-3 rounded-full bg-muted-foreground/45" />
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

interface RosterPdfDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Total de alunos com os filtros atuais (`list.total` da tela). */
  total: number;
  /** A lista ainda está sendo (re)carregada: a contagem pode estar velha. */
  counting?: boolean;
  /** Filtros e busca da tela de Alunos. */
  filters: RosterFilters;
  /** Nomes (unidade/cargo) só para o resumo dos filtros. */
  names?: RosterFilterNames;
}

/**
 * Relação de alunos em PDF (retrato): escolhe modelo, campos e título e pede ao servidor `GET /students/roster.pdf` com os
 * filtros da tela. "Baixar PDF" salva o arquivo; "Abrir para imprimir" abre o PDF numa aba nova (aberta no clique).
 */
export function RosterPdfDialog({ open, onOpenChange, total, counting = false, filters, names }: RosterPdfDialogProps) {
  const groupName = useId();
  const titleId = useId();
  const [options, setOptions] = useState<RosterOptions>(readRosterPrefs);
  const [titulo, setTitulo] = useState("");
  const [busy, setBusy] = useState<"download" | "print" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openRef = useRef(open);

  // Ao reabrir, o erro da vez anterior não deve continuar na tela.
  useEffect(() => {
    openRef.current = open;
    if (open) setError(null);
  }, [open]);

  const status = rosterStatus(total);
  const blocked = counting || status !== "ok";
  const disabled = blocked || busy !== null;

  function update(next: RosterOptions) {
    setOptions(next);
    writeRosterPrefs(next);
  }

  function toggleField(field: RosterField, checked: boolean) {
    const fields = checked ? [...options.fields, field] : options.fields.filter((f) => f !== field);
    update({ ...options, fields: normalizeFields(fields) });
  }

  async function generate(mode: "download" | "print") {
    if (disabled) return;
    setError(null);
    setBusy(mode);
    // "Abrir para imprimir": a aba precisa nascer no clique, antes do await; depois ela aponta para o PDF.
    const tab = mode === "print" ? openPlaceholderTab() : null;
    try {
      const { blob, headers } = await api.getBlobResponse(rosterPath(filters, options, titulo));
      if (blob.size === 0) throw new Error("PDF vazio");
      const pdf = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
      const fileName = fileNameFromDisposition(headers.get("Content-Disposition")) ?? `relacao-de-alunos-${todayStamp()}.pdf`;
      if (mode === "print") {
        if (showBlobInTab(tab, pdf)) {
          toast.success("Relação aberta em uma nova aba. Use Imprimir nela.");
        } else {
          saveBlob(pdf, fileName);
          toast.warning("O navegador bloqueou a nova aba, então o PDF foi baixado. Libere os pop-ups deste site para abrir direto.");
        }
      } else {
        saveBlob(pdf, fileName);
        toast.success(`Relação baixada: ${fileName}`);
      }
      onOpenChange(false);
    } catch (e) {
      try {
        tab?.close();
      } catch {
        // aba já fechada
      }
      // Diálogo aberto: o erro fica na própria folha (visível sem cobrir nada). Fechado no meio da geração: vira toast.
      const message = rosterErrorMessage(e);
      setError(message);
      if (!openRef.current) toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  const notice =
    counting ? null : status === "empty" ? ROSTER_EMPTY_MESSAGE : status === "too-many" ? rosterTooManyMessage(total) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-h-[90dvh] sm:max-w-xl sm:overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Relação de alunos em PDF</DialogTitle>
          <DialogDescription>PDF em A4 retrato, com a foto e os dados que você escolher, pronto para imprimir.</DialogDescription>
        </DialogHeader>

        <div className="grid min-w-0 gap-5">
          <div
            data-testid="roster-summary"
            aria-live="polite"
            className="rounded-md border bg-secondary/50 px-3 py-2 text-sm"
          >
            {counting ? "Contando alunos…" : rosterSummary(total, filters, names)}
          </div>

          {notice && (
            <div
              role="status"
              data-testid="roster-notice"
              className="flex items-start gap-2 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-950"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{notice}</span>
            </div>
          )}

          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-medium">Modelo</legend>
            <div className="grid grid-cols-2 gap-3">
              {ROSTER_LAYOUTS.map(({ value, label, hint }) => {
                const selected = options.layout === value;
                const labelId = `${groupName}-${value}-label`;
                const hintId = `${groupName}-${value}-hint`;
                return (
                  <label
                    key={value}
                    className={cn(
                      "relative flex min-h-11 min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-lg border bg-card p-3 text-center transition-colors hover:bg-muted/50",
                      "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                      selected && "border-primary bg-secondary/60 ring-1 ring-primary",
                    )}
                  >
                    <input
                      type="radio"
                      name={groupName}
                      value={value}
                      checked={selected}
                      onChange={() => update({ ...options, layout: value })}
                      aria-labelledby={labelId}
                      aria-describedby={hintId}
                      className="sr-only"
                    />
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground"
                      >
                        <Check className="size-3.5" />
                      </span>
                    )}
                    <LayoutPreview layout={value} />
                    <span id={labelId} className="text-sm font-semibold">
                      {label}
                    </span>
                    <span id={hintId} className="text-xs leading-snug text-muted-foreground">
                      {hint}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="min-w-0">
            <legend className="mb-1 text-sm font-medium">O que incluir</legend>
            <p className="mb-1 text-xs text-muted-foreground">O nome do aluno sempre sai. CPF e documentos nunca saem.</p>
            <div className="grid grid-cols-2 sm:grid-cols-3">
              <CheckRow
                id={`${groupName}-foto`}
                label="Foto"
                checked={options.foto}
                onChange={(checked) => update({ ...options, foto: checked })}
              />
              {ROSTER_FIELDS.map((field) => (
                <CheckRow
                  key={field}
                  id={`${groupName}-${field}`}
                  label={ROSTER_FIELD_LABEL[field]}
                  checked={options.fields.includes(field)}
                  onChange={(checked) => toggleField(field, checked)}
                />
              ))}
            </div>
            {hasSensitiveField(options.fields) && (
              <p
                data-testid="roster-lgpd"
                className="mt-2 flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground"
              >
                <ShieldAlert className="mt-px size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{ROSTER_LGPD_NOTICE}</span>
              </p>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 -ml-3"
              onClick={() => update(DEFAULT_ROSTER_OPTIONS)}
            >
              Restaurar padrões
            </Button>
          </fieldset>

          <div className="grid gap-1.5">
            <Label htmlFor={titleId}>Título (opcional)</Label>
            <Input
              id={titleId}
              value={titulo}
              maxLength={ROSTER_TITLE_MAX}
              placeholder="Relação de alunos"
              autoComplete="off"
              onChange={(e) => setTitulo(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Até {ROSTER_TITLE_MAX} caracteres. Em branco, vale “Relação de alunos”.</p>
          </div>

          {error && (
            <div
              role="alert"
              data-testid="roster-error"
              className="flex items-start gap-2 rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{error}</span>
            </div>
          )}
        </div>

        {/* Rodapé fixo na base da área rolável (o `bottom` negativo compensa o padding do diálogo, que o sticky respeita). */}
        <DialogFooter className="sticky bottom-[calc(-1rem-env(safe-area-inset-bottom))] z-10 -mx-4 -mb-[calc(1rem+env(safe-area-inset-bottom))] gap-2 border-t bg-background px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 sm:bottom-[-1.5rem] sm:-mx-6 sm:-mb-6 sm:gap-0 sm:px-6 sm:pb-6">
          <Button type="button" variant="outline" className="max-sm:hidden" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" variant="outline" disabled={disabled} aria-busy={busy === "download"} onClick={() => void generate("download")}>
            <Download /> {busy === "download" ? "Gerando…" : "Baixar PDF"}
          </Button>
          <Button type="button" disabled={disabled} aria-busy={busy === "print"} onClick={() => void generate("print")}>
            <Printer /> {busy === "print" ? "Gerando…" : "Abrir para imprimir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Linha de caixa de seleção com a linha inteira clicável (alvo de 44 px). */
function CheckRow({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md pr-2 text-sm font-normal hover:bg-muted/60">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {label}
    </Label>
  );
}
