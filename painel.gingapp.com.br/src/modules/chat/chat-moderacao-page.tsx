import { useState } from "react";
import { PageHeader } from "@/components/painel/page-header";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSessionUser } from "@/lib/session";
import { useChatSettings, useOpenReportsLabel } from "./api";
import { MutesList } from "./mutes-list";
import { RecentMessages } from "./recent-messages";
import { ReportsQueue } from "./reports-queue";
import { ChatSettingsCard } from "./settings-card";
import { StickersManager } from "./stickers-manager";

type TabId = "reports" | "mutes" | "messages" | "stickers" | "settings";

function OpenReportsBadge() {
  const label = useOpenReportsLabel();
  if (!label) return null;
  return (
    <Badge
      variant="destructive"
      className="ml-1.5 px-1.5 py-0"
      aria-label={`${label} denúncias abertas`}
    >
      {label}
    </Badge>
  );
}

/** Chat do grupo (/chat-moderacao): moderação por abas; figurinhas e configurações só para o Mestre. */
export function ChatModeracaoPage() {
  const isMestre = useSessionUser()?.role === "MESTRE";
  const [tab, setTab] = useState<TabId>("reports");
  const settings = useChatSettings();
  const disabled = settings.data !== undefined && !settings.data.enabled;

  return (
    <>
      <PageHeader
        title="Chat do grupo"
        description="Trate as denúncias, oculte mensagens, silencie quem precisar e, se for o Mestre, cuide das figurinhas e das configurações."
      />
      {disabled && (
        <p
          role="status"
          data-testid="chat-off-banner"
          className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
        >
          O chat está desligado neste grupo.{" "}
          {isMestre
            ? "Ligue-o na aba Configurações. Enquanto estiver desligado, a moderação fica indisponível."
            : "Só o Mestre pode ligá-lo. Enquanto estiver desligado, a moderação fica indisponível."}
        </p>
      )}

      <Tabs value={tab} onValueChange={(next) => setTab(next as TabId)}>
        <TabsList aria-label="Áreas do chat">
          <TabsTrigger value="reports">
            Denúncias
            <OpenReportsBadge />
          </TabsTrigger>
          <TabsTrigger value="mutes">Silenciados</TabsTrigger>
          <TabsTrigger value="messages">Mensagens recentes</TabsTrigger>
          {isMestre && <TabsTrigger value="stickers">Figurinhas</TabsTrigger>}
          {isMestre && <TabsTrigger value="settings">Configurações</TabsTrigger>}
        </TabsList>
        <TabsContent value="reports" className="mt-3">
          <ReportsQueue />
        </TabsContent>
        <TabsContent value="mutes" className="mt-3">
          <MutesList />
        </TabsContent>
        <TabsContent value="messages" className="mt-3">
          <RecentMessages />
        </TabsContent>
        {isMestre && (
          <TabsContent value="stickers" className="mt-3">
            <StickersManager />
          </TabsContent>
        )}
        {isMestre && (
          <TabsContent value="settings" className="mt-3">
            <ChatSettingsCard />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
