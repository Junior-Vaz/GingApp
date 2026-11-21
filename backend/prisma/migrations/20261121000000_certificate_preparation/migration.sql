-- Preparacao de certificados em lote (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md): rascunho x liberado, evento de origem,
-- corda atual/proxima congeladas, arquivo ASSINADO (armazenamento privado) e apelido/nome completo do aluno por grupo.
-- So ADICIONA: toda linha existente de Certificate vira RELEASED (nada some do app) com releasedAt = COALESCE(issuedAt, createdAt).

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('DRAFT', 'RELEASED');

-- AlterTable
ALTER TABLE "Certificate" ADD COLUMN     "eventId" INTEGER,
ADD COLUMN     "fromLevelId" INTEGER,
ADD COLUMN     "releasedAt" TIMESTAMP(3),
ADD COLUMN     "signedAt" TIMESTAMP(3),
ADD COLUMN     "signedByUserId" INTEGER,
ADD COLUMN     "signedBytes" INTEGER,
ADD COLUMN     "signedMime" TEXT,
ADD COLUMN     "signedSha256" TEXT,
ADD COLUMN     "signedStorageKey" TEXT,
ADD COLUMN     "status" "CertificateStatus" NOT NULL DEFAULT 'RELEASED',
ADD COLUMN     "toLevelId" INTEGER;

-- Linhas existentes: liberadas, com a data de liberacao = emissao (ou criacao).
UPDATE "Certificate" SET "releasedAt" = COALESCE("issuedAt", "createdAt") WHERE "status" = 'RELEASED';

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "fullName" TEXT,
ADD COLUMN     "nickname" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_signedStorageKey_key" ON "Certificate"("signedStorageKey");

-- CreateIndex
CREATE INDEX "Certificate_organizationId_status_idx" ON "Certificate"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Certificate_eventId_idx" ON "Certificate"("eventId");

-- CreateIndex
CREATE INDEX "Certificate_fromLevelId_idx" ON "Certificate"("fromLevelId");

-- CreateIndex
CREATE INDEX "Certificate_toLevelId_idx" ON "Certificate"("toLevelId");

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_fromLevelId_fkey" FOREIGN KEY ("fromLevelId") REFERENCES "GraduationLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_toLevelId_fkey" FOREIGN KEY ("toLevelId") REFERENCES "GraduationLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
