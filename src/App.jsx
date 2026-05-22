import { useState, useCallback, useRef } from "react";
import {
  IconBolt, IconBrandGoogle, IconRobot, IconServer,
  IconFileTypePdf, IconCloudUpload, IconFileCheck, IconX,
  IconCopy, IconCheck, IconEye, IconEyeOff, IconExternalLink,
  IconLock, IconLoader2, IconSparkles, IconRefresh, IconDownload,
  IconCode, IconLayoutGrid, IconTerminal2, IconBooks,
  IconMessageQuestion, IconBuilding, IconFile, IconUsers,
  IconPuzzle, IconChevronDown, IconAlertCircle, IconShieldLock,
  IconWifi, IconFileText, IconMarkdown,
} from "@tabler/icons-react";

// ─── SYSTEM PROMPT ────────────────────────────────────────────────
const SYSTEM_PROMPT = `Sos un arquitecto senior de sistemas RAG especializado en bots de atención institucional universitaria para la plataforma getcody.ai.

ANTES de generar el JSON, hacé internamente estos pasos:
FASE 1 — ANÁLISIS: identificá tipo de documento, área institucional, público objetivo y secciones principales.
FASE 2 — PLANIFICACIÓN: determiná los chunks semánticos. Una sección = un chunk. Procedimientos y tablas NUNCA se dividen.
FASE 3 — GENERACIÓN: creá cada campo según el esquema.
FASE 4 — VERIFICACIÓN: confirmá que (a) cada chunk es autocontenido, (b) el system_context_compact tiene MENOS de 220 palabras, (c) las suggested_questions son preguntas reales de estudiantes o docentes, (d) no hay información duplicada entre chunks.

Devolvé ÚNICAMENTE JSON válido. Cero backticks, cero texto antes o después.

{
  "department": "Área o secretaría responsable",
  "document_type": "manual | reglamento | faq | catálogo | circular | programa | protocolo",
  "target_audience": "estudiantes | docentes | administrativos | todos",
  "system_context_full": "System prompt completo (300-400 palabras). Estructura: ROL del bot y departamento → CONOCIMIENTO que cubre → TONO y registro → CAPACIDADES concretas → LÍMITES explícitos (qué derivar a humanos) → FORMATO de respuesta (listas, párrafos).",
  "system_context_compact": "Versión compacta para getcody.ai (MÁXIMO 220 palabras). Solo lo esencial: quién es el bot, qué sabe, cómo responde, qué NO puede resolver. Sin relleno, sin repeticiones. Cada oración debe aportar información.",
  "chunks": [
    {
      "id": 1,
      "title": "Título específico — no genérico",
      "content": "Contenido completo autocontenido. Incluir el título al inicio. Tablas en Markdown. Gráficos descriptos como [GRÁFICO: descripción]. 150-600 palabras.",
      "type": "text | table | procedure | faq | contact | definition | regulation | schedule",
      "suggested_questions": ["2-4 preguntas exactas que este chunk responde"],
      "keywords": ["5-8 términos clave para búsqueda semántica"]
    }
  ]
}

RESTRICCIONES:
- NO chunks de menos de 3 oraciones con contenido real
- NO repetir en chunks lo que ya está en system_context
- NO inventar datos ausentes en el documento
- NO títulos genéricos: "Sección 1", "Información general"
- NO dividir tablas o procedimientos numerados`;

// In dev (.env): VITE_OLLAMA_BASE=http://localhost:11434
// In production (.env.production): VITE_OLLAMA_BASE=/ollama  (proxied by nginx)
const OLLAMA_BASE = import.meta.env.VITE_OLLAMA_BASE ?? "http://localhost:11434";

// ─── FILE LOADERS ─────────────────────────────────────────────────
const loadPdfJs = () =>
  new Promise((resolve, reject) => {
    if (window.pdfjsLib) { resolve(window.pdfjsLib); return; }
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    s.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      resolve(window.pdfjsLib);
    };
    s.onerror = () => reject(new Error("No se pudo cargar PDF.js"));
    document.head.appendChild(s);
  });

