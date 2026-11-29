import { useState } from "react";
import { EyeOff, Flag, ShieldCheck, VolumeX } from "lucide-react";
import { ConfirmDialog } from "@/components/painel/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useSessionUser } from "@/lib/session";
import { plural } from "@/lib/plural";
import { flattenReports, useReports, useResolveReport } from "./api";
import {
  AuthorLine,
  EmptyState,
  EvidenceBlock,
  ListState,
  LoadMore,
  MessageBody,
  MuteDialog,
} from "./shared";
import {
  MESSAGE_STATUS_LABEL,
  REASON_LABEL,
  REPORT_FILTERS,
  REPORT_STATUS_LABEL,
  canModerateAuthor,
  formatDateTime,
  type ChatReport,
  type ReportStatus,
} from "./types";

function ReportCard({
  report,
  canModerate,
  onHide,
  onDismiss,
  onMute,
  busy,
}: {
  report: ChatReport;
  canModerate: boolean;
  onHide: (report: ChatReport) => void;
  onDismiss: (report: ChatReport) => void;
  onMute: (report: ChatReport) => void;
  busy: boolean;
}) {
  const open = report.status === "OPEN";
  const alreadyHidden = report.messageStatus === "HIDDEN";
  const gone = report.messageStatus === null; // purgada pela retenção: não há o que ocultar
  const canMute = Number(report.author.userId) > 0;
  const who = report.author.name;
  return (
    <article
      data-testid="report-item"
      data-message-id={String(report.messageId)}
      aria-label={`Denúncia de mensagem de ${who}`}
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3 text-card-foreground shadow-sm sm:p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <AuthorLine author={report.author} when={formatDateTime(report.reportedAt)} />
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={open ? "destructive" : "secondary"}>
            {REPORT_STATUS_LABEL[report.status]}
          </Badge>
          {report.messageStatus === null && <Badge variant="outline">Mensagem já removida</Badge>}
          {report.messageStatus !== null && report.messageStatus !== "PUBLISHED" && (
            <Badge variant="outline">{MESSAGE_STATUS_LABEL[report.messageStatus]}</Badge>
          )}
        </div>
      </header>

      {report.deletedByAuthor ? (
        // O autor apagou a mensagem: a moderação vê a evidência guardada (ou que não há conteúdo guardado).
        <EvidenceBlock evidence={report.evidence} />
      ) : (
        <div className="rounded-md border bg-muted/40 p-3">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Conteúdo denunciado</p>
          <MessageBody
            type={report.snapshot.type}
            body={report.snapshot.body}
            stickerRef={report.snapshot.stickerRef}
            status="PUBLISHED"
          />
        </div>
      )}

      <section
        aria-label="Motivo da denúncia"
        className="space-y-1.5 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"
      >
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-destructive">
          <Flag className="size-4 shrink-0" aria-hidden />
          <span>{REASON_LABEL[report.reason] ?? report.reason}</span>
          {open && (
            <span className="text-xs font-normal">
              · {plural(report.count, "denúncia aberta", "denúncias abertas")}
            </span>
          )}
        </p>
        {report.note && <p className="break-words text-muted-foreground">“{report.note}”</p>}
        {open && alreadyHidden && (
          <p className="text-xs text-muted-foreground">
            A mensagem já foi ocultada automaticamente (3 denúncias). Confirme a ocultação ou
            dispense as denúncias.
          </p>
        )}
      </section>

      {open &&
        (canModerate ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Ações de moderação">
            {!gone && (
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                aria-label={`${alreadyHidden ? "Confirmar a ocultação da" : "Ocultar a"} mensagem de ${who}`}
                className="min-w-0 grow whitespace-normal sm:grow-0"
                onClick={() => onHide(report)}
              >
                <EyeOff aria-hidden /> {alreadyHidden ? "Confirmar ocultação" : "Ocultar mensagem"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              aria-label={`Dispensar as denúncias da mensagem de ${who}`}
              className="min-w-0 grow whitespace-normal sm:grow-0"
              onClick={() => onDismiss(report)}
            >
              <ShieldCheck aria-hidden /> Dispensar
            </Button>
            {canMute && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                aria-label={`Silenciar ${who} no chat`}
                className="min-w-0 grow whitespace-normal sm:grow-0"
                onClick={() => onMute(report)}
              >
                <VolumeX aria-hidden /> Silenciar autor
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Só o Mestre oculta mensagens ou silencia pessoas da equipe. Você pode dispensar as
              denúncias.
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              aria-label={`Dispensar as denúncias da mensagem de ${who}`}
              onClick={() => onDismiss(report)}
            >
              <ShieldCheck aria-hidden /> Dispensar
            </Button>
          </div>
        ))}
    </article>
  );
}

/** Aba "Denúncias": fila por status (cursor) com "Ocultar mensagem", "Dispensar" e "Silenciar autor". */
export function ReportsQueue() {
  const user = useSessionUser();
  const [status, setStatus] = useState<ReportStatus>("OPEN");
  const query = useReports(status);
  const resolve = useResolveReport();
  const [confirmHide, setConfirmHide] = useState<ChatReport | null>(null);
  const [muting, setMuting] = useState<ChatReport | null>(null);
  const items = flattenReports(query.data);
  const filter = REPORT_FILTERS.find((f) => f.value === status);

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Filtrar denúncias" className="flex flex-wrap gap-2">
        {REPORT_FILTERS.map((f) => (
          <Button
            key={f.value}
            type="button"
            size="sm"
            variant={status === f.value ? "default" : "outline"}
            aria-pressed={status === f.value}
            onClick={() => setStatus(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      <ListState
        isPending={query.isPending}
        error={query.error}
        hasData={query.data !== undefined}
        onRetry={() => void query.refetch()}
        loadingLabel="Carregando denúncias"
        errorFallback="Não foi possível carregar as denúncias."
      >
        {items.length === 0 ? (
          <EmptyState>{filter?.empty}</EmptyState>
        ) : (
          items.map((report) => (
            <ReportCard
              key={String(report.id)}
              report={report}
              canModerate={canModerateAuthor(user?.role, user?.id, report.author)}
              busy={resolve.isPending}
              onHide={setConfirmHide}
              onDismiss={(r) => resolve.mutate({ messageId: r.messageId, action: "DISMISS" })}
              onMute={setMuting}
            />
          ))
        )}
        <LoadMore
          hasNextPage={query.hasNextPage}
          fetching={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        />
        {query.isError && query.data !== undefined && (
          <p role="alert" className="text-center text-sm text-destructive">
            Não foi possível atualizar a lista.
          </p>
        )}
      </ListState>

      <ConfirmDialog
        open={confirmHide !== null}
        onOpenChange={(open) => !open && setConfirmHide(null)}
        title="Ocultar a mensagem?"
        description="A mensagem some do chat para todo o grupo e as denúncias são encerradas. O texto fica guardado para a equipe e pode ser restaurado em “Mensagens recentes”."
        confirmLabel="Ocultar mensagem"
        onConfirm={async () => {
          const target = confirmHide;
          if (target) await resolve.mutateAsync({ messageId: target.messageId, action: "HIDE" });
        }}
      />
      <MuteDialog
        author={muting?.author ?? null}
        open={muting !== null}
        onOpenChange={(open) => !open && setMuting(null)}
      />
    </div>
  );
}
