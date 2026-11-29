import { Injectable, UnauthorizedException } from '@nestjs/common';
import { OrgRole, UserType } from '@prisma/client';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { chatForbidden, ChatErrorCode } from './chat-errors';
import { isChatModerator, isChatStaff, isContactExempt } from './chat-rules';

/**
 * Quem le / escreve / modera no chat (docs/CONTRATO_CHAT.md secao 2). SSOT do modulo: `organizationId` e `role` SEMPRE do token
 * (a JwtStrategy ja os revalida no banco a cada pedido), nunca do corpo. O chat nao usa @CanAccess nem a matriz de permissoes.
 *
 * ALUNO/MONITOR/INSTRUTOR/PROFESSOR/MESTRE leem e escrevem (RESPONSAVEL so le); MESTRE/PROFESSOR/INSTRUTOR moderam; so o MESTRE
 * liga/desliga o chat e gerencia as figurinhas do grupo.
 */
export interface ChatViewer {
  userId: number;
  organizationId: number;
  role: OrgRole;
  isMestre: boolean;
  /** MESTRE, PROFESSOR ou INSTRUTOR (apagam mensagens e silenciam alunos). */
  isModerator: boolean;
  /** MESTRE/PROFESSOR/INSTRUTOR/MONITOR: isenta de slow mode. */
  isStaff: boolean;
  /** MESTRE/PROFESSOR/INSTRUTOR: isento da regra de contato (MONITOR e ALUNO nao). */
  contactExempt: boolean;
  /** Pode escrever/reagir (RESPONSAVEL so le e denuncia). */
  canWrite: boolean;
}

/** O que o chat le da organizacao (uma consulta). `blockedWords` e a MESMA lista do feed (Organization.feedBlockedWords). */
export interface OrgChatSettings {
  enabled: boolean;
  slowModeSeconds: number;
  blockedWords: string[];
}

@Injectable()
export class ChatAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Contexto do usuario do token. PLATFORM/sem grupo = 401. */
  viewer(user: AuthenticatedUser | undefined): ChatViewer {
    if (!user || user.userType !== UserType.MEMBER || user.organizationId == null || !user.role) {
      throw new UnauthorizedException('Token sem contexto de organização.');
    }
    return {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      isMestre: user.role === OrgRole.MESTRE,
      isModerator: isChatModerator(user.role),
      isStaff: isChatStaff(user.role),
      contactExempt: isContactExempt(user.role),
      canWrite: user.role !== OrgRole.RESPONSAVEL,
    };
  }

  async orgSettings(organizationId: number): Promise<OrgChatSettings> {
    const row = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { chatEnabled: true, chatSlowModeSeconds: true, feedBlockedWords: true },
    });
    return { enabled: row.chatEnabled, slowModeSeconds: row.chatSlowModeSeconds, blockedWords: row.feedBlockedWords };
  }

  /** Chat desligado: todas as rotas (menos GET/PUT /chat/settings) = 403 CHAT_DISABLED. */
  assertEnabled(settings: OrgChatSettings): void {
    if (!settings.enabled) throw chatForbidden(ChatErrorCode.CHAT_DISABLED, 'O chat do grupo está desligado.');
  }

  /** Carrega as configuracoes e exige o chat ligado. */
  async requireEnabled(v: ChatViewer): Promise<OrgChatSettings> {
    const settings = await this.orgSettings(v.organizationId);
    this.assertEnabled(settings);
    return settings;
  }

  /** RESPONSAVEL so le: 403 CHAT_READ_ONLY. */
  assertCanWrite(v: ChatViewer): void {
    if (!v.canWrite) throw chatForbidden(ChatErrorCode.CHAT_READ_ONLY, 'Você acompanha este chat como responsável e não pode enviar mensagens.');
  }

  /** Silencio VIGENTE do usuario (`until` nulo = sem prazo; vencido vale como inexistente) ou null. */
  async activeMute(v: ChatViewer, now: Date = new Date()): Promise<{ until: Date | null } | null> {
    const row = await this.prisma.chatMute.findUnique({
      where: { organizationId_userId: { organizationId: v.organizationId, userId: v.userId } },
      select: { until: true },
    });
    if (!row) return null;
    if (row.until !== null && row.until.getTime() <= now.getTime()) return null;
    return { until: row.until };
  }

  /** Silenciado: le, mas escrever/reagir = 403 CHAT_MUTED com `until` no corpo (null = sem prazo). */
  async assertNotMuted(v: ChatViewer, now: Date = new Date()): Promise<void> {
    const mute = await this.activeMute(v, now);
    if (mute) {
      throw chatForbidden(ChatErrorCode.CHAT_MUTED, 'Você está sem poder escrever no chat.', { until: mute.until ? mute.until.toISOString() : null });
    }
  }

  /** Rotas de moderacao: MESTRE/PROFESSOR/INSTRUTOR; demais 403. */
  assertModerator(v: ChatViewer): void {
    if (!v.isModerator) throw chatForbidden(ChatErrorCode.CHAT_MODERATION_NOT_ALLOWED, 'Você não tem permissão para moderar o chat.');
  }

  /**
   * Papel no grupo de varios usuarios (uma consulta). Usuario fora do grupo = ausente do mapa. `onlyActive`: so vinculos ATIVOS
   * (hierarquia da moderacao: quem ja saiu nao precisa de protecao); sem ele, o rotulo de quem escreveu continua o de quando escreveu.
   */
  async roles(organizationId: number, userIds: number[], onlyActive = false): Promise<Map<number, OrgRole>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.organizationUser.findMany({
      where: { organizationId, userId: { in: ids }, ...(onlyActive ? { status: 'ACTIVE' as const } : {}) },
      select: { userId: true, role: true },
    });
    return new Map(rows.map((r) => [r.userId, r.role]));
  }
}