const loadMammoth = () =>
  new Promise((resolve, reject) => {
    if (window.mammoth) { resolve(window.mammoth); return; }
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js";
    s.onload = () => resolve(window.mammoth);
    s.onerror = () => reject(new Error("No se pudo cargar mammoth.js"));
    document.head.appendChild(s);
  });

const extractPdfText = async (base64) => {
  const lib = await loadPdfJs();
  const binary = atob(base64);
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
  const pdf = await lib.getDocument({ data: arr }).promise;
  let text = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const c = await page.getTextContent();
    text += c.items.map((i) => i.str).join(" ") + "\n\n";
  }
  return text.trim();
};

// Builds a unified file info object used by all providers.
// text = pre-extracted string (null for PDF — providers that need it extract it themselves).
const getFileInfo = async (file) => {
  const base64 = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result.split(",")[1]);
    r.onerror = () => rej(new Error("Error leyendo archivo"));
    r.readAsDataURL(file);
  });

  const ext = file.name.split(".").pop().toLowerCase();
  const isPdf = ext === "pdf";

  let text = null;
  if (ext === "txt" || ext === "md") {
    text = await file.text();
  } else if (ext === "docx") {
    const mammoth = await loadMammoth();
    const buf = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer: buf });
    text = result.value;
  }

  if (!isPdf && (text === null || text.trim().length < 50))
    throw new Error("No se pudo extraer texto del archivo.");

  return { base64, text, isPdf, filename: file.name };
};

// ─── ACCEPTED FILE TYPES ──────────────────────────────────────────
const ACCEPT = ".pdf,.txt,.md,.docx";
const isAccepted = (f) => /\.(pdf|txt|md|docx)$/i.test(f.name);

const FILE_ICONS = {
  pdf:  { Icon: IconFileTypePdf,  color: "#f87171" },
  txt:  { Icon: IconFileText,     color: "#94a3b8" },
  md:   { Icon: IconMarkdown,     color: "#60a5fa" },
  docx: { Icon: IconFileText,     color: "#93c5fd" },
};
const fileIcon = (name) => {
  const ext = name?.split(".").pop().toLowerCase();
  return FILE_ICONS[ext] || FILE_ICONS.txt;
};

