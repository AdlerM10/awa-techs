export type DictionaryMeta = {
  id: string;
  name: string;
  language: string;
  description: string;
  source?: string;
  is_published: boolean;
  created_at: string;
};

export type DictionaryEntryRow = {
  id: string;
  term_indigenous: string;
  term_pt: string;
  language: string;
  category: string;
  pronunciation: string | null;
  example: string | null;
  audio_url: string | null;
  term_pt_en?: string | null;
  term_pt_es?: string | null;
  example_en?: string | null;
  example_es?: string | null;
};

export type DictionaryImportRow = {
  term_indigenous: string;
  term_pt: string;
  language: string;
  category: string;
  pronunciation: string | null;
  example: string | null;
  audio_url: string | null;
  term_pt_en: string | null;
  term_pt_es: string | null;
  example_en: string | null;
  example_es: string | null;
};

export type ImportParseError = {
  line: number;
  raw: string;
  reason: string;
};

export type ImportParseResult = {
  format: "json" | "csv" | "tsv" | "semicolon" | "empty";
  valid: DictionaryImportRow[];
  duplicatesInFile: number;
  duplicatesInDb: number;
  errors: ImportParseError[];
};

export function slugifyDictionaryId(value: string): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeDictionariesMeta(raw: unknown): DictionaryMeta[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DictionaryMeta[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name ?? "").trim();
    const language = String(obj.language ?? "").trim();
    if (!name || !language) continue;
    const id = slugifyDictionaryId(String(obj.id ?? language)) || slugifyDictionaryId(name);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      language,
      description: String(obj.description ?? "").trim(),
      source: obj.source ? String(obj.source).trim() : undefined,
      is_published: obj.is_published !== false,
      created_at: String(obj.created_at ?? new Date().toISOString()),
    });
  }
  return out;
}

export function makeEntryDedupKey(termIndigenous: string, termPt: string, language: string): string {
  return `${termIndigenous.trim().toLowerCase()}|${termPt.trim().toLowerCase()}|${language.trim().toLowerCase()}`;
}

function cleanCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function nullableCell(v: unknown): string | null {
  const s = cleanCell(v);
  return s.length > 0 ? s : null;
}

const FIELD_ALIASES: Record<string, keyof DictionaryImportRow> = {
  term_indigenous: "term_indigenous",
  indigena: "term_indigenous",
  "termo_indigena": "term_indigenous",
  "termo indigena": "term_indigenous",
  patxoha: "term_indigenous",
  "patxôhã": "term_indigenous",
  palavra: "term_indigenous",
  head: "term_indigenous",
  word: "term_indigenous",

  term_pt: "term_pt",
  portugues: "term_pt",
  "português": "term_pt",
  traducao: "term_pt",
  "tradução": "term_pt",
  "traducao_pt": "term_pt",
  significado: "term_pt",
  gloss: "term_pt",
  pt: "term_pt",

  category: "category",
  categoria: "category",
  tema: "category",

  pronunciation: "pronunciation",
  pronuncia: "pronunciation",
  "pronúncia": "pronunciation",
  fonetica: "pronunciation",
  "fonética": "pronunciation",

  example: "example",
  exemplo: "example",
  frase: "example",

  audio_url: "audio_url",
  audio: "audio_url",
  "áudio": "audio_url",

  term_pt_en: "term_pt_en",
  ingles: "term_pt_en",
  "inglês": "term_pt_en",
  en: "term_pt_en",
  english: "term_pt_en",

  term_pt_es: "term_pt_es",
  espanhol: "term_pt_es",
  es: "term_pt_es",
  spanish: "term_pt_es",

  example_en: "example_en",
  exemplo_en: "example_en",

  example_es: "example_es",
  exemplo_es: "example_es",
};

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
}

