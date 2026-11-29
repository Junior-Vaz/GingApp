-- Chat do grupo (docs/CONTRATO_CHAT.md secao 1): canal geral unico por grupo, com figurinhas, reacoes, denuncias, silenciamento
-- e nao lidas. So ADICIONA enums, colunas (com padrao) e tabelas: nenhuma tabela existente perde dado.
-- Escrita a mao (sem BOM). Itens que o Prisma NAO modela e que existem so aqui: CHECKs de defesa em profundidade (o DTO ja valida).
-- O chat nasce LIGADO (chatEnabled = true) em TODOS os grupos, inclusive nos ja existentes: e a decisao do dono (menores inclusive).

-- CreateEnum
CREATE TYPE "ChatMessageType" AS ENUM ('TEXT', 'STICKER');

-- CreateEnum
CREATE TYPE "ChatMessageStatus" AS ENUM ('PUBLISHED', 'HIDDEN', 'DELETED');

-- CreateEnum
CREATE TYPE "ChatReportReason" AS ENUM ('OFENSIVO', 'IMPROPRIO', 'SPAM', 'CONTATO', 'OUTRO');

-- CreateEnum
CREATE TYPE "ChatReportStatus" AS ENUM ('OPEN', 'DISMISSED', 'ACTIONED');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "chatEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "chatSlowModeSeconds" INTEGER NOT NULL DEFAULT 2,
ADD CONSTRAINT "Organization_chatSlowModeSeconds_check" CHECK ("chatSlowModeSeconds" >= 0 AND "chatSlowModeSeconds" <= 60);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "authorUserId" INTEGER NOT NULL,
    "clientMsgId" VARCHAR(40),
    "type" "ChatMessageType" NOT NULL,
    "body" VARCHAR(500),
    "stickerRef" VARCHAR(80),
    "status" "ChatMessageStatus" NOT NULL DEFAULT 'PUBLISHED',
    "hiddenById" INTEGER,
    "hiddenReason" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id"),
    -- TEXT tem texto (ou NULL depois de apagada); STICKER nunca tem texto.
    CONSTRAINT "ChatMessage_type_check" CHECK ("type" <> 'STICKER' OR "body" IS NULL)
);

-- CreateTable
CREATE TABLE "ChatReaction" (
    "messageId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "emoji" VARCHAR(16) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatReaction_pkey" PRIMARY KEY ("messageId","userId","emoji")
);

-- CreateTable
CREATE TABLE "ChatMute" (
    "organizationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "mutedById" INTEGER NOT NULL,
    "reason" VARCHAR(120),
    "until" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMute_pkey" PRIMARY KEY ("organizationId","userId")
);

-- CreateTable
CREATE TABLE "ChatReadState" (
    "organizationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "lastReadId" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatReadState_pkey" PRIMARY KEY ("organizationId","userId"),
    CONSTRAINT "ChatReadState_lastReadId_check" CHECK ("lastReadId" >= 0)
);

-- CreateTable
CREATE TABLE "ChatReport" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "messageId" INTEGER,
    "reporterUserId" INTEGER,
    "messageAuthorId" INTEGER,
    "snapshotBody" VARCHAR(500),
    "reason" "ChatReportReason" NOT NULL,
    "note" VARCHAR(300),
    "status" "ChatReportStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedById" INTEGER,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatSticker" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "url" VARCHAR(200) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatSticker_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatMessage_organizationId_id_idx" ON "ChatMessage"("organizationId", "id");

-- CreateIndex
CREATE INDEX "ChatMessage_organizationId_updatedAt_idx" ON "ChatMessage"("organizationId", "updatedAt");

-- CreateIndex
CREATE INDEX "ChatMessage_organizationId_createdAt_idx" ON "ChatMessage"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_authorUserId_clientMsgId_key" ON "ChatMessage"("authorUserId", "clientMsgId");

-- CreateIndex
CREATE INDEX "ChatReaction_userId_idx" ON "ChatReaction"("userId");

-- CreateIndex
CREATE INDEX "ChatMute_userId_idx" ON "ChatMute"("userId");

-- CreateIndex
CREATE INDEX "ChatReadState_userId_idx" ON "ChatReadState"("userId");

-- CreateIndex
CREATE INDEX "ChatReport_organizationId_status_createdAt_idx" ON "ChatReport"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatReport_messageId_idx" ON "ChatReport"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatReport_reporterUserId_messageId_key" ON "ChatReport"("reporterUserId", "messageId");

-- CreateIndex
CREATE INDEX "ChatSticker_organizationId_active_sortOrder_idx" ON "ChatSticker"("organizationId", "active", "sortOrder");

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReaction" ADD CONSTRAINT "ChatReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReaction" ADD CONSTRAINT "ChatReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMute" ADD CONSTRAINT "ChatMute_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMute" ADD CONSTRAINT "ChatMute_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReadState" ADD CONSTRAINT "ChatReadState_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReadState" ADD CONSTRAINT "ChatReadState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReport" ADD CONSTRAINT "ChatReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReport" ADD CONSTRAINT "ChatReport_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReport" ADD CONSTRAINT "ChatReport_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatSticker" ADD CONSTRAINT "ChatSticker_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
