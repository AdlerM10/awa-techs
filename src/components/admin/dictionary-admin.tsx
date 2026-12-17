import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getSiteConfig, updateSiteConfig } from "@/lib/admin-layout.functions";
import { toast } from "sonner";
import {
  Save,
  Plus,
  Trash2,
  Search,
  Download,
  Upload,
  Loader2,
  BookMarked,
  FileSpreadsheet,
  FileJson,
  CheckCircle2,
  AlertTriangle,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  FileText,
} from "lucide-react";
import { Field, Input, Textarea, Btn, Card, UploadOrUrl } from "./ui";
import { extractTextFromPdfFile, parsePdfDictionaryText } from "@/lib/pdf-text";
import { TRILHAS_SEED_WORDS } from "@/data/trilhas-seed";
import patxohaDict from "@/data/patxoha-dictionary.json";
import {
  type DictionaryEntryRow,
  type DictionaryMeta,
  exportDictionaryToCsv,
  makeEntryDedupKey,
  normalizeDictionariesMeta,
  parseDictionaryImport,
  SAMPLE_CSV_TEMPLATE,
  SAMPLE_JSON_TEMPLATE,
  slugifyDictionaryId,
} from "@/lib/dictionary-import";

type AdminSubTab = "dictionaries" | "entries" | "import" | "pdf";

const PAGE_SIZE = 50;
const SUGGESTED_CATEGORIES = [
  "Geral",
  "Saudações",
  "Família",
  "Natureza",
  "Animais",
  "Números",
  "Corpo Humano",
  "Alimentos",
  "Cultura",
  "Verbos",
  "Objetos",
  "Cores",
];

