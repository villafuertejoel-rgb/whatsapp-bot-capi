import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { searchKnowledgeInNeon, seedKnowledgeToNeon } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const CATALOG_PATH = path.join(DATA_DIR, 'catalogo.json');
export const MEDIA_REGISTRY_PATH = path.join(DATA_DIR, 'media', 'registro.json');
export const KNOWLEDGE_DIR = path.join(DATA_DIR, 'knowledge');
export const KNOWLEDGE_SOURCES_PATH = path.join(KNOWLEDGE_DIR, 'fuentes.json');
export const KNOWLEDGE_INDICES_DIR = path.join(KNOWLEDGE_DIR, 'indices');
export const LEARNING_MEMORY_PATH = path.join(DATA_DIR, 'learning_memory.json');

let cachedCatalog = null;
let cachedMediaRegistry = null;
let cachedSources = null;
let cachedPagesBySku = null;
let cachedLearningMemory = null;

// ==================== CANONICAL CATALOG & MEDIA REGISTRY ====================

export function loadCatalog() {
  if (cachedCatalog) return cachedCatalog;
  try {
    if (fs.existsSync(CATALOG_PATH)) {
      cachedCatalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      return cachedCatalog;
    }
  } catch {
    // fallback below
  }
  cachedCatalog = {
    version: '2026-11-27.1',
    marca: 'Aula Prime',
    zona_horaria: 'America/Lima',
    moneda: 'PEN',
    productos: {
      CAPI_LIBRO: {
        titulo: 'Apuntes de Inglés del Profesor Capi',
        formato: 'libro digital ilustrado',
        edicion: '460-vigente',
        precio_centimos: 1000,
        paginas_contenido: 435,
        paginas_solucionario_y_extras: 25,
        paginas_totales: 460,
        incluye: ['CAPI_TARJETAS'],
        entrega_env: 'ACCESO_LIBRO_Y_TARJETAS',
        muestra_default: 'libro_5',
        ayuda_acceso: 'Abra la carpeta «El libro de inglés del Profesor Capi» desde el enlace de entrega y toque el PDF.'
      },
      CAPI_TARJETAS: {
        titulo: 'No lo traduzcas, dilo · 200 tarjetas de frases',
        edicion: '200-vigente',
        tarjetas: 200,
        paginas_archivo: 102,
        venta_separada: false,
        entrega_env: 'ACCESO_LIBRO_Y_TARJETAS',
        muestra_a_solicitud: 'tarjetas_pedidas',
        ayuda_acceso: 'Abra la carpeta «El bono “No lo traduzcas, dilo”» y toque el archivo de esa carpeta.'
      },
      CAPI_MAPAS: {
        titulo: 'Mapas Mentales de Inglés Visual',
        formato: 'complemento digital de repaso',
        edicion: '301-vigente',
        paginas_totales: 301,
        oferta_centimos: 600,
        precio_anterior_centimos: 1200,
        minutos_post_entrega_rango: [5, 10],
        vigencia_horas_desde_primer_envio: 5,
        entrega_env: 'ACCESO_MAPAS',
        muestra_a_solicitud: 'mapas_inicial_pedido'
      }
    },
    pago: {
      yape_numero: '934468688',
      qr_asset_id: 'pago_qr_yape',
      titular_env: 'YAPE_TITULAR_AUTORIZADO',
      transferencia_solo_si_solicitan_y_esta_verificada: true,
      transferencia_cuenta_env: 'TRANSFERENCIA_CUENTA_AUTORIZADA'
    },
    comunicacion: {
      medios_iniciales: ['libro_5'],
      video_de_prueba: 'video_capi_demo',
      video_original_para_revision: 'video_capi_original',
      video_primero_en_produccion: false,
      pausa_comercial_seg_rango: [5, 10],
      separacion_imagenes_seg: 5
    },
    practica_sugerida: {
      activacion: 'validar_config_y_presupuesto_en_pruebas',
      modelo: 'gemini-flash-lite-latest',
      max_casos_por_dia: 10,
      max_llamadas_por_dia: 12,
      max_usd_por_dia: 0.1,
      permitir_envios_reales: false,
      aprobacion_para_publicar: true
    }
  };
  return cachedCatalog;
}

