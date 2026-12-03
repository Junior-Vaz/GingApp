import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import type { Certificate } from "@/modules/certificados/certificate-utils";
import {
  NONE_VALUE,
  UnexpectedResponseError,
  deleteDescription,
  deleteTitle,
  describeChanges,
  draftToForm,
  editErrorMessage,
  emptyBulkEditForm,
  groupSkipped,
  outcomeSummary,
  parseBatchResult,
  regenerateBody,
  releasedIgnoredText,
  summarizeSelection,
  toSelected,
  validateBulkEdit,
  validateDraftEdit,
  type SelectedCertificate,
} from "@/modules/certificados/edicao";

const draft = (id: number): SelectedCertificate => ({ id, status: "DRAFT", studentName: `Aluno ${id}`, title: "T" });
const released = (id: number): SelectedCertificate => ({ id, status: "RELEASED", studentName: `Aluno ${id}`, title: "T" });

const cert: Certificate = {
  id: 1,
  studentId: 1,
  studentGraduationId: null,
  title: "Batizado 2026",
  issuedAt: "2026-12-05T00:00:00.000Z",
  verificationCode: "cabc123",
  fileUrl: null,
  templateId: 5,
  student: { id: 1, name: "Ana Souza" },
  status: "DRAFT",
  eventId: 7,
  event: { id: 7, title: "Batizado 2026", date: "2026-12-05T13:00:00.000Z" },
  toLevel: { id: 11, name: "Corda Verde e Amarela" },
};

describe("seleção: rascunhos × liberados e o teto de 300", () => {
  it("separa os ids dos rascunhos e conta os liberados (que são ignorados)", () => {
    const s = summarizeSelection([draft(1), released(2), draft(3), released(4), released(5)]);
    expect(s).toMatchObject({ total: 5, draftIds: [1, 3], draftCount: 2, releasedCount: 3, allIds: [1, 2, 3, 4, 5], overLimit: false });
    expect(releasedIgnoredText(3)).toBe("3 liberados serão ignorados");
    expect(releasedIgnoredText(1)).toBe("1 liberado será ignorado");
    expect(releasedIgnoredText(0)).toBe("");
  });

  it("300 cabe; 301 passa do teto (todos × só rascunhos)", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => draft(i + 1));
    expect(summarizeSelection(ids(300))).toMatchObject({ overLimit: false, draftsOverLimit: false });
    expect(summarizeSelection(ids(301))).toMatchObject({ overLimit: true, draftsOverLimit: true });
    const mixed = [...ids(250), ...Array.from({ length: 60 }, (_, i) => released(1000 + i))];
    expect(summarizeSelection(mixed)).toMatchObject({ overLimit: true, draftsOverLimit: false, draftCount: 250, releasedCount: 60 });
  });

  it("certificado antigo (sem status) conta como liberado", () => {
    const old: Certificate = { ...cert, status: undefined };
    expect(toSelected(old).status).toBe("RELEASED");
    expect(toSelected(cert)).toEqual({ id: 1, status: "DRAFT", studentName: "Ana Souza", title: "Batizado 2026" });
  });
});

describe("respostas do servidor lidas pelas chaves EXATAS (contrato §2)", () => {
  const skipped = [{ id: 9, reason: "RELEASED", message: "Certificado já liberado." }];

  it("updated / deleted / regenerated + skipped", () => {
    expect(parseBatchResult("update", { updated: 3, skipped })).toEqual({ action: "update", count: 3, skipped });
    expect(parseBatchResult("delete", { deleted: 0, skipped })).toEqual({ action: "delete", count: 0, skipped });
    expect(parseBatchResult("regenerate", { regenerated: 2, skipped: [] })).toEqual({ action: "regenerate", count: 2, skipped: [] });
  });

  it("chave da contagem errada ou formato inesperado: erro explícito, nunca undefined/NaN", () => {
    expect(() => parseBatchResult("update", { deleted: 1, skipped: [] })).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("delete", { deleted: "1", skipped: [] })).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("delete", { deleted: 1.5, skipped: [] })).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("delete", { deleted: -1, skipped: [] })).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("regenerate", { regenerated: 1 })).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("regenerate", { regenerated: 1, skipped: [{ id: "x", reason: "RELEASED" }] })).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("regenerate", null)).toThrow(UnexpectedResponseError);
    expect(() => parseBatchResult("regenerate", [])).toThrow(UnexpectedResponseError);
  });

  it("message ausente vira texto vazio (nunca undefined)", () => {
    expect(parseBatchResult("delete", { deleted: 0, skipped: [{ id: 1, reason: "NOT_FOUND" }] }).skipped[0]).toEqual({ id: 1, reason: "NOT_FOUND", message: "" });
  });
});