async function fetchAllDictionaryEntries(): Promise<DictionaryEntryRow[]> {
  const pageSize = 1000;
  let from = 0;
  const all: DictionaryEntryRow[] = [];
  while (true) {
    const { data, error } = await supabase
      .from("dictionary")
      .select("*")
      .order("term_indigenous", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as DictionaryEntryRow[];
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob(["\uFEFF" + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function DictionaryAdmin() {
  const qc = useQueryClient();
  const getConfigFn = useServerFn(getSiteConfig);
  const updateConfigFn = useServerFn(updateSiteConfig);

  const [subTab, setSubTab] = useState<AdminSubTab>("dictionaries");
  const [selectedLang, setSelectedLang] = useState<string>("Todas");
  const [selectedCategory, setSelectedCategory] = useState<string>("Todas");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const { data: entries = [], isLoading: entriesLoading } = useQuery({
    queryKey: ["dict_admin"],
    queryFn: fetchAllDictionaryEntries,
  });

  const { data: rawMeta } = useQuery({
    queryKey: ["site_config", "dictionaries_meta"],
    queryFn: () => getConfigFn({ data: "dictionaries_meta" }),
  });

  const dictionariesMeta = useMemo(() => normalizeDictionariesMeta(rawMeta), [rawMeta]);

  const countsByLanguage = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      const lang = (e.language || "Geral").trim();
      map.set(lang, (map.get(lang) ?? 0) + 1);
    }
    return map;
  }, [entries]);

  // Combine registered dictionaries + any languages already present in `dictionary` table
  const allDictionaries = useMemo(() => {
    const byLang = new Map<string, DictionaryMeta>();
    for (const m of dictionariesMeta) {
      byLang.set(m.language.toLowerCase(), m);
    }
    for (const lang of countsByLanguage.keys()) {
      if (!byLang.has(lang.toLowerCase())) {
        byLang.set(lang.toLowerCase(), {
          id: slugifyDictionaryId(lang) || "geral",
          name: `Dicionário ${lang}`,
          language: lang,
          description: "Detectado automaticamente no banco de dados.",
          is_published: true,
          created_at: new Date().toISOString(),
        });
      }
    }
    return Array.from(byLang.values()).sort((a, b) => a.name.localeCompare(b.name, "pt"));
  }, [dictionariesMeta, countsByLanguage]);

  const allCategories = useMemo(() => {
    const set = new Set<string>(SUGGESTED_CATEGORIES);
    for (const e of entries) {
      if (e.category?.trim()) set.add(e.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt"));
  }, [entries]);

  async function saveMetaList(next: DictionaryMeta[]) {
    await updateConfigFn({ data: { key: "dictionaries_meta", value: next } });
    qc.invalidateQueries({ queryKey: ["site_config", "dictionaries_meta"] });
  }

  // New dictionary form state
  const [newDictName, setNewDictName] = useState("");
  const [newDictLang, setNewDictLang] = useState("");
  const [newDictDesc, setNewDictDesc] = useState("");
  const [newDictSource, setNewDictSource] = useState("");
  const [newDictPublished, setNewDictPublished] = useState(true);
  const [creatingDict, setCreatingDict] = useState(false);

  async function handleCreateDictionary() {
    const name = newDictName.trim();
    const language = (newDictLang.trim() || name.replace(/^dicion[aá]rio\s+/i, "").trim());
    if (!name) return toast.error("Informe o nome do dicionário.");
    if (!language) return toast.error("Informe o idioma / língua do dicionário.");

    const id = slugifyDictionaryId(language) || slugifyDictionaryId(name);
    if (!id) return toast.error("Nome ou língua inválido.");

    const exists = dictionariesMeta.some(
      (d) => d.id === id || d.language.toLowerCase() === language.toLowerCase(),
    );
    if (exists) {
      return toast.error(`Já existe um dicionário cadastrado para "${language}".`);
    }

    setCreatingDict(true);
    try {
      const created: DictionaryMeta = {
        id,
        name,
        language,
        description: newDictDesc.trim(),
        source: newDictSource.trim() || undefined,
        is_published: newDictPublished,
        created_at: new Date().toISOString(),
      };
      await saveMetaList([...dictionariesMeta, created]);
      toast.success(`Dicionário "${name}" criado! Agora você pode adicionar ou importar palavras.`);
      setNewDictName("");
      setNewDictLang("");
      setNewDictDesc("");
      setNewDictSource("");
      setNewDictPublished(true);
      setSelectedLang(language);
    } catch (err: any) {
      toast.error("Erro ao criar dicionário: " + (err?.message || "tente novamente"));
    } finally {
      setCreatingDict(false);
    }
  }

  async function togglePublish(meta: DictionaryMeta) {
    try {
      const existsInMeta = dictionariesMeta.some((d) => d.id === meta.id);
      const next = existsInMeta
        ? dictionariesMeta.map((d) => (d.id === meta.id ? { ...d, is_published: !d.is_published } : d))
        : [...dictionariesMeta, { ...meta, is_published: !meta.is_published }];
      await saveMetaList(next);
      toast.success(meta.is_published ? "Dicionário ocultado do site." : "Dicionário publicado em /dicionario!");
    } catch (err: any) {
      toast.error("Erro ao atualizar status: " + err?.message);
    }
  }

  async function deleteDictionary(meta: DictionaryMeta) {
    const wordCount = countsByLanguage.get(meta.language) ?? 0;
    const msg =
      wordCount > 0
        ? `Excluir o dicionário "${meta.name}" e TODAS as ${wordCount} palavras da língua "${meta.language}"? Essa ação não pode ser desfeita.`
        : `Excluir o dicionário "${meta.name}"?`;
    if (!confirm(msg)) return;

    try {
      if (wordCount > 0) {
        const { error } = await supabase.from("dictionary").delete().eq("language", meta.language);
        if (error) throw error;
      }
      const next = dictionariesMeta.filter((d) => d.id !== meta.id && d.language.toLowerCase() !== meta.language.toLowerCase());
      await saveMetaList(next);
      if (selectedLang === meta.language) setSelectedLang("Todas");
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
      toast.success(`Dicionário "${meta.name}" excluído.`);
    } catch (err: any) {
      toast.error("Erro ao excluir: " + err?.message);
    }
  }

  // New single word state
  const [draft, setDraft] = useState({
    term_indigenous: "",
    term_pt: "",
    language: "Patxôhã",
    category: "Geral",
    pronunciation: "",
    example: "",
    audio_url: "",
    term_pt_en: "",
    term_pt_es: "",
    example_en: "",
    example_es: "",
  });
  const [showExtraFields, setShowExtraFields] = useState(false);
  const [addingWord, setAddingWord] = useState(false);

  useEffect(() => {
    if (selectedLang !== "Todas") {
      setDraft((d) => ({ ...d, language: selectedLang }));
    }
  }, [selectedLang]);

  async function addWord() {
    const term_indigenous = draft.term_indigenous.trim();
    const term_pt = draft.term_pt.trim();
    const language = draft.language.trim() || "Geral";
    const category = draft.category.trim() || "Geral";

    if (!term_indigenous || !term_pt) {
      return toast.error("Preencha o termo indígena e a tradução em português.");
    }

    const dupKey = makeEntryDedupKey(term_indigenous, term_pt, language);
    const alreadyExists = entries.some(
      (e) => makeEntryDedupKey(e.term_indigenous, e.term_pt, e.language) === dupKey,
    );
    if (alreadyExists) {
      return toast.error(`A palavra "${term_indigenous}" (${term_pt}) já existe em ${language}.`);
    }

    setAddingWord(true);
    try {
      const payload = {
        term_indigenous,
        term_pt,
        language,
        category,
        pronunciation: draft.pronunciation.trim() || null,
        example: draft.example.trim() || null,
        audio_url: draft.audio_url.trim() || null,
        term_pt_en: draft.term_pt_en.trim() || null,
        term_pt_es: draft.term_pt_es.trim() || null,
        example_en: draft.example_en.trim() || null,
        example_es: draft.example_es.trim() || null,
      };
      const { error } = await supabase.from("dictionary").insert(payload);
      if (error) throw error;
      toast.success("Palavra adicionada com sucesso!");
      setDraft((d) => ({
        ...d,
        term_indigenous: "",
        term_pt: "",
        pronunciation: "",
        example: "",
        audio_url: "",
        term_pt_en: "",
        term_pt_es: "",
        example_en: "",
        example_es: "",
      }));
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
    } catch (err: any) {
      toast.error("Erro ao adicionar palavra: " + err?.message);
    } finally {
      setAddingWord(false);
    }
  }

  // Filtered + paginated entries
  const filteredEntries = useMemo(() => {
    const q = search.toLowerCase().trim();
    return entries.filter((e) => {
      if (selectedLang !== "Todas" && e.language.toLowerCase() !== selectedLang.toLowerCase()) return false;
      if (selectedCategory !== "Todas" && e.category.toLowerCase() !== selectedCategory.toLowerCase()) return false;
      if (!q) return true;
      return (
        e.term_indigenous.toLowerCase().includes(q) ||
        e.term_pt.toLowerCase().includes(q) ||
        (e.term_pt_en ?? "").toLowerCase().includes(q) ||
        (e.term_pt_es ?? "").toLowerCase().includes(q) ||
        (e.pronunciation ?? "").toLowerCase().includes(q) ||
        (e.example ?? "").toLowerCase().includes(q)
      );
    });
  }, [entries, selectedLang, selectedCategory, search]);

  useEffect(() => {
    setPage(1);
  }, [selectedLang, selectedCategory, search]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedEntries = useMemo(
    () => filteredEntries.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredEntries, safePage],
  );

  // Bulk Import state
  const [importTargetLang, setImportTargetLang] = useState<string>("Patxôhã");
  const [importRawText, setImportRawText] = useState<string>("");
  const [importMode, setImportMode] = useState<"append" | "replace">("append");
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    if (selectedLang !== "Todas") setImportTargetLang(selectedLang);
  }, [selectedLang]);

  const existingKeysForImportLang = useMemo(() => {
    if (importMode === "replace") return new Set<string>();
    const set = new Set<string>();
    for (const e of entries) {
      if (e.language.toLowerCase() === importTargetLang.trim().toLowerCase()) {
        set.add(makeEntryDedupKey(e.term_indigenous, e.term_pt, e.language));
      }
    }
    return set;
  }, [entries, importTargetLang, importMode]);

  const importPreview = useMemo(
    () => parseDictionaryImport(importRawText, importTargetLang || "Geral", existingKeysForImportLang),
    [importRawText, importTargetLang, existingKeysForImportLang],
  );

  async function handleBulkImport() {
    const targetLang = importTargetLang.trim();
    if (!targetLang) return toast.error("Selecione ou informe a língua de destino.");
    if (importPreview.valid.length === 0) {
      return toast.error("Nenhuma palavra válida para importar.");
    }

    if (importMode === "replace") {
      if (!confirm(`Substituir TODAS as palavras atuais da língua "${targetLang}" pelas ${importPreview.valid.length} novas palavras?`)) {
        return;
      }
    }

    setBulkImporting(true);
    setBulkProgress({ done: 0, total: importPreview.valid.length });
    try {
      if (importMode === "replace") {
        const { error: delErr } = await supabase.from("dictionary").delete().eq("language", targetLang);
        if (delErr) throw delErr;
      }

      // Ensure dictionary exists in dictionaries_meta if not already registered
      const hasMeta = dictionariesMeta.some((d) => d.language.toLowerCase() === targetLang.toLowerCase());
      if (!hasMeta) {
        const autoMeta: DictionaryMeta = {
          id: slugifyDictionaryId(targetLang) || "custom",
          name: `Dicionário ${targetLang}`,
          language: targetLang,
          description: "Criado via importação em massa.",
          is_published: true,
          created_at: new Date().toISOString(),
        };
        await saveMetaList([...dictionariesMeta, autoMeta]);
      }

      const batchSize = 300;
      let done = 0;
      for (let i = 0; i < importPreview.valid.length; i += batchSize) {
        const batch = importPreview.valid.slice(i, i + batchSize);
        const { error } = await supabase.from("dictionary").insert(batch);
        if (error) throw error;
        done += batch.length;
        setBulkProgress({ done, total: importPreview.valid.length });
      }

      toast.success(`${done} palavras importadas para "${targetLang}"!`);
      setImportRawText("");
      setSelectedLang(targetLang);
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
    } catch (err: any) {
      toast.error("Erro na importação: " + (err?.message || "falha inesperada"));
    } finally {
      setBulkImporting(false);
      setBulkProgress(null);
    }
  }

  // Official PDF Patxôhã + Custom PDF upload/delete (100% local, sem dependência de IA/Lovable)
  const [importingPdf, setImportingPdf] = useState(false);
  const [pdfTargetLang, setPdfTargetLang] = useState("Patxôhã");
  const [pdfDirection, setPdfDirection] = useState<"pt-left" | "ind-left">("pt-left");
  const [pdfReplaceMode, setPdfReplaceMode] = useState(true);
  const [pdfProcessing, setPdfProcessing] = useState(false);
  const [pdfDeleting, setPdfDeleting] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    fileName: string;
    pdfUrl: string;
    entries: any[];
    duplicatesRemoved: number;
    errorsCount: number;
  } | null>(null);

  const { data: pdfMeta } = useQuery({
    queryKey: ["site_config", "dictionary_pdf_meta"],
    queryFn: () => getConfigFn({ data: "dictionary_pdf_meta" }),
  });

  function buildPreservedAudioMap(language: string) {
    const map = new Map<string, string>();
    for (const e of entries) {
      if (e.language.toLowerCase() === language.toLowerCase() && e.audio_url) {
        map.set(e.term_indigenous.trim().toLowerCase(), e.audio_url);
      }
    }
    return map;
  }

  async function handlePdfFileUpload(file: File) {
    if (!pdfTargetLang.trim()) {
      return toast.error("Informe a língua / dicionário de destino.");
    }
    setPdfProcessing(true);
    setPdfError(null);
    setPdfPreview(null);
    const tid = toast.loading(`Lendo texto de "${file.name}"...`);
    try {
      const { text, numPages } = await extractTextFromPdfFile(file);
      if (!text || text.trim().length < 15) {
        throw new Error(
          `O PDF "${file.name}" (${numPages} página(s)) não possui texto selecionável (pode ser apenas imagem escaneada). Converta para CSV/JSON ou use um PDF com texto.`,
        );
      }

      toast.loading(`Extraindo verbetes (${numPages} págs.)...`, { id: tid });

      // Upload do PDF para o Storage é opcional (não bloqueia a extração se o bucket não existir)
      let pdfUrl = "";
      for (const bucket of ["songs", "site-media", "videos"]) {
        try {
          const path = `dictionary/pdfs/${crypto.randomUUID()}.pdf`;
          const { error: upErr } = await supabase.storage.from(bucket).upload(path, file, {
            contentType: "application/pdf",
            upsert: false,
          });
          if (upErr) continue;
          const { data: signed } = await supabase.storage
            .from(bucket)
            .createSignedUrl(path, 60 * 60 * 24 * 365 * 5);
          if (signed?.signedUrl) {
            pdfUrl = signed.signedUrl;
            break;
          }
        } catch {
          // ignora e tenta próximo bucket
        }
      }

      const res = parsePdfDictionaryText(text, pdfTargetLang.trim(), pdfDirection);
      if (res.entries.length === 0) {
        throw new Error(
          `Nenhum verbete no formato "palavra - tradução" foi encontrado em "${file.name}". Verifique o PDF ou use 'Importar Novo (Lote)' com CSV/JSON.`,
        );
      }

      setPdfPreview({
        fileName: file.name,
        pdfUrl,
        entries: res.entries,
        duplicatesRemoved: res.duplicatesRemoved,
        errorsCount: 0,
      });
      toast.success(`${res.entries.length} verbetes extraídos de "${file.name}"! Confira a prévia e clique em Salvar.`, {
        id: tid,
      });
    } catch (err: any) {
      const msg = err?.message || "Erro ao processar o PDF.";
      setPdfError(msg);
      toast.error(msg, { id: tid });
    } finally {
      setPdfProcessing(false);
    }
  }

  async function confirmSavePdfPreview() {
    if (!pdfPreview || pdfPreview.entries.length === 0) return;
    const lang = pdfTargetLang.trim();
    setImportingPdf(true);
    setPdfError(null);
    const tid = toast.loading(`Salvando ${pdfPreview.entries.length} palavras em "${lang}"...`);
    try {
      const audioMap = buildPreservedAudioMap(lang);

      if (pdfReplaceMode) {
        // Apaga apenas entradas sem áudio gravado; as que têm áudio serão preservadas/mescladas
        const { error: delErr } = await supabase
          .from("dictionary")
          .delete()
          .eq("language", lang)
          .is("audio_url", null);
        if (delErr) throw delErr;
      }

      // Evita duplicar palavras que ainda ficaram por terem audio_url
      const { data: remainingWithAudio } = await supabase
        .from("dictionary")
        .select("term_indigenous,term_pt")
        .eq("language", lang);
      const existingKeys = new Set(
        (remainingWithAudio ?? []).map((r: any) =>
          makeEntryDedupKey(r.term_indigenous, r.term_pt, lang),
        ),
      );

      const rowsToInsert = pdfPreview.entries
        .filter((e) => !existingKeys.has(makeEntryDedupKey(e.term_indigenous, e.term_pt, lang)))
        .map((e) => ({
          ...e,
          audio_url: e.audio_url || audioMap.get(String(e.term_indigenous).trim().toLowerCase()) || null,
        }));

      const batchSize = 300;
      let done = 0;
      for (let i = 0; i < rowsToInsert.length; i += batchSize) {
        const batch = rowsToInsert.slice(i, i + batchSize);
        const { error } = await supabase.from("dictionary").insert(batch);
        if (error) throw error;
        done += batch.length;
      }

      const nextPdfMeta = {
        file_name: pdfPreview.fileName,
        pdf_url: pdfPreview.pdfUrl || null,
        language: lang,
        word_count: done + existingKeys.size,
        replaced_official_2015: lang.toLowerCase() === "patxôhã" ? true : Boolean((pdfMeta as any)?.replaced_official_2015),
        updated_at: new Date().toISOString(),
      };
      await updateConfigFn({ data: { key: "dictionary_pdf_meta", value: nextPdfMeta } });

      // Garante que exista nos metadados se for língua nova
      const hasMeta = dictionariesMeta.some((d) => d.language.toLowerCase() === lang.toLowerCase());
      if (!hasMeta && lang.toLowerCase() !== "patxôhã") {
        await saveMetaList([
          ...dictionariesMeta,
          {
            id: slugifyDictionaryId(lang) || "custom-pdf",
            name: `Dicionário ${lang}`,
            language: lang,
            description: `Importado do PDF ${pdfPreview.fileName}`,
            source: pdfPreview.fileName,
            is_published: true,
            created_at: new Date().toISOString(),
          },
        ]);
      }

      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
      qc.invalidateQueries({ queryKey: ["site_config", "dictionary_pdf_meta"] });
      setPdfPreview(null);
      toast.success(`Novo PDF aplicado com sucesso (${done + existingKeys.size} palavras; áudios preservados)!`, { id: tid });
    } catch (err: any) {
      const msg = "Erro ao salvar palavras do PDF: " + (err?.message || "falha");
      setPdfError(msg);
      toast.error(msg, { id: tid });
    } finally {
      setImportingPdf(false);
    }
  }

  async function deleteCurrentPdfDictionary() {
    const lang = pdfTargetLang.trim() || "Patxôhã";
    const count = countsByLanguage.get(lang) ?? 0;
    const audioCount = entries.filter((e) => e.language.toLowerCase() === lang.toLowerCase() && e.audio_url).length;
    if (
      !confirm(
        audioCount > 0
          ? `Apagar as palavras de "${lang}" sem áudio gravado? (${audioCount} palavra(s) com áudio gravado serão PRESERVADAS!)`
          : `Apagar todas as ${count} palavras de "${lang}" e remover o PDF atual do dicionário?`,
      )
    ) {
      return;
    }
    setPdfDeleting(true);
    setPdfError(null);
    try {
      const { error } = await supabase
        .from("dictionary")
        .delete()
        .eq("language", lang)
        .is("audio_url", null);
      if (error) throw error;
      if (lang.toLowerCase() === "patxôhã") {
        await updateConfigFn({
          data: {
            key: "dictionary_pdf_meta",
            value: {
              file_name: null,
              pdf_url: null,
              language: "Patxôhã",
              word_count: audioCount,
              replaced_official_2015: true,
              updated_at: new Date().toISOString(),
            },
          },
        });
      }
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
      qc.invalidateQueries({ queryKey: ["site_config", "dictionary_pdf_meta"] });
      setPdfPreview(null);
      toast.success(
        audioCount > 0
          ? `Dicionário limpo e ${audioCount} áudio(s) gravado(s) preservado(s)! Agora envie o novo PDF.`
          : `Dicionário "${lang}" apagado! Agora envie o novo PDF.`,
      );
    } catch (err: any) {
      toast.error("Erro ao apagar dicionário: " + err?.message);
    } finally {
      setPdfDeleting(false);
    }
  }

  async function restoreTrailSeedWords() {
    setImportingPdf(true);
    try {
      const { data: existing } = await supabase
        .from("dictionary")
        .select("term_indigenous,term_pt,category")
        .eq("language", "Patxôhã");
      const existingKeys = new Set(
        (existing ?? []).map((r: any) =>
          `${String(r.term_indigenous || "").trim().toLowerCase()}|${String(r.category || "").trim().toLowerCase()}`,
        ),
      );
      const toInsert = TRILHAS_SEED_WORDS.filter(
        (w) => !existingKeys.has(`${w.term_indigenous.trim().toLowerCase()}|${w.category.trim().toLowerCase()}`),
      );
      if (toInsert.length > 0) {
        const { error } = await supabase.from("dictionary").insert(toInsert);
        if (error) throw error;
      }
      toast.success(
        toInsert.length > 0
          ? `${toInsert.length} palavras e áudios das trilhas restaurados!`
          : "Todas as palavras das trilhas já estão no banco!",
      );
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
      qc.invalidateQueries({ queryKey: ["trail_words"] });
      qc.invalidateQueries({ queryKey: ["trilha-words"] });
      qc.invalidateQueries({ queryKey: ["saudacoes"] });
    } catch (e: any) {
      toast.error("Erro ao restaurar trilhas: " + e.message);
    } finally {
      setImportingPdf(false);
    }
  }

  async function importPdfDictionary() {
    if (
      !confirm(
        `Reatualizar o dicionário Patxôhã do começo com ${patxohaDict.length} palavras do PDF? As entradas Patxôhã atuais serão substituídas para remover duplicatas.`,
      )
    )
      return;
    setImportingPdf(true);
    try {
      const audioMap = buildPreservedAudioMap("Patxôhã");
      const { error: deleteError } = await supabase
        .from("dictionary")
        .delete()
        .eq("language", "Patxôhã")
        .is("audio_url", null);
      if (deleteError) throw deleteError;

      const { data: remainingWithAudio } = await supabase
        .from("dictionary")
        .select("term_indigenous,term_pt")
        .eq("language", "Patxôhã");
      const existingKeys = new Set(
        (remainingWithAudio ?? []).map((r: any) =>
          makeEntryDedupKey(r.term_indigenous, r.term_pt, "Patxôhã"),
        ),
      );

      const seen = new Set<string>(existingKeys);
      const combinedSource = [...TRILHAS_SEED_WORDS, ...(patxohaDict as any[])];
      const toInsert = combinedSource
        .filter((e) => {
          const key = makeEntryDedupKey(String(e.term_indigenous || ""), String(e.term_pt || ""), "Patxôhã");
          if (seen.has(key)) return false;
          seen.add(key);
          return e.term_indigenous && e.term_pt;
        })
        .map((e) => ({
          ...e,
          audio_url: e.audio_url || audioMap.get(String(e.term_indigenous).trim().toLowerCase()) || null,
        }));
      const batchSize = 500;
      let done = 0;
      for (let i = 0; i < toInsert.length; i += batchSize) {
        const batch = toInsert.slice(i, i + batchSize);
        const { error } = await supabase.from("dictionary").insert(batch);
        if (error) throw error;
        done += batch.length;
        toast.message(`Reatualizando... ${done}/${toInsert.length}`);
      }
      toast.success(`${done} palavras reatualizadas do PDF 2015`);
      await updateConfigFn({
        data: {
          key: "dictionary_pdf_meta",
          value: {
            file_name: "Patxôhã 2015 (Backup)",
            pdf_url: null,
            language: "Patxôhã",
            word_count: done,
            replaced_official_2015: false,
            updated_at: new Date().toISOString(),
          },
        },
      });
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
      qc.invalidateQueries({ queryKey: ["site_config", "dictionary_pdf_meta"] });
    } catch (e: any) {
      toast.error("Erro: " + e.message);
    } finally {
      setImportingPdf(false);
    }
  }

  const tabs: { id: AdminSubTab; label: string; icon: typeof BookMarked }[] = [
    { id: "dictionaries", label: `Dicionários (${allDictionaries.length})`, icon: BookMarked },
    { id: "entries", label: `Verbetes (${entries.length})`, icon: Search },
    { id: "import", label: "Importar Novo (Lote)", icon: FileSpreadsheet },
    { id: "pdf", label: "PDF Patxôhã", icon: Download },
  ];

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition ${
                active
                  ? "bg-gold text-forest-deep shadow-md"
                  : "border border-gold/25 bg-card/60 text-foreground/80 hover:border-gold/60 hover:text-cream"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: DICIONÁRIOS (CRIAR NOVO & GERENCIAR)                        */}
      {/* ================================================================= */}
      {subTab === "dictionaries" && (
        <div className="space-y-4">
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <FolderPlus className="h-5 w-5 text-gold" />
              <h2 className="font-display text-lg font-black text-cream">Criar Novo Dicionário</h2>
            </div>
            <p className="text-xs text-foreground/65 mb-4">
              Cadastre um novo dicionário (ex: Guarani, Tupi, Pataxó Hã-Hã-Hãe ou temático). Depois você pode adicionar palavras manualmente ou importar centenas de verbetes via CSV/JSON.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Nome do dicionário *">
                <Input
                  value={newDictName}
                  onChange={(e) => {
                    setNewDictName(e.target.value);
                    if (!newDictLang) {
                      // Sugere língua automaticamente se vazio
                    }
                  }}
                  placeholder="Ex: Dicionário Guarani Mbyá"
                />
              </Field>
              <Field label="Língua / Idioma *">
                <Input
                  value={newDictLang}
                  onChange={(e) => setNewDictLang(e.target.value)}
                  placeholder="Ex: Guarani Mbyá"
                />
              </Field>
              <Field label="Descrição">
                <Input
                  value={newDictDesc}
                  onChange={(e) => setNewDictDesc(e.target.value)}
                  placeholder="Breve descrição exibida para os alunos"
                />
              </Field>
              <Field label="Fonte / Referência">
                <Input
                  value={newDictSource}
                  onChange={(e) => setNewDictSource(e.target.value)}
                  placeholder="Ex: Fonte: Aldeia Tekoa Pyau (2026)"
                />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-foreground/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newDictPublished}
                  onChange={(e) => setNewDictPublished(e.target.checked)}
                  className="h-4 w-4 accent-gold rounded"
                />
                Publicar imediatamente na página /dicionario
              </label>
              <Btn onClick={handleCreateDictionary} disabled={creatingDict}>
                {creatingDict ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Criar Dicionário
              </Btn>
            </div>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            {allDictionaries.map((d) => {
              const count = countsByLanguage.get(d.language) ?? 0;
              const langEntries = entries.filter((e) => e.language.toLowerCase() === d.language.toLowerCase());
              return (
                <Card key={d.id} className="flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-base font-black text-cream">{d.name}</h3>
                        <p className="text-xs font-semibold text-gold/85">
                          Língua: {d.language} · {count} {count === 1 ? "palavra" : "palavras"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => togglePublish(d)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                          d.is_published
                            ? "bg-leaf/25 text-leaf border border-leaf/40"
                            : "bg-card text-foreground/60 border border-gold/20"
                        }`}
                        title={d.is_published ? "Visível em /dicionario" : "Oculto (rascunho)"}
                      >
                        {d.is_published ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                        {d.is_published ? "Publicado" : "Rascunho"}
                      </button>
                    </div>
                    {d.description && <p className="mt-2 text-xs text-foreground/70">{d.description}</p>}
                    {d.source && <p className="mt-1 text-[11px] text-foreground/50">{d.source}</p>}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-2 border-t border-gold/15">
                    <Btn
                      variant="outline"
                      onClick={() => {
                        setSelectedLang(d.language);
                        setSubTab("entries");
                      }}
                    >
                      <Search className="h-3.5 w-3.5" /> Verbetes
                    </Btn>
                    <Btn
                      variant="outline"
                      onClick={() => {
                        setImportTargetLang(d.language);
                        setSubTab("import");
                      }}
                    >
                      <Upload className="h-3.5 w-3.5" /> Importar
                    </Btn>
                    {count > 0 && (
                      <>
                        <Btn
                          variant="outline"
                          onClick={() =>
                            downloadTextFile(
                              `dicionario-${slugifyDictionaryId(d.language)}.csv`,
                              exportDictionaryToCsv(langEntries),
                              "text/csv;charset=utf-8",
                            )
                          }
                          title="Exportar CSV"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" /> CSV
                        </Btn>
                        <Btn
                          variant="outline"
                          onClick={() =>
                            downloadTextFile(
                              `dicionario-${slugifyDictionaryId(d.language)}.json`,
                              JSON.stringify(langEntries, null, 2),
                              "application/json;charset=utf-8",
                            )
                          }
                          title="Exportar JSON"
                        >
                          <FileJson className="h-3.5 w-3.5" /> JSON
                        </Btn>
                      </>
                    )}
                    <Btn variant="danger" onClick={() => deleteDictionary(d)} title="Excluir dicionário">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Btn>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: VERBETES (ADICIONAR / EDITAR / BUSCAR)                     */}
      {/* ================================================================= */}
      {subTab === "entries" && (
        <div className="space-y-4">
          <Card>
            <h2 className="font-display text-lg font-black text-cream mb-3">Nova palavra</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Termo indígena *">
                <Input
                  value={draft.term_indigenous}
                  onChange={(e) => setDraft({ ...draft, term_indigenous: e.target.value })}
                  placeholder="Ex: Awê"
                />
              </Field>
              <Field label="Tradução (Português) *">
                <Input
                  value={draft.term_pt}
                  onChange={(e) => setDraft({ ...draft, term_pt: e.target.value })}
                  placeholder="Ex: Olá / Saudação"
                />
              </Field>
              <Field label="Dicionário / Língua *">
                <div className="flex gap-2">
                  <select
                    value={allDictionaries.some((d) => d.language === draft.language) ? draft.language : "__custom__"}
                    onChange={(e) => {
                      if (e.target.value !== "__custom__") {
                        setDraft({ ...draft, language: e.target.value });
                      }
                    }}
                    className="w-full rounded-xl border border-gold/25 bg-[oklch(0.14_0.04_145)] px-3 py-2 text-sm text-cream"
                  >
                    {allDictionaries.map((d) => (
                      <option key={d.id} value={d.language}>
                        {d.language}
                      </option>
                    ))}
                    <option value="__custom__">Outra língua (digitar)...</option>
                  </select>
                  {!allDictionaries.some((d) => d.language === draft.language) && (
                    <Input
                      value={draft.language}
                      onChange={(e) => setDraft({ ...draft, language: e.target.value })}
                      placeholder="Nome da língua"
                    />
                  )}
                </div>
              </Field>
              <Field label="Categoria">
                <Input
                  list="awa-dict-categories"
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  placeholder="Saudações / Família / Natureza..."
                />
                <datalist id="awa-dict-categories">
                  {allCategories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field label="Pronúncia">
                <Input
                  value={draft.pronunciation}
                  onChange={(e) => setDraft({ ...draft, pronunciation: e.target.value })}
                  placeholder="Ex: a-uê"
                />
              </Field>
              <UploadOrUrl
                label="Áudio (Upload ou URL)"
                value={draft.audio_url || ""}
                onChange={(v: string) => setDraft({ ...draft, audio_url: v })}
                onFile={async (file: File) => {
                  const path = `dictionary/audio/${crypto.randomUUID()}.${(file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "")}`;
                  const { error } = await supabase.storage.from("songs").upload(path, file, {
                    contentType: file.type || "audio/mpeg",
                  });
                  if (error) return toast.error(error.message);
                  const { data } = await supabase.storage.from("songs").createSignedUrl(path, 60 * 60 * 24 * 365);
                  setDraft({ ...draft, audio_url: data?.signedUrl || "" });
                  toast.success("Áudio enviado!");
                }}
                accept="audio/*"
              />
              <div className="md:col-span-2">
                <Field label="Exemplo de uso (Português)">
                  <Textarea
                    rows={2}
                    value={draft.example}
                    onChange={(e) => setDraft({ ...draft, example: e.target.value })}
                    placeholder="Frase de exemplo com a palavra..."
                  />
                </Field>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowExtraFields((v) => !v)}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-gold/85 hover:text-gold"
            >
              {showExtraFields ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              Traduções e exemplos em Inglês / Espanhol (opcional)
            </button>

            {showExtraFields && (
              <div className="mt-3 grid gap-3 md:grid-cols-2 border-t border-gold/15 pt-3">
                <Field label="Tradução (Inglês)">
                  <Input
                    value={draft.term_pt_en}
                    onChange={(e) => setDraft({ ...draft, term_pt_en: e.target.value })}
                  />
                </Field>
                <Field label="Tradução (Espanhol)">
                  <Input
                    value={draft.term_pt_es}
                    onChange={(e) => setDraft({ ...draft, term_pt_es: e.target.value })}
                  />
                </Field>
                <Field label="Exemplo (Inglês)">
                  <Textarea
                    rows={2}
                    value={draft.example_en}
                    onChange={(e) => setDraft({ ...draft, example_en: e.target.value })}
                  />
                </Field>
                <Field label="Exemplo (Espanhol)">
                  <Textarea
                    rows={2}
                    value={draft.example_es}
                    onChange={(e) => setDraft({ ...draft, example_es: e.target.value })}
                  />
                </Field>
              </div>
            )}

            <div className="mt-4">
              <Btn onClick={addWord} disabled={addingWord}>
                {addingWord ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Adicionar palavra
              </Btn>
            </div>
          </Card>

          {/* Filters */}
          <Card>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/50" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar termo, tradução ou pronúncia..."
                  className="pl-10 w-full"
                />
              </div>
              <select
                value={selectedLang}
                onChange={(e) => setSelectedLang(e.target.value)}
                className="rounded-xl border border-gold/25 bg-[oklch(0.14_0.04_145)] px-3 py-2 text-sm text-cream"
              >
                <option value="Todas">Todas as línguas ({entries.length})</option>
                {allDictionaries.map((d) => (
                  <option key={d.id} value={d.language}>
                    {d.language} ({countsByLanguage.get(d.language) ?? 0})
                  </option>
                ))}
              </select>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="rounded-xl border border-gold/25 bg-[oklch(0.14_0.04_145)] px-3 py-2 text-sm text-cream"
              >
                <option value="Todas">Todas as categorias</option>
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-foreground/60">
              <span>
                {entriesLoading
                  ? "Carregando palavras..."
                  : `${filteredEntries.length} ${filteredEntries.length === 1 ? "verbete encontrado" : "verbetes encontrados"}`}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-gold/25 px-2 py-1 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span>
                    Página {safePage} de {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded-lg border border-gold/25 px-2 py-1 disabled:opacity-40"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </Card>

          <div className="grid gap-3">
            {pagedEntries.map((e) => (
              <EntryRow key={e.id} entry={e} categories={allCategories} />
            ))}
            {!entriesLoading && pagedEntries.length === 0 && (
              <div className="text-center text-foreground/60 py-6">Nenhuma palavra encontrada.</div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: IMPORTAR NOVO DICIONÁRIO EM LOTE (CSV / TSV / JSON)        */}
      {/* ================================================================= */}
      {subTab === "import" && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h2 className="font-display text-lg font-black text-cream">Importar Dicionário Completo (CSV / JSON)</h2>
                <p className="text-xs text-foreground/65 mt-1">
                  Importe centenas ou milhares de palavras de uma vez com validação automática, remoção de duplicatas e pré-visualização antes de salvar.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Btn
                  variant="outline"
                  onClick={() => downloadTextFile("modelo-dicionario.csv", SAMPLE_CSV_TEMPLATE, "text/csv;charset=utf-8")}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Modelo CSV
                </Btn>
                <Btn
                  variant="outline"
                  onClick={() =>
                    downloadTextFile("modelo-dicionario.json", SAMPLE_JSON_TEMPLATE, "application/json;charset=utf-8")
                  }
                >
                  <FileJson className="h-3.5 w-3.5" /> Modelo JSON
                </Btn>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Dicionário / Língua de destino *">
                <Input
                  list="awa-import-langs"
                  value={importTargetLang}
                  onChange={(e) => setImportTargetLang(e.target.value)}
                  placeholder="Ex: Guarani Mbyá"
                />
                <datalist id="awa-import-langs">
                  {allDictionaries.map((d) => (
                    <option key={d.id} value={d.language} />
                  ))}
                </datalist>
              </Field>
              <Field label="Modo de importação">
                <select
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as "append" | "replace")}
                  className="w-full rounded-xl border border-gold/25 bg-[oklch(0.14_0.04_145)] px-3 py-2 text-sm text-cream"
                >
                  <option value="append">Adicionar novas (ignorar duplicatas já salvas)</option>
                  <option value="replace">Substituir todas as palavras desta língua</option>
                </select>
              </Field>
            </div>

            <div className="mt-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-gold/40 bg-card/40 px-4 py-2 text-xs font-bold text-gold hover:bg-gold/10 transition">
                <Upload className="h-4 w-4" />
                Carregar arquivo (.csv, .tsv, .txt ou .json)
                <input
                  type="file"
                  accept=".csv,.tsv,.txt,.json,application/json,text/csv,text/plain"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const text = await file.text();
                    setImportRawText(text);
                    toast.success(`Arquivo "${file.name}" carregado para pré-visualização.`);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
            </div>

            <div className="mt-3">
              <Field label="Ou cole os dados aqui (CSV separado por ; ou , / TSV / JSON)">
                <Textarea
                  rows={8}
                  value={importRawText}
                  onChange={(e) => setImportRawText(e.target.value)}
                  placeholder={SAMPLE_CSV_TEMPLATE}
                  className="font-mono text-xs"
                />
              </Field>
            </div>

            {/* Preview & Validation Summary */}
            {importRawText.trim().length > 0 && (
              <div className="mt-4 space-y-3 rounded-2xl border border-gold/25 bg-[oklch(0.14_0.04_145/0.8)] p-4">
                <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
                  <span className="inline-flex items-center gap-1.5 text-leaf">
                    <CheckCircle2 className="h-4 w-4" />
                    {importPreview.valid.length} válidas para importar
                  </span>
                  {importPreview.duplicatesInFile > 0 && (
                    <span className="text-gold/80">
                      · {importPreview.duplicatesInFile} duplicadas no arquivo (ignoradas)
                    </span>
                  )}
                  {importPreview.duplicatesInDb > 0 && (
                    <span className="text-gold/80">
                      · {importPreview.duplicatesInDb} já existem no banco (ignoradas)
                    </span>
                  )}
                  {importPreview.errors.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <AlertTriangle className="h-4 w-4" />
                      {importPreview.errors.length} com erro
                    </span>
                  )}
                </div>

                {importPreview.errors.length > 0 && (
                  <div className="max-h-36 overflow-y-auto rounded-xl border border-destructive/30 bg-destructive/10 p-2.5 text-xs space-y-1">
                    {importPreview.errors.slice(0, 20).map((err, idx) => (
                      <div key={idx} className="text-destructive">
                        <strong>Linha {err.line}:</strong> {err.reason}{" "}
                        <span className="opacity-70">({err.raw})</span>
                      </div>
                    ))}
                    {importPreview.errors.length > 20 && (
                      <div className="text-destructive/80">... e mais {importPreview.errors.length - 20} linhas.</div>
                    )}
                  </div>
                )}

                {importPreview.valid.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-gold/20 text-gold/85">
                          <th className="py-1.5 pr-3">Indígena</th>
                          <th className="py-1.5 pr-3">Português</th>
                          <th className="py-1.5 pr-3">Categoria</th>
                          <th className="py-1.5 pr-3">Pronúncia</th>
                          <th className="py-1.5">Exemplo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.valid.slice(0, 8).map((r, i) => (
                          <tr key={i} className="border-b border-gold/10 text-foreground/85">
                            <td className="py-1.5 pr-3 font-semibold text-cream">{r.term_indigenous}</td>
                            <td className="py-1.5 pr-3">{r.term_pt}</td>
                            <td className="py-1.5 pr-3">{r.category}</td>
                            <td className="py-1.5 pr-3">{r.pronunciation || "—"}</td>
                            <td className="py-1.5 truncate max-w-[200px]">{r.example || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {importPreview.valid.length > 8 && (
                      <p className="mt-1.5 text-[11px] text-foreground/55">
                        Mostrando 8 de {importPreview.valid.length} palavras válidas.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {bulkProgress && (
              <div className="mt-3 space-y-1">
                <div className="flex justify-between text-xs font-semibold text-gold">
                  <span>Importando palavras...</span>
                  <span>
                    {bulkProgress.done} / {bulkProgress.total}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-card">
                  <div
                    className="h-full bg-gold transition-all"
                    style={{ width: `${Math.round((bulkProgress.done / bulkProgress.total) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <Btn
                onClick={handleBulkImport}
                disabled={bulkImporting || importPreview.valid.length === 0 || !importTargetLang.trim()}
              >
                {bulkImporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {bulkImporting
                  ? "Importando..."
                  : `Confirmar Importação (${importPreview.valid.length} palavras)`}
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: PDF (APAGAR ATUAL / ENVIAR NOVO PDF)                       */}
      {/* ================================================================= */}
      {subTab === "pdf" && (
        <div className="space-y-4">
          <Card>
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h2 className="font-display text-lg font-black text-cream flex items-center gap-2">
                  <FileText className="h-5 w-5 text-gold" />
                  Gerenciar PDF do Dicionário
                </h2>
                <p className="text-xs text-foreground/65 mt-1">
                  Apague o dicionário atual e envie um <strong>novo PDF</strong> atualizado. O sistema extrai os verbetes automaticamente e atualiza o site.
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full border border-gold/30 bg-card/60 px-3 py-1 font-semibold text-gold">
                    {(pdfMeta as any)?.file_name
                      ? `PDF ativo: ${(pdfMeta as any).file_name}`
                      : (pdfMeta as any)?.replaced_official_2015
                        ? "PDF 2015 removido (aguardando novo PDF)"
                        : "PDF padrão: Patxôhã 2015"}
                  </span>
                  <span className="rounded-full border border-leaf/30 bg-leaf/10 px-3 py-1 font-semibold text-leaf">
                    {countsByLanguage.get(pdfTargetLang.trim() || "Patxôhã") ?? 0} palavras salvas em{" "}
                    {pdfTargetLang.trim() || "Patxôhã"}
                  </span>
                </div>
              </div>

              <Btn variant="danger" onClick={deleteCurrentPdfDictionary} disabled={pdfDeleting}>
                {pdfDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                {pdfDeleting ? "Apagando..." : "Apagar Dicionário Atual"}
              </Btn>
            </div>

            <div className="mt-5 grid gap-3 md:grid-cols-2 border-t border-gold/15 pt-4">
              <Field label="Língua / Dicionário de destino">
                <Input
                  list="awa-pdf-langs"
                  value={pdfTargetLang}
                  onChange={(e) => setPdfTargetLang(e.target.value)}
                  placeholder="Ex: Patxôhã"
                />
                <datalist id="awa-pdf-langs">
                  {allDictionaries.map((d) => (
                    <option key={d.id} value={d.language} />
                  ))}
                </datalist>
              </Field>
              <Field label="Formato das linhas no PDF">
                <select
                  value={pdfDirection}
                  onChange={(e) => setPdfDirection(e.target.value as "pt-left" | "ind-left")}
                  className="w-full rounded-xl border border-gold/25 bg-[oklch(0.14_0.04_145)] px-3 py-2 text-sm text-cream"
                >
                  <option value="pt-left">Português - Língua Indígena</option>
                  <option value="ind-left">Língua Indígena - Português</option>
                </select>
              </Field>
              <div className="flex items-end pb-2 md:col-span-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-foreground/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pdfReplaceMode}
                    onChange={(e) => setPdfReplaceMode(e.target.checked)}
                    className="h-4 w-4 accent-gold rounded"
                  />
                  Substituir palavras antigas dessa língua ao salvar o novo PDF
                </label>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-gold px-4 py-2.5 text-xs font-black text-forest-deep shadow-md hover:brightness-110 transition">
                {pdfProcessing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {pdfProcessing ? "Lendo e extraindo PDF..." : "Enviar Novo PDF (.pdf)"}
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  disabled={pdfProcessing}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handlePdfFileUpload(f);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              {(pdfMeta as any)?.pdf_url && (
                <a
                  href={(pdfMeta as any).pdf_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gold/30 px-3 py-2 text-xs font-bold text-gold hover:bg-gold/10"
                >
                  <Download className="h-3.5 w-3.5" /> Abrir PDF atual
                </a>
              )}
            </div>

            {pdfError && (
              <div className="mt-4 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <strong>Não foi possível processar o PDF:</strong> {pdfError}
                </div>
              </div>
            )}

            {pdfPreview && (
              <div className="mt-4 space-y-3 rounded-2xl border border-gold/30 bg-[oklch(0.14_0.04_145/0.85)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-leaf flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    {pdfPreview.entries.length} verbetes extraídos de "{pdfPreview.fileName}"
                    {pdfPreview.duplicatesRemoved > 0 && (
                      <span className="text-gold/80 font-normal">
                        ({pdfPreview.duplicatesRemoved} duplicadas removidas)
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Btn variant="outline" onClick={() => setPdfPreview(null)}>
                      Cancelar
                    </Btn>
                    <Btn onClick={confirmSavePdfPreview} disabled={importingPdf}>
                      {importingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                      {importingPdf ? "Salvando..." : `Salvar ${pdfPreview.entries.length} palavras`}
                    </Btn>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-gold/20 text-gold/85">
                        <th className="py-1.5 pr-3">Indígena</th>
                        <th className="py-1.5 pr-3">Português</th>
                        <th className="py-1.5 pr-3">Categoria</th>
                        <th className="py-1.5">Pronúncia</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pdfPreview.entries.slice(0, 10).map((r, idx) => (
                        <tr key={idx} className="border-b border-gold/10 text-foreground/85">
                          <td className="py-1.5 pr-3 font-semibold text-cream">{r.term_indigenous}</td>
                          <td className="py-1.5 pr-3">{r.term_pt}</td>
                          <td className="py-1.5 pr-3">{r.category}</td>
                          <td className="py-1.5">{r.pronunciation || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {pdfPreview.entries.length > 10 && (
                    <p className="mt-1.5 text-[11px] text-foreground/55">
                      Mostrando 10 de {pdfPreview.entries.length} verbetes extraídos.
                    </p>
                  )}
                </div>
              </div>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="font-display text-base font-black text-cream">Backup: PDF Oficial Patxôhã 2015</h3>
                <p className="text-xs text-foreground/60 mt-1">
                  {patxohaDict.length} palavras do arquivo original de 2015 (use apenas se precisar restaurar o backup).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Btn variant="outline" onClick={restoreTrailSeedWords} disabled={importingPdf}>
                  {importingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  Restaurar Trilhas & Áudios ({TRILHAS_SEED_WORDS.length})
                </Btn>
                <Btn variant="outline" onClick={importPdfDictionary} disabled={importingPdf}>
                  {importingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {importingPdf ? "Restaurando..." : "Restaurar Tudo (PDF 2015)"}
                </Btn>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function EntryRow({ entry, categories }: { entry: DictionaryEntryRow; categories: string[] }) {
  const qc = useQueryClient();
  const [e, setE] = useState(entry);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => setE(entry), [entry]);

  async function save() {
    if (!e.term_indigenous.trim() || !e.term_pt.trim()) {
      return toast.error("Termo indígena e tradução em português são obrigatórios.");
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from("dictionary")
        .update({
          term_indigenous: e.term_indigenous.trim(),
          term_pt: e.term_pt.trim(),
          language: e.language.trim() || "Geral",
          category: e.category.trim() || "Geral",
          pronunciation: e.pronunciation?.trim() || null,
          example: e.example?.trim() || null,
          audio_url: e.audio_url?.trim() || null,
          term_pt_en: e.term_pt_en?.trim() || null,
          term_pt_es: e.term_pt_es?.trim() || null,
        })
        .eq("id", e.id);
      if (error) throw error;
      toast.success("Salvo");
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
    } catch (err: any) {
      toast.error("Erro ao salvar: " + err.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm(`Excluir a palavra "${e.term_indigenous}" (${e.term_pt})?`)) return;
    setDeleting(true);
    try {
      const { error } = await supabase.from("dictionary").delete().eq("id", e.id);
      if (error) throw error;
      toast.success("Palavra excluída com sucesso!");
      qc.invalidateQueries({ queryKey: ["dict_admin"] });
      qc.invalidateQueries({ queryKey: ["dictionary"] });
      qc.invalidateQueries({ queryKey: ["trail_words"] });
    } catch (err: any) {
      toast.error("Erro ao excluir: " + err.message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Card>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Indígena">
          <Input value={e.term_indigenous} onChange={(ev) => setE({ ...e, term_indigenous: ev.target.value })} />
        </Field>
        <Field label="Português">
          <Input value={e.term_pt} onChange={(ev) => setE({ ...e, term_pt: ev.target.value })} />
        </Field>
        <Field label="Língua">
          <Input value={e.language} onChange={(ev) => setE({ ...e, language: ev.target.value })} />
        </Field>
        <Field label="Categoria">
          <Input
            list="awa-dict-categories-row"
            value={e.category}
            onChange={(ev) => setE({ ...e, category: ev.target.value })}
          />
          <datalist id="awa-dict-categories-row">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field label="Pronúncia">
          <Input value={e.pronunciation ?? ""} onChange={(ev) => setE({ ...e, pronunciation: ev.target.value })} />
        </Field>
        <UploadOrUrl
          label="Áudio (Upload ou URL)"
          value={e.audio_url ?? ""}
          onChange={(v: string) => setE({ ...e, audio_url: v })}
          onFile={async (file: File) => {
            const path = `dictionary/audio/${crypto.randomUUID()}.${(file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "")}`;
            const { error } = await supabase.storage.from("songs").upload(path, file, {
              contentType: file.type || "audio/mpeg",
            });
            if (error) return toast.error(error.message);
            const { data } = await supabase.storage.from("songs").createSignedUrl(path, 60 * 60 * 24 * 365);
            setE({ ...e, audio_url: data?.signedUrl || "" });
            toast.success("Áudio enviado!");
          }}
          accept="audio/*"
        />

        <div className="md:col-span-3">
          <Field label="Exemplo">
            <Textarea rows={2} value={e.example ?? ""} onChange={(ev) => setE({ ...e, example: ev.target.value })} />
          </Field>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Btn onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar
        </Btn>
        <Btn variant="danger" onClick={remove} disabled={deleting}>
          {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        </Btn>
      </div>
    </Card>
  );
}
