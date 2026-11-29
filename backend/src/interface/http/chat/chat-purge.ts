import { ChatReportStatus, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface ChatAnonymizationResult {
  /** Mensagens do titular apagadas (as reacoes dela saem em cascata). */
  messages: number;
  /** Reacoes DADAS pelo titular (em mensagens de outras pessoas) apagadas. */
  reactions: number;
  mutes: number;
  /** Denuncias em que o titular era o autor da mensagem (snapshot do texto apagado) ou o denunciante. */
  reportsAnonymized: number;
}

/**
 * LGPD (AnonymizationService, pedido de exclusao; docs/CONTRATO_CHAT.md 7): dentro da transacao do chamador, as mensagens do titular
 * (e as reacoes nelas) sao APAGADAS; as reacoes dele em mensagens de outras pessoas, o silenciamento e o "lido ate aqui" tambem.
 * Em `ChatReport` (EVIDENCIA, LGPD art. 16, I e II: cumprimento de obrigacao legal/regulatoria do controlador e estudo/defesa em processo): quando ele e o
 * autor da mensagem, so `messageAuthorId` vira NULL; o `snapshotBody` das denuncias ABERTAS e ACTIONED fica ate o prazo de CHAT_REPORT_RETENTION_DAYS
 * (365 dias, apagado pelo cron). As ABERTAS viram ACTIONED (a mensagem foi removida: nao ficam orfas fora da fila); as DISMISSED (nada a provar) perdem o
 * texto. Quando e o denunciante, `reporterUserId` e a nota viram NULL. Denuncias de outras pessoas sobre outras mensagens ficam.
 * Para o polling (ETag por `updatedAt`) perceber a mudanca, as mensagens que perderam reacao dele e a mais nova de cada grupo em que ele
 * tinha mensagens recebem `updatedAt = now`.
 */
export async function anonymizeChatForUser(tx: Tx, userId: number, now: Date): Promise<ChatAnonymizationResult> {
  const orgs = await tx.chatMessage.groupBy({ by: ['organizationId'], where: { authorUserId: userId } });
  // Evidencia: so o vinculo com o titular some; o texto das abertas/acionadas fica (365 dias). Abertas -> ACTIONED (a mensagem sera apagada logo abaixo).
  await tx.chatReport.updateMany({
    where: { messageAuthorId: userId, status: ChatReportStatus.OPEN },
    data: { status: ChatReportStatus.ACTIONED, resolvedAt: now },
  });
  await tx.chatReport.updateMany({ where: { messageAuthorId: userId, status: ChatReportStatus.DISMISSED }, data: { snapshotBody: null } });
  const authoredReports = await tx.chatReport.updateMany({ where: { messageAuthorId: userId }, data: { messageAuthorId: null } });
  const madeReports = await tx.chatReport.updateMany({ where: { reporterUserId: userId }, data: { reporterUserId: null, note: null } });

  const reacted = await tx.chatReaction.findMany({ where: { userId, message: { authorUserId: { not: userId } } }, select: { messageId: true } });
  const reactions = await tx.chatReaction.deleteMany({ where: { userId } });
  const reactedMessageIds = [...new Set(reacted.map((r) => r.messageId))];
  if (reactedMessageIds.length > 0) {
    await tx.chatMessage.updateMany({ where: { id: { in: reactedMessageIds } }, data: { updatedAt: now } });
  }

  const messages = await tx.chatMessage.deleteMany({ where: { authorUserId: userId } });
  for (const { organizationId } of orgs) {
    const newest = await tx.chatMessage.findFirst({ where: { organizationId }, orderBy: { id: 'desc' }, select: { id: true } });
    if (newest) await tx.chatMessage.update({ where: { id: newest.id }, data: { updatedAt: now } });
  }

  const mutes = await tx.chatMute.deleteMany({ where: { userId } });
  await tx.chatReadState.deleteMany({ where: { userId } });
  return { messages: messages.count, reactions: reactions.count, mutes: mutes.count, reportsAnonymized: authoredReports.count + madeReports.count };
}
