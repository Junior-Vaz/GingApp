import { useState, type ReactNode } from "react";
import { Loader2, Sticker as StickerIcon } from "lucide-react";
import { EntityAvatar } from "@/components/painel/entity-avatar";
import { Button } from "@/components/ui/button";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { imageSrc } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import { chatErrorMessage, useMuteUser, useStickers } from "./api";
import {
  MUTE_DURATIONS,
  MUTE_REASON_MAX,
  parseStickerRef,
  type ChatAuthor,
  type ChatEvidence,
  type MessageSticker,
  type MessageStatus,
  type MessageType,
} from "./types";

/** Cabeçalho do autor: avatar, nome (só o que o contrato devolve), selo de papel e horário. */
export function AuthorLine({
  author,
  when,
  className,
}: {
  author: ChatAuthor;
  when?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <EntityAvatar name={author.name} photo={author.photo} className="size-10" />
      <div className="min-w-0">
        <p className="break-words font-semibold leading-tight">{author.name}</p>
        <p className="text-xs text-muted-foreground">
          {author.roleLabel ? `${author.roleLabel}${when ? " · " : ""}` : ""}
          {when}
        </p>
      </div>
    </div>
  );
}

function StickerChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border bg-muted px-2 py-1 text-sm">
      <StickerIcon className="size-4 text-primary" aria-hidden /> {label}
    </span>
  );
}

