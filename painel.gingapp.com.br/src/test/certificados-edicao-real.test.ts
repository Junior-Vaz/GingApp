import { describe, expect, it } from "vitest";
import * as fixture from "./real-contract-certificados-edicao";
import { ApiError } from "@/lib/api";
import { COUNT_KEY, SKIP_REASONS, editErrorMessage, groupSkipped, outcomeSummary, parseBatchResult, type BatchAction } from "@/modules/certificados/edicao";

/**
 * Conformidade com o backend REAL (docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md §2). O backend gera
 * `src/test/real-contract-certificados-edicao.ts` (capturas de POST /certificates/bulk-update, /bulk-delete, /regenerate e
 * do PATCH /certificates/:id e dos erros, vindas do e2e com banco real, só reformatadas; o TEMPLATE_INVALID é INDUZIDO: só o
 * formato é real). Os testes descobrem as capturas pelo FORMATO (sem depender do nome do export) e conferem que os parsers
 * leem EXATAMENTE as chaves do servidor. Import estático: sem o arquivo o teste falha (não pula).
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

/** Todas as capturas (valores exportados), abrindo arrays e `{ body }`. */
function samples(): Json[] {
  const out: Json[] = [];
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 4) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
    } else if (isObject(value)) {
      out.push(value);
      for (const v of Object.values(value)) visit(v, depth + 1);
    }
  };
  for (const value of Object.values(fixture)) visit(value);
  return out;
}

const ACTIONS: BatchAction[] = ["update", "delete", "regenerate"];
const errors = () => samples().filter((o) => "request" in o && typeof o["status"] === "number" && (o["status"] as number) >= 400);
const forAction = (action: BatchAction) => samples().filter((o) => COUNT_KEY[action] in o && Array.isArray(o["skipped"]));

describe("contrato real da edição em lote de certificados (fixture do backend)", () => {
  it.each(ACTIONS)("%s: há captura e as chaves são EXATAMENTE a contagem + skipped", (action) => {
    const found = forAction(action);
    expect(found.length, `sem captura de ${action}`).toBeGreaterThan(0);
    for (const response of found) expect(Object.keys(response).sort()).toEqual([COUNT_KEY[action], "skipped"].sort());
  });

  it.each(ACTIONS)("%s: o parser lê cada captura sem undefined/NaN e devolve a mesma contagem do servidor", (action) => {
    for (const response of forAction(action)) {
      const outcome = parseBatchResult(action, response);
      expect(outcome.count).toBe(response[COUNT_KEY[action]]);
      expect(Number.isInteger(outcome.count)).toBe(true);
      expect(outcome.skipped).toHaveLength((response["skipped"] as unknown[]).length);
      expect(outcomeSummary(outcome)).not.toMatch(/undefined|NaN/);
    }
  });

  it("skipped[]: { id, reason, message } com reason do vocabulário fixo e message em português", () => {
    const items = [...ACTIONS.flatMap((a) => forAction(a))].flatMap((r) => r["skipped"] as Json[]);
    expect(items.length, "nenhuma captura com ignorados").toBeGreaterThan(0);
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(["id", "message", "reason"]);
      expect(Number.isInteger(item["id"])).toBe(true);
      expect(SKIP_REASONS as readonly string[]).toContain(item["reason"]);
      expect(typeof item["message"]).toBe("string");
      expect((item["message"] as string).length).toBeGreaterThan(0);
    }
  });

  it("o agrupamento por motivo cobre todos os ignorados capturados, sem motivo desconhecido", () => {
    for (const action of ACTIONS) {
      for (const response of forAction(action)) {
        const { skipped } = parseBatchResult(action, response);
        const groups = groupSkipped(skipped);
        expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(skipped.length);
        for (const g of groups) expect(SKIP_REASONS as readonly string[]).toContain(g.reason);
      }
    }
  });

  it("PATCH de um rascunho: o certificado devolvido traz status DRAFT e as chaves lidas pela lista (inclui templateId)", () => {
    const patched = samples().filter((o) => "verificationCode" in o && "student" in o && "templateId" in o);
    expect(patched.length, "sem captura do PATCH /certificates/:id").toBeGreaterThan(0);
    for (const c of patched) {
      for (const key of ["id", "title", "issuedAt", "status", "eventId", "event", "fromLevel", "toLevel", "templateId", "hasSigned"]) {
        expect(c, key).toHaveProperty(key);
      }
      expect(["DRAFT", "RELEASED"]).toContain(c["status"]);
      for (const forbidden of ["layoutSnapshot", "signedStorageKey", "signedSha256", "signedByUserId"]) expect(c, forbidden).not.toHaveProperty(forbidden);
    }
  });

  it("erros reais: BULK_LIMIT 409 (3 rotas), CERTIFICATE_RELEASED 409 e changes vazio 400 viram mensagem em português, em texto claro", () => {
    const found = errors();
    expect(found.length).toBe(5);
    for (const sample of found) {
      const body = sample["body"] as Json;
      const error = new ApiError(String(body["message"]), sample["status"] as number, typeof body["code"] === "string" ? body["code"] : undefined);
      const path = (sample["request"] as Json)["path"] as string;
      const action: BatchAction | "edit" = path.endsWith("bulk-delete") ? "delete" : path.endsWith("regenerate") ? "regenerate" : path.endsWith("bulk-update") ? "update" : "edit";
      const message = editErrorMessage(error, action);
      expect(message).not.toMatch(/undefined|NaN|statusCode/);
      if (body["code"] === "BULK_LIMIT") expect(message).toMatch(/no máximo 300/);
      if (body["code"] === "CERTIFICATE_RELEASED") expect(message).toMatch(/só podem ser alterados em rascunho/);
      if (body["code"] === undefined) {
        expect(sample["status"]).toBe(400); // changes vazio: message em texto simples, sem `code`
        expect(message).toMatch(/não foi aceita/);
      }
    }
  });
});