describe("resultado agrupado por motivo", () => {
  it("agrupa na ordem fixa dos motivos, em português; motivo novo usa a mensagem do servidor", () => {
    const groups = groupSkipped([
      { id: 5, reason: "TEMPLATE_INVALID", message: "x" },
      { id: 1, reason: "RELEASED", message: "" },
      { id: 2, reason: "DUPLICATE_EVENT", message: "" },
      { id: 3, reason: "RELEASED", message: "" },
      { id: 4, reason: "LEVEL_INVALID", message: "" },
      { id: 6, reason: "NOT_FOUND", message: "" },
      { id: 7, reason: "ALGO_NOVO", message: "Motivo novo do servidor." },
    ]);
    expect(groups.map((g) => [g.reason, g.label, g.items.map((i) => i.id)])).toEqual([
      ["RELEASED", "já liberados", [1, 3]],
      ["NOT_FOUND", "não encontrados", [6]],
      ["LEVEL_INVALID", "corda de outro sistema de graduação", [4]],
      ["DUPLICATE_EVENT", "aluno já tem certificado neste evento", [2]],
      ["TEMPLATE_INVALID", "modelo inválido", [5]],
      ["ALGO_NOVO", "Motivo novo do servidor.", [7]],
    ]);
    expect(groupSkipped([])).toEqual([]);
  });

  it("resumo com singular/plural e ignorados", () => {
    const one = [{ id: 1, reason: "RELEASED", message: "" }];
    expect(outcomeSummary({ action: "update", count: 3, skipped: [] })).toBe("3 certificados editados.");
    expect(outcomeSummary({ action: "update", count: 1, skipped: one })).toBe("1 certificado editado. 1 não foi alterado.");
    expect(outcomeSummary({ action: "delete", count: 2, skipped: [...one, ...one] })).toBe("2 rascunhos excluídos. 2 não foram excluídos.");
    expect(outcomeSummary({ action: "regenerate", count: 0, skipped: one })).toBe("Nenhum rascunho foi regenerado. 1 não foi regenerado.");
  });
});

describe("erros em português por code e status", () => {
  const err = (status: number, code?: string) => new ApiError("TEXTO TECNICO DO SERVIDOR", status, code);

  it("BULK_LIMIT, CERTIFICATE_RELEASED, 400, 403, 404, 429, 5xx, rede", () => {
    expect(editErrorMessage(err(409, "BULK_LIMIT"), "update")).toMatch(/no máximo 300/);
    expect(editErrorMessage(err(409, "CERTIFICATE_RELEASED"), "edit")).toMatch(/já foi liberado.*só podem ser alterados em rascunho/);
    expect(editErrorMessage(err(409, "BULK_CONFLICT"), "update")).toMatch(/ao mesmo tempo.*tente de novo/);
    expect(editErrorMessage(err(400), "edit")).toMatch(/mesmo sistema de graduação/);
    expect(editErrorMessage(err(400), "update")).toMatch(/evento, corda ou modelo inválido/);
    expect(editErrorMessage(err(403), "delete")).toMatch(/permissão/);
    expect(editErrorMessage(err(404), "edit")).toMatch(/não encontrado/);
    expect(editErrorMessage(err(429), "regenerate")).toMatch(/Aguarde um minuto/);
    expect(editErrorMessage(err(500), "update")).toMatch(/servidor não conseguiu/);
    expect(editErrorMessage(err(503), "update")).toMatch(/servidor não conseguiu/);
    expect(editErrorMessage(new TypeError("fetch"), "delete")).toMatch(/Sem conexão/);
    expect(editErrorMessage(new Error("x"), "regenerate")).toBe("Não foi possível regenerar os rascunhos.");
    expect(editErrorMessage(new Error("x"), "delete")).toBe("Não foi possível excluir os rascunhos.");
  });

  it("nunca repete o texto técnico do servidor", () => {
    for (const status of [400, 403, 404, 409, 418, 429, 500]) {
      expect(editErrorMessage(err(status), "update"), String(status)).not.toContain("TECNICO");
    }
  });
});

