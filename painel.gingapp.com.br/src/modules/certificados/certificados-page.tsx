import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import {
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileX2,
  Pencil,
  QrCode,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import { DataTable, type Column } from "@/components/painel/data-table";
import { ActionButtons, RowActions, type MaybeRowAction } from "@/components/painel/row-actions";
import { FormDialog } from "@/components/painel/form-dialog";
import { ConfirmDialog } from "@/components/painel/confirm-dialog";
import { PageHeader } from "@/components/painel/page-header";
import { StudentAvatar } from "@/components/painel/student-avatar";
import { StudentPicker } from "@/components/painel/student-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { useIsMobile } from "@/hooks/use-mobile";
import { errorMessage } from "@/lib/api";
import { useListParams } from "@/lib/list-params";
import { plural } from "@/lib/plural";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { NativeSelect } from "@/modules/aulas/native-select";
import {
  certificates,
  useBulkDeleteDrafts,
  useCertificateEvents,
  useReleaseCertificate,
  useRemoveSigned,
  useUnreleaseCertificate,
  useUploadSigned,
} from "./api";
import { BatchBar } from "./batch-bar";
import {
  SIGNED_ACCEPT,
  certificateLink,
  certificateToEdit,
  downloadCertificatePdf,
  downloadCertificatesZip,
  downloadSignedCertificate,
  editSchema,
  emptyCertificateFilters,
  emptyIssue,
  formatEventDate,
  formatIssuedAt,
  isReleased,
  issueSchema,
  signedErrorMessage,
  toEditPayload,
  toIssuePayload,
  validateSignedFile,
  zipErrorMessage,
  zipSummary,
  type Certificate,
  type CertificateFilters,
  type EditValues,
  type IssueValues,
} from "./certificate-utils";
import {
  BulkEditDialog,
  EditDraftDialog,
  RegenerateDialog,
  ResultDialog,
  SelectionBar,
  deleteDescription,
  deleteTitle,
  outcomeSummary,
  useCertificateSelection,
  type BatchOutcome,
  type BatchResult,
  type SelectedCertificate,
} from "./edicao";
import { TemplateSelect } from "./modelos/template-select";
import { RopeChip } from "./rope-chip";

function VerificationQr({ code }: { code: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(certificateLink(code), { margin: 1, width: 200 })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [code]);
  if (!src) return null;
  return <img src={src} alt="QR Code de verificação" width={200} height={200} className="rounded-md border" />;
}

/**
 * Abaixo desta largura a lista vira cartões: a tabela (aluno, título, situação, evento, corda e ações) precisa de ~800 px
 * e o menu lateral abre a partir de 768 px, então ela só cabe a partir de ~1100 px.
 */
const CARDS_BELOW = 1100;

/** Selo de situação: rascunho (só a equipe vê) ou liberado (o aluno vê no app). */
export function StatusBadge({ certificate }: { certificate: Pick<Certificate, "status"> }) {
  const released = isReleased(certificate);
  return (
    <Badge
      variant="outline"
      data-testid="status-badge"
      className={cn(
        "whitespace-nowrap",
        released ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900",
      )}
    >
      {released ? "Liberado" : "Rascunho"}
    </Badge>
  );
}

/** Indicador de "tem arquivo assinado" (ícone + texto para leitor de tela e para o cartão do celular). */
function SignedIndicator({ certificate }: { certificate: Certificate }) {
  if (!certificate.hasSigned) return <span className="text-muted-foreground">—</span>;
  const kind = certificate.signedKind === "image" ? "imagem" : "PDF";
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-emerald-700"
      data-testid="signed-indicator"
      title={`Assinado (${kind})`}
    >
      <FileCheck2 className="size-4" aria-hidden /> Assinado
    </span>
  );
}