export function loadMediaRegistry() {
  if (cachedMediaRegistry) return cachedMediaRegistry;
  try {
    if (fs.existsSync(MEDIA_REGISTRY_PATH)) {
      cachedMediaRegistry = JSON.parse(fs.readFileSync(MEDIA_REGISTRY_PATH, 'utf8'));
      return cachedMediaRegistry;
    }
  } catch {
    // ignore
  }
  cachedMediaRegistry = { version: '2026-11-27.1', secuencias: {}, archivos: {} };
  return cachedMediaRegistry;
}

export function getApprovedPreviewPagesSet() {
  const reg = loadMediaRegistry();
  const map = new Map();
  for (const [assetId, info] of Object.entries(reg.archivos || {})) {
    if (info?.publico === false) continue;
    if (info?.sku && info?.pagina) {
      map.set(`${info.sku}:${info.pagina}`, {
        assetId,
        file: path.basename(info.ruta || ''),
        titulo: info.titulo || '',
        pie: info.pie || '',
        tipo: info.tipo || 'image/jpeg'
      });
    }
  }
  return map;
}

// ==================== 863-PAGE VERIFIED KNOWLEDGE INDEX ====================

function normalizeSpanish(str = '') {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS_ES = new Set([
  'de', 'la', 'que', 'el', 'en', 'y', 'a', 'los', 'del', 'se', 'las', 'por', 'un', 'para',
  'con', 'no', 'una', 'su', 'al', 'lo', 'como', 'mas', 'pero', 'sus', 'le', 'ya', 'o',
  'este', 'si', 'porque', 'esta', 'entre', 'cuando', 'muy', 'sin', 'sobre', 'tambien',
  'me', 'hasta', 'hay', 'donde', 'quien', 'desde', 'todo', 'nos', 'durante', 'todos',
  'uno', 'les', 'ni', 'contra', 'otros', 'ese', 'eso', 'ante', 'ellos', 'e', 'esto',
  'mi', 'mis', 'tu', 'tus', 'te', 'ti', 'es', 'son', 'fue', 'ser', 'tiene', 'tienen',
  'quiero', 'hola', 'buenas', 'sirve', 'trae', 'viene', 'libro', 'apuntes', 'ingles',
  'profesor', 'capi', 'puedo', 'como', 'cual', 'cuanto', 'tiene', 'hay', 'algo'
]);

function tokenizeQuery(q = '') {
  const norm = normalizeSpanish(q);
  if (!norm) return [];
  return [...new Set(norm.split(' ').filter((w) => w.length >= 2 && !STOPWORDS_ES.has(w)))];
}

export function loadKnowledgeSources() {
  if (cachedSources) return cachedSources;
  try {
    if (fs.existsSync(KNOWLEDGE_SOURCES_PATH)) {
      cachedSources = JSON.parse(fs.readFileSync(KNOWLEDGE_SOURCES_PATH, 'utf8'));
      return cachedSources;
    }
  } catch {
    // ignore
  }
  cachedSources = [];
  return cachedSources;
}

export function loadKnowledgePages() {
  if (cachedPagesBySku) return cachedPagesBySku;
  const previewMap = getApprovedPreviewPagesSet();
  const bySku = { CAPI_LIBRO: [], CAPI_TARJETAS: [], CAPI_MAPAS: [] };

  for (const sku of Object.keys(bySku)) {
    const filePath = path.join(KNOWLEDGE_INDICES_DIR, `${sku}.jsonl`);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const rec = JSON.parse(line);
        const pageNum = Number(rec.pagina) || 0;
        if (!pageNum) continue;
        const preview = previewMap.get(`${sku}:${pageNum}`) || null;
        const text = String(rec.texto || '').trim();
        bySku[sku].push({
          sku,
          edicion: rec.edicion || '',
          pagina: pageNum,
          metodo: rec.metodo || 'capa_texto',
          revision: rec.revision || '',
          texto: text,
          normText: normalizeSpanish(text),
          approvedPreview: preview
        });
      } catch {
        // skip malformed line
      }
    }
  }

  cachedPagesBySku = bySku;
  return cachedPagesBySku;
}