describe("editar em lote: só o que foi marcado vai em `changes`", () => {
  const withUse = (use: Partial<ReturnType<typeof emptyBulkEditForm>["use"]>, values: Partial<ReturnType<typeof emptyBulkEditForm>> = {}) => ({
    ...emptyBulkEditForm(),
    ...values,
    use: { ...emptyBulkEditForm().use, ...use },
  });

  it("nada marcado: inválido e `changes` vazio", () => {
    const v = validateBulkEdit(withUse({}, { title: "Ignorado", issuedAt: "2026-01-01" }));
    expect(v).toMatchObject({ changes: {}, marked: 0, valid: false });
  });

  it("cada campo marcado entra com o tipo certo; null limpa evento e corda", () => {
    expect(validateBulkEdit(withUse({ title: true }, { title: "  Batizado 2026  " })).changes).toEqual({ title: "Batizado 2026" });
    expect(validateBulkEdit(withUse({ issuedAt: true }, { issuedAt: "2026-12-05" })).changes).toEqual({ issuedAt: "2026-12-05" });
    expect(validateBulkEdit(withUse({ eventId: true }, { eventId: "7" })).changes).toEqual({ eventId: 7 });
    expect(validateBulkEdit(withUse({ eventId: true }, { eventId: NONE_VALUE })).changes).toEqual({ eventId: null });
    expect(validateBulkEdit(withUse({ toLevelId: true }, { toLevelId: "11" })).changes).toEqual({ toLevelId: 11 });
    expect(validateBulkEdit(withUse({ toLevelId: true }, { toLevelId: NONE_VALUE })).changes).toEqual({ toLevelId: null });
    expect(validateBulkEdit(withUse({ templateId: true }, { templateId: "6" })).changes).toEqual({ templateId: 6 });
    const all = validateBulkEdit(withUse({ title: true, issuedAt: true, eventId: true, toLevelId: true, templateId: true }, { title: "T2", issuedAt: "2026-01-02", eventId: "7", toLevelId: NONE_VALUE, templateId: "6" }));
    expect(all.valid).toBe(true);
    expect(all.changes).toEqual({ title: "T2", issuedAt: "2026-01-02", eventId: 7, toLevelId: null, templateId: 6 });
  });

  it("campo marcado sem valor válido bloqueia (título curto/longo, data inválida, evento/corda/modelo não escolhidos)", () => {
    expect(validateBulkEdit(withUse({ title: true }, { title: " a " })).errors.title).toMatch(/mínimo 2/);
    expect(validateBulkEdit(withUse({ title: true }, { title: "x".repeat(121) })).errors.title).toMatch(/até 120/);
    expect(validateBulkEdit(withUse({ title: true }, { title: "x".repeat(120) })).valid).toBe(true);
    expect(validateBulkEdit(withUse({ issuedAt: true }, { issuedAt: "" })).errors.issuedAt).toBeDefined();
    expect(validateBulkEdit(withUse({ issuedAt: true }, { issuedAt: "2026-02-30" })).errors.issuedAt).toBeDefined();
    expect(validateBulkEdit(withUse({ eventId: true }, { eventId: "" })).errors.eventId).toBeDefined();
    expect(validateBulkEdit(withUse({ toLevelId: true }, { toLevelId: "" })).errors.toLevelId).toBeDefined();
    expect(validateBulkEdit(withUse({ templateId: true }, { templateId: "" })).errors.templateId).toBeDefined();
    // um marcado válido + um marcado inválido = não envia
    expect(validateBulkEdit(withUse({ title: true, eventId: true }, { title: "Ok", eventId: "" })).valid).toBe(false);
    // campo com erro mas DESMARCADO não atrapalha
    expect(validateBulkEdit(withUse({ title: true }, { title: "Ok", eventId: "" })).valid).toBe(true);
  });

  it("resumo legível do que será aplicado", () => {
    const lines = describeChanges(
      { title: "T", issuedAt: "2026-12-05", eventId: null, toLevelId: 11, templateId: 6 },
      { event: () => "Batizado", level: () => "Sistema — Verde", template: () => "Azul" },
      (iso) => iso.split("-").reverse().join("/"),
    );
    expect(lines).toEqual([
      "Título → T",
      "Data de emissão → 05/12/2026",
      "Evento → Sem evento",
      "Corda destino → Sistema — Verde",
      "Modelo → Azul (o desenho é refeito)",
    ]);
  });
});