/** Figurinha do grupo (imagem enviada pelo Mestre) com rótulo; texto de reserva se a imagem não carregar. */
function CustomSticker({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  const src = imageSrc(url);
  if (!src || failed) return <StickerChip label={`Figurinha do grupo: ${label}`} />;
  return (
    <img
      src={src}
      alt={`Figurinha: ${label}`}
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-20 rounded-md border bg-muted object-contain"
    />
  );
}

/** Figurinha denunciada (só a referência `builtin:<chave>`/`custom:<id>`): busca a imagem na lista de ativas do grupo. */
function SnapshotSticker({ stickerRef }: { stickerRef: string | null }) {
  const parsed = parseStickerRef(stickerRef);
  const stickers = useStickers();
  if (!parsed) return <StickerChip label="Figurinha" />;
  if (parsed.kind === "builtin") return <StickerChip label={`Figurinha: ${parsed.value}`} />;
  const found = stickers.data?.find((s) => String(s.id) === parsed.value);
  return found ? (
    <CustomSticker url={found.url} label={found.label} />
  ) : (
    <StickerChip label={`Figurinha do grupo nº ${parsed.value}`} />
  );
}

/**
 * Conteúdo de uma mensagem: texto puro (o React escapa; nada vira link) ou figurinha. Mensagem oculta/apagada não tem
 * corpo (o servidor o remove): mostra o aviso do estado.
 */
export function MessageBody({
  type,
  body,
  sticker,
  stickerRef,
  status = "PUBLISHED",
}: {
  type: MessageType;
  body: string | null;
  sticker?: MessageSticker | null;
  stickerRef?: string | null;
  status?: MessageStatus;
}) {
  if (type === "STICKER") {
    if (sticker?.kind === "custom" && sticker.url)
      return <CustomSticker url={sticker.url} label={sticker.label ?? "do grupo"} />;
    if (sticker?.kind === "builtin")
      return <StickerChip label={`Figurinha: ${sticker.key ?? sticker.ref}`} />;
    // Figurinha do grupo já excluída: o servidor manda `url` e `label` nulos (só a referência `custom:<id>`).
    if (sticker?.kind === "custom") return <StickerChip label="Figurinha do grupo removida" />;
    if (stickerRef !== undefined) return <SnapshotSticker stickerRef={stickerRef} />;
  }
  if (body) return <p className="whitespace-pre-wrap break-words text-sm">{body}</p>;
  if (status === "DELETED")
    return <p className="text-sm italic text-muted-foreground">Mensagem apagada pelo autor.</p>;
  if (status === "HIDDEN")
    return <p className="text-sm italic text-muted-foreground">Mensagem oculta pela moderação.</p>;
  return <p className="text-sm italic text-muted-foreground">Mensagem sem texto.</p>;
}

/**
 * Evidência de mensagem apagada pelo autor: só a moderação vê. Caixa cinza tracejada com o texto (ou a figurinha) e o aviso
 * de retenção; sem conteúdo guardado, diz isso. Não é usada em nenhum outro lugar.
 */
export function EvidenceBlock({ evidence }: { evidence: ChatEvidence | null }) {
  return (
    <div
      data-testid="evidence"
      className="space-y-1.5 rounded-md border border-dashed border-muted-foreground/50 bg-muted/60 p-3"
    >
      <p className="text-xs font-semibold text-muted-foreground">Conteúdo apagado pelo autor</p>
      {evidence ? (
        <MessageBody
          type={evidence.type}
          body={evidence.body}
          {...(evidence.type === "STICKER" ? { stickerRef: evidence.stickerRef } : {})}
        />
      ) : (
        <p className="text-sm italic text-muted-foreground">Sem conteúdo guardado</p>
      )}
      <p className="text-xs text-muted-foreground">Visível só para a moderação; some em 90 dias.</p>
    </div>
  );
}

/** Diálogo "Silenciar no chat": duração (1 h / 24 h / 7 dias / sem prazo) e motivo opcional. */
export function MuteDialog({
  author,
  open,
  onOpenChange,
}: {
  author: ChatAuthor | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mute = useMuteUser();
  const [duration, setDuration] = useState("24h");
  const [reason, setReason] = useState("");

  function close(next: boolean) {
    if (mute.isPending) return;
    if (!next) {
      setDuration("24h");
      setReason("");
    }
    onOpenChange(next);
  }

  async function submit() {
    if (!author) return;
    const minutes = MUTE_DURATIONS.find((d) => d.value === duration)?.minutes ?? null;
    const trimmed = reason.trim();
    try {
      await mute.mutateAsync({
        userId: author.userId,
        minutes,
        ...(trimmed ? { reason: trimmed } : {}),
      });
      close(false);
    } catch {
      // O toast de erro já foi mostrado; o diálogo continua aberto para nova tentativa.
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Silenciar {author?.name ?? "participante"} no chat?</DialogTitle>
          <DialogDescription>
            A pessoa continua lendo o chat, mas não consegue escrever, reagir nem usar figurinhas
            durante o silêncio.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">Por quanto tempo?</legend>
          <RadioGroup value={duration} onValueChange={setDuration} aria-label="Duração do silêncio">
            {MUTE_DURATIONS.map((d) => (
              <label
                key={d.value}
                htmlFor={`mute-${d.value}`}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-md border p-3 text-sm",
                  duration === d.value && "border-primary bg-primary/5",
                )}
              >
                <RadioGroupItem id={`mute-${d.value}`} value={d.value} />
                {d.label}
              </label>
            ))}
          </RadioGroup>
        </fieldset>
        <div className="space-y-1.5">
          <Label htmlFor="mute-reason" className="text-sm font-semibold">
            Motivo (opcional)
          </Label>
          <Input
            id="mute-reason"
            value={reason}
            maxLength={MUTE_REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            autoComplete="off"
            placeholder="Ex.: ofensas repetidas"
          />
          <p className="text-xs text-muted-foreground">Visível só para a equipe que modera.</p>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            disabled={mute.isPending}
            onClick={() => close(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={mute.isPending}
            onClick={() => void submit()}
          >
            {mute.isPending ? (
              <>
                <Loader2 className="animate-spin" aria-hidden /> Silenciando…
              </>
            ) : (
              "Silenciar"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Carregando / erro / vazio de uma lista (mesmo padrão da fila do feed). */
export function ListState({
  isPending,
  error,
  hasData,
  onRetry,
  loadingLabel,
  errorFallback,
  children,
}: {
  isPending: boolean;
  error: unknown;
  hasData: boolean;
  onRetry: () => void;
  loadingLabel: string;
  errorFallback: string;
  children: ReactNode;
}) {
  if (isPending) {
    return (
      <div className="space-y-3" role="status" aria-busy="true" aria-label={loadingLabel}>
        {[0, 1].map((n) => (
          <Skeleton key={n} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  if (error && !hasData) {
    return (
      <div className="grid gap-3 rounded-lg border border-destructive/30 p-4 text-center">
        <p role="alert" className="text-sm text-destructive">
          {chatErrorMessage(error, errorFallback)}
        </p>
        <Button type="button" variant="outline" className="justify-self-center" onClick={onRetry}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  return <>{children}</>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function LoadMore({
  hasNextPage,
  fetching,
  onClick,
}: {
  hasNextPage: boolean;
  fetching: boolean;
  onClick: () => void;
}) {
  if (!hasNextPage) return null;
  return (
    <div className="flex justify-center">
      <Button type="button" variant="outline" disabled={fetching} onClick={onClick}>
        {fetching ? (
          <>
            <Loader2 className="animate-spin" aria-hidden /> Carregando…
          </>
        ) : (
          "Carregar mais"
        )}
      </Button>
    </div>
  );
}