export function getKnowledgeStats() {
  const sources = loadKnowledgeSources();
  const pagesBySku = loadKnowledgePages();
  const counts = {};
  let totalPages = 0;
  for (const [sku, list] of Object.entries(pagesBySku)) {
    counts[sku] = list.length;
    totalPages += list.length;
  }
  const catalog = loadCatalog();
  return {
    catalogVersion: catalog.edicion || catalog.version || '460-vigente',
    sourcesCount: sources.length,
    totalPages,
    counts,
    bySku: counts,
    sources: sources.map((s) => ({
      sku: s.sku,
      edition: s.edicion,
      pages: s.paginas_fisicas,
      sha256: s.sha256,
      verifiedMatch: Boolean(s.coincide_byte_por_byte_con_entrega),
      indexedPages: counts[s.sku] || 0
    }))
  };
}

export async function syncKnowledgeIndexToNeon() {
  const sources = loadKnowledgeSources();
  const pagesBySku = loadKnowledgePages();
  return seedKnowledgeToNeon({ sources, pagesBySku });
}

// High-precision curated topic shortcuts (exact verified pages from the 460-page book & 200 tarjetas & 301 mapas)
const EXACT_TOPIC_HINTS = [
  { re: /\b(pedir comida|restaurante|cafe|menu|mesero|ordenar comida|comida)\b/, sku: 'CAPI_LIBRO', page: 296, assetId: 'libro_p296' },
  { re: /\b(pronombres|i you he she|desde cero|empezar|comenzar|principiante)\b/, sku: 'CAPI_LIBRO', page: 24, assetId: 'libro_p024' },
  { re: /\b(articulos|a an the|a vs an)\b/, sku: 'CAPI_LIBRO', page: 48, assetId: 'libro_p048' },
  { re: /\b(adjetivos|describir|osascomp)\b/, sku: 'CAPI_LIBRO', page: 59, assetId: 'libro_p059' },
  { re: /\b(12 tiempos|tiempos verbales|presente|pasado|futuro|tabla de tiempos)\b/, sku: 'CAPI_LIBRO', page: 122, assetId: 'libro_p122' },
  { re: /\b(verbos|top 50|irregulares)\b/, sku: 'CAPI_LIBRO', page: 90, assetId: '' },
  { re: /\b(preposiciones|in on at)\b/, sku: 'CAPI_LIBRO', page: 158, assetId: '' },
  { re: /\b(preguntas|wh questions|do does)\b/, sku: 'CAPI_LIBRO', page: 185, assetId: '' },
  { re: /\b(condicionales|reported speech)\b/, sku: 'CAPI_LIBRO', page: 208, assetId: '' },
  { re: /\b(salud|farmacia|medico|hospital|doctor)\b/, sku: 'CAPI_LIBRO', page: 226, assetId: '' },
  { re: /\b(escuela|colegio|universidad|tareas|examen)\b/, sku: 'CAPI_LIBRO', page: 243, assetId: '' },
  { re: /\b(trabajo|oficina|entrevista|correo|videollamada|laboral|negociacion)\b/, sku: 'CAPI_LIBRO', page: 254, assetId: '' },
  { re: /\b(viaje|viajar|viajo|aeropuerto|hotel|taxi|transporte|direcciones)\b/, sku: 'CAPI_LIBRO', page: 268, assetId: '' },
  { re: /\b(familia|hijos|crianza)\b/, sku: 'CAPI_LIBRO', page: 284, assetId: '' },
  { re: /\b(emergencias|policia|911)\b/, sku: 'CAPI_LIBRO', page: 311, assetId: '' },
  { re: /\b(solucionario|respuestas|ejercicios resueltos|460|25 paginas)\b/, sku: 'CAPI_LIBRO', page: 436, assetId: '' },
  { re: /\b(pronunciacion|audio|audios|pares minimos|hablar)\b/, sku: 'CAPI_LIBRO', page: 459, assetId: '' },
  { re: /\b(tarjetas|bono|no lo traduzcas|reacciones|frases cotidianas)\b/, sku: 'CAPI_TARJETAS', page: 2, assetId: 'tarjetas_p002' },
  { re: /\b(oraciones cortas)\b/, sku: 'CAPI_MAPAS', page: 38, assetId: 'mapas_p038' },
  { re: /\b(preposiciones)\b/, sku: 'CAPI_MAPAS', page: 110, assetId: 'mapas_p110' },
  { re: /\b(preguntas en pasado)\b/, sku: 'CAPI_MAPAS', page: 150, assetId: 'mapas_p150' }
];

