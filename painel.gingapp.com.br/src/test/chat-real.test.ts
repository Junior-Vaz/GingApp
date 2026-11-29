import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import {
  chatErrorMessage,
  parseAuthor,
  parseEvidence,
  parseMessage,
  parseMessagesPage,
  parseMute,
  parseReport,
  parseReportsPage,
  parseSettings,
  parseSticker,
} from "@/modules/chat/api";
import { REAL_CHAT } from "./real-contract-chat";

/**
 * Conformidade com o backend REAL (docs/CONTRATO_CHAT.md §4 e §14). `real-contract-chat.ts` é a cópia, só reformatada, das
 * capturas do e2e do backend (`D:\tmp\chat-capture\*.json`). Estes testes conferem que os parsers do painel leem
 * EXATAMENTE as chaves do servidor e que nada vira `undefined`/`NaN`.
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const capture = (name: string): Json => {
  const entry = REAL_CHAT[name];
  if (!entry) throw new Error(`captura ausente: ${name}`);
  return entry;
};
const bodyOf = (name: string): unknown => capture(name)["body"];
const itemsOf = (name: string): Json[] => (bodyOf(name) as { items: Json[] }).items;

const REPORT_KEYS = [
  "author",
  "count",
  "deletedByAuthor",
  "evidence",
  "id",
  "messageId",
  "messageStatus",
  "note",
  "reason",
  "reportedAt",
  "snapshot",
  "status",
];
const AUTHOR_KEYS = ["name", "photo", "roleLabel", "userId"];
const MUTE_KEYS = ["createdAt", "mutedBy", "name", "photo", "reason", "until", "userId"];
const MESSAGE_KEYS = [
  "author",
  "body",
  "clientMsgId",
  "createdAt",
  "id",
  "mine",
  "reactions",
  "status",
  "sticker",
  "type",
];
const MODERATION_EXTRA = ["canHide", "canRestore", "deletedByAuthor", "evidence", "hiddenBy"];
const FORBIDDEN = [
  "reporterUserId",
  "reporter",
  "reportedBy",
  "email",
  "cpf",
  "document",
  "phone",
  "birthDate",
  "fullName",
  "password",
  "nickname",
];

const keysOf = (o: unknown): string[] => Object.keys(o as Json).sort();

function allKeys(o: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(o)) o.forEach((x) => allKeys(x, acc));
  else if (isObject(o))
    for (const [k, v] of Object.entries(o)) {
      acc.add(k);
      allKeys(v, acc);
    }
  return acc;
}

/** Nada vira `undefined`/`NaN`/`Infinity` depois do parser (`null` é um valor legítimo do contrato). */
function expectClean(value: unknown, path: string): void {
  if (Array.isArray(value)) return value.forEach((v, i) => expectClean(v, `${path}[${String(i)}]`));
  if (isObject(value))
    return Object.entries(value).forEach(([k, v]) => expectClean(v, `${path}.${k}`));
  expect(value, path).not.toBeUndefined();
  if (typeof value === "number") expect(Number.isFinite(value), path).toBe(true);
}

/** Toda `Message` das capturas (listas, `items`, criação, ocultar/apagar/restaurar), sem repetir objetos aninhados. */
function allMessages(): { name: string; raw: Json }[] {
  const out: { name: string; raw: Json }[] = [];
  for (const name of Object.keys(REAL_CHAT)) {
    const body = bodyOf(name);
    const candidates =
      isObject(body) && Array.isArray(body["items"]) ? (body["items"] as unknown[]) : [body];
    for (const raw of candidates)
      if (
        isObject(raw) &&
        "author" in raw &&
        "status" in raw &&
        "type" in raw &&
        "createdAt" in raw
      )
        out.push({ name, raw });
  }
  return out;
}

describe("contrato real do chat: configurações (§4.1)", () => {
  it.each(["settings", "settings-mestre", "settings-disabled"])(
    "%s: chaves do servidor e valores lidos sem perda",
    (name) => {
      const raw = bodyOf(name) as Json;
      expect(keysOf(raw)).toEqual([
        "bodyMax",
        "canModerate",
        "canPost",
        "canRead",
        "enabled",
        "isMestre",
        "muted",
        "mutedUntil",
        "poll",
        "reactions",
        "slowModeSeconds",
      ]);
      const parsed = parseSettings(raw);
      expect(parsed.enabled).toBe(raw["enabled"]);
      expect(parsed.slowModeSeconds).toBe(raw["slowModeSeconds"]);
      expect(parsed.isMestre).toBe(raw["isMestre"]);
      expectClean(parsed, name);
    },
  );

  it("chat desligado: enabled=false (o painel mostra o aviso) e slowModeSeconds continua um inteiro 0..60", () => {
    const parsed = parseSettings(bodyOf("settings-disabled"));
    expect(parsed.enabled).toBe(false);
    expect(parsed.slowModeSeconds).toBeGreaterThanOrEqual(0);
    expect(parsed.slowModeSeconds).toBeLessThanOrEqual(60);
  });
});

