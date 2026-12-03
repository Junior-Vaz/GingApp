import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { LEVEL_SELECT } from '../graduations/rope';

/**
 * Cordas para os certificados (SSOT do "corda atual" e dos níveis do grupo): usado pela preparação em lote (candidatos, criação,
 * edição e regeneração em lote) e pelo PATCH de um certificado. Funções finas sobre o Prisma — as regras de escolha (próxima corda)
 * ficam em `graduations/next-level.ts`.
 */
export const LEVEL_WITH_SYSTEM = { ...LEVEL_SELECT, graduationSystemId: true } as const;
export type LevelWithSystem = Prisma.GraduationLevelGetPayload<{ select: typeof LEVEL_WITH_SYSTEM }>;

/** Níveis do grupo (todos os sistemas), ordenados por sistema e `order`; `systemActive` só serve ao critério "um único sistema". */
export async function loadLevels(prisma: PrismaService, organizationId: number) {
  const rows = await prisma.graduationLevel.findMany({
    where: { organizationId },
    select: { ...LEVEL_WITH_SYSTEM, graduationSystem: { select: { isActive: true } } },
    orderBy: [{ graduationSystemId: 'asc' }, { order: 'asc' }],
  });
  return rows.map(({ graduationSystem, ...level }) => ({ ...level, systemActive: graduationSystem.isActive }));
}

/** Corda atual de cada aluno = graduação mais recente (`graduatedAt desc, id desc`). */
export async function currentLevels(prisma: PrismaService, organizationId: number, studentIds: number[]) {
  const out = new Map<number, LevelWithSystem>();
  if (studentIds.length === 0) return out;
  const rows = await prisma.studentGraduation.findMany({
    where: { organizationId, studentId: { in: studentIds } },
    orderBy: [{ graduatedAt: 'desc' }, { id: 'desc' }],
    distinct: ['studentId'],
    select: { studentId: true, graduationLevel: { select: LEVEL_WITH_SYSTEM } },
  });
  for (const r of rows) out.set(r.studentId, r.graduationLevel);
  return out;
}