export async function searchProductKnowledge({
  query = '',
  mapasEligible = false,
  preferredSkus = null,
  limit = 4
} = {}) {
  const normQ = normalizeSpanish(query);
  if (!normQ) return { hits: [], results: [] };

  // HARD SECURITY FILTER: CAPI_MAPAS is NEVER searchable/accessible for non-buyers!
  const allowedSkus = Array.isArray(preferredSkus) && preferredSkus.length
    ? preferredSkus.filter((s) => s !== 'CAPI_MAPAS' || mapasEligible)
    : mapasEligible
      ? ['CAPI_LIBRO', 'CAPI_TARJETAS', 'CAPI_MAPAS']
      : ['CAPI_LIBRO', 'CAPI_TARJETAS'];

  if (!allowedSkus.length) return { hits: [], results: [] };

  const pagesBySku = loadKnowledgePages();
  const results = [];
  const seenKey = new Set();

  // 1. Exact page number query (e.g. "página 296", "p. 122", "pag 24")
  const pageMatch = normQ.match(/\b(?:pagina|pag|p)\s*(\d{1,3})\b/);
  if (pageMatch) {
    const reqPage = Number(pageMatch[1]);
    for (const sku of allowedSkus) {
      const hit = (pagesBySku[sku] || []).find((p) => p.pagina === reqPage);
      if (hit) {
        const key = `${hit.sku}:${hit.pagina}`;
        seenKey.add(key);
        results.push({
          sku: hit.sku,
          edition: hit.edicion,
          page: hit.pagina,
          method: hit.metodo,
          needsVisualCheck: hit.metodo === 'ocr',
          approvedPreviewAssetId: hit.approvedPreview?.assetId || '',
          snippet: hit.texto.slice(0, 420),
          score: 100
        });
      }
    }
  }

  // 2. Exact curated topic hints
  for (const hint of EXACT_TOPIC_HINTS) {
    if (!allowedSkus.includes(hint.sku)) continue;
    if (hint.re.test(normQ)) {
      const hit = (pagesBySku[hint.sku] || []).find((p) => p.pagina === hint.page);
      if (hit) {
        const key = `${hit.sku}:${hit.pagina}`;
        if (!seenKey.has(key)) {
          seenKey.add(key);
          results.push({
            sku: hit.sku,
            edition: hit.edicion,
            page: hit.pagina,
            method: hit.metodo,
            needsVisualCheck: hit.metodo === 'ocr',
            approvedPreviewAssetId: hit.approvedPreview?.assetId || hint.assetId || '',
            snippet: hit.texto.slice(0, 420),
            score: 85
          });
        }
      }
    }
  }

  // 3. Neon Postgres Spanish full-text search if connected
  const neonRows = await searchKnowledgeInNeon({ query, allowedSkus, limit });
  if (Array.isArray(neonRows) && neonRows.length) {
    const previewMap = getApprovedPreviewPagesSet();
    for (const row of neonRows) {
      const key = `${row.sku}:${row.page}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      const pv = previewMap.get(key);
      results.push({
        sku: row.sku,
        edition: row.edition,
        page: row.page,
        method: row.method,
        needsVisualCheck: row.method === 'ocr',
        approvedPreviewAssetId: pv?.assetId || '',
        snippet: String(row.content || '').slice(0, 420),
        source: 'neon_fts',
        score: Math.round((Number(row.rank) || 0.2) * 60)
      });
    }
  }

  // 4. Local in-memory Spanish lexical scoring over all 863 verified pages
  const tokens = tokenizeQuery(query);
  if (tokens.length > 0 && results.length < limit) {
    const candidates = [];
    for (const sku of allowedSkus) {
      for (const p of pagesBySku[sku] || []) {
        const key = `${p.sku}:${p.pagina}`;
        if (seenKey.has(key)) continue;
        let score = 0;
        for (const tok of tokens) {
          if (p.normText.includes(tok)) {
            score += tok.length >= 5 ? 6 : 3;
            // Bonus if token appears near the top (title/heading)
            if (p.normText.slice(0, 120).includes(tok)) score += 4;
          }
        }
        // Index pages (2-8) get a small bonus for broad structural questions
        if (score > 0 && p.sku === 'CAPI_LIBRO' && p.pagina >= 2 && p.pagina <= 8) score += 2;
        if (score >= 6) {
          candidates.push({ p, score });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.p.pagina - b.p.pagina);
    for (const { p, score } of candidates.slice(0, limit)) {
      const key = `${p.sku}:${p.pagina}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      results.push({
        sku: p.sku,
        edition: p.edicion,
        page: p.pagina,
        method: p.metodo,
        needsVisualCheck: p.metodo === 'ocr',
        approvedPreviewAssetId: p.approvedPreview?.assetId || '',
        snippet: p.texto.slice(0, 420),
        score
      });
    }
  }

  const normalized = results.slice(0, Math.max(1, Math.min(6, Number(limit) || 4))).map((r) => {
    const firstLine = String(r.snippet || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    return {
      ...r,
      pageNumber: r.page,
      excerpt: r.snippet,
      title: firstLine.slice(0, 80),
      source: r.source || 'local_index'
    };
  });
  return { hits: normalized, results: normalized };
}

// ==================== LEARNING MEMORY, UNRESOLVED QUESTIONS & APPROVED SOURCES ====================

function defaultLearningMemory() {
  return {
    version: '2026-11-27.1',
    cases: [],
    unresolvedQuestions: [],
    approvedWebSources: [
      {
        id: 'ref_arturo_vera',
        title: 'Arturo Vera · ¿Por Qué Nadie Te Compra en WhatsApp?',
        url: 'https://www.youtube.com/watch?v=jvdpkhsA1OA',
        reviewedAt: '2026-11-27',
        criteria: 'Estrategia consultiva de ventas por WhatsApp (solo aprendizaje interno; precios/políticas siempre del catálogo Aula Prime)',
        summary: 'Dejar precio claro en anuncio y generar conversación de valor; usar medios visuales cuando justifiquen; responder a tiempo; preparar demostraciones y guías de acceso paso a paso.'
      },
      {
        id: 'ref_majo_wa',
        title: 'Majo · Cómo vender más por WhatsApp (clip 67s)',
        url: 'privado://referencias_privadas/Majo_Consejos_Ventas_WhatsApp.mp4',
        reviewedAt: '2026-11-27',
        criteria: 'Ritmo de atención, 1 pregunta que haga avanzar, etiquetas de estado y seguimiento cordial',
        summary: 'Responder rápido (<8 min), cerrar siempre con una pregunta que haga avanzar la charla, un solo saludo, usar etiquetas de pago/entrega/seguimiento y mandar cierre amable si deja en visto.'
      },
      {
        id: 'ref_guia_cierre_wa',
        title: 'Guía para cerrar clientes por WhatsApp & SPIN Selling / Hormozi',
        url: 'https://www.youtube.com/watch?v=qZWlTIXLIFI',
        reviewedAt: '2026-11-27',
        criteria: 'Escucha activa, reformulación empática, 1 pregunta situacional/objetivo y ejemplo real sin presión',
        summary: 'Reflejar con palabras propias la meta del cliente, mostrar un ejemplo concreto de uso real y dar un micro-siguiente paso ligero.'
      }
    ]
  };
}

export function loadLearningMemory() {
  if (cachedLearningMemory) return cachedLearningMemory;
  try {
    if (fs.existsSync(LEARNING_MEMORY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LEARNING_MEMORY_PATH, 'utf8'));
      cachedLearningMemory = {
        ...defaultLearningMemory(),
        ...parsed,
        cases: Array.isArray(parsed?.cases) ? parsed.cases : [],
        unresolvedQuestions: Array.isArray(parsed?.unresolvedQuestions) ? parsed.unresolvedQuestions : [],
        approvedWebSources: Array.isArray(parsed?.approvedWebSources) && parsed.approvedWebSources.length
          ? parsed.approvedWebSources
          : defaultLearningMemory().approvedWebSources
      };
      return cachedLearningMemory;
    }
  } catch {
    // ignore
  }
  cachedLearningMemory = defaultLearningMemory();
  saveLearningMemory(cachedLearningMemory);
  return cachedLearningMemory;
}

