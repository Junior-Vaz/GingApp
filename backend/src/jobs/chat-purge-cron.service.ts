import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ChatReportStatus, Prisma } from '@prisma/client';
import { AuditAction, AuditEntity } from '../shared/audit/audit-actions';
import { AuditService } from '../shared/audit/audit.service';
import { PrismaService } from '../shared/prisma/prisma.service';
import { UploadReaper } from '../shared/uploads/upload-reaper.service';

/**
 * Retencao do chat do grupo (docs/CONTRATO_CHAT.md 7): diario 03:40 (Sao Paulo).
 *  - mensagens com `createdAt` mais antigo que CHAT_RETENTION_DAYS (padrao 90) sao APAGADAS (reacoes em cascata; as denuncias abertas delas
 *    viram DISMISSED porque o conteudo expirou; o `messageId` da denuncia vira NULL);
 *  - denuncias (o snapshot sobrevive ao purge das mensagens) mais antigas que CHAT_REPORT_RETENTION_DAYS (padrao 365) sao apagadas;
 *  - silenciamentos vencidos sao apagados;
 *  - figurinhas do grupo INATIVAS que nenhuma mensagem usa mais sao apagadas (registro e, se nada mais referencia, o arquivo, pelo fluxo de uploads).
 * `CHAT_PURGE`: `on` (PADRAO: a retencao de 90 dias e promessa de LGPD), `dry-run` (so conta e registra no log) ou `off`/`false`.
 * Um aviso no boot lembra quando nao esta `on`. Varias replicas rodam o mesmo cron: cada lote roda sob `pg_advisory_xact_lock(NS, grupo)`.
 * So contagens no log e na auditoria (CHAT_PURGE, sem usuario): nunca texto de mensagem.
 */
export type ChatPurgeMode = 'on' | 'off' | 'dry-run';

export function chatPurgeMode(env: NodeJS.ProcessEnv = process.env): ChatPurgeMode {
  const v = env.CHAT_PURGE?.trim().toLowerCase();
  if (v === 'false' || v === 'off' || v === '0') return 'off';
  if (v === 'dry-run' || v === 'dryrun') return 'dry-run';
  return 'on';
}

function positiveDays(raw: string | undefined, fallback: number): number {
  const n = Number(raw?.trim());
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** CHAT_RETENTION_DAYS: padrao 90; ausente/invalido/<= 0 = 90. */
export function chatRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  return positiveDays(env.CHAT_RETENTION_DAYS, 90);
}

/** CHAT_REPORT_RETENTION_DAYS: padrao 365; ausente/invalido/<= 0 = 365. */
export function chatReportRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  return positiveDays(env.CHAT_REPORT_RETENTION_DAYS, 365);
}

/** Avisos do BOOT: fora de `on` as mensagens (de menores inclusive) NAO expiram. */
export function chatPurgeBootWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  const mode = chatPurgeMode(env);
  if (mode === 'on') return [];
  return [`CHAT_PURGE=${mode}: as mensagens do chat (de menores inclusive) NÃO expiram em ${chatRetentionDays(env)} dias. Defina CHAT_PURGE=on para ligar a retenção.`];
}

export const CHAT_PURGE_CRON_EXPRESSION = '40 3 * * *';
export const CHAT_PURGE_CRON_NAME = 'chat-purge-daily';
export const CHAT_PURGE_CRON_TIMEZONE = 'America/Sao_Paulo';
/** Namespace do advisory lock da limpeza (par com o id do grupo). */
export const CHAT_PURGE_LOCK_NS = 7404;
const DAY_MS = 86_400_000;
const BATCH = 1000;
const MAX_BATCHES = 500;

export interface ChatPurgeResult {
  dryRun: boolean;
  /** Grupos com mensagens vencidas. */
  organizations: number;
  messages: number;
  reactions: number;
  /** Denuncias ABERTAS de mensagens vencidas que viraram DISMISSED. */
  reportsDismissed: number;
  /** Denuncias antigas apagadas (alem de CHAT_REPORT_RETENTION_DAYS). */
  reports: number;
  /** Silenciamentos vencidos apagados. */
  mutes: number;
  /** Figurinhas inativas sem uso apagadas. */
  stickers: number;
}

