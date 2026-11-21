import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { canAccessRoute, homeFor, ROUTE_FORBIDDEN_MESSAGE } from "@/lib/nav";
import { getUser } from "@/lib/session";
import { CertificadosPage } from "@/modules/certificados/certificados-page";
import { CertificadosTabs } from "@/modules/certificados/certificados-tabs";

export const Route = createFileRoute("/_app/certificados")({
  // Certificados: o MONITOR não tem certificates:view (mesma regra do menu, `roles` em NAV_ITEMS); é levado à tela inicial dele com aviso, sem perder a sessão.
  beforeLoad: () => {
    if (!canAccessRoute(getUser()?.role, "/certificados")) {
      toast.error(ROUTE_FORBIDDEN_MESSAGE);
      throw redirect({ to: homeFor(getUser()?.role) });
    }
  },
  // ?eventId=<id>: abre a lista já filtrada pelo evento (link do resultado da preparação em lote).
  validateSearch: (search: Record<string, unknown>): { eventId?: number | undefined } => {
    const id = Number(search["eventId"]);
    // Inválido vira `undefined` de propósito: o roteador mescla a busca crua do pai, e só uma chave presente a sobrescreve.
    return { eventId: Number.isInteger(id) && id > 0 ? id : undefined };
  },
  head: () => ({ meta: [{ title: "Certificados — Painel GingApp" }] }),
  component: CertificadosRoute,
});

function CertificadosRoute() {
  const navigate = useNavigate();
  const { eventId } = Route.useSearch();
  return (
    <>
      <CertificadosTabs active="certificados" />
      {/* key: trocar o ?eventId= (link vindo da preparação) recria a lista com o filtro novo. */}
      <CertificadosPage
        key={eventId ?? "todos"}
        initialEventId={eventId}
        onPrepare={() => void navigate({ to: "/certificados/preparar" })}
      />
    </>
  );
}