describe("contrato real do chat: denúncias (§4.4)", () => {
  it("cada linha tem EXATAMENTE as chaves do §4.4, autor mínimo e nunca o denunciante", () => {
    const items = itemsOf("moderation-reports");
    expect(items.length).toBeGreaterThan(0);
    for (const raw of items) {
      expect(keysOf(raw)).toEqual(REPORT_KEYS);
      expect(keysOf(raw["author"])).toEqual(AUTHOR_KEYS);
      expect(["OPEN", "DISMISSED", "ACTIONED"]).toContain(raw["status"]);
      expect(["PUBLISHED", "HIDDEN", "DELETED", null]).toContain(raw["messageStatus"]);
      expect(keysOf(raw["snapshot"])).toEqual(
        raw["snapshot"] && (raw["snapshot"] as Json)["type"] === "STICKER"
          ? ["stickerRef", "type"]
          : ["body", "type"],
      );
    }
    for (const key of allKeys(bodyOf("moderation-reports")))
      expect(FORBIDDEN, key).not.toContain(key);
  });

  it("parser: lê id, messageId, count, snapshot, autor, messageStatus e reportedAt como vieram", () => {
    const page = parseReportsPage(bodyOf("moderation-reports"));
    const items = itemsOf("moderation-reports");
    expect(page.items).toHaveLength(items.length);
    expect(page.nextCursor).toBeNull();
    page.items.forEach((parsed, i) => {
      const raw = items[i] as Json;
      expect(parsed.id).toBe(raw["id"]);
      expect(parsed.messageId).toBe(raw["messageId"]);
      expect(parsed.reason).toBe(raw["reason"]);
      expect(parsed.note).toBe(raw["note"]);
      expect(parsed.status).toBe(raw["status"]);
      expect(parsed.count).toBe(raw["count"]);
      expect(parsed.messageStatus).toBe(raw["messageStatus"]);
      expect(parsed.reportedAt).toBe(raw["reportedAt"]);
      expect(parsed.snapshot.body).toBe((raw["snapshot"] as Json)["body"] ?? null);
      expect(parsed.author).toEqual(parseAuthor(raw["author"]));
      expect(parsed.author.name).toBe((raw["author"] as Json)["name"]);
      expectClean(parsed, "report");
    });
  });

  it("figurinha denunciada (snapshot só com stickerRef) e mensagem purgada (messageStatus null) viram valores válidos", () => {
    const base = itemsOf("moderation-reports")[0] as Json;
    const sticker = parseReport({
      ...base,
      snapshot: { type: "STICKER", stickerRef: "custom:93" },
    });
    expect(sticker.snapshot).toEqual({ type: "STICKER", body: null, stickerRef: "custom:93" });
    const gone = parseReport({ ...base, messageStatus: null });
    expect(gone.messageStatus).toBeNull();
    expectClean(sticker, "sticker");
    expectClean(gone, "gone");
  });
});

describe("contrato real do chat: silenciados (§4.4)", () => {
  it("GET /chat/mutes e POST /chat/mutes: chaves do §4.4 e `mutedBy.name`", () => {
    const list = bodyOf("mutes") as Json[];
    expect(Array.isArray(list)).toBe(true);
    for (const raw of [...list, bodyOf("mute-create") as Json]) {
      expect(keysOf(raw)).toEqual(MUTE_KEYS);
      const parsed = parseMute(raw);
      expect(parsed.userId).toBe(raw["userId"]);
      expect(parsed.name).toBe(raw["name"]);
      expect(parsed.until).toBe(raw["until"]);
      expect(parsed.reason).toBe(raw["reason"]);
      expect(parsed.mutedByName).toBe((raw["mutedBy"] as Json)["name"]);
      expect(parsed.createdAt).toBe(raw["createdAt"]);
      expectClean(parsed, "mute");
    }
    for (const key of allKeys(list)) expect(FORBIDDEN, key).not.toContain(key);
  });
});

