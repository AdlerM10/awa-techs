import { describe, expect, it } from "vitest";
import {
  exportDictionaryToCsv,
  makeEntryDedupKey,
  normalizeDictionariesMeta,
  parseDictionaryImport,
  slugifyDictionaryId,
} from "./dictionary-import";

describe("dictionary-import", () => {
  it("slugifies dictionary ids cleanly", () => {
    expect(slugifyDictionaryId("Dicionário Guarani Mbyá")).toBe("dicionario-guarani-mbya");
    expect(slugifyDictionaryId("  Patxôhã  ")).toBe("patxoha");
  });

  it("normalizes dictionaries_meta and removes invalid/duplicate items", () => {
    const res = normalizeDictionariesMeta([
      { name: "Guarani Mbyá", language: "Guarani Mbyá", description: "Teste" },
      { name: "Duplicado", language: "Guarani Mbyá" },
      { name: "", language: "Invalido" },
      null,
    ]);
    expect(res).toHaveLength(1);
    expect(res[0].id).toBe("guarani-mbya");
    expect(res[0].is_published).toBe(true);
  });

  it("parses semicolon CSV with headers, quotes, and deduplication", () => {
    const csv = [
      "term_indigenous;term_pt;category;pronunciation;example",
      'Awê;"Olá, meu amigo";Saudações;a-uê;Awê!',
      "Awê;Olá, meu amigo;Saudações;a-uê;Duplicado no arquivo",
      "Txopai;Água;Natureza;;",
      "SemTraducao;",
    ].join("\n");

    const existing = new Set([makeEntryDedupKey("Txopai", "Água", "Guarani")]);
    const parsed = parseDictionaryImport(csv, "Guarani", existing);

    expect(parsed.format).toBe("semicolon");
    expect(parsed.valid).toHaveLength(1);
    expect(parsed.valid[0]).toMatchObject({
      term_indigenous: "Awê",
      term_pt: "Olá, meu amigo",
      language: "Guarani",
      category: "Saudações",
      pronunciation: "a-uê",
      example: "Awê!",
    });
    expect(parsed.duplicatesInFile).toBe(1);
    expect(parsed.duplicatesInDb).toBe(1);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0].line).toBe(5);
  });

  it("parses JSON array with flexible field aliases and reports syntax errors", () => {
    const json = JSON.stringify([
      { indigena: "Kaa", portugues: "Mata", categoria: "Natureza", ingles: "Forest" },
      { indigena: "Incompleto" },
    ]);
    const res = parseDictionaryImport(json, "Tupi");
    expect(res.format).toBe("json");
    expect(res.valid).toHaveLength(1);
    expect(res.valid[0].term_pt_en).toBe("Forest");
    expect(res.errors).toHaveLength(1);

    const bad = parseDictionaryImport("[{broken", "Tupi");
    expect(bad.errors).toHaveLength(1);
  });

  it("exports entries to semicolon CSV", () => {
    const csv = exportDictionaryToCsv([
      {
        id: "1",
        term_indigenous: "Awê",
        term_pt: "Olá",
        language: "Patxôhã",
        category: "Saudações",
        pronunciation: "a-uê",
        example: null,
        audio_url: null,
      },
    ]);
    expect(csv).toContain("term_indigenous;term_pt;language;category");
    expect(csv).toContain("Awê;Olá;Patxôhã;Saudações;a-uê");
  });
});