describe("regenerar: corpo do POST", () => {
  it("sem modelo escolhido não manda templateId; recalculateLevels sempre explícito", () => {
    expect(regenerateBody([1, 2], "", true)).toEqual({ ids: [1, 2], recalculateLevels: true });
    expect(regenerateBody([1], "6", false)).toEqual({ ids: [1], templateId: 6, recalculateLevels: false });
  });
});

describe("editar UM rascunho: só o que mudou", () => {
  it("sem mudança: nada a enviar e botão desabilitado", () => {
    const v = validateDraftEdit(cert, draftToForm(cert));
    expect(v).toEqual({ patch: {}, errors: {}, valid: false });
  });

  it("título com espaços iguais ao original não conta como mudança", () => {
    expect(validateDraftEdit(cert, { ...draftToForm(cert), title: "  Batizado 2026 " }).patch).toEqual({});
  });

  it("cada campo alterado entra sozinho no PATCH", () => {
    const base = draftToForm(cert);
    expect(validateDraftEdit(cert, { ...base, title: "Outro" }).patch).toEqual({ title: "Outro" });
    expect(validateDraftEdit(cert, { ...base, issuedAt: "2026-12-06" }).patch).toEqual({ issuedAt: "2026-12-06" });
    expect(validateDraftEdit(cert, { ...base, eventId: NONE_VALUE }).patch).toEqual({ eventId: null });
    expect(validateDraftEdit(cert, { ...base, eventId: "8" }).patch).toEqual({ eventId: 8 });
    expect(validateDraftEdit(cert, { ...base, toLevelId: NONE_VALUE }).patch).toEqual({ toLevelId: null });
    expect(validateDraftEdit(cert, { ...base, toLevelId: "12" }).patch).toEqual({ toLevelId: 12 });
    expect(validateDraftEdit(cert, { ...base, templateId: "6" }).patch).toEqual({ templateId: 6 });
    expect(validateDraftEdit(cert, { ...base, fileUrl: "https://x.com/a.pdf" }).patch).toEqual({ fileUrl: "https://x.com/a.pdf" });
  });

  it("modelo igual ao atual não é reenviado; link esvaziado vai como null", () => {
    const base = draftToForm(cert);
    expect(validateDraftEdit(cert, { ...base, templateId: "5" }).patch).toEqual({});
    const withFile: Certificate = { ...cert, fileUrl: "https://x.com/a.pdf" };
    expect(validateDraftEdit(withFile, { ...draftToForm(withFile), fileUrl: "" }).patch).toEqual({ fileUrl: null });
  });

  it("título curto, data vazia/inválida e link inválido bloqueiam", () => {
    const base = draftToForm(cert);
    expect(validateDraftEdit(cert, { ...base, title: "a" })).toMatchObject({ valid: false, errors: { title: expect.stringMatching(/mínimo 2/) } });
    expect(validateDraftEdit(cert, { ...base, issuedAt: "" }).errors.issuedAt).toMatch(/vazia/);
    expect(validateDraftEdit(cert, { ...base, issuedAt: "2026-13-01" }).errors.issuedAt).toBeDefined();
    expect(validateDraftEdit(cert, { ...base, fileUrl: "nao-e-url" }).errors.fileUrl).toBeDefined();
    // um erro bloqueia mesmo com outra mudança válida
    expect(validateDraftEdit(cert, { ...base, title: "a", eventId: "8" }).valid).toBe(false);
  });

  it("rascunho sem evento/corda parte de 'sem evento'/'sem corda'; sem evento continua sem evento = sem mudança", () => {
    const bare: Certificate = { ...cert, eventId: null, event: null, toLevel: null };
    const base = draftToForm(bare);
    expect(base).toMatchObject({ eventId: NONE_VALUE, toLevelId: NONE_VALUE });
    expect(validateDraftEdit(bare, base).patch).toEqual({});
    expect(validateDraftEdit(bare, { ...base, eventId: "7" }).patch).toEqual({ eventId: 7 });
  });
});

describe("textos da exclusão", () => {
  it("título e descrição com contagens e liberados mantidos", () => {
    expect(deleteTitle(1)).toBe("Excluir 1 rascunho?");
    expect(deleteTitle(5)).toBe("Excluir 5 rascunhos?");
    expect(deleteDescription(5, 2)).toBe("Não dá para desfazer. Os arquivos assinados enviados para estes rascunhos também são apagados. 2 liberados serão mantidos.");
    expect(deleteDescription(1, 1)).toContain("1 liberado será mantido");
    expect(deleteDescription(3, 0)).not.toContain("mantido");
  });
});
