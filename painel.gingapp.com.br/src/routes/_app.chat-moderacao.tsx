import { createFileRoute, redirect } from "@tanstack/react-router";
import { toast } from "sonner";
import { canAccessRoute, homeFor, ROUTE_FORBIDDEN_MESSAGE } from "@/lib/nav";
import { getUser } from "@/lib/session";
import { ChatModeracaoPage } from "@/modules/chat";

// Chat do grupo: moderação para MESTRE, PROFESSOR e INSTRUTOR (figurinhas e configurações do chat são só do MESTRE e o
// MONITOR não modera). O backend também responde 403; isto é só a barreira de UX.
export const Route = createFileRoute("/_app/chat-moderacao")({
  beforeLoad: () => {
    if (!canAccessRoute(getUser()?.role, "/chat-moderacao")) {
      toast.error(ROUTE_FORBIDDEN_MESSAGE);
      throw redirect({ to: homeFor(getUser()?.role) });
    }
  },
  head: () => ({ meta: [{ title: "Chat do grupo — Painel GingApp" }] }),
  component: ChatModeracaoPage,
});
