import { Prisma } from '@prisma/client';
import { LEVEL_SELECT, levelView, withRope } from '../graduations/rope';
import { SignedKind, signedKindOf } from './certificate-signed-storage';

/**
 * Forma de LEITURA do certificado (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md secao 5.1), compartilhada por lista, detalhe, /me, criacao,
 * lote, liberacao e arquivo assinado. NUNCA vaza `layoutSnapshot` (cópia do desenho, até 64 KB), `signedStorageKey`, `signedSha256`,
 * `signedByUserId` nem `signedMime`/`signedBytes` (so `hasSigned`, `signedAt` e `signedKind` saem).
 */

/** Leitura: aluno + graduação de origem + evento + corda atual/que vai receber (contrato de corda). */
export const CERT_INCLUDE = {
  student: { select: { id: true, name: true, photo: true } },
  studentGraduation: { select: { id: true, graduatedAt: true, graduationLevel: { select: LEVEL_SELECT } } },
  event: { select: { id: true, title: true, date: true } },
  fromLevel: { select: LEVEL_SELECT },
  toLevel: { select: LEVEL_SELECT },
} satisfies Prisma.CertificateInclude;

/** A cópia do desenho só serve ao PDF: nunca é lida nas respostas de leitura. */
export const OMIT_SNAPSHOT = { layoutSnapshot: true } satisfies Prisma.CertificateOmit;

type CertificateRow = Prisma.CertificateGetPayload<{ include: typeof CERT_INCLUDE; omit: typeof OMIT_SNAPSHOT }>;

export function toCertificateView(row: CertificateRow) {
  const {
    signedStorageKey,
    signedSha256,
    signedByUserId,
    signedMime,
    signedBytes,
    studentGraduation,
    fromLevel,
    toLevel,
    ...rest
  } = row;
  void signedSha256;
  void signedByUserId;
  void signedBytes;
  const hasSigned = signedStorageKey !== null;
  return {
    ...rest,
    studentGraduation: studentGraduation
      ? { ...studentGraduation, graduationLevel: withRope(studentGraduation.graduationLevel) }
      : null,
    fromLevel: fromLevel ? levelView(fromLevel) : null,
    toLevel: toLevel ? levelView(toLevel) : null,
    hasSigned,
    signedAt: hasSigned ? row.signedAt : null,
    signedKind: (hasSigned ? signedKindOf(signedMime) : null) as SignedKind | null,
  };
}

export type CertificateView = ReturnType<typeof toCertificateView>;
