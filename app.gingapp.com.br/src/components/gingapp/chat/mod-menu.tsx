import type { ReactNode } from "react";
import { EyeOff, Flag, Smile, Trash2, Undo2, VolumeX } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChatMessage, ChatSettings } from "@/lib/chat/api";
import { MUTE_OPTIONS, menuOptions, type MessageAction } from "@/lib/chat/rules";

/**
 * Menu da mensagem (⋯ ou pressão longa): Reagir, Denunciar, Apagar (própria) e, para moderador, Ocultar,
 * Silenciar (1 h, 24 h, 7 dias, até desfazer) e Restaurar. O servidor é quem decide a hierarquia; aqui só se esconde
 * o que o papel não pode.
 */
export function MessageMenu({
  message,
  settings,
  open,
  onOpenChange,
  onAction,
  trigger,
}: {
  message: ChatMessage;
  settings: ChatSettings;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAction: (action: MessageAction) => void;
  trigger: ReactNode;
}) {
  const options = menuOptions(message, settings);
  const staff = options.hide || options.mute || options.restore;
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="chat-menu z-[60] min-w-56" data-testid="message-menu" onCloseAutoFocus={(event) => event.preventDefault()}>
        {options.react && (
          <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => onAction({ kind: "react" })}>
            <Smile size={16} aria-hidden="true" /> Reagir
          </DropdownMenuItem>
        )}
        {options.report && (
          <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => onAction({ kind: "report" })}>
            <Flag size={16} aria-hidden="true" /> Denunciar
          </DropdownMenuItem>
        )}
        {options.remove && (
          <DropdownMenuItem className="min-h-11 gap-2 text-destructive focus:text-destructive" onSelect={() => onAction({ kind: "delete" })}>
            <Trash2 size={16} aria-hidden="true" /> Apagar
          </DropdownMenuItem>
        )}
        {staff && (options.react || options.report || options.remove) && <DropdownMenuSeparator />}
        {staff && <DropdownMenuLabel className="text-xs text-muted-foreground">Moderação</DropdownMenuLabel>}
        {options.hide && (
          <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => onAction({ kind: "hide" })}>
            <EyeOff size={16} aria-hidden="true" /> Ocultar mensagem
          </DropdownMenuItem>
        )}
        {options.restore && (
          <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => onAction({ kind: "restore" })}>
            <Undo2 size={16} aria-hidden="true" /> Restaurar mensagem
          </DropdownMenuItem>
        )}
        {options.mute &&
          MUTE_OPTIONS.map((option) => (
            <DropdownMenuItem key={option.label} className="min-h-11 gap-2" onSelect={() => onAction({ kind: "mute", minutes: option.minutes, label: option.label })}>
              <VolumeX size={16} aria-hidden="true" /> Silenciar autor: {option.label}
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
