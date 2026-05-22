import { useState, useCallback, useRef, useEffect } from "react";

// ─────────────────────────────────────────────────────────────────
// PROMPT ENGINEERING — optimizado para getcody.ai
// Técnicas aplicadas:
//  • Role + expertise con contexto institucional universitario
//  • Chain-of-thought en 4 fases (analizar → planificar → generar → verificar)
//  • Dos variantes de system_context: completo y compact (getcody)
//  • suggested_questions por chunk (demo RAG instantáneo)
//  • Restricciones negativas explícitas
//  • Self-check antes del output final
// -----------------------------------------------------------------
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

// ─── PROVIDERS ────────────────────────────────────────────────────
const loadPdfJs = () => new Promise((resolve, reject) => {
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
    text += c.items.map(i => i.str).join(" ") + "\n\n";
  }
  return text.trim();
};

const PROVIDERS = {
  groq: {
    name: "Groq · Llama Scout",
    badge: "100% Gratis",
    badgeColor: "#3b6d11",
    badgeBg: "#eaf3de",
    icon: "ti-bolt",
    iconColor: "#639922",
    hint: "API key gratis en console.groq.com — sin tarjeta",
    models: [
      { id: "meta-llama/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout (recomendado)" },
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B (alternativa)" },
      { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B (más rápido)" },
    ],
    call: async (apiKey, base64, filename, model, onProgress) => {
      onProgress("Extrayendo texto del PDF...");
      const text = await extractPdfText(base64);
      if (text.length < 50) throw new Error("No se pudo extraer texto del PDF. Probá con un PDF con texto seleccionable.");
      onProgress(`Procesando con ${model.split("/").pop()}...`);
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          max_tokens: 8000,
          temperature: 0.1,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: `Procesá el documento "${filename}":\n\n${text.slice(0, 28000)}\n\nDevolvé el JSON.` }
          ]
        })
      });
      if (!r.ok) { const e = await r.json(); throw new Error(e.error?.message || `Groq error ${r.status}`); }
      const d = await r.json();
      return d.choices?.[0]?.message?.content || "";
    }
  },
  gemini: {
    name: "Gemini Flash",
    badge: "Gratis",
    badgeColor: "#185fa5",
    badgeBg: "#e6f1fb",
    icon: "ti-brand-google",
    iconColor: "#4285F4",
    hint: "API key gratis en aistudio.google.com — sin tarjeta de crédito",
    models: [
      { id: "gemini-1.5-flash", label: "Gemini 1.5 Flash" },
      { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
    ],
    call: async (apiKey, base64, filename, model, onProgress) => {
      onProgress("Enviando PDF a Gemini...");
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ parts: [
              { inline_data: { mime_type: "application/pdf", data: base64 } },
              { text: `Procesá el documento "${filename}" y devolvé el JSON.` }
            ]}],
            generation_config: { max_output_tokens: 8000, temperature: 0.1 }
          })
        }
      );
      if (!r.ok) { const e = await r.json(); throw new Error(e.error?.message || `Gemini error ${r.status}`); }
      const d = await r.json();
      return d.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    }
  },
  anthropic: {
    name: "Claude Sonnet",
    badge: "Personal",
    badgeColor: "#854f0b",
    badgeBg: "#faeeda",
    icon: "ti-robot",
    iconColor: "#C9604A",
    hint: "Usá tu API key personal de console.anthropic.com",
    models: [{ id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4" }],
    call: async (apiKey, base64, filename, model, onProgress) => {
      onProgress("Analizando con Claude...");
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model,
          max_tokens: 8000,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } },
            { type: "text", text: `Procesá "${filename}" y devolvé el JSON.` }
          ]}]
        })
      });
      if (!r.ok) { const e = await r.json(); throw new Error(e.error?.message || `Anthropic error ${r.status}`); }
      const d = await r.json();
      return d.content?.map(i => i.text || "").join("") || "";
    }
  }
};