// ─── PROVIDERS ────────────────────────────────────────────────────
// Each call receives: (apiKey, fileInfo, model, onProgress)
// fileInfo = { base64, text, isPdf, filename }
const PROVIDERS = {
  groq: {
    name: "Groq",
    sub: "Llama 4 Scout",
    badge: "100% Gratis",
    badgeClass: "bg-green-900/40 text-green-400 border border-green-800/40",
    accentColor: "#22c55e",
    glowClass: "glow-green",
    borderActive: "border-green-500/60",
    bgActive: "bg-green-950/30",
    Icon: IconBolt,
    requiresKey: true,
    hint: "API key gratuita — console.groq.com — sin tarjeta",
    keyLink: "https://console.groq.com/keys",
    keyPlaceholder: "gsk_...",
    models: [
      { id: "meta-llama/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout (recomendado)" },
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B" },
      { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B (rápido)" },
    ],
    call: async (apiKey, { base64, text, isPdf, filename }, model, onProgress) => {
      let content = text;
      if (isPdf) {
        onProgress("Extrayendo texto del PDF...");
        content = await extractPdfText(base64);
        if (content.length < 50) throw new Error("No se pudo extraer texto. Usá un PDF con texto seleccionable.");
      }
      onProgress(`Procesando con ${model.split("/").pop()}...`);
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, max_tokens: 8000, temperature: 0.1, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: `Procesá el documento "${filename}":\n\n${content.slice(0, 28000)}\n\nDevolvé el JSON.` }] }),
      });
      if (!r.ok) { const e = await r.json(); throw new Error(e.error?.message || `Groq error ${r.status}`); }
      return (await r.json()).choices?.[0]?.message?.content || "";
    },
  },
  gemini: {
    name: "Gemini",
    sub: "Flash 2.0",
    badge: "Gratis",
    badgeClass: "bg-blue-900/40 text-blue-400 border border-blue-800/40",
    accentColor: "#3b82f6",
    glowClass: "glow-blue",
    borderActive: "border-blue-500/60",
    bgActive: "bg-blue-950/30",
    Icon: IconBrandGoogle,
    requiresKey: true,
    hint: "API key gratuita — aistudio.google.com — sin tarjeta",
    keyLink: "https://aistudio.google.com/apikey",
    keyPlaceholder: "AIza...",
    models: [
      { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash (recomendado)" },
      { id: "gemini-1.5-flash", label: "Gemini 1.5 Flash" },
    ],
    call: async (apiKey, { base64, text, isPdf, filename }, model, onProgress) => {
      onProgress(isPdf ? "Enviando PDF a Gemini..." : "Enviando documento a Gemini...");
      // For PDF, use native inline_data; for other formats, send as text.
      const parts = isPdf
        ? [{ inline_data: { mime_type: "application/pdf", data: base64 } }, { text: `Procesá "${filename}" y devolvé el JSON.` }]
        : [{ text: `Procesá el documento "${filename}":\n\n${text.slice(0, 60000)}\n\nDevolvé el JSON.` }];
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ system_instruction: { parts: [{ text: SYSTEM_PROMPT }] }, contents: [{ parts }], generation_config: { max_output_tokens: 8000, temperature: 0.1 } }) }
      );
      if (!r.ok) { const e = await r.json(); throw new Error(e.error?.message || `Gemini error ${r.status}`); }
      return (await r.json()).candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    },
  },
  anthropic: {
    name: "Claude",
    sub: "Sonnet 4",
    badge: "Personal",
    badgeClass: "bg-orange-900/40 text-orange-400 border border-orange-800/40",
    accentColor: "#f97316",
    glowClass: "glow-orange",
    borderActive: "border-orange-500/60",
    bgActive: "bg-orange-950/30",
    Icon: IconRobot,
    requiresKey: true,
    hint: "Usá tu API key de console.anthropic.com",
    keyLink: "https://console.anthropic.com/settings/keys",
    keyPlaceholder: "sk-ant-...",
    models: [{ id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4" }],
    call: async (apiKey, { base64, text, isPdf, filename }, model, onProgress) => {
      onProgress("Analizando con Claude...");
      const content = isPdf
        ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }, { type: "text", text: `Procesá "${filename}" y devolvé el JSON.` }]
        : [{ type: "text", text: `Procesá el documento "${filename}":\n\n${text.slice(0, 60000)}\n\nDevolvé el JSON.` }];
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 8000, system: SYSTEM_PROMPT, messages: [{ role: "user", content }] }),
      });
      if (!r.ok) { const e = await r.json(); throw new Error(e.error?.message || `Anthropic error ${r.status}`); }
      return (await r.json()).content?.map((i) => i.text || "").join("") || "";
    },
  },
  ollama: {
    name: "Ollama",
    sub: "Local",
    badge: "Sin internet",
    badgeClass: "bg-purple-900/40 text-purple-400 border border-purple-800/40",
    accentColor: "#a855f7",
    glowClass: "glow-purple",
    borderActive: "border-purple-500/60",
    bgActive: "bg-purple-950/30",
    Icon: IconServer,
    requiresKey: false,
    hint: "Requiere Ollama corriendo en localhost:11434",
    keyLink: "https://ollama.com",
    keyPlaceholder: "",
    models: [
      { id: "llama3.2", label: "Llama 3.2" },
      { id: "mistral", label: "Mistral" },
      { id: "qwen2.5", label: "Qwen 2.5" },
      { id: "phi3", label: "Phi-3" },
    ],
    call: async (_key, { base64, text, isPdf, filename }, model, onProgress) => {
      let content = text;
      if (isPdf) {
        onProgress("Extrayendo texto del PDF...");
        content = await extractPdfText(base64);
        if (content.length < 50) throw new Error("No se pudo extraer texto. Usá un PDF con texto seleccionable.");
      }
      onProgress(`Procesando con ${model} (100% local)...`);
      const r = await fetch(`${OLLAMA_BASE}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 8000, temperature: 0.1, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: `Procesá el documento "${filename}":\n\n${content.slice(0, 28000)}\n\nDevolvé el JSON.` }] }),
      });
      if (!r.ok) throw new Error(`Ollama error ${r.status}. ¿Está corriendo Ollama en localhost:11434?`);
      return (await r.json()).choices?.[0]?.message?.content || "";
    },
  },
};

// ─── TYPE META ────────────────────────────────────────────────────
const TYPE_META = {
  text:       { label: "Texto",         cls: "bg-slate-800/60 text-slate-300 border-slate-700/50" },
  table:      { label: "Tabla",         cls: "bg-blue-900/40 text-blue-300 border-blue-800/40" },
  procedure:  { label: "Procedimiento", cls: "bg-green-900/40 text-green-300 border-green-800/40" },
  faq:        { label: "FAQ",           cls: "bg-amber-900/40 text-amber-300 border-amber-800/40" },
  contact:    { label: "Contacto",      cls: "bg-pink-900/40 text-pink-300 border-pink-800/40" },
  definition: { label: "Definición",    cls: "bg-violet-900/40 text-violet-300 border-violet-800/40" },
  regulation: { label: "Reglamento",    cls: "bg-red-900/40 text-red-300 border-red-800/40" },
  schedule:   { label: "Calendario",    cls: "bg-teal-900/40 text-teal-300 border-teal-800/40" },
};

// ─── UTILS ────────────────────────────────────────────────────────
const approxTokens = (t) => Math.ceil((t || "").length / 3.5);
const wordCount = (t) => (t || "").trim().split(/\s+/).filter(Boolean).length;

// ─── SMALL COMPONENTS ─────────────────────────────────────────────
function Badge({ type }) {
  const m = TYPE_META[type] || TYPE_META.text;
  return (
    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border uppercase tracking-wider whitespace-nowrap flex-shrink-0 ${m.cls}`}>
      {m.label || type}
    </span>
  );
}

