import { Controller, Get, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AuditAction, AuditEntity } from '../../../shared/audit/audit-actions';
import { AuditService } from '../../../shared/audit/audit.service';
import { CanAccess } from '../../../shared/decorators/can-access.decorator';
import { CurrentOrganization } from '../../../shared/decorators/current-organization.decorator';
import { CurrentUser } from '../../../shared/decorators/current-user.decorator';
import { perUserOrIp } from '../../../shared/guards/throttle-limits';
import { UserThrottlerGuard } from '../../../shared/guards/user-throttler.guard';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { StudentRosterQueryDto } from './dto/student-roster-query.dto';
import { StudentRosterService } from './student-roster.service';

/** Gera um PDF inteiro (fotos + sharp): 6/min por usuário (STUDENT_ROSTER_THROTTLE_LIMIT) e 60/min por IP (STUDENT_ROSTER_IP_THROTTLE_LIMIT). */
const ROSTER_THROTTLE = perUserOrIp('STUDENT_ROSTER_THROTTLE_LIMIT', 6, 'STUDENT_ROSTER_IP_THROTTLE_LIMIT', 60);

/**
 * Relação de alunos em PDF (docs/CONTRATO_RELACAO_ALUNOS_PDF.md). IMPORTANTE: precisa vir ANTES do StudentsController na lista
 * `controllers` do módulo — senão `GET /students/roster.pdf` cairia em `GET /students/:id` (ParseIntPipe => 400).
 */
@Controller('students')
export class StudentRosterController {
  constructor(
    private readonly roster: StudentRosterService,
    private readonly audit: AuditService,
  ) {}

  /** Mesmos filtros e escopo de unidade da lista (e do CSV); `students:view`. ALUNO/RESPONSAVEL = 403 (a matriz). */
  @Get('roster.pdf')
  @CanAccess('students', 'view')
  @UseGuards(UserThrottlerGuard)
  @Throttle(ROSTER_THROTTLE)
  async rosterPdf(
    @CurrentOrganization() organizationId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: StudentRosterQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.roster.generate(organizationId, user, query);
    // Auditoria SÓ com contagem, filtros e campos — nunca nomes (nem o texto da busca/do título: só se existiam).
    await this.audit.record({
      organizationId,
      action: AuditAction.STUDENT_ROSTER_PDF,
      entity: AuditEntity.STUDENT,
      meta: {
        total: result.total,
        layout: result.layout,
        fields: result.fields,
        foto: result.foto,
        status: query.status ?? null,
        unitId: query.unitId ?? null,
        role: query.role ?? null,
        groupRoleId: query.groupRoleId ?? null,
        hasSearch: !!query.q?.trim(),
        customTitle: query.titulo !== undefined,
      },
    });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Roster-Total': String(result.total),
    });
    return new StreamableFile(result.pdf);
  }
}