const TYPE_META = {
  text:       { label: "Texto",         bg: "var(--color-background-secondary)", col: "var(--color-text-secondary)" },
  table:      { label: "Tabla",         bg: "#e6f1fb", col: "#185fa5" },
  procedure:  { label: "Procedimiento", bg: "#eaf3de", col: "#3b6d11" },
  faq:        { label: "FAQ",           bg: "#faeeda", col: "#854f0b" },
  contact:    { label: "Contacto",      bg: "#fbeaf0", col: "#993556" },
  definition: { label: "Definición",    bg: "#eeedfe", col: "#534ab7" },
  regulation: { label: "Reglamento",    bg: "#faece7", col: "#993c1d" },
  schedule:   { label: "Calendario",    bg: "#e1f5ee", col: "#0f6e56" },
};

// ─── UTILS ────────────────────────────────────────────────────────
const approxTokens = (text) => Math.ceil((text || "").length / 3.5);
const wordCount = (text) => (text || "").trim().split(/\s+/).filter(Boolean).length;

// ─── SMALL COMPONENTS ─────────────────────────────────────────────
function Badge({ type }) {
  const m = TYPE_META[type] || TYPE_META.text;
  return <span style={{ background: m.bg, color: m.col, fontSize: 11, fontWeight: 500, padding: "2px 9px", borderRadius: 20, textTransform: "uppercase", letterSpacing: "0.04em", flexShrink: 0, whiteSpace: "nowrap" }}>{m.label || type}</span>;
}

function CopyBtn({ text, label = "Copiar", full = false }) {
  const [ok, setOk] = useState(false);
  const go = async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 2000); } catch(e){} };
  return (
    <button onClick={go} style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5, padding: "6px 14px", ...(full ? { width: "100%", justifyContent: "center" } : {}) }}>
      <i className={`ti ti-${ok ? "check" : "copy"}`} style={{ fontSize: 13 }} aria-hidden="true" />
      {ok ? "¡Copiado!" : label}
    </button>
  );
}

