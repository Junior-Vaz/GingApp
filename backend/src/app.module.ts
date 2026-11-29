import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { auditContextMiddleware } from './shared/audit/audit-context';
import { requestLogMiddleware } from './shared/observability/request-log.middleware';
import { AuditModule } from './interface/http/audit/audit.module';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { PrismaRangeFilter } from './shared/filters/prisma-range.filter';
import { ThrottlerGuard, ThrottlerModule, seconds } from '@nestjs/throttler';
import { SharedModule } from './shared/shared.module';
import { JwtAuthGuard } from './shared/guards/jwt-auth.guard';
import { CanAccessGuard } from './shared/guards/can-access.guard';
import { FeatureGuard } from './shared/guards/feature.guard';

import { AuthModule } from './interface/http/auth/auth.module';
import { HealthModule } from './interface/http/health/health.module';
import { OrganizationsModule } from './interface/http/organizations/organizations.module';
import { DashboardModule } from './interface/http/dashboard/dashboard.module';
import { ReportsModule } from './interface/http/reports/reports.module';
import { UnitsModule } from './interface/http/units/units.module';
import { StudentsModule } from './interface/http/students/students.module';
import { TeachersModule } from './interface/http/teachers/teachers.module';
import { ClassesModule } from './interface/http/classes/classes.module';
import { LessonsModule } from './interface/http/lessons/lessons.module';
import { AttendanceModule } from './interface/http/attendance/attendance.module';
import { GraduationsModule } from './interface/http/graduations/graduations.module';
import { FinanceModule } from './interface/http/finance/finance.module';
import { EventsModule } from './interface/http/events/events.module';
import { RodasModule } from './interface/http/rodas/rodas.module';
import { AnnouncementsModule } from './interface/http/announcements/announcements.module';
import { NotificationsModule } from './interface/http/notifications/notifications.module';
import { PlansModule } from './interface/http/plans/plans.module';
import { SubscriptionsModule } from './interface/http/subscriptions/subscriptions.module';
import { FeatureOverridesModule } from './interface/http/feature-overrides/feature-overrides.module';
import { PlatformAnnouncementsModule } from './interface/http/platform-announcements/platform-announcements.module';
import { CertificatesModule } from './interface/http/certificates/certificates.module';
import { PassportModule } from './interface/http/passport/passport.module';
import { CalendarModule } from './interface/http/calendar/calendar.module';
import { PlatformDashboardModule } from './interface/http/platform-dashboard/platform-dashboard.module';
import { PlatformSettingsModule } from './interface/http/platform-settings/platform-settings.module';
import { PlatformTeamModule } from './interface/http/platform-team/platform-team.module';
import { LegalModule } from './interface/http/legal/legal.module';
import { UploadsModule } from './interface/http/uploads/uploads.module';
import { MapModule } from './interface/http/map/map.module';
import { PushModule } from './interface/http/push/push.module';
import { DataDeletionRequestsModule } from './interface/http/data-deletion-requests/data-deletion-requests.module';
import { ScheduleModule } from '@nestjs/schedule';
import { JobsModule } from './jobs/jobs.module';
import { isOverdueCronEnabled } from './jobs/overdue-cron.service';
import { isAuditRetentionEnabled } from './jobs/audit-retention-cron.service';
import { uploadsGcMode } from './jobs/uploads-gc-cron.service';
import { isRankingCronEnabled } from './jobs/ranking-cron.service';
import { isLessonsCronEnabled } from './jobs/lessons-cron.service';
import { isTransferCronEnabled } from './jobs/transfer-cron.service';
import { RankingModule } from './interface/http/ranking/ranking.module';
import { PeopleModule } from './interface/http/people/people.module';
import { RolesModule } from './interface/http/roles/roles.module';
import { PaymentsModule } from './interface/http/payments/payments.module';
import { isPaymentsReconcileCronEnabled } from './shared/payments/payments.config';
import { RegistrationFormsModule } from './interface/http/registration-forms/registration-forms.module';
import { formsRetentionMode } from './jobs/forms-retention-cron.service';
import { tournamentAnonReconcileEnabled, tournamentPhotosGcMode, tournamentPhotosPurgeMode } from './jobs/tournament-photos-cron.service';
import { BirthdaysModule } from './interface/http/birthdays/birthdays.module';
import { isBirthdayCronEnabled } from './jobs/birthdays-cron.service';
import { CommunicationsModule } from './interface/http/communications/communications.module';
import { isCommSchedulerEnabled } from './jobs/communications-scheduler.service';
import { FeedModule } from './interface/http/feed/feed.module';
import { isFeedMediaCleanupEnabled } from './jobs/feed-media-cleanup-cron.service';
import { SponsorsModule } from './interface/http/sponsors/sponsors.module';
import { TransparencyModule } from './interface/http/transparency/transparency.module';
import { GroupApplicationsModule } from './interface/http/group-applications/group-applications.module';
import { TournamentsModule } from './interface/http/tournaments/tournaments.module';
import { groupApplicationsPurgeMode } from './jobs/group-applications-retention-cron.service';
import { ChatModule } from './interface/http/chat/chat.module';
import { chatPurgeMode } from './jobs/chat-purge-cron.service';

