import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { makeEntryDedupKey, type DictionaryImportRow } from "@/lib/dictionary-import";

if (typeof window !== "undefined") {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
}

/**
 * Extrai o texto de todas as páginas de um arquivo PDF no navegador,
 * preservando quebras de linha aproximadas pela coordenada Y.
 */
export async function extractTextFromPdfFile(file: File): Promise<{
  text: string;
  numPages: number;
}> {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pages: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = "";
    let lastY: number | null = null;

    for (const item of content.items as Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>) {
      const str = item.str ?? "";
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5] ?? 0) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && str && !currentLine.endsWith(" ") && !str.startsWith(" ") ? " " : "") + str;
      }
      if (item.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = "";
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    if (lines.length > 0) {
      pages.push(lines.join("\n"));
    }
  }

  return {
    text: pages.join("\n\n"),
    numPages: pdf.numPages,
  };
}

/**
 * Faz o parse determinístico (sem IA / sem chave externa) de texto extraído de PDFs de dicionário.
 * Suporta linhas no formato `termo - tradução`, `termo – tradução`, `termo = tradução`, `termo : tradução`,
 * além de quebras de linha no meio do verbete.
 */
export function parsePdfDictionaryText(
  rawText: string,
  targetLanguage: string,
  direction: "pt-left" | "ind-left" = "pt-left",
): { entries: DictionaryImportRow[]; duplicatesRemoved: number } {
  const lang = targetLanguage.trim() || "Patxôhã";
  const rawLines = (rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Junta linhas quebradas (ex: "alcool, cachaça -" + "mipab'heb")
  const mergedLines: string[] = [];
  for (const line of rawLines) {
    if (
      /^e-mail:/i.test(line) ||
      /^coordenação/i.test(line) ||
      /^[A-ZÁÉÍÓÚÂÊÔÃÕ]{1}$/.test(line) ||
      /^\d+$/.test(line)
    ) {
      continue;
    }
    const prev = mergedLines[mergedLines.length - 1];
    if (
      prev &&
      (/[-–:=]\s*$/.test(prev) || /,\s*$/.test(prev)) &&
      !/[-–:=]/.test(line) &&
      line.length < 60
    ) {
      mergedLines[mergedLines.length - 1] = `${prev} ${line}`;
    } else {
      mergedLines.push(line);
    }
  }

  const seen = new Set<string>();
  const entries: DictionaryImportRow[] = [];
  let duplicatesRemoved = 0;

  for (const line of mergedLines) {
    if (line.length > 140) continue; // ignora parágrafos longos de gramática/introdução
    if (/^(ex[:.]|obs[:.]|regra|nota|singular|plural|futuro|aumentativo|diminutivo)/i.test(line)) continue;
    if (/^\d+[-.)]\s/.test(line) && line.length > 60) continue;

    // Prioriza separadores com espaço, depois hífens sem espaço
    const match =
      line.match(/^(.+?)\s+[–—-]\s+(.+)$/) ||
      line.match(/^(.+?)\s*[–—]\s*(.+)$/) ||
      line.match(/^(.+?)\s+[=:]\s+(.+)$/) ||
      line.match(/^([^-–—]{2,45}?)\s*-\s*([^-–—]{2,60})$/);

    if (!match) continue;
    const left = match[1].trim().replace(/^[-•\d.)\s]+/, "").trim();
    const right = match[2].trim();

    if (!left || !right || left.length > 70 || right.length > 70) continue;
    if (/@/.test(left) || /@/.test(right)) continue;

    const term_pt = direction === "pt-left" ? left : right;
    const term_indigenous = direction === "pt-left" ? right : left;

    const key = makeEntryDedupKey(term_indigenous, term_pt, lang);
    if (seen.has(key)) {
      duplicatesRemoved++;
      continue;
    }
    seen.add(key);

    entries.push({
      term_indigenous,
      term_pt,
      language: lang,
      category: "Geral",
      pronunciation: null,
      example: null,
      audio_url: null,
      term_pt_en: null,
      term_pt_es: null,
      example_en: null,
      example_es: null,
    });
  }

  return { entries, duplicatesRemoved };
}
