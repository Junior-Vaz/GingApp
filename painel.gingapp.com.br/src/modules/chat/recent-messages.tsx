import { useEffect, useState } from "react";
import { EyeOff, RotateCcw, Search, VolumeX } from "lucide-react";
import { ConfirmDialog } from "@/components/painel/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSessionUser } from "@/lib/session";
import { flattenMessages, useModerateMessage, useRecentMessages } from "./api";
import {
  AuthorLine,
  EmptyState,
  EvidenceBlock,
  ListState,
  LoadMore,
  MessageBody,
  MuteDialog,
} from "./shared";
import { MESSAGE_STATUS_LABEL, canModerateAuthor, formatDateTime, type ModMessage } from "./types";

const SEARCH_DELAY_MS = 350;
const SEARCH_MAX = 60;

/** Aba "Mensagens recentes": últimas 200 (inclui ocultas/apagadas), busca por texto, ocultar/restaurar e silenciar autor. */
export function RecentMessages() {
  const user = useSessionUser();
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const query = useRecentMessages(q);
  const moderate = useModerateMessage();
  const [confirmHide, setConfirmHide] = useState<ModMessage | null>(null);
  const [muting, setMuting] = useState<ModMessage | null>(null);
  const items = flattenMessages(query.data);

  // Busca enquanto digita (com pausa para não consultar a cada tecla).
  useEffect(() => {
    const next = draft.trim();
    if (next === q) return;
    const timer = setTimeout(() => setQ(next), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, q]);

  return (
    <div className="space-y-3">
      <form
        role="search"
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setQ(draft.trim());
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Label htmlFor="chat-search" className="sr-only">
            Buscar nas mensagens recentes
          </Label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="chat-search"
            type="search"
            value={draft}
            maxLength={SEARCH_MAX}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Buscar mensagens"
            autoComplete="off"
            className="pl-9"
          />
        </div>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Últimas 200 mensagens do chat, incluindo as ocultas e as apagadas pelo autor (o conteúdo
        destas fica guardado só para a moderação).
      </p>

      <ListState
        isPending={query.isPending}
        error={query.error}
        hasData={query.data !== undefined}
        onRetry={() => void query.refetch()}
        loadingLabel="Carregando mensagens"
        errorFallback="Não foi possível carregar as mensagens."
      >
        {items.length === 0 ? (
          <EmptyState>
            {q ? "Nenhuma mensagem encontrada para esta busca." : "Ainda não há mensagens no chat."}
          </EmptyState>
        ) : (
          <ul className="space-y-3" aria-label="Mensagens recentes">
            {items.map((message) => {
              const allowed =
                !message.mine && canModerateAuthor(user?.role, user?.id, message.author);
              // O servidor sabe a hierarquia exata (`canHide`/`canRestore`); sem o campo, vale a regra local.
              const canHide = message.status === "PUBLISHED" && (message.canHide ?? allowed);
              const canRestore = message.status === "HIDDEN" && (message.canRestore ?? true);
              return (
                <li
                  key={String(message.id)}
                  data-testid="message-item"
                  data-message-id={String(message.id)}
                  className="min-w-0 space-y-2.5 rounded-lg border bg-card p-3 text-card-foreground shadow-sm sm:p-4 md:grid md:grid-cols-[minmax(11rem,14rem)_1fr_auto] md:items-start md:gap-4 md:space-y-0"
                >
                  <AuthorLine author={message.author} when={formatDateTime(message.createdAt)} />
                  <div className="min-w-0 space-y-1.5">
                    {message.status !== "PUBLISHED" && (
                      <Badge variant={message.status === "HIDDEN" ? "secondary" : "outline"}>
                        {message.status === "HIDDEN" && message.hiddenBy === "REPORTS"
                          ? "Oculta pelas denúncias"
                          : message.status === "HIDDEN" && message.hiddenBy === "MODERATOR"
                            ? "Oculta por moderador"
                            : MESSAGE_STATUS_LABEL[message.status]}
                      </Badge>
                    )}
                    {message.deletedByAuthor ? (
                      <EvidenceBlock evidence={message.evidence} />
                    ) : (
                      <MessageBody
                        type={message.type}
                        body={message.body}
                        sticker={message.sticker}
                        status={message.status}
                      />
                    )}
                  </div>
                  <div
                    className="flex flex-wrap gap-2 md:justify-end"
                    role="group"
                    aria-label="Ações de moderação"
                  >
                    {canHide && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={moderate.isPending}
                        aria-label={`Ocultar mensagem de ${message.author.name}`}
                        onClick={() => setConfirmHide(message)}
                      >
                        <EyeOff aria-hidden /> Ocultar
                      </Button>
                    )}
                    {canRestore && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={moderate.isPending}
                        aria-label={`Restaurar mensagem de ${message.author.name}`}
                        onClick={() => moderate.mutate({ id: message.id, action: "restore" })}
                      >
                        <RotateCcw aria-hidden /> Restaurar
                      </Button>
                    )}
                    {allowed && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Silenciar ${message.author.name} no chat`}
                        onClick={() => setMuting(message)}
                      >
                        <VolumeX aria-hidden /> Silenciar autor
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <LoadMore
          hasNextPage={query.hasNextPage}
          fetching={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        />
      </ListState>

      <ConfirmDialog
        open={confirmHide !== null}
        onOpenChange={(open) => !open && setConfirmHide(null)}
        title="Ocultar a mensagem?"
        description="A mensagem some do chat para todo o grupo. O texto fica guardado para a equipe e você pode restaurá-la aqui."
        confirmLabel="Ocultar mensagem"
        onConfirm={async () => {
          const target = confirmHide;
          if (target) await moderate.mutateAsync({ id: target.id, action: "hide" });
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
