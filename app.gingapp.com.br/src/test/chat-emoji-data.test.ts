import { describe, expect, it } from "vitest";
import { EMOJI_CATEGORIES, searchEmojis } from "@/lib/chat/emoji-data";

const all = EMOJI_CATEGORIES.flatMap((c) => c.emojis);

describe("emoji-data: estrutura", () => {
  it("tem as categorias esperadas, todas com emojis", () => {
    expect(EMOJI_CATEGORIES.map((c) => c.id)).toEqual([
      "carinhas",
      "gestos",
      "coracoes",
      "festa",
      "animais",
      "comida",
      "objetos",
      "bandeiras",
    ]);
    for (const cat of EMOJI_CATEGORIES) {
      expect(cat.label.length, cat.id).toBeGreaterThan(0);
      expect(cat.emojis.length, cat.id).toBeGreaterThan(0);
    }
  });

  it("tem cerca de 300 emojis curados", () => {
    expect(all.length).toBeGreaterThanOrEqual(280);
    expect(all.length).toBeLessThanOrEqual(360);
  });

  it("todo emoji tem char, nome e palavras-chave preenchidos", () => {
    for (const e of all) {
      expect(e.char.length, e.name).toBeGreaterThan(0);
      expect(e.name.trim().length, e.char).toBeGreaterThan(0);
      expect(e.keywords.length, e.char).toBeGreaterThan(0);
      for (const k of e.keywords) expect(k.trim(), e.char).toBe(k);
    }
  });

  it("não tem emoji duplicado (nem entre categorias)", () => {
    const chars = all.map((e) => e.char);
    const dupes = chars.filter((c, i) => chars.indexOf(c) !== i);
    expect(dupes).toEqual([]);
  });

  it("não usa sequências ZWJ nem seletores de variação, exceto o coração vermelho", () => {
    const withSelectors = all.filter((e) => /‍|️|︎/.test(e.char)).map((e) => e.char);
    expect(withSelectors).toEqual(["❤️"]);
  });

  it("inclui os 6 de reação, os de capoeira/esporte/música e o Brasil", () => {
    const chars = new Set(all.map((e) => e.char));
    for (const c of ["👍", "❤️", "😂", "🔥", "👏", "😮", "🥋", "🎶", "🥁", "🎵", "🏆", "🥇", "🇧🇷", "🙏", "💪", "🤸", "🎉", "✨"]) {
      expect(chars.has(c), c).toBe(true);
    }
  });
});

describe("emoji-data: searchEmojis", () => {
  it("acha o coração por 'coracao' (sem acento) e por 'CORAÇÃO' (caixa/acento)", () => {
    expect(searchEmojis("coracao").map((r) => r.char)).toContain("❤️");
    expect(searchEmojis("CORAÇÃO").map((r) => r.char)).toContain("❤️");
  });

  it("acha as palmas por 'palma'", () => {
    expect(searchEmojis("palma").map((r) => r.char)).toContain("👏");
  });

  it("acha os termos do dia a dia em português", () => {
    expect(searchEmojis("fogo").map((r) => r.char)).toContain("🔥");
    expect(searchEmojis("joia").map((r) => r.char)).toContain("👍");
    expect(searchEmojis("obrigado").map((r) => r.char)).toContain("🙏");
    expect(searchEmojis("parabens").map((r) => r.char)).toContain("🎉");
    expect(searchEmojis("risada").map((r) => r.char)).toContain("😂");
    expect(searchEmojis("sorriso").map((r) => r.char)).toContain("😀");
    expect(searchEmojis("berimbau").length).toBe(0);
    expect(searchEmojis("capoeira").map((r) => r.char)).toContain("🥋");
  });

  it("ordena 'começa com' antes de 'contém'", () => {
    const res = searchEmojis("cora");
    expect(res[0]?.char).toBe("❤️"); // nome "coração" começa com "cora"
    const nameStarts = res.findIndex((r) => r.name.toLowerCase().startsWith("cora"));
    expect(nameStarts).toBe(0);
    // um resultado que só contém "cora" nas palavras-chave vem depois dos que começam no nome
    const lastNameStart = res.map((r) => r.name.toLowerCase().startsWith("cora")).lastIndexOf(true);
    const firstNotStart = res.findIndex((r) => !r.name.toLowerCase().startsWith("cora"));
    if (firstNotStart >= 0) expect(lastNameStart).toBeLessThan(firstNotStart);
  });

  it("busca vazia ou só com espaços devolve lista vazia; busca sem resultado também", () => {
    expect(searchEmojis("")).toEqual([]);
    expect(searchEmojis("   ")).toEqual([]);
    expect(searchEmojis("zzzxxqq")).toEqual([]);
  });

  it("limita a 60 resultados e não repete emoji", () => {
    const res = searchEmojis("a");
    expect(res.length).toBeLessThanOrEqual(60);
    expect(res.length).toBe(60);
    expect(new Set(res.map((r) => r.char)).size).toBe(res.length);
  });

  it("devolve só { char, name }", () => {
    const [first] = searchEmojis("palmas");
    expect(Object.keys(first!).sort()).toEqual(["char", "name"]);
  });
});