@Injectable()
export class ChatPurgeCronService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChatPurgeCronService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly reaper: UploadReaper,
  ) {}

  onApplicationBootstrap(): void {
    for (const warning of chatPurgeBootWarnings()) this.logger.warn(warning);
  }

  @Cron(CHAT_PURGE_CRON_EXPRESSION, { name: CHAT_PURGE_CRON_NAME, timeZone: CHAT_PURGE_CRON_TIMEZONE })
  async handleCron(): Promise<void> {
    await this.run();
  }

  /**
   * Corpo do job (chamavel direto, sem esperar o relogio). `now` e `organizationId` (so para os testes: o banco de dev e compartilhado).
   * Devolve null se desligado, ja em execucao ou se falhou (o erro vai para o log).
   */
  async run(options: { now?: Date; organizationId?: number } = {}): Promise<ChatPurgeResult | null> {
    const mode = chatPurgeMode();
    if (mode === 'off' || this.running) return null;
    this.running = true;
    try {
      const dryRun = mode === 'dry-run';
      const now = options.now ?? new Date();
      const days = chatRetentionDays();
      const cutoff = new Date(now.getTime() - days * DAY_MS);
      const reportCutoff = new Date(now.getTime() - chatReportRetentionDays() * DAY_MS);
      const orgFilter = options.organizationId !== undefined ? { organizationId: options.organizationId } : {};
      const result: ChatPurgeResult = { dryRun, organizations: 0, messages: 0, reactions: 0, reportsDismissed: 0, reports: 0, mutes: 0, stickers: 0 };

      const orgs = await this.prisma.chatMessage.groupBy({ by: ['organizationId'], where: { ...orgFilter, createdAt: { lt: cutoff } } });
      type Counts = { messages: number; reactions: number; reportsDismissed: number };
      const perOrg = new Map<number, Counts & { stickers: number }>();
      for (const { organizationId } of orgs) {
        const one: Counts = dryRun ? await this.countOrg(organizationId, cutoff) : await this.purgeOrg(organizationId, cutoff, now);
        result.organizations += 1;
        result.messages += one.messages;
        result.reactions += one.reactions;
        result.reportsDismissed += one.reportsDismissed;
        perOrg.set(organizationId, { ...one, stickers: 0 });
      }
      // Figurinhas inativas sem uso, por grupo (DEPOIS das mensagens vencidas, que podiam ser o ultimo uso).
      for (const [organizationId, list] of await this.unusedStickers(options.organizationId)) {
        result.stickers += list.length;
        perOrg.set(organizationId, { ...(perOrg.get(organizationId) ?? { messages: 0, reactions: 0, reportsDismissed: 0 }), stickers: list.length });
        if (!dryRun) {
          await this.prisma.chatSticker.deleteMany({ where: { id: { in: list.map((s) => s.id) }, organizationId } });
          await this.reaper.deleteUnreferenced(list.map((s) => s.url)); // arquivo so sai se nenhuma outra coluna o referencia
        }
      }
      for (const [organizationId, one] of perOrg) {
        if (dryRun || (one.messages === 0 && one.stickers === 0)) continue;
        await this.audit.record({
          organizationId,
          userId: null,
          ip: null,
          action: AuditAction.CHAT_PURGE,
          entity: AuditEntity.CHAT_MESSAGE,
          meta: { messages: one.messages, reactions: one.reactions, reportsDismissed: one.reportsDismissed, stickers: one.stickers, retentionDays: days, olderThan: cutoff.toISOString() },
        });
      }

      if (dryRun) {
        result.reports = await this.prisma.chatReport.count({ where: { ...orgFilter, createdAt: { lt: reportCutoff } } });
        result.mutes = await this.prisma.chatMute.count({ where: { ...orgFilter, until: { lt: now } } });
      } else {
        result.reports = (await this.prisma.chatReport.deleteMany({ where: { ...orgFilter, createdAt: { lt: reportCutoff } } })).count;
        result.mutes = (await this.prisma.chatMute.deleteMany({ where: { ...orgFilter, until: { lt: now } } })).count;
      }
      this.logger.log(
        `Retenção do chat${dryRun ? ' (dry-run, nada apagado)' : ''}: ${result.messages} mensagem(ns) em ${result.organizations} grupo(s), ` +
          `${result.reactions} reação(ões), ${result.reportsDismissed} denúncia(s) aberta(s) dispensada(s), ${result.reports} denúncia(s) antiga(s), ${result.mutes} silêncio(s) vencido(s), ${result.stickers} figurinha(s) inativa(s) sem uso.`,
      );
      return result;
    } catch (error) {
      this.logger.error('Falha na retenção do chat.', error instanceof Error ? error.stack : String(error));
      return null;
    } finally {
      this.running = false;
    }
  }

  /** Figurinhas INATIVAS que nenhuma mensagem do grupo referencia (`custom:<id>`), por grupo. */
  private async unusedStickers(organizationId?: number): Promise<Map<number, Array<{ id: number; url: string }>>> {
    const scope = organizationId !== undefined ? Prisma.sql`AND s."organizationId" = ${organizationId}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ id: number; url: string; organizationId: number }>>`
      SELECT s."id", s."url", s."organizationId" FROM "ChatSticker" s
      WHERE s."active" = false ${scope}
        AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."organizationId" = s."organizationId" AND m."stickerRef" = 'custom:' || s."id"::text)`;
    const out = new Map<number, Array<{ id: number; url: string }>>();
    for (const row of rows) out.set(row.organizationId, [...(out.get(row.organizationId) ?? []), { id: row.id, url: row.url }]);
    return out;
  }

  private async countOrg(organizationId: number, cutoff: Date): Promise<{ messages: number; reactions: number; reportsDismissed: number }> {
    const where = { organizationId, createdAt: { lt: cutoff } };
    const [messages, reactions, reportsDismissed] = await Promise.all([
      this.prisma.chatMessage.count({ where }),
      this.prisma.chatReaction.count({ where: { message: where } }),
      this.prisma.chatReport.count({ where: { status: ChatReportStatus.OPEN, message: where } }),
    ]);
    return { messages, reactions, reportsDismissed };
  }

  /** Apaga em lotes (nao trava a tabela numa transacao gigante), cada lote sob o advisory lock do grupo. */
  private async purgeOrg(organizationId: number, cutoff: Date, now: Date): Promise<{ messages: number; reactions: number; reportsDismissed: number }> {
    const total = { messages: 0, reactions: 0, reportsDismissed: 0 };
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const done = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAT_PURGE_LOCK_NS}::int, ${organizationId}::int)`;
        const rows = await tx.chatMessage.findMany({
          where: { organizationId, createdAt: { lt: cutoff } },
          select: { id: true },
          orderBy: { id: 'asc' },
          take: BATCH,
        });
        if (rows.length === 0) return { size: 0, messages: 0, reactions: 0, reportsDismissed: 0 };
        const ids = rows.map((r) => r.id);
        const reactions = await tx.chatReaction.count({ where: { messageId: { in: ids } } });
        // O conteudo expirou sozinho: denuncia aberta nao fica esperando uma mensagem que ja nao existe.
        const dismissed = await tx.chatReport.updateMany({
          where: { messageId: { in: ids }, status: ChatReportStatus.OPEN },
          data: { status: ChatReportStatus.DISMISSED, resolvedAt: now },
        });
        const deleted = await tx.chatMessage.deleteMany({ where: { id: { in: ids } } });
        return { size: rows.length, messages: deleted.count, reactions, reportsDismissed: dismissed.count };
      });
      total.messages += done.messages;
      total.reactions += done.reactions;
      total.reportsDismissed += done.reportsDismissed;
      if (done.size < BATCH) break;
    }
    return total;
  }
}