const GLOBAL_THROTTLE_LIMIT = Number(process.env.GLOBAL_THROTTLE_LIMIT ?? 600);

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Rate limiting global (PLANO_PROJETO.md §3.1) — limites mais estritos em login/platform-login
    // via @Throttle() nos próprios controllers. O padrão global era 60/min por IP: baixo demais para um
    // SPA (cada tela dispara várias consultas) e para uma turma inteira atrás do mesmo Wi-Fi/NAT —
    // gerava 429 em endpoints aleatórios em produção. Padrão agora 600/min por IP, ajustável por
    // GLOBAL_THROTTLE_LIMIT (os testes/auditorias podem subir ou desligar).
    ThrottlerModule.forRoot([{ name: 'default', ttl: seconds(60), limit: GLOBAL_THROTTLE_LIMIT }]),
    SharedModule,

    AuthModule,
    HealthModule,
    OrganizationsModule,
    DashboardModule,
    ReportsModule,
    UnitsModule,
    StudentsModule,
    TeachersModule,
    ClassesModule,
    LessonsModule,
    AttendanceModule,
    GraduationsModule,
    FinanceModule,
    EventsModule,
    RodasModule,
    AnnouncementsModule,
    NotificationsModule,
    PlansModule,
    SubscriptionsModule,
    FeatureOverridesModule,
    PlatformAnnouncementsModule,
    CertificatesModule,
    PassportModule,
    CalendarModule,
    PlatformDashboardModule,
    PlatformSettingsModule,
    PlatformTeamModule,
    LegalModule,
    UploadsModule,
    MapModule,
    PushModule,
    DataDeletionRequestsModule,
    RankingModule,
    PeopleModule,
    RolesModule,
    AuditModule,
    // Pix de mensalidade na conta Mercado Pago do grupo (PLANO_PROJETO.md 10.52). Reconciliacao a cada 15 min
    // (PAYMENTS_RECONCILE_CRON) no mesmo agendador abaixo.
    PaymentsModule,
    // Formularios de inscricao publicos (docs/PLANO_FORMULARIOS_INSCRICAO.md, F1): /event-forms (painel) e /public/forms.
    RegistrationFormsModule,
    // Comunicar (docs/CONTRATO_FEED_ANIVERSARIOS_COMUNICACAO.md, secao 3): /communications. O agendador (COMM_SCHEDULER) entra no JobsModule.
    CommunicationsModule,
    // Aniversariantes (contrato secao 2): /birthdays. Os jobs (BIRTHDAY_CRON) entram no JobsModule.
    BirthdaysModule,
    // Feed do grupo (contrato secao 4): /feed. Limpeza das fotos pendentes/removidas (FEED_MEDIA_CLEANUP) no JobsModule.
    FeedModule,
    // Patrocinadores no banner da Home (docs/CONTRATO_PATROCINADORES.md): /sponsors (app + clique publico) e
    // /platform-sponsors, /platform-sponsor-campaigns (equipe da plataforma). Interruptor: SPONSORS_ENABLED.
    SponsorsModule,
    // Transparencia da plataforma (docs/CONTRATO_TRANSPARENCIA.md): /platform-finance/* (livro-caixa da equipe da plataforma)
    // e GET /transparency (publico, sem login).
    TransparencyModule,
    // Adesao de grupos (docs/CONTRATO_ADESAO_GRUPOS.md): /public/group-applications (pedido publico, sem login) e
    // /platform-group-applications (equipe da plataforma; decidir so super admin). Retencao (GROUP_APPLICATIONS_PURGE) no JobsModule.
    GroupApplicationsModule,
    TournamentsModule,
    // Chat do grupo (docs/CONTRATO_CHAT.md): /chat (canal geral, figurinhas, moderacao). Retencao de 90 dias (CHAT_PURGE) no JobsModule.
    ChatModule,

    // Job diario de mensalidade vencida (03:00 America/Sao_Paulo). OVERDUE_CRON=false nao registra o agendador
    // (nenhum timer): e o caso dos testes e2e (test/env-setup.ts). ConfigModule.forRoot() acima ja carregou o .env.
    // Ginga Rank (RANKING_CRON): recalculo noturno 02:30 + fechamento mensal 03:00 do dia 1, no mesmo agendador.
    // Aulas continuas (LESSONS_CRON): geracao rolante diaria 01:30 (LESSONS_HORIZON_DAYS a frente), no mesmo agendador.
    ...(isOverdueCronEnabled() || isAuditRetentionEnabled() || uploadsGcMode() !== 'off' || isRankingCronEnabled() || isLessonsCronEnabled() || isTransferCronEnabled() || isPaymentsReconcileCronEnabled() || formsRetentionMode() !== 'off' || isCommSchedulerEnabled() || isBirthdayCronEnabled() || isFeedMediaCleanupEnabled() || groupApplicationsPurgeMode() !== 'off' || tournamentPhotosGcMode() !== 'off' || tournamentPhotosPurgeMode() !== 'off' || tournamentAnonReconcileEnabled() || chatPurgeMode() !== 'off'
      ? [ScheduleModule.forRoot(), JobsModule]
      : []),
  ],
  providers: [
    { provide: APP_FILTER, useClass: PrismaRangeFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // JwtAuthGuard global: toda rota exige Bearer token, exceto as marcadas com @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // CanAccessGuard global: roda depois do JwtAuthGuard. So' entra em acao em rotas
    // marcadas com @CanAccess(resource, action) — as demais passam direto.
    { provide: APP_GUARD, useClass: CanAccessGuard },
    // FeatureGuard global: so age em rotas marcadas com @RequireFeature(key) (recurso desligado no plano/grupo => 403).
    { provide: APP_GUARD, useClass: FeatureGuard },
  ],
})
export class AppModule implements NestModule {
  /** X-Request-Id + log estruturado opcional (REQUEST_LOG=true) e contexto (IP + usuario) para a trilha de auditoria. */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(requestLogMiddleware(), auditContextMiddleware).forRoutes('*path');
  }
}
