import { useState } from "react";
import { Info, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { chatErrorMessage, useChatSettings, useSaveChatSettings } from "./api";
import { SLOW_MODE_MAX, SLOW_MODE_MIN, parseSlowMode, type ChatSettings } from "./types";

function SettingsForm({ saved }: { saved: ChatSettings }) {
  const save = useSaveChatSettings();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [slowText, setSlowText] = useState<string | null>(null);

  const value = enabled ?? saved.enabled;
  const text = slowText ?? String(saved.slowModeSeconds);
  const slow = parseSlowMode(text);
  const dirty = value !== saved.enabled || (slow !== null && slow !== saved.slowModeSeconds);
  const invalid = slow === null;

  async function onSave() {
    if (slow === null) return;
    try {
      await save.mutateAsync({ enabled: value, slowModeSeconds: slow });
      setEnabled(null);
      setSlowText(null);
    } catch {
      // O toast de erro já foi mostrado; as alterações continuam na tela para nova tentativa.
    }
  }

  return (
    <div className="space-y-5">
      {!value && (
        <p
          role="status"
          data-testid="chat-disabled-notice"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
        >
          O chat está desligado neste grupo: o botão do chat some do app e ninguém lê nem escreve.
          Nada é apagado por desligar.
        </p>
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label htmlFor="chat-enabled" className="text-sm font-semibold">
            Chat ligado
          </Label>
          <p className="text-sm text-muted-foreground">
            {value
              ? "Alunos, responsáveis e equipe veem o botão do chat no app e participam do canal geral do grupo."
              : "Desligado: o canal geral fica fora do ar para todo o grupo."}
          </p>
        </div>
        <Switch id="chat-enabled" checked={value} onCheckedChange={setEnabled} className="mt-1" />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="chat-slow" className="text-sm font-semibold">
          Intervalo entre mensagens (segundos, {SLOW_MODE_MIN} a {SLOW_MODE_MAX})
        </Label>
        <Input
          id="chat-slow"
          type="number"
          inputMode="numeric"
          min={SLOW_MODE_MIN}
          max={SLOW_MODE_MAX}
          step={1}
          value={text}
          onChange={(e) => setSlowText(e.target.value)}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? "chat-slow-error" : "chat-slow-help"}
          className="w-28"
        />
        {invalid ? (
          <p id="chat-slow-error" role="alert" className="text-sm text-destructive">
            Informe um número inteiro de {SLOW_MODE_MIN} a {SLOW_MODE_MAX}.
          </p>
        ) : (
          <p id="chat-slow-help" className="text-sm text-muted-foreground">
            Tempo mínimo entre duas mensagens da mesma pessoa. 0 = sem intervalo. A equipe que
            modera não tem esse limite.
          </p>
        )}
      </div>

      <div
        className="space-y-1.5 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground"
        data-testid="chat-rules-note"
      >
        <p className="flex items-center gap-1.5 font-medium text-foreground">
          <Info className="size-4 shrink-0 text-primary" aria-hidden /> Como o chat funciona
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong className="text-foreground">
              O chat vem LIGADO por padrão para todos os alunos, inclusive menores.
            </strong>{" "}
            Desligue aqui se preferir.
          </li>
          <li>As mensagens são apagadas automaticamente após 90 dias.</li>
          <li>
            Se o autor apagar uma mensagem, o texto fica guardado só para a moderação por 90 dias
            (para apurar denúncias).
          </li>
          <li>Alunos não conseguem enviar telefone, e-mail nem links. A equipe pode.</li>
          <li>Responsáveis só leem o canal: não escrevem nem reagem, mas podem denunciar.</li>
          <li>
            3 denúncias abertas diferentes ocultam a mensagem de aluno sozinhas até a equipe decidir
            (mensagens da equipe só entram na fila).
          </li>
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button
          type="button"
          disabled={!dirty || invalid || save.isPending}
          onClick={() => void onSave()}
        >
          {save.isPending ? (
            <>
              <Loader2 className="animate-spin" aria-hidden /> Salvando…
            </>
          ) : (
            "Salvar"
          )}
        </Button>
        {dirty && (
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => {
                setEnabled(null);
                setSlowText(null);
              }}
            >
              Descartar
            </Button>
            <span role="status" className="text-sm font-medium text-amber-700 dark:text-amber-400">
              Alterações não salvas
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/** Aba "Configurações" (só o Mestre): chat ligado/desligado e intervalo entre mensagens. */
export function ChatSettingsCard() {
  const query = useChatSettings();
  return (
    <section
      aria-labelledby="chat-settings-title"
      className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm sm:p-5"
    >
      <h2 id="chat-settings-title" className="mb-4 text-base font-bold">
        Configurações do chat
      </h2>
      {query.isPending ? (
        <div
          className="space-y-3"
          role="status"
          aria-busy="true"
          aria-label="Carregando configurações"
        >
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : query.isError ? (
        <div className="grid gap-3 text-center">
          <p role="alert" className="text-sm text-destructive">
            {chatErrorMessage(query.error, "Não foi possível carregar as configurações do chat.")}
          </p>
          <Button
            type="button"
            variant="outline"
            className="justify-self-center"
            onClick={() => void query.refetch()}
          >
            Tentar de novo
          </Button>
        </div>
      ) : (
        <SettingsForm saved={query.data} />
      )}
    </section>
  );
}
