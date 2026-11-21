import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { canAccessRoute, homeFor, ROUTE_FORBIDDEN_MESSAGE } from "@/lib/nav";
import { getUser } from "@/lib/session";
import { CertificadosTabs } from "@/modules/certificados/certificados-tabs";
import { PrepararPage } from "@/modules/certificados/preparar";

// /certificados/preparar - preparação em lote (rascunhos de um evento). O "_" depois de "certificados" tira a rota de dentro
// de /certificados (página sem <Outlet>), como /certificados/modelos. Ver a tela segue a regra do menu; criar exige
// certificates:create (a própria página avisa quem só lê).
export const Route = createFileRoute("/_app/certificados_/preparar")({
  beforeLoad: () => {
    if (!canAccessRoute(getUser()?.role, "/certificados")) {
      toast.error(ROUTE_FORBIDDEN_MESSAGE);
      throw redirect({ to: homeFor(getUser()?.role) });
    }
  },
  head: () => ({ meta: [{ title: "Preparar certificados — Painel GingApp" }] }),
  component: PrepararRoute,
});

function PrepararRoute() {
  const navigate = useNavigate();
  return (
    <>
      <CertificadosTabs active="preparar" />
      <PrepararPage
        onBack={() => void navigate({ to: "/certificados" })}
        onOpenList={(eventId) =>
          void navigate({ to: "/certificados", ...(eventId !== null ? { search: { eventId } } : {}) })
        }
      />
    </>
  );
}