export function saveLearningMemory(mem) {
  cachedLearningMemory = mem;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${LEARNING_MEMORY_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(mem, null, 2), 'utf8');
    fs.renameSync(tmp, LEARNING_MEMORY_PATH);
  } catch {
    // ignore
  }
  return cachedLearningMemory;
}

export function redactPiiText(text = '') {
  return String(text || '')
    .replace(/https?:\/\/drive\.google\.com\/\S+/gi, '[ENLACE_PRIVADO]')
    .replace(/\b(?:\+?51)?\s*9\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/g, '[TELEFONO]')
    .replace(/\b\d{10,20}\b/g, '[CUENTA_O_REF]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[CORREO]')
    .trim();
}

export function addLearningCaseCandidate({
  question = '',
  suggestedAnswer = '',
  objectionType = '',
  outcome = 'pending',
  evidence = '',
  source = 'simulador',
  modelUsed = '',
  sku = 'CAPI_LIBRO'
} = {}) {
  const mem = loadLearningMemory();
  const cleanQ = redactPiiText(question);
  const cleanA = redactPiiText(suggestedAnswer);
  if (!cleanQ || !cleanA) return null;

  const fp = crypto.createHash('sha256').update(`${sku}|${normalizeSpanish(cleanQ)}`).digest('hex').slice(0, 16);
  const existingVersions = mem.cases.filter((c) => c.fingerprint === fp);
  const nextVersion = existingVersions.length + 1;

  const item = {
    id: `lc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    fingerprint: fp,
    version: nextVersion,
    sku,
    question: cleanQ,
    suggestedAnswer: cleanA,
    proposedAnswer: cleanA,
    approvedAnswer: '',
    category: String(objectionType || 'general').trim(),
    objectionType: String(objectionType || '').trim(),
    outcome: ['won', 'lost', 'ambiguous', 'support_resolved', 'simulation'].includes(outcome) ? outcome : 'simulation',
    evidence: redactPiiText(evidence).slice(0, 260),
    source: String(source || 'simulador'),
    modelUsed: String(modelUsed || ''),
    state: 'pending', // ALWAYS pending until explicit human approval!
    status: 'pending',
    createdAt: Date.now(),
    reviewedAt: 0,
    reviewedBy: ''
  };
  mem.cases.unshift(item);
  if (mem.cases.length > 200) mem.cases = mem.cases.slice(0, 200);
  saveLearningMemory(mem);
  return item;
}

export function reviewLearningCase(caseId, { decision = 'approved', reviewer = 'Operador Aula Prime', editedAnswer = '' } = {}) {
  const mem = loadLearningMemory();
  const item = mem.cases.find((c) => c.id === caseId);
  if (!item) return null;
  if (!['approved', 'rejected', 'archived'].includes(decision)) return null;
  if (editedAnswer && String(editedAnswer).trim()) {
    const cleanEdited = redactPiiText(editedAnswer);
    item.suggestedAnswer = cleanEdited;
    item.proposedAnswer = cleanEdited;
  }
  item.state = decision;
  item.status = decision;
  if (decision === 'approved') {
    item.approvedAnswer = item.suggestedAnswer || item.proposedAnswer || '';
  }
  item.reviewedAt = Date.now();
  item.reviewedBy = String(reviewer || 'Operador Aula Prime');
  saveLearningMemory(mem);
  return item;
}

export function getApprovedLearningMatches(query = '', limit = 3) {
  const mem = loadLearningMemory();
  const approved = mem.cases.filter((c) => c.state === 'approved');
  if (!approved.length) return [];
  const tokens = tokenizeQuery(query);
  if (!tokens.length) return approved.slice(0, limit);

  return approved
    .map((c) => {
      const normQ = normalizeSpanish(c.question);
      let score = 0;
      for (const tok of tokens) {
        if (normQ.includes(tok)) score += tok.length >= 4 ? 5 : 2;
      }
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.c);
}

export function recordUnresolvedQuestion({ question = '', riskLevel = 'medio', jid = '', sku = 'CAPI_LIBRO' } = {}) {
  const cleanQ = redactPiiText(question);
  if (!cleanQ) return null;
  const mem = loadLearningMemory();
  const norm = normalizeSpanish(cleanQ);
  const existing = mem.unresolvedQuestions.find((u) => normalizeSpanish(u.question) === norm && u.status === 'open');
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    existing.lastSeenAt = Date.now();
    if (riskLevel === 'alto') existing.riskLevel = 'alto';
    saveLearningMemory(mem);
    return existing;
  }
  const entry = {
    id: `unr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    question: cleanQ.slice(0, 260),
    sku,
    riskLevel: ['alto', 'medio', 'bajo'].includes(riskLevel) ? riskLevel : 'medio',
    count: 1,
    status: 'open',
    resolvedAnswer: '',
    lastSeenAt: Date.now(),
    createdAt: Date.now(),
    sampleChatRef: jid ? `***${String(jid).slice(-6)}` : ''
  };
  mem.unresolvedQuestions.unshift(entry);
  if (mem.unresolvedQuestions.length > 150) mem.unresolvedQuestions = mem.unresolvedQuestions.slice(0, 150);
  saveLearningMemory(mem);
  return entry;
}

