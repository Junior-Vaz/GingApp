/**
 * Proxima corda (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md secao 2) — funcao PURA (sem banco), testada em
 * test/certificate-preparation.spec.ts.
 *
 * Regra:
 *  - aluno COM graduacao atual: o nivel do MESMO sistema de graduacao com o menor `order` maior que o da atual;
 *    ultima corda do sistema = null (nao ha proxima);
 *  - aluno SEM graduacao: se o grupo tem UM unico sistema de graduacao (entre os niveis informados), o nivel de menor
 *    `order` dele; com 0 ou 2+ sistemas = null (ambiguo: a equipe escolhe).
 * `levels` sao os niveis do GRUPO (de todos os sistemas); o criterio de "um unico sistema" olha os sistemas distintos presentes.
 */
export interface NextLevelRef {
  id: number;
  order: number;
  graduationSystemId: number;
}

export function nextLevelFor<T extends NextLevelRef>(current: NextLevelRef | null | undefined, levels: readonly T[]): T | null {
  if (current) {
    let best: T | null = null;
    for (const level of levels) {
      if (level.graduationSystemId !== current.graduationSystemId || level.order <= current.order) continue;
      if (best === null || level.order < best.order) best = level;
    }
    return best;
  }
  const systems = new Set(levels.map((l) => l.graduationSystemId));
  if (systems.size !== 1) return null;
  let first: T | null = null;
  for (const level of levels) {
    if (first === null || level.order < first.order) first = level;
  }
  return first;
}
