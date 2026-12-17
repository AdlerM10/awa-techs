import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { readChatContent, safeJsonParse } from "@/lib/ai-response.server";
import { parseDictionaryImport, type DictionaryImportRow } from "@/lib/dictionary-import";

async function assertAdmin(ctx: { supabase: any; userId: string }) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Error("Acesso negado");
}

function extractJsonArrayFromText(raw: string): unknown[] | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  const direct = safeJsonParse<unknown>(trimmed);
  if (Array.isArray(direct)) return direct;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const parsed = safeJsonParse<unknown>(fenced[1].trim());
    if (Array.isArray(parsed)) return parsed;
  }

  const start = trimmed.indexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start !== -1 && end > start) {
    const parsed = safeJsonParse<unknown>(trimmed.slice(start, end + 1));
    if (Array.isArray(parsed)) return parsed;
  }
  return null;
}

function splitTextIntoChunks(text: string, maxChars = 12000): string[] {
  const lines = text.split(/\r?\n/);
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    if (current.length + line.length + 1 > maxChars && current.trim()) {
      chunks.push(current);
      current = line;
    } else {
      current += (current ? "\n" : "") + line;
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

export const extractDictionaryFromPdfText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        text: z.string().min(10),
        targetLanguage: z.string().min(1),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);

    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) {
      throw new Error("LOVABLE_API_KEY não configurada no servidor.");
    }

    const chunks = splitTextIntoChunks(data.text, 12000).slice(0, 12);
    const allRawItems: unknown[] = [];

    for (const chunk of chunks) {
      const prompt = `Extraia TODOS os verbetes (palavras e traduções) do texto de dicionário abaixo para o idioma "${data.targetLanguage}".
Responda EXCLUSIVAMENTE com um array JSON válido neste formato:
[
  {
    "term_indigenous": "palavra indígena",
    "term_pt": "tradução em português",
    "category": "Geral",
    "pronunciation": "",
    "example": ""
  }
]
Regras:
- Preserve exatamente a grafia original das palavras indígenas e traduções.
- Não invente palavras que não estejam no texto.
- Ignore cabeçalhos, rodapés, prefácios e números de página.

TEXTO DO DICIONÁRIO:
${chunk}`;

      const aiRes = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          temperature: 0.1,
          messages: [{ role: "user", content: prompt }],
        }),
      });

      if (!aiRes.ok) {
        const errText = await aiRes.text().catch(() => "");
        throw new Error(`Falha ao processar texto do PDF com IA (${aiRes.status}): ${errText.slice(0, 180)}`);
      }

      const content = await readChatContent(aiRes);
      const arr = extractJsonArrayFromText(content);
      if (arr && arr.length > 0) {
        allRawItems.push(...arr);
      }
    }

    if (allRawItems.length === 0) {
      throw new Error(
        "Não foi possível identificar verbetes neste PDF. Verifique se o PDF tem texto selecionável (não é apenas imagem escaneada) ou use 'Importar Novo (Lote)' com CSV/JSON.",
      );
    }

    const parsed = parseDictionaryImport(JSON.stringify(allRawItems), data.targetLanguage);
    return {
      entries: parsed.valid as DictionaryImportRow[],
      duplicatesRemoved: parsed.duplicatesInFile,
      errorsCount: parsed.errors.length,
    };
  });