function mapHeaderToField(header: string): keyof DictionaryImportRow | null {
  const norm = normalizeHeaderKey(header);
  if (FIELD_ALIASES[norm]) return FIELD_ALIASES[norm];
  const noAccent = norm.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return FIELD_ALIASES[noAccent] ?? null;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(lines: string[]): { delimiter: string; format: "csv" | "tsv" | "semicolon" } {
  const sample = lines.slice(0, 5).join("\n");
  const tabs = (sample.match(/\t/g) || []).length;
  const semis = (sample.match(/;/g) || []).length;
  const commas = (sample.match(/,/g) || []).length;
  if (tabs >= semis && tabs >= commas && tabs > 0) return { delimiter: "\t", format: "tsv" };
  if (semis >= commas && semis > 0) return { delimiter: ";", format: "semicolon" };
  return { delimiter: ",", format: "csv" };
}

function buildRowFromObject(
  obj: Record<string, unknown>,
  targetLanguage: string,
): { row?: DictionaryImportRow; reason?: string } {
  const mapped: Partial<DictionaryImportRow> = {};
  for (const [k, v] of Object.entries(obj)) {
    const field = mapHeaderToField(k);
    if (!field) continue;
    if (field === "category") {
      mapped.category = cleanCell(v) || "Geral";
    } else if (field === "term_indigenous" || field === "term_pt") {
      mapped[field] = cleanCell(v);
    } else {
      (mapped as Record<string, unknown>)[field] = nullableCell(v);
    }
  }

  const termIndigenous = cleanCell(mapped.term_indigenous);
  const termPt = cleanCell(mapped.term_pt);
  if (!termIndigenous || !termPt) {
    return { reason: "Falta termo indígena ou tradução em português." };
  }

  return {
    row: {
      term_indigenous: termIndigenous,
      term_pt: termPt,
      language: targetLanguage.trim(),
      category: cleanCell(mapped.category) || "Geral",
      pronunciation: mapped.pronunciation ?? null,
      example: mapped.example ?? null,
      audio_url: mapped.audio_url ?? null,
      term_pt_en: mapped.term_pt_en ?? null,
      term_pt_es: mapped.term_pt_es ?? null,
      example_en: mapped.example_en ?? null,
      example_es: mapped.example_es ?? null,
    },
  };
}

/**
 * Parses JSON, CSV, TSV or semicolon-separated dictionary entries, validating
 * required fields and filtering duplicates both inside the file and against `existingKeys`.
 */
export function parseDictionaryImport(
  rawText: string,
  targetLanguage: string,
  existingKeys?: Set<string>,
): ImportParseResult {
  const trimmed = (rawText || "").replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    return { format: "empty", valid: [], duplicatesInFile: 0, duplicatesInDb: 0, errors: [] };
  }

  const lang = targetLanguage.trim();
  const seenInFile = new Set<string>();
  const valid: DictionaryImportRow[] = [];
  const errors: ImportParseError[] = [];
  let duplicatesInFile = 0;
  let duplicatesInDb = 0;

  // 1. JSON array or { entries: [...] }
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.entries)
          ? parsed.entries
          : Array.isArray(parsed?.words)
            ? parsed.words
            : null;

      if (!items) {
        return {
          format: "json",
          valid: [],
          duplicatesInFile: 0,
          duplicatesInDb: 0,
          errors: [{ line: 1, raw: trimmed.slice(0, 80), reason: "JSON deve ser uma lista [...] de palavras." }],
        };
      }

      items.forEach((item: unknown, idx: number) => {
        if (!item || typeof item !== "object") {
          errors.push({ line: idx + 1, raw: String(item), reason: "Item inválido (não é objeto)." });
          return;
        }
        const { row, reason } = buildRowFromObject(item as Record<string, unknown>, lang);
        if (!row) {
          errors.push({ line: idx + 1, raw: JSON.stringify(item).slice(0, 80), reason: reason || "Inválido." });
          return;
        }
        const key = makeEntryDedupKey(row.term_indigenous, row.term_pt, lang);
        if (seenInFile.has(key)) {
          duplicatesInFile++;
          return;
        }
        seenInFile.add(key);
        if (existingKeys?.has(key)) {
          duplicatesInDb++;
          return;
        }
        valid.push(row);
      });

      return { format: "json", valid, duplicatesInFile, duplicatesInDb, errors };
    } catch (err: any) {
      return {
        format: "json",
        valid: [],
        duplicatesInFile: 0,
        duplicatesInDb: 0,
        errors: [{ line: 1, raw: trimmed.slice(0, 80), reason: `JSON inválido: ${err?.message || "erro de sintaxe"}` }],
      };
    }
  }

  // 2. Delimited text (CSV / TSV / semicolon)
  const rawLines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const { delimiter, format } = detectDelimiter(rawLines);
  const firstCells = splitDelimitedLine(rawLines[0], delimiter);
  const mappedHeaders = firstCells.map(mapHeaderToField);
  const hasHeader = mappedHeaders.some((h) => h === "term_indigenous" || h === "term_pt");

  const startIdx = hasHeader ? 1 : 0;
  const positionalFields: (keyof DictionaryImportRow)[] = [
    "term_indigenous",
    "term_pt",
    "category",
    "pronunciation",
    "example",
    "term_pt_en",
    "term_pt_es",
  ];

  for (let i = startIdx; i < rawLines.length; i++) {
    const lineNum = i + 1;
    const rawLine = rawLines[i];
    const cells = splitDelimitedLine(rawLine, delimiter);
    if (cells.length < 2) {
      errors.push({ line: lineNum, raw: rawLine.slice(0, 80), reason: "Menos de 2 colunas encontradas." });
      continue;
    }

    const obj: Record<string, unknown> = {};
    for (let c = 0; c < cells.length; c++) {
      const key = hasHeader ? mappedHeaders[c] : positionalFields[c];
      if (key) obj[key] = cells[c];
    }

    const { row, reason } = buildRowFromObject(obj, lang);
    if (!row) {
      errors.push({ line: lineNum, raw: rawLine.slice(0, 80), reason: reason || "Linha inválida." });
      continue;
    }

    const key = makeEntryDedupKey(row.term_indigenous, row.term_pt, lang);
    if (seenInFile.has(key)) {
      duplicatesInFile++;
      continue;
    }
    seenInFile.add(key);
    if (existingKeys?.has(key)) {
      duplicatesInDb++;
      continue;
    }
    valid.push(row);
  }

  return { format, valid, duplicatesInFile, duplicatesInDb, errors };
}

