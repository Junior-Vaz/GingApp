import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FeedSheet } from "@/components/gingapp/feed/feed-sheet";
import type { ChatMessage, ChatReportReason } from "@/lib/chat/api";
import { useReportMessage } from "@/lib/chat/queries";
import { REPORT_REASONS } from "@/lib/chat/rules";

const NOTE_MAX = 300;

/** Denúncia de uma mensagem: motivo obrigatório + observação opcional (300). A denúncia é anônima para o grupo. */
export function ChatReportSheet({ target, onClose }: { target: ChatMessage | null; onClose: () => void }) {
  const { report, pending } = useReportMessage();
  const [reason, setReason] = useState<ChatReportReason | null>(null);
  const [note, setNote] = useState("");
  const open = target !== null;

  // Cada denúncia começa limpa.
  useEffect(() => {
    if (!open) return;
    setReason(null);
    setNote("");
  }, [open, target?.id]);

  async function submit() {
    if (!target || !reason || pending) return;
    if (await report(target.id, reason, note.trim())) onClose();
  }

  return (
    <FeedSheet
      open={open}
      onOpenChange={(next) => !next && !pending && onClose()}
      title="Denunciar mensagem"
      description="Sua denúncia é anônima para o grupo. A equipe vai analisar."
      testId="chat-report-sheet"
    >
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        <fieldset className="grid gap-1" disabled={pending}>
          <legend className="mb-1 text-sm font-semibold">Qual é o problema?</legend>
          {REPORT_REASONS.map((item) => (
            <label
              key={item.value}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-secondary"
            >
              <input
                type="radio"
                name="chat-report-reason"
                value={item.value}
                checked={reason === item.value}
                onChange={() => setReason(item.value)}
                className="size-4 accent-[var(--primary)]"
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <label className="field-label" htmlFor="chat-report-note">
          Quer explicar melhor? (opcional)
        </label>
        <Textarea id="chat-report-note" value={note} maxLength={NOTE_MAX} rows={3} disabled={pending} onChange={(event) => setNote(event.target.value.slice(0, NOTE_MAX))} />
        <p className="mt-1 text-right text-xs text-muted-foreground" aria-live="polite">
          {note.length}/{NOTE_MAX}
        </p>
        <Button type="button" className="mt-3 h-11 w-full" disabled={!reason || pending} onClick={() => void submit()} data-testid="chat-report-submit">
          {pending ? "Enviando…" : "Enviar denúncia"}
        </Button>
      </div>
    </FeedSheet>
  );
}