function TokenMeter({ text, limit = 300 }) {
  const tokens = approxTokens(text);
  const words = wordCount(text);
  const pct = Math.min((tokens / limit) * 100, 100);
  const over = tokens > limit;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{ flex: 1, height: 4, borderRadius: 2, background: "var(--color-border-tertiary)", overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${pct}%`, borderRadius: 2, background: over ? "var(--color-text-danger)" : tokens > limit * 0.8 ? "var(--color-text-warning)" : "var(--color-text-success)", transition: "width 0.3s ease" }} />
      </div>
      <span style={{ fontSize: 11, color: over ? "var(--color-text-danger)" : "var(--color-text-secondary)", whiteSpace: "nowrap", minWidth: 100 }}>
        ~{tokens} tokens · {words} palabras
        {over && " ⚠ supera límite"}
      </span>
    </div>
  );
}

// ─── MAIN ──────────────────────────────────────────────────────────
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

  const handleFile = useCallback((f) => {
    if (f?.type === "application/pdf") { setFile(f); setError(null); }
    else if (f) setError("Solo se aceptan archivos PDF.");
  }, []);

  const process = async () => {
    if (!file || !apiKey.trim()) return;
    setLoading(true); setError(null);
    try {
      const base64 = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result.split(",")[1]);
        r.onerror = () => rej(new Error("Error leyendo archivo"));
        r.readAsDataURL(file);
      });
      const raw = await prov.call(apiKey.trim(), base64, file.name, model, setProgress);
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
    r.chunks.map((c, i) =>
      `## ${c.title}\n\n${c.content}`
    ).join("\n\n---\n\n");

  const downloadJSON = () => {
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `${file.name.replace(".pdf", "")}_getcody.json`
    });
    a.click(); URL.revokeObjectURL(a.href);
  };

  const systemText = result
    ? (useCompact ? result.system_context_compact : result.system_context_full) || result.system_context_full || ""
    : "";

  return (
    <div style={{ fontFamily: "var(--font-sans)", maxWidth: 680, margin: "0 auto", padding: "1.5rem 0 2rem" }}>
      <h2 className="sr-only">PDF → getcody.ai — generador de system prompt y chunks para bots universitarios</h2>

      {/* ── HEADER ─────────────────────────────────────────────── */}
      <div style={{ marginBottom: "1.75rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <div style={{ background: "var(--color-background-secondary)", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-md)", width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="ti ti-file-type-pdf" style={{ fontSize: 20, color: "var(--color-text-secondary)" }} aria-hidden="true" />
          </div>
          <div>
            <div style={{ fontWeight: 500, fontSize: 17, lineHeight: 1.2 }}>PDF → getcody.ai</div>
            <div style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>System prompt + knowledge chunks listos para cargar</div>
          </div>
          {result && (
            <button onClick={() => { setResult(null); setFile(null); setError(null); }} style={{ marginLeft: "auto", fontSize: 12, display: "flex", alignItems: "center", gap: 5, padding: "5px 12px" }}>
              <i className="ti ti-refresh" style={{ fontSize: 13 }} aria-hidden="true" /> Nuevo PDF
            </button>
          )}
        </div>
      </div>

      {!result && (
        <>
          {/* ── PROVIDER SELECTION ──────────────────────────────── */}
          <div style={{ marginBottom: "1rem" }}>
            <div style={{ fontSize: 12, fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--color-text-tertiary)", marginBottom: 8 }}>
              Modelo de IA
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
              {Object.entries(PROVIDERS).map(([id, p]) => {
                const active = providerId === id;
                return (
                  <div key={id} onClick={() => { setProviderId(id); setModelIdx(0); setApiKey(""); }}
                    style={{ border: `${active ? 2 : 0.5}px solid ${active ? "var(--color-border-info)" : "var(--color-border-tertiary)"}`, borderRadius: "var(--border-radius-lg)", padding: "12px", cursor: "pointer", background: active ? "var(--color-background-info)" : "var(--color-background-primary)", position: "relative" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                      <i className={`ti ${p.icon}`} style={{ fontSize: 18, color: p.iconColor }} aria-hidden="true" />
                      <span style={{ fontSize: 10, fontWeight: 600, background: p.badgeBg, color: p.badgeColor, padding: "1px 7px", borderRadius: 20, letterSpacing: "0.03em" }}>{p.badge}</span>
                    </div>
                    <div style={{ fontWeight: 500, fontSize: 13 }}>{p.name}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* ── MODEL SELECTOR (if multiple) ────────────────────── */}
          {prov.models.length > 1 && (
            <div style={{ marginBottom: "1rem" }}>
              <div style={{ fontSize: 12, fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--color-text-tertiary)", marginBottom: 8 }}>Modelo</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {prov.models.map((m, i) => (
                  <button key={m.id} onClick={() => setModelIdx(i)}
                    style={{ fontSize: 12, padding: "5px 14px", background: modelIdx === i ? "var(--color-background-primary)" : "transparent", border: `${modelIdx === i ? 2 : 0.5}px solid ${modelIdx === i ? "var(--color-border-primary)" : "var(--color-border-tertiary)"}`, fontWeight: modelIdx === i ? 500 : 400 }}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── API KEY ──────────────────────────────────────────── */}
          <div style={{ background: "var(--color-background-primary)", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", padding: "1rem 1.25rem", marginBottom: "1rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <label style={{ fontSize: 13, fontWeight: 500 }}>API Key — {prov.name}</label>
              <a href={providerId === "groq" ? "https://console.groq.com/keys" : providerId === "gemini" ? "https://aistudio.google.com/apikey" : "https://console.anthropic.com/settings/keys"}
                target="_blank" rel="noopener noreferrer"
                style={{ fontSize: 11, color: "var(--color-text-info)", display: "flex", alignItems: "center", gap: 3 }}>
                Obtener key <i className="ti ti-external-link" style={{ fontSize: 11 }} aria-hidden="true" />
              </a>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input type={showKey ? "text" : "password"} value={apiKey} onChange={e => setApiKey(e.target.value)}
                placeholder={providerId === "groq" ? "gsk_..." : providerId === "gemini" ? "AIza..." : "sk-ant-..."}
                style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 13 }} />
              <button onClick={() => setShowKey(v => !v)} style={{ padding: "7px 10px" }} aria-label={showKey ? "Ocultar" : "Mostrar"}>
                <i className={`ti ti-eye${showKey ? "-off" : ""}`} style={{ fontSize: 14 }} aria-hidden="true" />
              </button>
            </div>
            <div style={{ fontSize: 12, color: "var(--color-text-secondary)", marginTop: 6, display: "flex", alignItems: "center", gap: 5 }}>
              <i className="ti ti-lock" style={{ fontSize: 12 }} aria-hidden="true" />
              {prov.hint} · La key no sale de tu navegador.
            </div>
          </div>

          {/* ── DROP ZONE ────────────────────────────────────────── */}
          <div
            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files[0]); }}
            onClick={() => !file && fileRef.current?.click()}
            style={{ border: `1.5px dashed ${dragOver ? "var(--color-border-info)" : file ? "var(--color-border-success)" : "var(--color-border-secondary)"}`, borderRadius: "var(--border-radius-lg)", padding: file ? "1rem 1.25rem" : "2rem", textAlign: "center", cursor: file ? "default" : "pointer", background: dragOver ? "var(--color-background-info)" : file ? "var(--color-background-success)" : "var(--color-background-secondary)", marginBottom: "1rem", transition: "all 0.15s" }}>
            <input ref={fileRef} type="file" accept=".pdf" style={{ display: "none" }} onChange={e => handleFile(e.target.files[0])} />
            {file ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <i className="ti ti-file-check" style={{ fontSize: 22, color: "var(--color-text-success)", flexShrink: 0 }} aria-hidden="true" />
                <div style={{ textAlign: "left", flex: 1 }}>
                  <div style={{ fontWeight: 500, fontSize: 14 }}>{file.name}</div>
                  <div style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>{(file.size / 1024).toFixed(0)} KB</div>
                </div>
                <button onClick={e => { e.stopPropagation(); setFile(null); }} style={{ fontSize: 12, padding: "4px 10px" }}>
                  <i className="ti ti-x" style={{ fontSize: 12 }} aria-hidden="true" /> Cambiar
                </button>
              </div>
            ) : (
              <>
                <i className="ti ti-cloud-upload" style={{ fontSize: 32, color: "var(--color-text-tertiary)", display: "block", marginBottom: 8 }} aria-hidden="true" />
                <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 3 }}>Arrastrá el PDF acá</div>
                <div style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>o hacé click para seleccionar</div>
              </>
            )}
          </div>

          {error && (
            <div style={{ background: "var(--color-background-danger)", border: "0.5px solid var(--color-border-danger)", borderRadius: "var(--border-radius-md)", padding: "10px 14px", marginBottom: "1rem", fontSize: 13, color: "var(--color-text-danger)", display: "flex", gap: 8 }}>
              <i className="ti ti-alert-circle" style={{ fontSize: 15, flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button onClick={process} disabled={!file || !apiKey.trim() || loading}
            style={{ width: "100%", padding: "11px", fontSize: 14, fontWeight: 500, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: (!file || !apiKey.trim() || loading) ? 0.45 : 1, cursor: (!file || !apiKey.trim() || loading) ? "not-allowed" : "pointer" }}>
            {loading
              ? <><i className="ti ti-loader-2" style={{ fontSize: 16, animation: "spin 1s linear infinite" }} aria-hidden="true" />{progress || "Procesando..."}</>
              : <><i className="ti ti-sparkles" style={{ fontSize: 16 }} aria-hidden="true" />Generar con {prov.name}</>}
          </button>
        </>
      )}

      {/* ── RESULTS ────────────────────────────────────────────────── */}
      {result && (
        <>
          {/* Meta bar */}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "8px 12px", background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md)", marginBottom: "1.25rem", fontSize: 12 }}>
            {[result.department, result.document_type, result.target_audience].filter(Boolean).map((v, i) => (
              <span key={i} style={{ color: "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: 4 }}>
                <i className={`ti ${["ti-building","ti-file","ti-users"][i]}`} style={{ fontSize: 12 }} aria-hidden="true" />
                {v}
              </span>
            ))}
            <span style={{ color: "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: 4 }}>
              <i className="ti ti-puzzle" style={{ fontSize: 12 }} aria-hidden="true" />
              {result.chunks.length} chunks
            </span>
            <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
              <CopyBtn text={JSON.stringify(result, null, 2)} label="JSON" />
              <button onClick={downloadJSON} style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5, padding: "5px 12px" }}>
                <i className="ti ti-download" style={{ fontSize: 13 }} aria-hidden="true" /> Descargar
              </button>
            </div>
          </div>

          {/* TABS */}
          <div style={{ display: "flex", borderBottom: "0.5px solid var(--color-border-tertiary)", marginBottom: "1.25rem", gap: 0 }}>
            {[
              { id: "getcody", label: "getcody.ai", icon: "ti-brand-telegram" },
              { id: "chunks", label: `Chunks · ${result.chunks.length}`, icon: "ti-layout-grid" },
              { id: "json", label: "JSON", icon: "ti-code" },
            ].map(t => (
              <button key={t.id} onClick={() => setTab(t.id)} style={{ fontSize: 13, fontWeight: tab === t.id ? 500 : 400, padding: "8px 16px", border: "none", background: "transparent", borderBottom: tab === t.id ? "2px solid var(--color-text-primary)" : "2px solid transparent", color: tab === t.id ? "var(--color-text-primary)" : "var(--color-text-secondary)", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, marginBottom: -1 }}>
                <i className={`ti ${t.icon}`} style={{ fontSize: 13 }} aria-hidden="true" />
                {t.label}
              </button>
            ))}
          </div>

          {/* ── TAB: GETCODY ─────────────────────────────────────── */}
          {tab === "getcody" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>

              {/* System Prompt */}
              <div style={{ border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", overflow: "hidden" }}>
                <div style={{ background: "var(--color-background-secondary)", padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "0.5px solid var(--color-border-tertiary)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <i className="ti ti-terminal-2" style={{ fontSize: 15, color: "var(--color-text-secondary)" }} aria-hidden="true" />
                    <span style={{ fontWeight: 500, fontSize: 14 }}>System Prompt</span>
                    <span style={{ fontSize: 11, background: "var(--color-background-info)", color: "var(--color-text-info)", padding: "1px 8px", borderRadius: 20 }}>
                      Pegar en getcody → Bot settings
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--color-text-secondary)", cursor: "pointer" }}>
                      <input type="checkbox" checked={useCompact} onChange={e => setUseCompact(e.target.checked)} style={{ accentColor: "currentColor" }} />
                      Compacto
                    </label>
                    <CopyBtn text={systemText} label="Copiar" />
                  </div>
                </div>
                <div style={{ padding: "12px 14px" }}>
                  <TokenMeter text={systemText} limit={350} />
                  <pre style={{ margin: "10px 0 0", fontFamily: "var(--font-mono)", fontSize: 13, lineHeight: 1.7, whiteSpace: "pre-wrap", color: "var(--color-text-primary)", maxHeight: 280, overflowY: "auto" }}>
                    {systemText}
                  </pre>
                </div>
              </div>

              {/* Knowledge Source */}
              <div style={{ border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", overflow: "hidden" }}>
                <div style={{ background: "var(--color-background-secondary)", padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "0.5px solid var(--color-border-tertiary)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <i className="ti ti-books" style={{ fontSize: 15, color: "var(--color-text-secondary)" }} aria-hidden="true" />
                    <span style={{ fontWeight: 500, fontSize: 14 }}>Fuente de Conocimiento</span>
                    <span style={{ fontSize: 11, background: "var(--color-background-success)", color: "var(--color-text-success)", padding: "1px 8px", borderRadius: 20 }}>
                      Pegar en getcody → Knowledge
                    </span>
                  </div>
                  <CopyBtn text={getCodyKnowledge(result)} label="Copiar todo" />
                </div>
                <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
                  {result.chunks.map((c, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md)" }}>
                      <span style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: "var(--color-text-tertiary)", minWidth: 22 }}>{String(c.id ?? i+1).padStart(2,"0")}</span>
                      <Badge type={c.type} />
                      <span style={{ fontSize: 13, flex: 1, color: "var(--color-text-primary)" }}>{c.title}</span>
                      <span style={{ fontSize: 11, color: "var(--color-text-tertiary)" }}>{wordCount(c.content)} palabras</span>
                      <CopyBtn text={`## ${c.title}\n\n${c.content}`} label="Copiar" />
                    </div>
                  ))}
                  <div style={{ padding: "8px 0 2px", borderTop: "0.5px solid var(--color-border-tertiary)", marginTop: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>
                      Total: {result.chunks.reduce((a, c) => a + wordCount(c.content), 0)} palabras · ~{result.chunks.reduce((a, c) => a + approxTokens(c.content), 0)} tokens
                    </span>
                    <CopyBtn text={getCodyKnowledge(result)} label="Copiar fuente completa" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── TAB: CHUNKS ──────────────────────────────────────── */}
          {tab === "chunks" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {result.chunks.map((chunk, i) => {
                const open = expandedChunk === i;
                return (
                  <div key={i} style={{ background: "var(--color-background-primary)", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", overflow: "hidden" }}>
                    <div onClick={() => setExpandedChunk(open ? null : i)}
                      style={{ padding: "11px 14px", cursor: "pointer", display: "flex", alignItems: "center", gap: 9, userSelect: "none" }}>
                      <span style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: "var(--color-text-tertiary)", minWidth: 22, fontWeight: 500 }}>
                        {String(chunk.id ?? i+1).padStart(2,"0")}
                      </span>
                      <Badge type={chunk.type} />
                      <span style={{ fontWeight: 500, fontSize: 13, flex: 1 }}>{chunk.title}</span>
                      <span style={{ fontSize: 11, color: "var(--color-text-tertiary)", whiteSpace: "nowrap" }}>
                        {chunk.suggested_questions?.length || 0} preguntas · {wordCount(chunk.content)}p
                      </span>
                      <i className={`ti ti-chevron-${open ? "up" : "down"}`} style={{ fontSize: 13, color: "var(--color-text-tertiary)", flexShrink: 0 }} aria-hidden="true" />
                    </div>
                    {open && (
                      <div style={{ borderTop: "0.5px solid var(--color-border-tertiary)", padding: "12px 14px" }}>
                        {chunk.suggested_questions?.length > 0 && (
                          <div style={{ marginBottom: 12 }}>
                            <div style={{ fontSize: 11, fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--color-text-tertiary)", marginBottom: 7 }}>Preguntas que responde</div>
                            {chunk.suggested_questions.map((q, qi) => (
                              <div key={qi} style={{ display: "flex", gap: 7, fontSize: 13, marginBottom: 5 }}>
                                <i className="ti ti-message-question" style={{ fontSize: 13, color: "var(--color-text-info)", flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                                <span style={{ color: "var(--color-text-secondary)" }}>{q}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {chunk.keywords?.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 10 }}>
                            {chunk.keywords.map((kw, ki) => (
                              <span key={ki} style={{ fontSize: 11, background: "var(--color-background-secondary)", color: "var(--color-text-secondary)", padding: "2px 8px", borderRadius: 20 }}>{kw}</span>
                            ))}
                          </div>
                        )}
                        <pre style={{ background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md)", padding: "1rem", margin: "0 0 10px", fontSize: 13, lineHeight: 1.7, whiteSpace: "pre-wrap", fontFamily: "var(--font-mono)", color: "var(--color-text-primary)", maxHeight: 340, overflowY: "auto" }}>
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
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
                <CopyBtn text={JSON.stringify(result, null, 2)} label="Copiar JSON" />
              </div>
              <pre style={{ background: "var(--color-background-secondary)", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", padding: "1rem", fontSize: 12, lineHeight: 1.6, overflowX: "auto", overflowY: "auto", maxHeight: 520, fontFamily: "var(--font-mono)", color: "var(--color-text-primary)", margin: 0 }}>
                {JSON.stringify(result, null, 2)}
              </pre>
            </div>
          )}
        </>
      )}

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
