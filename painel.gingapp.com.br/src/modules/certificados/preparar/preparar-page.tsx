import { useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, ListChecks } from "lucide-react";
import { PageHeader } from "@/components/painel/page-header";
import { StudentMultiPicker } from "@/components/painel/student-multi-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/use-mobile";
import { errorMessage } from "@/lib/api";
import { useDebouncedValue } from "@/lib/list-params";
import { useCan } from "@/lib/session";
import type { StudentOption } from "@/lib/student-lookup";
import { cn } from "@/lib/utils";
import { NativeSelect } from "@/modules/aulas/native-select";
import { EVENT_TYPE_LABEL } from "@/modules/eventos/types";
import { TemplateSelect } from "../modelos/template-select";
import {
  MAX_LOOSE_STUDENTS,
  useBulkCreate,
  useCandidates,
  useCertificateEvents,
  type BulkResult,
  type Candidate,
  type CandidatesSource,
} from "../api";
import { BULK_LIMIT, formatEventDate } from "../certificate-utils";
import { CandidatesList } from "./candidates-list";
import {
  PROBLEM_TEXT,
  buildBulkPayload,
  prepareProblem,
  selectableItems,
  selectedItems,
  skipReasonLabel,
  type RowOverrides,
} from "./prepare-utils";

type Mode = "evento" | "alunos";

const CARD = "rounded-lg border bg-card p-3 md:p-4";

/** Abaixo desta largura a lista de alunos vira cartões: a tabela (aluno, corda atual, corda nova) precisa de ~700 px ao lado do menu lateral. */
const TABLE_MIN_WIDTH = 1100;

function StepTitle({ n, children }: { n: number; children: string }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
      <span className="grid size-6 place-items-center rounded-full bg-secondary text-xs font-bold text-primary" aria-hidden>
        {n}
      </span>
      {children}
    </h2>
  );
}

/**
 * /certificados/preparar — cria de uma vez os certificados de um evento (ou de alunos avulsos) como RASCUNHO:
 * escolhe o evento, o título, o modelo e a data; revisa a corda de cada aluno; "Criar rascunhos" faz um POST /certificates/bulk.
 * Depois imprime, colhe as assinaturas, sobe o assinado e libera na lista.
 */