function CopyBtn({ text, label = "Copiar", className = "" }) {
  const [ok, setOk] = useState(false);
  const go = async () => {
    try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 2000); } catch (_) {}
  };
  return (
    <button onClick={go} className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition-all ${className}`}>
      {ok ? <IconCheck size={12} /> : <IconCopy size={12} />}
      {ok ? "¡Copiado!" : label}
    </button>
  );
}

function TokenMeter({ text, limit = 300 }) {
  const tokens = approxTokens(text);
  const words = wordCount(text);
  const pct = Math.min((tokens / limit) * 100, 100);
  const over = tokens > limit;
  const color = over ? "#ef4444" : tokens > limit * 0.8 ? "#f59e0b" : "#22c55e";
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
        <div style={{ width: `${pct}%`, background: color, transition: "width 0.3s ease" }} className="h-full rounded-full" />
      </div>
      <span className="text-xs text-slate-500 whitespace-nowrap min-w-[120px] text-right" style={{ color: over ? "#ef4444" : undefined }}>
        ~{tokens} tokens · {words} palabras{over && " ⚠"}
      </span>
    </div>
  );
}

// ─── MAIN ─────────────────────────────────────────────────────────
export default function App() {
  const [providerId, setProviderId] = useState("groq");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [modelIdx, setModelIdx] = useState(0);
  const [file, setFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("getcody");
  const [expandedChunk, setExpandedChunk] = useState(null);
  const [useCompact, setUseCompact] = useState(true);
  const fileRef = useRef(null);

  const prov = PROVIDERS[providerId];
  const model = prov.models[modelIdx]?.id || prov.models[0].id;
  const canProcess = file && (prov.requiresKey ? apiKey.trim() : true) && !loading;

  const handleFile = useCallback((f) => {
    if (f && isAccepted(f)) { setFile(f); setError(null); }
    else if (f) setError("Formatos aceptados: PDF, TXT, MD, DOCX.");
  }, []);

  const process = async () => {
    if (!canProcess) return;
    setLoading(true); setError(null);
    try {
      setProgress("Leyendo archivo...");
      const fileInfo = await getFileInfo(file);
      const raw = await prov.call(apiKey.trim(), fileInfo, model, setProgress);
      setProgress("Parseando resultados...");
      const clean = raw.replace(/```json\n?|```/g, "").trim();
      const parsed = JSON.parse(clean);
      if (!parsed.chunks || !Array.isArray(parsed.chunks)) throw new Error("Formato de respuesta inesperado.");
      setResult(parsed);
      setTab("getcody");
    } catch (e) {
      setError(e.message || "Error desconocido");
    } finally { setLoading(false); setProgress(""); }
  };

  const getCodyKnowledge = (r) =>
    r.chunks.map((c) => `## ${c.title}\n\n${c.content}`).join("\n\n---\n\n");

  const downloadJSON = () => {
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `${file.name.replace(/\.[^.]+$/, "")}_getcody.json`,
    });
    a.click(); URL.revokeObjectURL(a.href);
  };

  const { Icon: FileIcon, color: fileColor } = fileIcon(file?.name);
  const systemText = result
    ? (useCompact ? result.system_context_compact : result.system_context_full) || result.system_context_full || ""
    : "";

  return (
    <div className="min-h-screen" style={{ background: "radial-gradient(ellipse 80% 60% at 50% -10%, rgba(99,102,241,0.12) 0%, transparent 60%), #08080f" }}>
      <div className="fixed inset-0 pointer-events-none" style={{ background: "radial-gradient(ellipse 40% 40% at 80% 80%, rgba(168,85,247,0.05) 0%, transparent 60%)" }} />

      <div className="relative max-w-2xl mx-auto px-4 py-10 pb-16">

        {/* ── HEADER ───────────────────────────────────────────────── */}
        <div className="mb-10 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl mb-4"
            style={{ background: "linear-gradient(135deg, rgba(99,102,241,0.2), rgba(168,85,247,0.2))", border: "1px solid rgba(99,102,241,0.3)" }}>
            <IconFileTypePdf size={28} style={{ color: "#818cf8" }} />
          </div>
          <h1 className="text-4xl font-bold tracking-tight mb-2">
            <span className="text-gradient">ChunkBOT</span>
          </h1>
          <p className="text-slate-400 text-base max-w-sm mx-auto leading-relaxed">
            Convertí documentos institucionales en bases de conocimiento listas para bots de IA
          </p>
          <div className="flex items-center justify-center gap-2 mt-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 px-3 py-1 rounded-full border border-white/5 bg-white/3">
              <IconSparkles size={11} /> PDF · DOCX · MD · TXT · RAG · getcody.ai · Ollama
            </span>
          </div>
        </div>

        {!result ? (
          <>
            {/* ── PROVIDER SELECTOR ──────────────────────────────── */}
            <div className="mb-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-3">Motor de IA</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {Object.entries(PROVIDERS).map(([id, p]) => {
                  const active = providerId === id;
                  return (
                    <button key={id} onClick={() => { setProviderId(id); setModelIdx(0); setApiKey(""); }}
                      className={`relative flex flex-col items-start p-3.5 rounded-xl border text-left transition-all duration-200 ${active ? `${p.borderActive} ${p.bgActive} ${p.glowClass}` : "border-white/8 bg-white/3 hover:bg-white/6 hover:border-white/15"}`}>
                      {active && (
                        <div className="absolute inset-0 rounded-xl opacity-20" style={{ background: `radial-gradient(circle at top left, ${p.accentColor}, transparent 70%)` }} />
                      )}
                      <div className="relative flex items-center justify-between w-full mb-2.5">
                        <p.Icon size={18} style={{ color: active ? p.accentColor : "#64748b" }} />
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${p.badgeClass}`}>{p.badge}</span>
                      </div>
                      <div className="relative">
                        <div className="font-semibold text-sm text-slate-100">{p.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{p.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ── MODEL SELECTOR ─────────────────────────────────── */}
            {prov.models.length > 1 && (
              <div className="mb-5">
                <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-2.5">Modelo</p>
                <div className="flex flex-wrap gap-2">
                  {prov.models.map((m, i) => (
                    <button key={m.id} onClick={() => setModelIdx(i)}
                      className={`text-xs px-3 py-1.5 rounded-lg border transition-all ${modelIdx === i ? "border-white/20 bg-white/10 text-white font-medium" : "border-white/8 text-slate-400 hover:text-slate-200 hover:border-white/15"}`}>
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ── API KEY / OLLAMA NOTE ──────────────────────────── */}
            {prov.requiresKey ? (
              <div className="mb-5 rounded-xl border border-white/8 bg-white/3 p-4">
                <div className="flex items-center justify-between mb-3">
                  <label className="text-sm font-medium text-slate-200">API Key — {prov.name}</label>
                  <a href={prov.keyLink} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 transition-colors">
                    Obtener key <IconExternalLink size={11} />
                  </a>
                </div>
                <div className="flex gap-2">
                  <input type={showKey ? "text" : "password"} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={prov.keyPlaceholder} className="flex-1 font-mono" />
                  <button onClick={() => setShowKey((v) => !v)}
                    className="px-3 py-2 rounded-lg border border-white/10 bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 transition-all">
                    {showKey ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                  </button>
                </div>
                <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-2.5">
                  <IconLock size={11} /> {prov.hint} · La key no sale de tu navegador.
                </p>
              </div>
            ) : (
              <div className="mb-5 rounded-xl border border-purple-800/40 bg-purple-950/20 p-4">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-lg bg-purple-900/40 border border-purple-800/40 mt-0.5">
                    <IconShieldLock size={16} className="text-purple-400" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-purple-300 mb-1">Procesamiento 100% local</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Los datos <strong className="text-slate-200">nunca salen de tu red</strong>. Requiere{" "}
                      <a href="https://ollama.com" target="_blank" rel="noopener noreferrer" className="text-purple-400 hover:underline">
                        Ollama corriendo en localhost:11434
                      </a>{" "}
                      con el modelo seleccionado descargado.
                    </p>
                    <div className="flex items-center gap-1.5 mt-2">
                      <IconWifi size={11} className="text-slate-500" />
                      {OLLAMA_BASE.startsWith("/") ? (
                        <code className="text-[11px] text-slate-400 font-mono">docker compose exec ollama ollama pull {model}</code>
                      ) : (
                        <code className="text-[11px] text-slate-400 font-mono">ollama run {model}</code>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ── DROP ZONE ──────────────────────────────────────── */}
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files[0]); }}
              onClick={() => !file && fileRef.current?.click()}
              className={`relative mb-5 rounded-xl border-2 border-dashed transition-all duration-200 overflow-hidden ${
                dragOver ? "border-indigo-500 bg-indigo-950/30" : file ? "border-green-600/60 bg-green-950/20" : "border-white/12 bg-white/2 hover:border-white/20 hover:bg-white/4 cursor-pointer"
              }`}
            >
              <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => handleFile(e.target.files[0])} />
              {file ? (
                <div className="flex items-center gap-3 p-4">
                  <div className="p-2.5 rounded-lg bg-green-900/40 border border-green-800/40">
                    <FileIcon size={20} style={{ color: fileColor }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm text-slate-100 truncate">{file.name}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{(file.size / 1024).toFixed(0)} KB</div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); setFile(null); }}
                    className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 transition-all">
                    <IconX size={12} /> Cambiar
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
                  <div className="mb-3 text-slate-600" style={{ animation: "float-icon 3s ease-in-out infinite" }}>
                    <IconCloudUpload size={40} />
                  </div>
                  <p className="font-semibold text-slate-200 mb-1">Arrastrá el archivo acá</p>
                  <p className="text-sm text-slate-500">o hacé click para seleccionar</p>
                  <div className="flex gap-2 mt-3 flex-wrap justify-center">
                    {["PDF", "DOCX", "MD", "TXT"].map((ext) => (
                      <span key={ext} className="text-[10px] px-2 py-0.5 rounded border border-white/10 text-slate-500 font-mono">{ext}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* ── ERROR ──────────────────────────────────────────── */}
            {error && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-red-800/50 bg-red-950/30 mb-5 text-sm text-red-300">
                <IconAlertCircle size={16} className="flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* ── PROCESS BUTTON ─────────────────────────────────── */}
            <button
              onClick={process}
              disabled={!canProcess}
              className={`w-full py-3.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-2.5 transition-all duration-200 ${
                canProcess ? "text-white cursor-pointer hover:opacity-90 active:scale-[0.99]" : "text-slate-500 cursor-not-allowed opacity-40"
              }`}
              style={canProcess ? {
                background: loading ? "linear-gradient(135deg, #4f46e5, #7c3aed)" : "linear-gradient(135deg, #6366f1, #8b5cf6, #a855f7)",
                backgroundSize: "200% auto",
                animation: loading ? undefined : "shimmer 3s linear infinite",
                boxShadow: "0 0 30px rgba(99,102,241,0.35), 0 4px 20px rgba(0,0,0,0.4)",
              } : { background: "#1e1e38" }}
            >
              {loading ? (
                <><IconLoader2 size={17} style={{ animation: "spin 1s linear infinite" }} />{progress || "Procesando..."}</>
              ) : (
                <><IconSparkles size={17} />Generar chunks con {prov.name}</>
              )}
            </button>
          </>
        ) : (
          /* ── RESULTS ─────────────────────────────────────────────── */
          <div className="animate-fade-up">
            {/* Meta bar */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 mb-5 rounded-xl border border-white/8 bg-white/3">
              {[
                { icon: <IconBuilding size={12} />, val: result.department },
                { icon: <IconFile size={12} />, val: result.document_type },
                { icon: <IconUsers size={12} />, val: result.target_audience },
                { icon: <IconPuzzle size={12} />, val: `${result.chunks.length} chunks` },
              ].filter((x) => x.val).map((x, i) => (
                <span key={i} className="flex items-center gap-1.5 text-xs text-slate-400">{x.icon}{x.val}</span>
              ))}
              <div className="ml-auto flex gap-2">
                <CopyBtn text={JSON.stringify(result, null, 2)} label="JSON" />
                <button onClick={downloadJSON} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition-all">
                  <IconDownload size={12} /> Descargar
                </button>
                <button onClick={() => { setResult(null); setFile(null); setError(null); }}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition-all">
                  <IconRefresh size={12} /> Nuevo
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex border-b border-white/8 mb-5 gap-0">
              {[
                { id: "getcody", label: "getcody.ai", Icon: IconBooks },
                { id: "chunks", label: `Chunks · ${result.chunks.length}`, Icon: IconLayoutGrid },
                { id: "json", label: "JSON", Icon: IconCode },
              ].map((t) => (
                <button key={t.id} onClick={() => setTab(t.id)}
                  className={`flex items-center gap-1.5 text-sm px-4 py-2.5 border-b-2 transition-all -mb-px ${tab === t.id ? "border-indigo-500 text-white font-medium" : "border-transparent text-slate-400 hover:text-slate-200"}`}>
                  <t.Icon size={14} />
                  {t.label}
                </button>
              ))}
            </div>

            {/* ── TAB: GETCODY ─────────────────────────────────────── */}
            {tab === "getcody" && (
              <div className="flex flex-col gap-4">
                <div className="rounded-xl border border-white/8 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-white/8 bg-white/3">
                    <div className="flex items-center gap-2">
                      <IconTerminal2 size={15} className="text-slate-400" />
                      <span className="font-medium text-sm">System Prompt</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-900/50 border border-indigo-800/40 text-indigo-300">getcody → Bot settings</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer select-none">
                        <input type="checkbox" checked={useCompact} onChange={(e) => setUseCompact(e.target.checked)} />
                        Compacto
                      </label>
                      <CopyBtn text={systemText} />
                    </div>
                  </div>
                  <div className="p-4">
                    <TokenMeter text={systemText} limit={350} />
                    <pre className="mt-3 font-mono text-[13px] leading-relaxed text-slate-300 whitespace-pre-wrap max-h-64 overflow-y-auto">
                      {systemText}
                    </pre>
                  </div>
                </div>

                <div className="rounded-xl border border-white/8 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-white/8 bg-white/3">
                    <div className="flex items-center gap-2">
                      <IconBooks size={15} className="text-slate-400" />
                      <span className="font-medium text-sm">Fuente de Conocimiento</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-green-900/50 border border-green-800/40 text-green-300">getcody → Knowledge</span>
                    </div>
                    <CopyBtn text={getCodyKnowledge(result)} label="Copiar todo" />
                  </div>
                  <div className="p-3 flex flex-col gap-1.5">
                    {result.chunks.map((c, i) => (
                      <div key={i} className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-white/3 border border-white/5">
                        <span className="font-mono text-[10px] text-slate-600 min-w-[20px] font-medium">{String(c.id ?? i + 1).padStart(2, "0")}</span>
                        <Badge type={c.type} />
                        <span className="text-sm text-slate-200 flex-1 truncate">{c.title}</span>
                        <span className="text-[11px] text-slate-600">{wordCount(c.content)}p</span>
                        <CopyBtn text={`## ${c.title}\n\n${c.content}`} />
                      </div>
                    ))}
                    <div className="flex justify-between items-center pt-2 border-t border-white/8 mt-1 px-1">
                      <span className="text-xs text-slate-500">
                        Total: {result.chunks.reduce((a, c) => a + wordCount(c.content), 0)} palabras · ~{result.chunks.reduce((a, c) => a + approxTokens(c.content), 0)} tokens
                      </span>
                      <CopyBtn text={getCodyKnowledge(result)} label="Copiar completo" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ── TAB: CHUNKS ──────────────────────────────────────── */}
            {tab === "chunks" && (
              <div className="flex flex-col gap-2">
                {result.chunks.map((chunk, i) => {
                  const open = expandedChunk === i;
                  return (
                    <div key={i} className={`rounded-xl border overflow-hidden transition-all ${open ? "border-indigo-800/40 bg-indigo-950/10" : "border-white/8 bg-white/2"}`}>
                      <button onClick={() => setExpandedChunk(open ? null : i)}
                        className="w-full flex items-center gap-2.5 px-4 py-3 text-left cursor-pointer hover:bg-white/3 transition-colors">
                        <span className="font-mono text-[11px] text-slate-600 min-w-[20px] font-medium">{String(chunk.id ?? i + 1).padStart(2, "0")}</span>
                        <Badge type={chunk.type} />
                        <span className="font-medium text-sm text-slate-100 flex-1 truncate">{chunk.title}</span>
                        <span className="text-[11px] text-slate-500 whitespace-nowrap hidden sm:block">
                          {chunk.suggested_questions?.length || 0} preguntas · {wordCount(chunk.content)}p
                        </span>
                        <IconChevronDown size={15} className={`text-slate-500 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
                      </button>
                      {open && (
                        <div className="border-t border-white/8 px-4 pb-4 pt-3 flex flex-col gap-3">
                          {chunk.suggested_questions?.length > 0 && (
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 mb-2">Preguntas que responde</p>
                              {chunk.suggested_questions.map((q, qi) => (
                                <div key={qi} className="flex gap-2 text-sm mb-1.5">
                                  <IconMessageQuestion size={14} className="text-indigo-400 flex-shrink-0 mt-0.5" />
                                  <span className="text-slate-300">{q}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {chunk.keywords?.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {chunk.keywords.map((kw, ki) => (
                                <span key={ki} className="text-[11px] px-2 py-0.5 rounded-full bg-white/5 border border-white/8 text-slate-400">{kw}</span>
                              ))}
                            </div>
                          )}
                          <pre className="bg-black/30 border border-white/8 rounded-lg p-4 font-mono text-[12px] leading-relaxed text-slate-300 whitespace-pre-wrap max-h-80 overflow-y-auto">
                            {chunk.content}
                          </pre>
                          <CopyBtn text={chunk.content} label="Copiar chunk" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── TAB: JSON ────────────────────────────────────────── */}
            {tab === "json" && (
              <div>
                <div className="flex justify-end mb-2">
                  <CopyBtn text={JSON.stringify(result, null, 2)} label="Copiar JSON" />
                </div>
                <pre className="bg-black/40 border border-white/8 rounded-xl p-4 font-mono text-[12px] leading-relaxed text-slate-300 overflow-auto max-h-[520px]">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}

        <p className="text-center text-xs text-slate-700 mt-10">
          ChunkBOT · PDF · DOCX · MD · TXT · Procesamiento local con Ollama · Datos nunca almacenados
        </p>
      </div>
    </div>
  );
}