export function CertificadosPage({
  initialEventId,
  onPrepare,
}: {
  /** Abre a lista já filtrada por este evento (vem do link do resultado da preparação). */
  initialEventId?: number | undefined;
  /** Navega para /certificados/preparar (a rota fornece; sem ela o botão não aparece). */
  onPrepare?: (() => void) | undefined;
}) {
  // Lista no servidor (padrao Alunos): useListParams -> usePage -> DataTable server.
  const lp = useListParams<CertificateFilters>({
    pageSize: 10,
    filters: { ...emptyCertificateFilters(), eventId: initialEventId ? String(initialEventId) : "" },
  });
  const list = certificates.usePage(lp.params);
  const create = certificates.useCreate();
  const update = certificates.useUpdate();
  const remove = certificates.useRemove();
  const canCreate = useCan("certificates", "create"); // INSTRUTOR: só leitura (sem "Emitir certificado")
  const canEdit = useCan("certificates", "edit");
  const canDelete = useCan("certificates", "delete"); // PROFESSOR: sem certificates:delete (backend responde 403)

  const release = useReleaseCertificate();
  const unrelease = useUnreleaseCertificate();
  const uploadSigned = useUploadSigned();
  const removeSigned = useRemoveSigned();
  const eventsQuery = useCertificateEvents();
  const isMobile = useIsMobile(CARDS_BELOW); // cartões (ações com texto) quando a tabela não cabe
  const fileInput = useRef<HTMLInputElement>(null);

  const [issuing, setIssuing] = useState(false);
  const [editing, setEditing] = useState<Certificate | null>(null);
  const [deleting, setDeleting] = useState<Certificate | null>(null);
  const [viewing, setViewing] = useState<Certificate | null>(null);
  const [removingSigned, setRemovingSigned] = useState<Certificate | null>(null);
  const [uploadFor, setUploadFor] = useState<Certificate | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  // Edição em lote de rascunhos (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md): seleção, diálogos e resultado.
  const selection = useCertificateSelection();
  const bulkDelete = useBulkDeleteDrafts();
  const [editingDraft, setEditingDraft] = useState<Certificate | null>(null);
  /** Qual ação em lote está aberta e sobre quais rascunhos. `fromSelection`: ao terminar, a seleção é limpa. */
  const [batch, setBatch] = useState<{
    kind: "edit" | "regenerate" | "delete";
    ids: number[];
    releasedCount: number;
    fromSelection: boolean;
    names: ReadonlyMap<number, SelectedCertificate>;
  } | null>(null);
  const [batchResult, setBatchResult] = useState<BatchResult | null>(null);
  const [zippingSelection, setZippingSelection] = useState(false);

  const { filters } = lp;
  const hasFilter = !!(filters.studentId || filters.from || filters.to || filters.status || filters.eventId || filters.signed);
  const events = eventsQuery.data ?? [];
  const pageRows = list.items ?? [];
  const { refresh: refreshSelection } = selection;
  useEffect(() => {
    // Liberou/retirou a liberação de uma linha marcada: a contagem de rascunhos × liberados acompanha.
    refreshSelection(list.items ?? []);
  }, [list.items, refreshSelection]);
  const filterEventId = filters.eventId ? Number(filters.eventId) : null;
  const filterEvent = filterEventId ? events.find((e) => e.id === filterEventId) : undefined;

  async function copyLink(code: string) {
    try {
      await navigator.clipboard.writeText(certificateLink(code));
      toast.success("Link de verificação copiado.");
    } catch {
      toast.error("Não foi possível copiar o link.");
    }
  }

  async function downloadPdf(c: Certificate) {
    setDownloadingId(c.id);
    try {
      await downloadCertificatePdf(c);
    } catch (error) {
      toast.error(errorMessage(error, "Não foi possível baixar o PDF do certificado."));
    } finally {
      setDownloadingId(null);
    }
  }

  async function downloadSigned(c: Certificate) {
    setDownloadingId(c.id);
    try {
      await downloadSignedCertificate(c);
    } catch (error) {
      toast.error(signedErrorMessage(error, "Não foi possível baixar o arquivo assinado."));
    } finally {
      setDownloadingId(null);
    }
  }

  /** Abre o seletor de arquivo para o certificado `c` (um <input> só para a página inteira). */
  function pickSigned(c: Certificate) {
    setUploadFor(c);
    window.setTimeout(() => fileInput.current?.click(), 0);
  }

  function onSignedPicked(files: FileList | null) {
    const file = files?.[0];
    const target = uploadFor;
    if (fileInput.current) fileInput.current.value = ""; // permite escolher o mesmo arquivo de novo
    if (!file || !target) return;
    const problem = validateSignedFile(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    uploadSigned.mutate({ id: target.id, file });
  }

  function openBatch(kind: "edit" | "regenerate" | "delete") {
    const { draftIds, releasedCount } = selection.summary;
    setBatch({ kind, ids: draftIds, releasedCount, fromSelection: true, names: new Map(selection.map) });
  }

  function regenerateOne(c: Certificate) {
    setBatch({
      kind: "regenerate",
      ids: [c.id],
      releasedCount: 0,
      fromSelection: false,
      names: new Map([[c.id, { id: c.id, status: "DRAFT", studentName: c.student.name, title: c.title }]]),
    });
  }

  /** Fim de uma ação em lote: limpa a seleção (se veio dela), avisa com o resumo e, havendo ignorados, abre o resultado agrupado. */
  function finishBatch(outcome: BatchOutcome) {
    if (!batch) return;
    if (batch.fromSelection) selection.clear();
    const summary = outcomeSummary(outcome);
    if (outcome.count > 0) toast.success(summary);
    else toast.error(summary);
    if (outcome.skipped.length > 0) setBatchResult({ outcome, names: batch.names });
  }

  async function downloadSelectionZip() {
    setZippingSelection(true);
    try {
      const result = await downloadCertificatesZip({ ids: selection.summary.allIds, versao: "gerado" });
      toast.success(zipSummary(result));
    } catch (error) {
      toast.error(zipErrorMessage(error));
    } finally {
      setZippingSelection(false);
    }
  }

  const pdfLabel = (c: Certificate) => (downloadingId === c.id ? "Baixando…" : "Baixar PDF");

  const columns: Column<Certificate>[] = [
    { id: "student", header: "Aluno", sortValue: (c) => c.student.name, className: "min-w-36", cell: (c) => (
        <span className="flex items-center gap-2 font-medium">
          <label className="-m-3 grid shrink-0 cursor-pointer place-items-center p-3 md:-m-2 md:p-2">
            <Checkbox
              checked={selection.has(c.id)}
              onCheckedChange={(next) => selection.toggle(c, next === true)}
              aria-label={`Selecionar ${c.student.name}`}
              className="size-5"
            />
          </label>
          <StudentAvatar name={c.student.name} photo={c.student.photo} />
          {c.student.name}
        </span>
      ),
    },
    { id: "title", header: "Título", sortValue: (c) => c.title, className: "min-w-28" },
    {
      id: "status",
      header: "Situação",
      sortValue: (c) => (isReleased(c) ? "Liberado" : "Rascunho"),
      // Na tabela larga o "assinado" é um ícone ao lado da situação (economiza uma coluna); no cartão do celular é a linha "Assinado".
      cell: (c) => (
        <span className="inline-flex items-center gap-1.5">
          <StatusBadge certificate={c} />
          {c.hasSigned && (
            <FileCheck2
              className="size-4 shrink-0 text-emerald-700 max-md:hidden"
              role="img"
              aria-label="Assinado"
              data-testid="signed-icon"
            />
          )}
        </span>
      ),
    },
    {
      id: "event",
      header: "Evento",
      sortValue: (c) => c.event?.title,
      cell: (c) =>
        c.event ? (
          <span className="block max-w-48 truncate" title={`${c.event.title} — ${formatEventDate(c.event.date)}`}>
            {c.event.title}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "toLevel",
      header: "Corda que vai receber",
      sortValue: (c) => c.toLevel?.name,
      cell: (c) => <RopeChip rope={c.toLevel} />,
    },
    // Coluna só do cartão (celular): na tabela o indicador mora na célula da situação.
    { id: "signed", header: "Assinado", sortValue: (c) => (c.hasSigned ? 1 : 0), className: "md:hidden", cell: (c) => <SignedIndicator certificate={c} /> },
    // Telas largas (>= 1536 px) mostram a data de emissão e o código; abaixo disso a tabela já é cheia e o resto está no cartão/"Verificação".
    { id: "issuedAt", header: "Emitido em", sortValue: (c) => c.issuedAt, className: "hidden 2xl:table-cell", cell: (c) => formatIssuedAt(c.issuedAt) },
    {
      id: "code",
      header: "Código",
      sortValue: (c) => c.verificationCode,
      // Só em telas largas: a tabela já é cheia (situação, evento, corda, assinado). O código segue na busca e em "Verificação"; nos cartões do celular aparece sempre.
      className: "hidden 2xl:table-cell",
      cell: (c) => <code className="text-xs text-muted-foreground">{c.verificationCode}</code>,
    },
  ];

  /**
   * Mesmas ações e permissões nos dois modos. Tabela: ícones nas principais e o resto no menu "⋯" (numa linha só).
   * Cartão do celular: as principais viram botões com texto (quebram de linha) e o resto fica no menu "Mais ações".
   */
  const certificateActions = (c: Certificate): { primary: MaybeRowAction[]; secondary: MaybeRowAction[] } => {
    const busy = downloadingId === c.id;
    return {
      primary: [
        canEdit &&
          (isReleased(c)
            ? { key: "unrelease", label: "Retirar liberação", icon: Undo2, primary: true, disabled: unrelease.isPending, onSelect: () => unrelease.mutate(c.id) }
            : { key: "release", label: "Liberar", icon: Send, primary: true, disabled: release.isPending, onSelect: () => release.mutate(c.id) }),
        { key: "pdf", label: pdfLabel(c), ariaLabel: "Baixar PDF", icon: Download, primary: true, disabled: busy, onSelect: () => void downloadPdf(c) },
        // Rascunho: diálogo completo (título, data, evento, corda destino, modelo); liberado: só título, data e link.
        canEdit && { key: "edit", label: "Editar", icon: Pencil, primary: true, onSelect: () => (isReleased(c) ? setEditing(c) : setEditingDraft(c)) },
      ],
      secondary: [
        canEdit && !isReleased(c) && { key: "regenerate", label: "Regenerar", icon: RefreshCw, onSelect: () => regenerateOne(c) },
        { key: "verify", label: "Verificação", icon: QrCode, onSelect: () => setViewing(c) },
        canEdit && { key: "upload", label: "Enviar assinado", icon: Upload, disabled: uploadSigned.isPending, onSelect: () => pickSigned(c) },
        !!c.hasSigned && { key: "signed", label: "Baixar assinado", icon: FileDown, disabled: busy, onSelect: () => void downloadSigned(c) },
        canEdit && !!c.hasSigned && { key: "rmsigned", label: "Remover assinado", icon: FileX2, destructive: true, onSelect: () => setRemovingSigned(c) },
        canDelete && { key: "delete", label: "Apagar", icon: Trash2, destructive: true, onSelect: () => setDeleting(c) },
      ],
    };
  };

  const rowActions = (c: Certificate) => {
    const { primary, secondary } = certificateActions(c);
    if (isMobile) {
      return (
        <>
          <ActionButtons actions={primary} />
          <RowActions actions={secondary} subject={c.student.name} />
        </>
      );
    }
    return <RowActions actions={[...primary, ...secondary]} subject={c.student.name} />;
  };

  const clearFilters = () => {
    const empty = emptyCertificateFilters();
    for (const key of Object.keys(empty) as (keyof CertificateFilters)[]) lp.setFilter(key, empty[key]);
  };

  return (
    <>
      <PageHeader
        title="Certificados"
        description="Prepare os certificados de um evento como rascunho, suba o assinado e libere para os alunos — cada um ganha um código de verificação."
        actions={
          <>
            {canCreate && onPrepare && (
              <Button variant="outline" onClick={onPrepare}>
                <ClipboardList /> Preparar em lote
              </Button>
            )}
            {canCreate && <Button onClick={() => setIssuing(true)}>Emitir certificado</Button>}
          </>
        }
      />

      {filterEventId !== null && (
        <BatchBar eventId={filterEventId} eventTitle={filterEvent?.title ?? null} status={filters.status} canEdit={canEdit} />
      )}

      {(pageRows.length > 0 || selection.summary.total > 0) && (
        <SelectionBar
          summary={selection.summary}
          pageRows={pageRows.length}
          pageSelected={pageRows.filter((c) => selection.has(c.id)).length}
          onTogglePage={(checked) => selection.setMany(pageRows, checked)}
          onClear={selection.clear}
          canEdit={canEdit}
          canDelete={canDelete}
          zipping={zippingSelection}
          onEdit={() => openBatch("edit")}
          onRegenerate={() => openBatch("regenerate")}
          onDelete={() => openBatch("delete")}
          onZip={() => void downloadSelectionZip()}
        />
      )}

      <input
        ref={fileInput}
        type="file"
        accept={SIGNED_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-label="Arquivo do certificado assinado"
        data-testid="signed-input"
        onChange={(event) => onSignedPicked(event.target.files)}
      />

      <DataTable
        columns={columns}
        data={list.items}
        server={{ ...lp.server, total: list.total, isFetching: list.isFetching }}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        getRowId={(c) => c.id}
        searchPlaceholder="Buscar aluno, título ou código…"
        emptyMessage={hasFilter ? "Nenhum certificado para os filtros." : "Nenhum certificado emitido ainda."}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <StudentPicker
              mode="filter"
              value={filters.studentId ? Number(filters.studentId) : null}
              onChange={(student) => lp.setFilter("studentId", student ? String(student.id) : "")}
            />
            <NativeSelect
              aria-label="Situação"
              className="w-40"
              value={filters.status}
              onChange={(e) => lp.setFilter("status", e.target.value as CertificateFilters["status"])}
            >
              <option value="">Todas as situações</option>
              <option value="DRAFT">Rascunho</option>
              <option value="RELEASED">Liberado</option>
            </NativeSelect>
            <NativeSelect
              aria-label="Evento"
              className="w-52"
              value={filters.eventId}
              onChange={(e) => lp.setFilter("eventId", e.target.value)}
            >
              <option value="">Todos os eventos</option>
              {events.map((e) => (
                <option key={e.id} value={String(e.id)}>
                  {e.title} — {formatEventDate(e.date)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Assinado"
              className="w-40"
              value={filters.signed}
              onChange={(e) => lp.setFilter("signed", e.target.value as CertificateFilters["signed"])}
            >
              <option value="">Assinado: todos</option>
              <option value="true">Com assinado</option>
              <option value="false">Sem assinado</option>
            </NativeSelect>
            <Input
              type="date"
              aria-label="Emitido de"
              className="w-40"
              value={filters.from}
              onChange={(e) => lp.setFilter("from", e.target.value)}
            />
            <Input
              type="date"
              aria-label="Emitido até"
              className="w-40"
              value={filters.to}
              onChange={(e) => lp.setFilter("to", e.target.value)}
            />
            {hasFilter && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Limpar
              </Button>
            )}
          </div>
        }
        rowActions={rowActions}
        cardsBelow={CARDS_BELOW}
        rowClassName={(c) => (selection.has(c.id) ? (isMobile ? "rounded-xl ring-2 ring-primary/50" : "bg-primary/5") : undefined)}
      />

      <FormDialog<IssueValues>
        open={issuing}
        onOpenChange={setIssuing}
        title="Emitir certificado"
        schema={issueSchema}
        defaultValues={emptyIssue()}
        submitLabel="Emitir"
        onSubmit={(v) => create.mutateAsync(toIssuePayload(v))}
      >
        {(form) => (
          <>
            <FormField
              control={form.control}
              name="studentId"
              render={({ field }) => (
                <FormItem>
                  <StudentPicker
                    value={field.value ? Number(field.value) : null}
                    onChange={(student) => field.onChange(student ? String(student.id) : "")}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Título</FormLabel>
                  <FormControl>
                    <Input placeholder="ex.: Participação no Workshop de Capoeira Angola" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="issuedAt"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Data de emissão (opcional)</FormLabel>
                  <FormControl>
                    <Input type="date" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="templateId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Modelo do certificado</FormLabel>
                  <FormControl>
                    <TemplateSelect value={field.value ?? ""} onChange={field.onChange} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="fileUrl"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Link do arquivo (opcional)</FormLabel>
                  <FormControl>
                    <Input placeholder="https://…" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </>
        )}
      </FormDialog>

      <FormDialog<EditValues>
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title="Editar certificado"
        description={editing ? `Aluno: ${editing.student.name} (não pode ser alterado).` : "Edite os dados."}
        schema={editSchema}
        defaultValues={editing ? certificateToEdit(editing) : { title: "", issuedAt: "", fileUrl: "" }}
        onSubmit={(v) => update.mutateAsync({ id: editing!.id, data: toEditPayload(v) })}
      >
        {(form) => (
          <>
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Título</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="issuedAt"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Data de emissão</FormLabel>
                  <FormControl>
                    <Input type="date" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="fileUrl"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Link do arquivo</FormLabel>
                  <FormControl>
                    <Input placeholder="https://…" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </>
        )}
      </FormDialog>

      <EditDraftDialog certificate={editingDraft} onOpenChange={(open) => !open && setEditingDraft(null)} />

      <BulkEditDialog
        open={batch?.kind === "edit"}
        onOpenChange={(open) => !open && setBatch(null)}
        draftIds={batch?.ids ?? []}
        releasedCount={batch?.releasedCount ?? 0}
        onDone={finishBatch}
      />

      <RegenerateDialog
        open={batch?.kind === "regenerate"}
        onOpenChange={(open) => !open && setBatch(null)}
        draftIds={batch?.ids ?? []}
        releasedCount={batch?.releasedCount ?? 0}
        onDone={finishBatch}
      />

      <ConfirmDialog
        open={batch?.kind === "delete"}
        onOpenChange={(open) => !open && setBatch(null)}
        title={deleteTitle(batch?.ids.length ?? 0)}
        description={deleteDescription(batch?.ids.length ?? 0, batch?.releasedCount ?? 0)}
        confirmLabel={`Excluir ${plural(batch?.ids.length ?? 0, "rascunho")}`}
        onConfirm={async () => finishBatch(await bulkDelete.mutateAsync({ ids: batch?.ids ?? [] }))}
      />

      <ResultDialog result={batchResult} onClose={() => setBatchResult(null)} />

      <Dialog open={viewing !== null} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verificação do certificado</DialogTitle>
            <DialogDescription>
              {viewing ? `${viewing.title} — ${viewing.student.name}` : ""}
            </DialogDescription>
          </DialogHeader>
          {viewing && (
            <div className="grid gap-3 text-sm">
              <VerificationQr code={viewing.verificationCode} />
              <div>
                <p className="text-xs font-medium text-muted-foreground">Código</p>
                <code data-testid="cert-code">{viewing.verificationCode}</code>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Link público (aberto pelo QR Code)</p>
                <p className="break-all" data-testid="cert-link">
                  {certificateLink(viewing.verificationCode)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => void copyLink(viewing.verificationCode)}>
                  <Copy /> Copiar link
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={downloadingId === viewing.id}
                  onClick={() => void downloadPdf(viewing)}
                >
                  <Download /> {pdfLabel(viewing)}
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <a href={certificateLink(viewing.verificationCode)} target="_blank" rel="noreferrer">
                    <ExternalLink /> Abrir verificação
                  </a>
                </Button>
                {viewing.fileUrl && (
                  <Button variant="outline" size="sm" asChild>
                    <a href={viewing.fileUrl} target="_blank" rel="noreferrer">
                      <ExternalLink /> Arquivo
                    </a>
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Apagar certificado?"
        description={
          deleting
            ? `"${deleting.title}" de ${deleting.student.name} será apagado e o código de verificação deixa de validar.`
            : undefined
        }
        confirmLabel="Apagar"
        onConfirm={() => remove.mutateAsync(deleting!.id)}
      />

      <ConfirmDialog
        open={removingSigned !== null}
        onOpenChange={(open) => !open && setRemovingSigned(null)}
        title="Remover o arquivo assinado?"
        description={
          removingSigned
            ? `O arquivo assinado de ${removingSigned.student.name} será apagado. O certificado em si continua; o app volta a mostrar o PDF gerado.`
            : undefined
        }
        confirmLabel="Remover"
        onConfirm={() => removeSigned.mutateAsync(removingSigned!.id)}
      />
    </>
  );
}