describe("contrato real do chat: figurinhas do grupo (§4.5)", () => {
  it("lista pública: {id,label,url}; criação: {id,label,url,sortOrder,active}", () => {
    const list = bodyOf("stickers") as Json[];
    expect(list.length).toBeGreaterThan(0);
    for (const raw of list) {
      expect(keysOf(raw)).toEqual(["id", "label", "url"]);
      const parsed = parseSticker(raw);
      expect(parsed).toMatchObject({
        id: raw["id"],
        label: raw["label"],
        url: raw["url"],
        active: true,
        sortOrder: null,
      });
      expect(parsed.url).toMatch(/^\/api\/uploads\/[0-9a-f-]{36}\.webp$/);
      expectClean(parsed, "sticker");
    }
    const created = bodyOf("sticker-create") as Json;
    expect(keysOf(created)).toEqual(["active", "id", "label", "sortOrder", "url"]);
    const parsed = parseSticker(created);
    expect(parsed).toMatchObject({
      id: created["id"],
      label: "Axé do grupo",
      url: created["url"],
      active: true,
      sortOrder: 0,
    });
  });
});

describe("contrato real do chat: mensagens (§4.2) e histórico de moderação (§4.4)", () => {
  it("moderation-messages: Message + hiddenBy/canHide/canRestore, nextCursor texto, sem perda no parser", () => {
    const items = itemsOf("moderation-messages");
    expect(items.length).toBe(8);
    const cursor = (bodyOf("moderation-messages") as Json)["nextCursor"];
    expect(typeof cursor).toBe("string");
    const page = parseMessagesPage(bodyOf("moderation-messages"));
    expect(page.nextCursor).toBe(cursor);
    page.items.forEach((parsed, i) => {
      const raw = items[i] as Json;
      expect(keysOf(raw)).toEqual([...MESSAGE_KEYS, ...MODERATION_EXTRA].sort());
      expect(parsed.id).toBe(raw["id"]);
      expect(parsed.body).toBe(raw["body"]);
      expect(parsed.status).toBe(raw["status"]);
      expect(parsed.hiddenBy).toBe(raw["hiddenBy"]);
      expect(parsed.canHide).toBe(raw["canHide"]);
      expect(parsed.canRestore).toBe(raw["canRestore"]);
      expect(typeof parsed.canHide).toBe("boolean");
      expect(typeof parsed.canRestore).toBe("boolean");
      expectClean(parsed, "message");
    });
  });

  it("toda Message capturada (ao vivo, before, criação, oculta, apagada, restaurada) é lida sem perda", () => {
    const messages = allMessages();
    expect(messages.length).toBeGreaterThan(40);
    for (const { name, raw } of messages) {
      const parsed = parseMessage(raw);
      const label = `${name}#${String(raw["id"])}`;
      expect(parsed.id, label).toBe(raw["id"]);
      expect(parsed.type, label).toBe(raw["type"]);
      expect(parsed.status, label).toBe(raw["status"]);
      expect(parsed.body, label).toBe(raw["body"]);
      expect(parsed.mine, label).toBe(raw["mine"]);
      expect(parsed.createdAt, label).toBe(raw["createdAt"]);
      expect(parsed.author, label).toEqual(parseAuthor(raw["author"]));
      if (raw["status"] !== "PUBLISHED") {
        expect(parsed.body, label).toBeNull();
        expect(parsed.sticker, label).toBeNull();
        expect(parsed.author.roleLabel, label).toBeNull();
      }
      if (isObject(raw["sticker"])) {
        expect(parsed.sticker?.ref, label).toBe(raw["sticker"]["ref"]);
        expect(parsed.sticker?.kind, label).toBe(raw["sticker"]["kind"]);
        expect(parsed.sticker?.url ?? null, label).toBe(raw["sticker"]["url"] ?? null);
        expect(parsed.sticker?.label ?? null, label).toBe(raw["sticker"]["label"] ?? null);
      }
      expectClean(parsed, label);
    }
    for (const key of allKeys(messages.map((m) => m.raw)))
      expect(FORBIDDEN, key).not.toContain(key);
  });

  it("figurinha do grupo excluída (url e label nulos) e `hiddenBy` desconhecido viram valores válidos", () => {
    const base = itemsOf("moderation-messages")[0] as Json;
    const orphan = parseMessage({
      ...base,
      type: "STICKER",
      body: null,
      sticker: { ref: "custom:12", kind: "custom", url: null, label: null },
    });
    expect(orphan.sticker).toEqual({
      ref: "custom:12",
      kind: "custom",
      key: null,
      url: null,
      label: null,
    });
    expect(parseMessage({ ...base, hiddenBy: "OUTRO" }).hiddenBy).toBeNull();
    expectClean(orphan, "orphan");
  });
});

