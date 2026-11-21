import { describe, expect, it } from "vitest";

/**
 * Conformidade com o backend REAL (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md §5/§5.1).
 * O backend gera `src/test/real-contract-certificados-preparacao.ts` (capturas de GET /certificates, GET /certificates/me,
 * GET /certificates/prepare/candidates e POST /certificates/bulk). ENQUANTO O ARQUIVO NÃO EXISTE, os testes ficam pulados
 * (`skip`) — não são verdes de verdade. Com o arquivo, descobrem as capturas pelo FORMATO (sem depender do nome do export).
 */
const modules = import.meta.glob<Record<string, unknown>>("./real-contract-certificados-preparacao.ts", { eager: true });
const fixture = Object.values(modules)[0];
const hasFixture = fixture !== undefined;

const CANDIDATE_KEYS = [
  "currentLevel",
  "existingCertificateId",
  "fullName",
  "name",
  "nickname",
  "participantStatus",
  "photo",
  "studentId",
  "suggestedNextLevel",
];
const CERTIFICATE_NEW_KEYS = ["status", "releasedAt", "eventId", "event", "fromLevel", "toLevel", "hasSigned", "signedAt", "signedKind"];
const FORBIDDEN_KEYS = ["signedStorageKey", "signedSha256", "signedByUserId", "layoutSnapshot"];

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
  for (const value of Object.values(fixture ?? {})) visit(value);
  return out;
}

describe.skipIf(!hasFixture)("contrato real da preparação de certificados (fixture do backend)", () => {
  it("candidatos: chaves exatamente as do §5 e corda no formato Rope", () => {
    const candidates = samples().filter((o) => "studentId" in o && "suggestedNextLevel" in o);
    expect(candidates.length).toBeGreaterThan(0);
    for (const c of candidates) {
      expect(Object.keys(c).sort()).toEqual(CANDIDATE_KEYS);
      for (const key of ["currentLevel", "suggestedNextLevel"]) {
        const rope = c[key];
        if (rope !== null) expect(Object.keys(rope as Json)).toEqual(expect.arrayContaining(["id", "name", "order", "style", "colors"]));
      }
    }
  });

  it("resposta de candidatos traz event, items e levels (com graduationSystemId)", () => {
    const responses = samples().filter((o) => Array.isArray(o["items"]) && Array.isArray(o["levels"]));
    expect(responses.length).toBeGreaterThan(0);
    for (const r of responses) {
      expect(r).toHaveProperty("event");
      for (const level of r["levels"] as Json[]) expect(level).toHaveProperty("graduationSystemId");
    }
  });

  it("certificados lidos: campos novos do §5.1 presentes e NUNCA os proibidos (chave do assinado, hash, snapshot)", () => {
    const certificates = samples().filter((o) => "verificationCode" in o && "student" in o);
    expect(certificates.length).toBeGreaterThan(0);
    for (const c of certificates) {
      for (const key of CERTIFICATE_NEW_KEYS) expect(c, key).toHaveProperty(key);
      for (const key of FORBIDDEN_KEYS) expect(c, key).not.toHaveProperty(key);
      expect(["DRAFT", "RELEASED"]).toContain(c["status"]);
      expect([null, "pdf", "image"]).toContain(c["signedKind"]);
    }
  });

  it("criação em lote: { created: [{id, studentId}], skipped: [{studentId, reason, message}] }", () => {
    const results = samples().filter((o) => Array.isArray(o["created"]) && Array.isArray(o["skipped"]));
    for (const r of results) {
      for (const c of r["created"] as Json[]) expect(Object.keys(c).sort()).toEqual(["id", "studentId"]);
      for (const s of r["skipped"] as Json[]) expect(Object.keys(s).sort()).toEqual(["message", "reason", "studentId"]);
    }
  });
});