export function exportDictionaryToCsv(entries: DictionaryEntryRow[]): string {
  const header = [
    "term_indigenous",
    "term_pt",
    "language",
    "category",
    "pronunciation",
    "example",
    "term_pt_en",
    "term_pt_es",
    "audio_url",
  ].join(";");
  const esc = (v: string | null | undefined) => {
    const s = (v ?? "").replace(/"/g, '""');
    return /[;"\n\r]/.test(s) ? `"${s}"` : s;
  };
  const lines = entries.map((e) =>
    [
      esc(e.term_indigenous),
      esc(e.term_pt),
      esc(e.language),
      esc(e.category),
      esc(e.pronunciation),
      esc(e.example),
      esc(e.term_pt_en),
      esc(e.term_pt_es),
      esc(e.audio_url),
    ].join(";"),
  );
  return [header, ...lines].join("\n");
}

export const SAMPLE_CSV_TEMPLATE = [
  "term_indigenous;term_pt;category;pronunciation;example;term_pt_en;term_pt_es",
  "Awê;Olá / Saudação de paz;Saudações;a-uê;Awê, meu parente!;Hello;Hola",
  "Txopai;Água;Natureza;txô-pai;A txopai do rio é sagrada.;Water;Agua",
].join("\n");

export const SAMPLE_JSON_TEMPLATE = JSON.stringify(
  [
    {
      term_indigenous: "Awê",
      term_pt: "Olá / Saudação de paz",
      category: "Saudações",
      pronunciation: "a-uê",
      example: "Awê, meu parente!",
      term_pt_en: "Hello",
      term_pt_es: "Hola",
    },
    {
      term_indigenous: "Txopai",
      term_pt: "Água",
      category: "Natureza",
      pronunciation: "txô-pai",
      example: "A txopai do rio é sagrada.",
      term_pt_en: "Water",
      term_pt_es: "Agua",
    },
  ],
  null,
  2,
);

