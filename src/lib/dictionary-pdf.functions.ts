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

export const extractDictionaryFromPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        pdfUrl: z.string().url(),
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

    const pdfRes = await fetch(data.pdfUrl);
    if (!pdfRes.ok) {
      throw new Error(`Não foi possível ler o PDF enviado (HTTP ${pdfRes.status}).`);
    }
    const buf = Buffer.from(await pdfRes.arrayBuffer());
    if (buf.byteLength === 0) {
      throw new Error("O arquivo PDF está vazio.");
    }
    if (buf.byteLength > 20 * 1024 * 1024) {
      throw new Error("PDF muito grande (máximo 20 MB). Para arquivos maiores, use Importar Novo (CSV/JSON).");
    }

    const base64 = buf.toString("base64");
    const prompt = `Extraia TODOS os verbetes (palavras e traduções) deste dicionário em PDF para o idioma "${data.targetLanguage}".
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
- Não invente palavras que não estejam no PDF.
- Ignore cabeçalhos, rodapés e números de página.`;

    const aiRes = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        temperature: 0.1,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:application/pdf;base64,${base64}` },
              },
            ],
          },
        ],
      }),
    });

    if (!aiRes.ok) {
      const errText = await aiRes.text().catch(() => "");
      throw new Error(`Falha ao processar o PDF com IA (${aiRes.status}): ${errText.slice(0, 180)}`);
    }

    const content = await readChatContent(aiRes);
    const arr = extractJsonArrayFromText(content);
    if (!arr || arr.length === 0) {
      throw new Error(
        "Não foi possível extrair verbetes deste PDF automaticamente. Você também pode converter para CSV/JSON e usar a aba 'Importar Novo (Lote)'.",
      );
    }

    const parsed = parseDictionaryImport(JSON.stringify(arr), data.targetLanguage);
    return {
      entries: parsed.valid as DictionaryImportRow[],
      duplicatesRemoved: parsed.duplicatesInFile,
      errorsCount: parsed.errors.length,
    };
  });

