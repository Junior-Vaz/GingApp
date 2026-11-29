import { useState } from "react";
import { Clock, Volume2 } from "lucide-react";
import { ConfirmDialog } from "@/components/painel/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toDate } from "@/lib/format";
import { useMutes, useUnmuteUser } from "./api";
import { AuthorLine, EmptyState, ListState } from "./shared";
import { formatDateTime, type ChatMute } from "./types";

/** Silêncio vencido vale como inexistente (contrato §2): não aparece, mesmo que o servidor ainda o liste. */
const isActive = (mute: ChatMute, now = Date.now()): boolean =>
  mute.until === null || toDate(mute.until).getTime() > now;

/** Aba "Silenciados": quem está sem poder escrever, até quando, e "Remover silêncio". */
export function MutesList() {
  const query = useMutes();
  const unmute = useUnmuteUser();
  const [target, setTarget] = useState<ChatMute | null>(null);
  const mutes = (query.data ?? []).filter((m) => isActive(m));

  return (
    <div className="space-y-3">
      <ListState
        isPending={query.isPending}
        error={query.error}
        hasData={query.data !== undefined}
        onRetry={() => void query.refetch()}
        loadingLabel="Carregando silenciados"
        errorFallback="Não foi possível carregar a lista de silenciados."
      >
        {mutes.length === 0 ? (
          <EmptyState>Ninguém está silenciado no chat.</EmptyState>
        ) : (
          <ul className="space-y-3" aria-label="Alunos silenciados">
            {mutes.map((mute) => (
              <li
                key={String(mute.userId)}
                data-testid="mute-item"
                className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 text-card-foreground shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-4"
              >
                <div className="min-w-0 space-y-1.5">
                  <AuthorLine
                    author={{
                      userId: mute.userId,
                      name: mute.name,
                      photo: mute.photo,
                      roleLabel: null,
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <Badge
                      variant={mute.until === null ? "destructive" : "secondary"}
                      className="gap-1"
                    >
                      <Clock className="size-3" aria-hidden />
                      {mute.until === null ? "Sem prazo" : `Até ${formatDateTime(mute.until)}`}
                    </Badge>
                    {mute.mutedByName && (
                      <span className="text-xs text-muted-foreground">por {mute.mutedByName}</span>
                    )}
                    {mute.createdAt && (
                      <span className="text-xs text-muted-foreground">
                        · em {formatDateTime(mute.createdAt)}
                      </span>
                    )}
                  </div>
                  {mute.reason && (
                    <p className="break-words text-sm text-muted-foreground">
                      Motivo: {mute.reason}
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={unmute.isPending}
                  aria-label={`Remover o silêncio de ${mute.name}`}
                  className="shrink-0"
                  onClick={() => setTarget(mute)}
                >
                  <Volume2 aria-hidden /> Remover silêncio
                </Button>
              </li>
            ))}
          </ul>
        )}
      </ListState>

      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={`Remover o silêncio de ${target?.name ?? "participante"}?`}
        description="A pessoa volta a poder escrever, reagir e enviar figurinhas no chat agora mesmo."
        confirmLabel="Remover silêncio"
        variant="default"
        onConfirm={async () => {
          if (target) await unmute.mutateAsync(target.userId);
        }}
      />
    </div>
  );
}
