-- Chat do grupo: EVIDENCIA da mensagem que o proprio AUTOR apagou (decisao do dono; docs/CONTRATO_CHAT.md secao 14). So ADICIONA duas colunas
-- opcionais em "ChatMessage": quando o autor apaga (status DELETED), "body"/"stickerRef" continuam NULL (nada vaza para aluno nem para o proprio autor)
-- e o conteudo fica em "evidenceBody"/"evidenceSticker", visivel SO a moderadores e apagado junto da mensagem pelo purge de 90 dias.
-- Escrita a mao (sem BOM).

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "evidenceBody" VARCHAR(500),
ADD COLUMN     "evidenceSticker" VARCHAR(80);
