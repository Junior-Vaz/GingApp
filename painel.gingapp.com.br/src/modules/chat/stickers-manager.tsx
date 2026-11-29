import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/painel/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { imageSrc, UPLOAD_ACCEPT, validateImageFile } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import {
  useDeleteSticker,
  useReorderStickers,
  useStickersAdmin,
  useUpdateSticker,
  useUploadSticker,
} from "./api";
import { EmptyState, ListState } from "./shared";
import { STICKER_LABEL_MAX, STICKER_LIMIT, type ChatSticker } from "./types";

/** Prévia da figurinha (caminho `/api/uploads/...`); mostra o rótulo se a imagem não carregar. */
function StickerPreview({
  url,
  label,
  className,
}: {
  url: string;
  label: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = imageSrc(url);
  useEffect(() => setFailed(false), [src]);
  return (
    <span
      className={cn(
        "inline-flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-center text-xs text-muted-foreground",
        className,
      )}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={`Figurinha: ${label}`}
          loading="lazy"
          onError={() => setFailed(true)}
          className="size-full object-contain"
        />
      ) : (
        label || "Sem imagem"
      )}
    </span>
  );
}

function UploadForm({ activeCount }: { activeCount: number }) {
  const upload = useUploadSticker();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const full = activeCount >= STICKER_LIMIT;
  const cleanLabel = label.trim();
  const ready =
    file !== null && cleanLabel.length > 0 && cleanLabel.length <= STICKER_LABEL_MAX && !full;

  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== "function") {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function onPick(picked: File | undefined) {
    if (!picked) return;
    const problem = validateImageFile(picked);
    setFileError(problem);
    setFile(problem ? null : picked);
    if (problem && inputRef.current) inputRef.current.value = "";
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !file) return;
    try {
      await upload.mutateAsync({ file, label: cleanLabel });
      setFile(null);
      setLabel("");
      setFileError(null);
      if (inputRef.current) inputRef.current.value = "";
    } catch {
      // O toast de erro já foi mostrado (ex.: CHAT_STICKER_LIMIT); o arquivo escolhido continua para nova tentativa.
    }
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      aria-label="Enviar nova figurinha"
      className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground shadow-sm"
    >
      <h3 className="text-sm font-bold">Nova figurinha</h3>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <span
          data-testid="sticker-upload-preview"
          className="inline-flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed bg-muted text-xs text-muted-foreground"
        >
          {preview ? (
            <img
              src={preview}
              alt="Prévia da figurinha escolhida"
              className="size-full object-contain"
            />
          ) : (
            <ImagePlus className="size-6" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="sticker-file" className="text-sm font-semibold">
              Imagem
            </Label>
            <Input
              ref={inputRef}
              id="sticker-file"
              type="file"
              accept={UPLOAD_ACCEPT}
              disabled={full || upload.isPending}
              aria-invalid={fileError ? true : undefined}
              aria-describedby="sticker-file-help"
              onChange={(e) => onPick(e.target.files?.[0])}
              className="h-auto py-1.5"
            />
            {fileError ? (
              <p id="sticker-file-help" role="alert" className="text-sm text-destructive">
                {fileError}
              </p>
            ) : (
              <p id="sticker-file-help" className="text-xs text-muted-foreground">
                PNG, WebP ou JPEG, até 5 MB. O servidor reduz para 512×512 e remove dados da foto
                (EXIF); quadrada e com fundo transparente fica melhor.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sticker-label" className="text-sm font-semibold">
              Rótulo
            </Label>
            <Input
              id="sticker-label"
              value={label}
              maxLength={STICKER_LABEL_MAX}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ex.: Axé"
              autoComplete="off"
              disabled={full || upload.isPending}
            />
            <p className="text-xs text-muted-foreground">
              Aparece para quem usa leitor de tela. {label.length}/{STICKER_LABEL_MAX}
            </p>
          </div>
        </div>
      </div>
      {full && (
        <p role="status" className="text-sm text-amber-800 dark:text-amber-300">
          O grupo já tem {STICKER_LIMIT} figurinhas ativas. Exclua ou desative uma para enviar
          outra.
        </p>
      )}
      <Button type="submit" disabled={!ready || upload.isPending}>
        {upload.isPending ? (
          <>
            <Loader2 className="animate-spin" aria-hidden /> Enviando…
          </>
        ) : (
          <>
            <ImagePlus aria-hidden /> Enviar figurinha
          </>
        )}
      </Button>
    </form>
  );
}

function StickerCard({
  sticker,
  index,
  total,
  busy,
  onMove,
  onDelete,
}: {
  sticker: ChatSticker;
  index: number;
  total: number;
  busy: boolean;
  onMove: (index: number, direction: -1 | 1) => void;
  onDelete: (sticker: ChatSticker) => void;
}) {
  const update = useUpdateSticker();
  const [label, setLabel] = useState(sticker.label);
  useEffect(() => setLabel(sticker.label), [sticker.label]);
  const clean = label.trim();
  const labelDirty = clean !== sticker.label;
  const labelValid = clean.length > 0 && clean.length <= STICKER_LABEL_MAX;
  const name = sticker.label || `nº ${String(sticker.id)}`;

  return (
    <li
      data-testid="sticker-item"
      data-sticker-id={String(sticker.id)}
      className={cn(
        "flex min-w-0 items-start gap-3 rounded-lg border bg-card p-3 text-card-foreground shadow-sm",
        !sticker.active && "opacity-70",
      )}
    >
      <StickerPreview url={sticker.url} label={sticker.label} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="space-y-1">
          <Label htmlFor={`sticker-label-${String(sticker.id)}`} className="text-xs font-semibold">
            Rótulo
          </Label>
          <div className="flex gap-2">
            <Input
              id={`sticker-label-${String(sticker.id)}`}
              value={label}
              maxLength={STICKER_LABEL_MAX}
              onChange={(e) => setLabel(e.target.value)}
              autoComplete="off"
              aria-invalid={!labelValid ? true : undefined}
              className="min-w-0 flex-1"
            />
            {labelDirty && (
              <Button
                type="button"
                size="sm"
                disabled={!labelValid || update.isPending}
                aria-label={`Salvar o rótulo da figurinha ${name}`}
                onClick={() => update.mutate({ id: sticker.id, patch: { label: clean } })}
              >
                Salvar
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <Switch
              id={`sticker-active-${String(sticker.id)}`}
              checked={sticker.active}
              disabled={update.isPending}
              onCheckedChange={(active) => update.mutate({ id: sticker.id, patch: { active } })}
              aria-label={`Figurinha ${name} ativa`}
            />
            <Label htmlFor={`sticker-active-${String(sticker.id)}`} className="text-sm">
              {sticker.active ? "Ativa" : "Desativada"}
            </Label>
          </div>
          {!sticker.active && <Badge variant="secondary">Não aparece no chat</Badge>}
          <div
            className="ml-auto flex items-center gap-1"
            role="group"
            aria-label={`Ordem da figurinha ${name}`}
          >
            <Button
              type="button"
              size="icon"
              variant="outline"
              disabled={busy || index === 0}
              aria-label={`Subir a figurinha ${name}`}
              onClick={() => onMove(index, -1)}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              disabled={busy || index === total - 1}
              aria-label={`Descer a figurinha ${name}`}
              onClick={() => onMove(index, 1)}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="text-destructive"
              aria-label={`Excluir a figurinha ${name}`}
              onClick={() => onDelete(sticker)}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}

/** Aba "Figurinhas" (só o Mestre): upload com prévia, rótulo, ativar/desativar, ordem por botões e exclusão. */
export function StickersManager() {
  const query = useStickersAdmin();
  const reorder = useReorderStickers();
  const remove = useDeleteSticker();
  const [deleting, setDeleting] = useState<ChatSticker | null>(null);
  const stickers = query.data ?? [];
  const activeCount = stickers.filter((s) => s.active).length;

  function onMove(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= stickers.length) return;
    const next = [...stickers];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(target, 0, moved);
    reorder.mutate(next);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Figurinhas próprias do grupo, ao lado das que já vêm no app.
        </p>
        <Badge
          variant={activeCount >= STICKER_LIMIT ? "destructive" : "secondary"}
          data-testid="sticker-counter"
          aria-label={`${String(activeCount)} de ${String(STICKER_LIMIT)} figurinhas ativas`}
        >
          {activeCount}/{STICKER_LIMIT}
        </Badge>
      </div>

      <UploadForm activeCount={activeCount} />

      <ListState
        isPending={query.isPending}
        error={query.error}
        hasData={query.data !== undefined}
        onRetry={() => void query.refetch()}
        loadingLabel="Carregando figurinhas"
        errorFallback="Não foi possível carregar as figurinhas."
      >
        {stickers.length === 0 ? (
          <EmptyState>
            O grupo ainda não tem figurinhas próprias. Envie a primeira acima.
          </EmptyState>
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2" aria-label="Figurinhas do grupo">
            {stickers.map((sticker, index) => (
              <StickerCard
                key={String(sticker.id)}
                sticker={sticker}
                index={index}
                total={stickers.length}
                busy={reorder.isPending}
                onMove={onMove}
                onDelete={setDeleting}
              />
            ))}
          </ul>
        )}
      </ListState>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Excluir a figurinha ${deleting?.label ?? ""}?`}
        description="Ela deixa de aparecer para escolher no chat. Se alguma mensagem já a usou, ela só fica desativada e as mensagens antigas continuam mostrando a imagem; senão, é apagada de vez."
        confirmLabel="Excluir"
        onConfirm={async () => {
          if (deleting) await remove.mutateAsync(deleting.id);
        }}
      />
    </div>
  );
}