describe("contrato real do chat: evidência da mensagem apagada pelo autor (§14, itens 17 e 18)", () => {
  const EVIDENCE_CAPTURES = [
    "moderation-messages",
    "moderation-messages-deleted-by-author",
    "moderation-reports",
    "moderation-reports-deleted-by-author",
  ];

  it("a evidência só existe nas 4 capturas de moderação (nunca em mensagens, janela ao vivo, criação ou apagar)", () => {
    for (const name of Object.keys(REAL_CHAT))
      expect(allKeys(bodyOf(name)).has("evidence"), name).toBe(EVIDENCE_CAPTURES.includes(name));
    // A própria mensagem apagada, vista por quem não modera, segue sem corpo e sem figurinha.
    const deleted = bodyOf("message-deleted") as Json;
    expect(deleted["status"]).toBe("DELETED");
    expect(deleted["body"]).toBeNull();
    expect(deleted["sticker"]).toBeNull();
  });

  it("moderation-messages-deleted-by-author: deletedByAuthor=true e evidência de texto e de figurinha lidas sem perda", () => {
    const items = itemsOf("moderation-messages-deleted-by-author");
    expect(items.length).toBeGreaterThanOrEqual(2);
    const page = parseMessagesPage(bodyOf("moderation-messages-deleted-by-author"));
    page.items.forEach((parsed, i) => {
      const raw = items[i] as Json;
      expect(keysOf(raw)).toEqual([...MESSAGE_KEYS, ...MODERATION_EXTRA].sort());
      expect(raw["status"]).toBe("DELETED");
      expect(raw["body"]).toBeNull();
      expect(parsed.deletedByAuthor).toBe(true);
      const evidence = raw["evidence"] as Json;
      expect(parsed.evidence).toEqual({
        type: evidence["type"],
        body: evidence["body"] ?? null,
        stickerRef: evidence["stickerRef"] ?? null,
      });
      expect(keysOf(evidence)).toEqual(
        evidence["type"] === "STICKER" ? ["stickerRef", "type"] : ["body", "type"],
      );
      expectClean(parsed, "message");
    });
    expect(page.items.map((m) => m.evidence?.type).sort()).toEqual(["STICKER", "TEXT"]);
  });

  it("moderation-reports-deleted-by-author: cada linha com deletedByAuthor/evidence e messageStatus DELETED", () => {
    const items = itemsOf("moderation-reports-deleted-by-author");
    const page = parseReportsPage(bodyOf("moderation-reports-deleted-by-author"));
    expect(page.items).toHaveLength(items.length);
    page.items.forEach((parsed, i) => {
      const raw = items[i] as Json;
      expect(keysOf(raw)).toEqual(REPORT_KEYS);
      expect(parsed.messageStatus).toBe("DELETED");
      expect(parsed.deletedByAuthor).toBe(true);
      expect(parsed.evidence).not.toBeNull();
      expectClean(parsed, "report");
    });
  });

  it("evidência ausente ou nula vira null (e deletedByAuthor ausente vira false)", () => {
    const raw = itemsOf("moderation-messages")[0] as Json;
    const parsed = parseMessage({ ...raw, evidence: undefined, deletedByAuthor: undefined });
    expect(parsed.evidence).toBeNull();
    expect(parsed.deletedByAuthor).toBe(false);
    expect(parseEvidence(null)).toBeNull();
    expect(parseEvidence({ type: "STICKER", stickerRef: "builtin:uau" })).toEqual({
      type: "STICKER",
      body: null,
      stickerRef: "builtin:uau",
    });
  });
});

describe("contrato real do chat: erros por code", () => {
  const errors = Object.keys(REAL_CHAT).filter((n) => n.startsWith("error-"));

  it("há capturas de erro e todas trazem {statusCode, error, code, message}", () => {
    expect(errors.length).toBeGreaterThanOrEqual(9);
    for (const name of errors) {
      const raw = bodyOf(name) as Json;
      expect(keysOf(raw), name).toEqual(
        expect.arrayContaining(["code", "error", "message", "statusCode"]),
      );
      expect(typeof raw["code"], name).toBe("string");
    }
  });

  it("chatErrorMessage devolve texto em português para cada erro real; os códigos mapeados não repassam a mensagem crua", () => {
    const mapped = [
      "CHAT_DISABLED",
      "CHAT_FORBIDDEN",
      "CHAT_MODERATION_NOT_ALLOWED",
      "CHAT_STICKER_LIMIT",
      "CHAT_TOO_MANY_REQUESTS",
    ];
    for (const name of errors) {
      const raw = bodyOf(name) as Json;
      const text = chatErrorMessage(
        new ApiError(String(raw["message"]), Number(raw["statusCode"]), String(raw["code"])),
      );
      expect(text.length, name).toBeGreaterThan(10);
      if (mapped.includes(String(raw["code"]))) expect(text, name).not.toBe(raw["message"]);
    }
    expect(errors.map((n) => (bodyOf(n) as Json)["code"])).toEqual(expect.arrayContaining(mapped));
  });
});