export function resolveUnresolvedQuestion(id, { answer = '', reviewer = 'Operador Aula Prime', promoteToMemory = true } = {}) {
  const mem = loadLearningMemory();
  const entry = mem.unresolvedQuestions.find((u) => u.id === id);
  if (!entry) return null;
  entry.status = 'resolved';
  entry.resolvedAnswer = redactPiiText(answer);
  entry.resolvedAt = Date.now();
  entry.resolvedBy = reviewer;
  let createdCase = null;
  if (promoteToMemory && entry.resolvedAnswer) {
    createdCase = addLearningCaseCandidate({
      question: entry.question,
      suggestedAnswer: entry.resolvedAnswer,
      objectionType: 'pregunta_resuelta_asesor',
      outcome: 'support_resolved',
      evidence: `Resuelto manualmente por ${reviewer} (${entry.count} repeticiones)`,
      source: 'asesor_humano',
      sku: entry.sku
    });
    if (createdCase) {
      reviewLearningCase(createdCase.id, { decision: 'approved', reviewer });
    }
  }
  saveLearningMemory(mem);
  return { entry, createdCase };
}

export function listUnresolvedQuestionsSorted() {
  const riskWeight = { alto: 3, medio: 2, bajo: 1 };
  const mem = loadLearningMemory();
  return [...mem.unresolvedQuestions]
    .filter((u) => u.status === 'open')
    .sort((a, b) => (b.count * (riskWeight[b.riskLevel] || 2)) - (a.count * (riskWeight[a.riskLevel] || 2)));
}
