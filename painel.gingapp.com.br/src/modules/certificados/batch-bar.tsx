import { useState } from "react";
import { toast } from "sonner";
import { Archive, FileCheck2, Send } from "lucide-react";
import { ConfirmDialog } from "@/components/painel/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useCertificateCount, useReleaseMany } from "./api";
import {
  BULK_LIMIT,
  downloadCertificatesZip,
  zipErrorMessage,
  zipSummary,
  type CertificateStatus,
  type ZipVersion,
} from "./certificate-utils";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Barra de lote da lista, só com filtro de EVENTO ativo: liberar todos os rascunhos do evento, baixar todos em ZIP
 * (gerados) e baixar o ZIP dos assinados. Os totais vêm de consultas de contagem (X-Total-Count) ignorando os outros
 * filtros (aluno, datas, assinado). Passou de 300: aviso e botões do ZIP desabilitados (teto do contrato §6).
 */
export function BatchBar({
  eventId,
  eventTitle,
  status,
  canEdit,
}: {
  eventId: number;
  eventTitle: string | null;
  /** Filtro de situação da lista (limita os ZIPs); "" = todas. */
  status: "" | CertificateStatus;
  canEdit: boolean;
}) {
  const statusParam = status || undefined;
  const total = useCertificateCount({ eventId, status: statusParam }, true);
  const drafts = useCertificateCount({ eventId, status: "DRAFT" }, true);
  const signed = useCertificateCount({ eventId, status: statusParam, signed: "true" }, true);
  const releaseMany = useReleaseMany();

  const [confirmRelease, setConfirmRelease] = useState(false);
  const [zipping, setZipping] = useState<ZipVersion | null>(null);
  const [lastZip, setLastZip] = useState<string | null>(null);

  const totalCount = total.data ?? 0;
  const draftCount = drafts.data ?? 0;
  const signedCount = signed.data ?? 0;
  const label = eventTitle ? `“${eventTitle}”` : "este evento";
  const overTotal = totalCount > BULK_LIMIT;
  const overSigned = signedCount > BULK_LIMIT;

  async function zip(versao: ZipVersion) {
    setZipping(versao);
    setLastZip(null);
    try {
      const result = await downloadCertificatesZip({ eventId, status: statusParam, versao });
      const summary = zipSummary(result);
      setLastZip(summary);
      toast.success(summary);
    } catch (error) {
      toast.error(zipErrorMessage(error));
    } finally {
      setZipping(null);
    }
  }

  return (
    <section
      aria-label="Ações em lote do evento"
      data-testid="batch-bar"
      className="mb-4 space-y-3 rounded-lg border bg-card p-3 md:p-4"
    >
      <div>
        <h2 className="text-sm font-semibold">Ações em lote — {eventTitle ?? "evento"}</h2>
        <p className="text-xs text-muted-foreground" data-testid="batch-summary">
          {total.isLoading ? "Contando certificados…" : `${plural(totalCount, "certificado", "certificados")}`}
          {" · "}
          {plural(draftCount, "rascunho", "rascunhos")}
          {" · "}
          {plural(signedCount, "assinado", "assinados")}
        </p>
      </div>

      {(overTotal || overSigned) && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {overTotal
            ? `Este filtro tem ${totalCount} certificados e o ZIP aceita no máximo ${BULK_LIMIT} por vez. `
            : `Há ${signedCount} certificados assinados e o ZIP aceita no máximo ${BULK_LIMIT} por vez. `}
          Filtre por situação para baixar em partes.
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {canEdit && (
          <Button
            variant="outline"
            disabled={draftCount === 0 || releaseMany.isPending}
            title={draftCount === 0 ? "Não há rascunhos neste evento" : undefined}
            onClick={() => setConfirmRelease(true)}
          >
            <Send /> Liberar todos do evento
          </Button>
        )}
        <Button
          variant="outline"
          disabled={totalCount === 0 || overTotal || zipping !== null}
          title={overTotal ? `Passa de ${BULK_LIMIT} certificados` : undefined}
          onClick={() => void zip("gerado")}
        >
          <Archive /> {zipping === "gerado" ? "Gerando ZIP…" : "Baixar todos (ZIP)"}
        </Button>
        <Button
          variant="outline"
          disabled={signedCount === 0 || overSigned || zipping !== null}
          title={signedCount === 0 ? "Nenhum certificado assinado enviado neste evento" : undefined}
          onClick={() => void zip("assinado")}
        >
          <FileCheck2 /> {zipping === "assinado" ? "Gerando ZIP…" : "ZIP dos assinados"}
        </Button>
      </div>

      {lastZip && (
        <p role="status" data-testid="zip-result" className="text-xs text-muted-foreground">
          {lastZip}
        </p>
      )}

      <ConfirmDialog
        open={confirmRelease}
        onOpenChange={setConfirmRelease}
        variant="default"
        title={`Liberar ${plural(draftCount, "certificado", "certificados")}?`}
        description={`Os ${plural(draftCount, "rascunho", "rascunhos")} de ${label} passam a aparecer no app dos alunos, que poderão ver e baixar. Eles também entram no ranking e no passaporte. Você pode retirar a liberação de cada um depois.`}
        confirmLabel={`Liberar ${draftCount}`}
        onConfirm={() => releaseMany.mutateAsync({ eventId })}
      />
    </section>
  );
}