export function PrepararPage({
  onBack,
  onOpenList,
}: {
  onBack?: (() => void) | undefined;
  /** Abre a lista; com `eventId`, já filtrada pelo evento. */
  onOpenList?: ((eventId: number | null) => void) | undefined;
}) {
  const canCreate = useCan("certificates", "create");
  const isMobile = useIsMobile(TABLE_MIN_WIDTH);

  const [mode, setMode] = useState<Mode>("evento");
  const [eventSearch, setEventSearch] = useState("");
  const eventQuery = useDebouncedValue(eventSearch.trim(), 300);
  const [eventId, setEventId] = useState("");
  const [loose, setLoose] = useState<StudentOption[]>([]);
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [issuedAt, setIssuedAt] = useState("");
  const [release, setRelease] = useState(false);
  const [overrides, setOverrides] = useState<RowOverrides>({});
  const [result, setResult] = useState<{ data: BulkResult; items: Candidate[]; eventId: number | null; released: boolean } | null>(null);

  const eventsQuery = useCertificateEvents(eventQuery);
  const events = eventsQuery.data ?? [];
  const batizados = events.filter((e) => e.type === "BATIZADO");
  const others = events.filter((e) => e.type !== "BATIZADO");

  const tooManyLoose = loose.length > MAX_LOOSE_STUDENTS;
  const source: CandidatesSource = useMemo(() => {
    if (mode === "evento") return eventId ? { eventId: Number(eventId) } : null;
    if (loose.length === 0 || tooManyLoose) return null;
    return { studentIds: loose.map((s) => s.id).sort((a, b) => a - b) };
  }, [mode, eventId, loose, tooManyLoose]);

  const candidates = useCandidates(source);
  const items = candidates.data?.items ?? [];
  const levels = candidates.data?.levels ?? [];
  const candidateEvent = candidates.data?.event ?? null;

  const bulk = useBulkCreate();

  const selected = selectedItems(items, overrides);
  const selectableCount = selectableItems(items).length;
  const problem = prepareProblem({
    title,
    needsEvent: mode === "evento",
    eventId: eventId ? Number(eventId) : null,
    selected: selected.length,
  });

  function changeMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setOverrides({});
  }

  function changeEvent(value: string) {
    setEventId(value);
    setOverrides({});
    const event = events.find((e) => String(e.id) === value);
    // O título acompanha o evento enquanto o usuário não o editou.
    if (!titleTouched && event) setTitle(event.title);
  }

  const patch = (studentId: number, change: Partial<RowOverrides[number]>) =>
    setOverrides((prev) => ({ ...prev, [studentId]: { ...prev[studentId], ...change } }));

  function selectAll(value: boolean) {
    setOverrides((prev) => {
      const next = { ...prev };
      for (const item of selectableItems(items)) next[item.studentId] = { ...next[item.studentId], selected: value };
      return next;
    });
  }

  function submit() {
    if (problem) return;
    const payload = buildBulkPayload({
      title,
      eventId: mode === "evento" && eventId ? Number(eventId) : null,
      templateId,
      issuedAt,
      release,
      items,
      overrides,
    });
    bulk.mutate(payload, {
      onSuccess: (data) =>
        setResult({ data, items, eventId: payload.eventId ?? null, released: release }),
    });
  }

  function reset() {
    setResult(null);
    setOverrides({});
    void candidates.refetch();
  }

  if (!canCreate) {
    return (
      <>
        <PageHeader title="Preparar certificados" />
        <p role="note" className="rounded-md border bg-muted/50 p-3 text-sm">
          Você não tem permissão para criar certificados. Peça ao Mestre ou ao Professor do grupo.
        </p>
      </>
    );
  }

  if (result) {
    const nameOf = (studentId: number) => result.items.find((i) => i.studentId === studentId)?.name ?? `Aluno #${studentId}`;
    const created = result.data.created.length;
    const skipped = result.data.skipped;
    return (
      <>
        <PageHeader
          title="Preparar certificados"
          actions={
            onBack && (
              <Button variant="outline" onClick={onBack}>
                <ArrowLeft /> Voltar para a lista
              </Button>
            )
          }
        />
        <section className={cn(CARD, "space-y-4")} data-testid="prepare-result" aria-live="polite">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-600" aria-hidden />
            <div className="min-w-0">
              <h2 className="text-base font-semibold" data-testid="result-created">
                {created === 0
                  ? "Nenhum certificado foi criado."
                  : `${created} ${created === 1 ? "certificado criado" : "certificados criados"} ${result.released ? (created === 1 ? "e liberado" : "e liberados") : "como rascunho"}.`}
              </h2>
              <p className="text-sm text-muted-foreground">
                {result.released
                  ? "Os alunos já podem ver e baixar no app."
                  : "Imprima, colha as assinaturas, suba o arquivo assinado e libere na lista depois do evento."}
              </p>
            </div>
          </div>

          {skipped.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900" data-testid="result-skipped">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <AlertTriangle className="size-4 shrink-0" aria-hidden />
                {skipped.length} {skipped.length === 1 ? "aluno ignorado" : "alunos ignorados"}
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {skipped.map((s) => (
                  <li key={s.studentId}>
                    <span className="font-medium">{nameOf(s.studentId)}</span>: {skipReasonLabel(s.reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            {onOpenList && (
              <Button onClick={() => onOpenList(result.eventId)}>
                <ListChecks /> {result.eventId !== null ? "Ver na lista deste evento" : "Ver na lista"}
              </Button>
            )}
            <Button variant="outline" onClick={reset}>
              Preparar outro lote
            </Button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Preparar certificados"
        description="Crie de uma vez os certificados de um batizado ou evento como rascunho, imprima, colha as assinaturas e libere depois."
        actions={
          onBack && (
            <Button variant="outline" onClick={onBack}>
              <ArrowLeft /> Voltar para a lista
            </Button>
          )
        }
      />

      <div className="space-y-4">
        <section className={CARD}>
          <StepTitle n={1}>De quem são os certificados?</StepTitle>
          <div role="group" aria-label="Origem dos alunos" className="mb-3 inline-flex max-w-full rounded-lg bg-muted p-1">
            {(
              [
                ["evento", "Por evento"],
                ["alunos", "Alunos avulsos"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => changeMode(value)}
                className={cn(
                  "min-h-11 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors md:min-h-8",
                  mode === value && "bg-background text-foreground shadow",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "evento" ? (
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <div className="space-y-1.5">
                <Label htmlFor="event-search">Buscar evento</Label>
                <Input
                  id="event-search"
                  type="search"
                  placeholder="Digite o nome do evento…"
                  value={eventSearch}
                  onChange={(e) => setEventSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="event-select">Evento</Label>
                <NativeSelect
                  id="event-select"
                  className="h-11 md:h-9"
                  value={eventId}
                  onChange={(e) => changeEvent(e.target.value)}
                >
                  <option value="">{eventsQuery.isLoading ? "Carregando eventos…" : "Selecione o evento…"}</option>
                  {batizados.length > 0 && (
                    <optgroup label="Batizados">
                      {batizados.map((e) => (
                        <option key={e.id} value={String(e.id)}>
                          {e.title} — {formatEventDate(e.date)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {others.length > 0 && (
                    <optgroup label="Outros eventos">
                      {others.map((e) => (
                        <option key={e.id} value={String(e.id)}>
                          {e.title} — {formatEventDate(e.date)} ({EVENT_TYPE_LABEL[e.type] ?? e.type})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </NativeSelect>
                {eventsQuery.error && (
                  <p role="alert" className="text-xs text-destructive">
                    {errorMessage(eventsQuery.error, "Não foi possível carregar os eventos.")}
                  </p>
                )}
                {!eventsQuery.isLoading && !eventsQuery.error && events.length === 0 && (
                  <p className="text-xs text-muted-foreground">Nenhum evento encontrado.</p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Adicione até {MAX_LOOSE_STUDENTS} alunos. Serve para certificados fora de um evento.
              </p>
              <StudentMultiPicker value={loose} onChange={setLoose} />
              {tooManyLoose && (
                <p role="alert" className="text-xs text-destructive">
                  São no máximo {MAX_LOOSE_STUDENTS} alunos por vez. Remova {loose.length - MAX_LOOSE_STUDENTS}.
                </p>
              )}
            </div>
          )}
        </section>

        <section className={CARD}>
          <StepTitle n={2}>Dados do certificado</StepTitle>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="prep-title">Título</Label>
              <Input
                id="prep-title"
                placeholder="ex.: Batizado e troca de corda 2026"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prep-template">Modelo do certificado</Label>
              <TemplateSelect id="prep-template" value={templateId} onChange={setTemplateId} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prep-date">Data de emissão (opcional)</Label>
              <Input id="prep-date" type="date" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} />
              <p className="text-xs text-muted-foreground">Vazio = a data de hoje.</p>
            </div>
          </div>
        </section>

        <section className={CARD} aria-live="polite">
          <StepTitle n={3}>Alunos e cordas</StepTitle>

          {source === null ? (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground" data-testid="candidates-hint">
              {mode === "evento" ? "Escolha um evento para ver os alunos." : "Adicione alunos para continuar."}
            </p>
          ) : candidates.isLoading ? (
            <div className="space-y-2" data-testid="candidates-loading">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : candidates.error ? (
            <div className="rounded-md border py-8 text-center">
              <p className="text-sm text-destructive" data-testid="candidates-error">
                {errorMessage(candidates.error, "Não foi possível carregar os alunos.")}
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void candidates.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : items.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground" data-testid="candidates-empty">
              {mode === "evento"
                ? "Este evento não tem participantes com cadastro de aluno. Convidados sem aluno ficam de fora."
                : "Nenhum aluno encontrado."}
            </p>
          ) : (
            <div className="space-y-3">
              {candidateEvent && (
                <p className="text-sm text-muted-foreground">
                  {candidateEvent.title} — {formatEventDate(candidateEvent.date)}
                  {EVENT_TYPE_LABEL[candidateEvent.type] ? ` (${EVENT_TYPE_LABEL[candidateEvent.type]})` : ""}
                </p>
              )}
              <CandidatesList
                items={items}
                levels={levels}
                overrides={overrides}
                mobile={isMobile}
                disabled={bulk.isPending}
                onSelect={(id, value) => patch(id, { selected: value })}
                onSelectAll={selectAll}
                onLevel={(id, levelId) => patch(id, { toLevelId: levelId })}
              />
              {items.length - selectableCount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {items.length - selectableCount} {items.length - selectableCount === 1 ? "aluno já tem" : "alunos já têm"} certificado deste evento e não podem ser marcados.
                </p>
              )}
            </div>
          )}

          {items.length > 0 && (
            <div className="mt-4 space-y-3 border-t pt-4">
              <div className="flex items-start gap-3 rounded-md border p-3">
                <Switch id="prep-release" checked={release} onCheckedChange={setRelease} className="mt-0.5" />
                <div className="min-w-0">
                  <Label htmlFor="prep-release" className="text-sm font-medium">
                    Já liberar para os alunos
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Desmarcado (recomendado): os certificados nascem como rascunho e só a equipe vê.
                  </p>
                </div>
              </div>
              {release && (
                <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="release-warning">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  Atenção: os certificados aparecem no app dos alunos assim que forem criados, contam no ranking e no passaporte e ainda não terão o arquivo assinado.
                </p>
              )}

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm" data-testid="selected-count">
                  <strong className="font-semibold">{selected.length}</strong>{" "}
                  {selected.length === 1 ? "aluno marcado" : "alunos marcados"}{" "}
                  <span className="text-muted-foreground">(máx. {BULK_LIMIT})</span>
                </p>
                <Button disabled={problem !== null || bulk.isPending} onClick={submit} className="w-full sm:w-auto">
                  {bulk.isPending ? "Criando…" : release ? "Criar e liberar" : "Criar rascunhos"}
                </Button>
              </div>
              {problem && (
                <p className="text-xs text-muted-foreground" data-testid="prepare-problem">
                  {PROBLEM_TEXT[problem]}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
