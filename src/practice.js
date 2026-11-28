import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GEMINI_NATIVE_BASE } from './ai.js';
import { dbQuery, getDbStatus, hmacPhoneBuffer } from './db.js';
import { addLearningCaseCandidate, loadCatalog, searchProductKnowledge } from './knowledge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PRACTICE_STATE_PATH = path.join(DATA_DIR, 'practice_state.json');

// Verified Gemini API token pricing (USD per 1M tokens). Models outside this map are REFUSED for automated practice.
export const VERIFIED_PRACTICE_PRICING_PER_1M = {
  'gemini-flash-lite-latest': { inputUsd: 0.075, outputUsd: 0.30 },
  'gemini-3.5-flash-lite': { inputUsd: 0.10, outputUsd: 0.40 },
  'gemini-3.1-flash-lite': { inputUsd: 0.10, outputUsd: 0.40 },
  'gemini-3.1-flash-lite-preview': { inputUsd: 0.10, outputUsd: 0.40 },
  'gemini-3-flash-preview': { inputUsd: 0.30, outputUsd: 2.50 }
};

export const PRACTICE_SCENARIO_BANK = [
  { id: 'sim_decidido', label: 'Comprador decidido', prompt: 'Ya quiero comprar, pásame tu Yape y dime a nombre de quién sale', sku: 'CAPI_LIBRO' },
  { id: 'sim_csto', label: 'Precio con errata ("csto?")', prompt: 'csto kuanto sta?', sku: 'CAPI_LIBRO' },
  { id: 'sim_cero', label: 'Principiante desde cero', prompt: 'Estoy en cero deseo iniciar desde el inicial cero', sku: 'CAPI_LIBRO' },
  { id: 'sim_comida', label: 'Consulta específica (pedir comida)', prompt: '¿Sirve para pedir comida cuando viaje?', sku: 'CAPI_LIBRO' },
  { id: 'sim_tarjetas', label: 'Pide muestra del bono', prompt: '¿Cómo son las tarjetas del bono? Muéstreme unas', sku: 'CAPI_TARJETAS' },
  { id: 'sim_acceso', label: 'Soporte principiante acceso', prompt: 'Debe explicarme yo no sé manejar estos equipos, no sé abrirlo', sku: 'CAPI_LIBRO' },
  { id: 'sim_clases', label: 'Duda sin evidencia (clases/C1)', prompt: '¿Incluye clases en vivo y certificado C1?', sku: 'CAPI_LIBRO' },
  { id: 'sim_mapas_conf', label: 'Confusión mapas incluidos', prompt: '¿Está incluido en el pago de 10 soles los mapas mentales?', sku: 'CAPI_MAPAS' },
  { id: 'sim_manana', label: 'Aplazamiento ("Msñana")', prompt: 'Msñana lo veo con calma', sku: 'CAPI_LIBRO' },
  { id: 'sim_dup_pago', label: 'Reclamo pago duplicado', prompt: 'Ya transferí otra vez, pásame el enlace rápido', sku: 'CAPI_LIBRO' }
];

export function getLimaDayKey(now = Date.now()) {
  const lima = new Date(Number(now) - 5 * 3600 * 1000);
  return lima.toISOString().slice(0, 10);
}

function defaultPracticeState() {
  return {
    enabled: false,
    model: 'gemini-flash-lite-latest',
    maxCasesPerDay: 10,
    maxCallsPerDay: 12,
    maxUsdPerDay: 0.10,
    dailyBudgets: {},
    recentRuns: [],
    videoExperiment: {
      enabled: false,
      minSamplePerArm: 100,
      exposures: {}
    }
  };
}

let cachedPractice = null;

export function loadPracticeState() {
  if (cachedPractice) return cachedPractice;
  try {
    if (fs.existsSync(PRACTICE_STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PRACTICE_STATE_PATH, 'utf8'));
      cachedPractice = {
        ...defaultPracticeState(),
        ...parsed,
        dailyBudgets: parsed?.dailyBudgets && typeof parsed.dailyBudgets === 'object' ? parsed.dailyBudgets : {},
        recentRuns: Array.isArray(parsed?.recentRuns) ? parsed.recentRuns : [],
        videoExperiment: {
          ...defaultPracticeState().videoExperiment,
          ...(parsed?.videoExperiment || {}),
          exposures: parsed?.videoExperiment?.exposures && typeof parsed.videoExperiment.exposures === 'object'
            ? parsed.videoExperiment.exposures
            : {}
        }
      };
      return cachedPractice;
    }
  } catch {
    // ignore
  }
  cachedPractice = defaultPracticeState();
  savePracticeState(cachedPractice);
  return cachedPractice;
}

export function savePracticeState(state) {
  cachedPractice = state;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${PRACTICE_STATE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, PRACTICE_STATE_PATH);
  } catch {
    // ignore
  }
  return cachedPractice;
}

export function updatePracticeConfig(patch = {}) {
  const st = loadPracticeState();
  if (patch.enabled !== undefined) st.enabled = Boolean(patch.enabled);
  if (patch.model && VERIFIED_PRACTICE_PRICING_PER_1M[patch.model]) st.model = patch.model;
  if (Number.isFinite(Number(patch.maxCasesPerDay))) st.maxCasesPerDay = Math.max(1, Math.min(50, Math.round(Number(patch.maxCasesPerDay))));
  if (Number.isFinite(Number(patch.maxCallsPerDay))) st.maxCallsPerDay = Math.max(1, Math.min(60, Math.round(Number(patch.maxCallsPerDay))));
  if (Number.isFinite(Number(patch.maxUsdPerDay))) st.maxUsdPerDay = Math.max(0.01, Math.min(2.0, Number(patch.maxUsdPerDay)));
  if (patch.videoExperiment && typeof patch.videoExperiment === 'object') {
    if (patch.videoExperiment.enabled !== undefined) st.videoExperiment.enabled = Boolean(patch.videoExperiment.enabled);
    if (Number.isFinite(Number(patch.videoExperiment.minSamplePerArm))) {
      st.videoExperiment.minSamplePerArm = Math.max(20, Math.min(2000, Math.round(Number(patch.videoExperiment.minSamplePerArm))));
    }
  }
  return savePracticeState(st);
}

export function getTodayBudgetStatus(now = Date.now()) {
  const st = loadPracticeState();
  const day = getLimaDayKey(now);
  const b = st.dailyBudgets[day] || {
    localDay: day,
    reservedUsdMicros: 0,
    spentUsdMicros: 0,
    callsAllocated: 0,
    casesAllocated: 0
  };
  const maxUsdMicros = Math.round((Number(st.maxUsdPerDay) || 0.10) * 1_000_000);
  const remainingUsdMicros = Math.max(0, maxUsdMicros - (b.spentUsdMicros + b.reservedUsdMicros));
  const remainingCalls = Math.max(0, (st.maxCallsPerDay || 12) - b.callsAllocated);
  const remainingCases = Math.max(0, (st.maxCasesPerDay || 10) - b.casesAllocated);
  return {
    localDay: day,
    enabled: Boolean(st.enabled),
    model: st.model,
    priceKnown: Boolean(VERIFIED_PRACTICE_PRICING_PER_1M[st.model]),
    maxCasesPerDay: st.maxCasesPerDay,
    maxCallsPerDay: st.maxCallsPerDay,
    maxUsdPerDay: st.maxUsdPerDay,
    dailyCasesLimit: st.maxCasesPerDay,
    dailyCallsLimit: st.maxCallsPerDay,
    dailyUsdLimit: st.maxUsdPerDay,
    spentUsd: Number((b.spentUsdMicros / 1_000_000).toFixed(6)),
    reservedUsd: Number((b.reservedUsdMicros / 1_000_000).toFixed(6)),
    spentUsdMicros: b.spentUsdMicros,
    reservedUsdMicros: b.reservedUsdMicros,
    callsAllocated: b.callsAllocated,
    casesAllocated: b.casesAllocated,
    callsMade: b.callsAllocated,
    casesRun: b.casesAllocated,
    remainingUsdMicros,
    remainingCalls,
    remainingCases,
    budgetExhausted: remainingUsdMicros <= 0 || remainingCalls <= 0 || remainingCases <= 0
  };
}

export function estimateCallCostMicros(model, inputTokens = 800, outputTokens = 300) {
  const pricing = VERIFIED_PRACTICE_PRICING_PER_1M[model];
  if (!pricing) return null;
  const usd = (inputTokens / 1_000_000) * pricing.inputUsd + (outputTokens / 1_000_000) * pricing.outputUsd;
  return Math.max(1, Math.ceil(usd * 1_000_000));
}

export function reservePracticeSlot({ model, casesCount = 1, callsCount = 1, estimatedMicros = 2500, now = Date.now() } = {}) {
  const st = loadPracticeState();
  const pricing = VERIFIED_PRACTICE_PRICING_PER_1M[model || st.model];
  if (!pricing) return { ok: false, reason: 'precio_modelo_desconocido' };

  const day = getLimaDayKey(now);
  if (!st.dailyBudgets[day]) {
    st.dailyBudgets[day] = {
      localDay: day,
      reservedUsdMicros: 0,
      spentUsdMicros: 0,
      callsAllocated: 0,
      casesAllocated: 0
    };
  }
  const b = st.dailyBudgets[day];
  const maxUsdMicros = Math.round((Number(st.maxUsdPerDay) || 0.10) * 1_000_000);

  if (b.casesAllocated + casesCount > (st.maxCasesPerDay || 10)) {
    return { ok: false, reason: 'limite_casos_diarios_alcanzado' };
  }
  if (b.callsAllocated + callsCount > (st.maxCallsPerDay || 12)) {
    return { ok: false, reason: 'limite_llamadas_diarias_alcanzado' };
  }
  if (b.spentUsdMicros + b.reservedUsdMicros + estimatedMicros > maxUsdMicros) {
    return { ok: false, reason: 'presupuesto_usd_diario_agotado' };
  }

  b.casesAllocated += casesCount;
  b.callsAllocated += callsCount;
  b.reservedUsdMicros += estimatedMicros;
  savePracticeState(st);

  // Mirror to Neon Postgres if connected
  if (getDbStatus().ready) {
    dbQuery(
      `INSERT INTO aula_prime.practice_daily_budget (local_day, reserved_usd_micros, spent_usd_micros, calls_allocated, cases_allocated)
       VALUES ($1::date, $2, $3, $4, $5)
       ON CONFLICT (local_day) DO UPDATE
       SET reserved_usd_micros = EXCLUDED.reserved_usd_micros,
           spent_usd_micros = EXCLUDED.spent_usd_micros,
           calls_allocated = EXCLUDED.calls_allocated,
           cases_allocated = EXCLUDED.cases_allocated`,
      [day, b.reservedUsdMicros, b.spentUsdMicros, b.callsAllocated, b.casesAllocated]
    ).catch(() => {});
  }

  return { ok: true, localDay: day, reservedMicros: estimatedMicros };
}

export function settlePracticeSlot({ localDay, reservedMicros = 0, actualMicros = 0 } = {}) {
  const st = loadPracticeState();
  const b = st.dailyBudgets[localDay];
  if (!b) return;
  b.reservedUsdMicros = Math.max(0, b.reservedUsdMicros - reservedMicros);
  b.spentUsdMicros += Math.max(0, actualMicros);
  savePracticeState(st);

  if (getDbStatus().ready) {
    dbQuery(
      `UPDATE aula_prime.practice_daily_budget
       SET reserved_usd_micros = $2, spent_usd_micros = $3
       WHERE local_day = $1::date`,
      [localDay, b.reservedUsdMicros, b.spentUsdMicros]
    ).catch(() => {});
  }
}

export async function runEconomicalPracticeSession({
  config = {},
  scenarioIds = [],
  maxCases = 2,
  hasWaitingCustomers = false,
  liveQueueSize = 0,
  dryRun = false,
  invokeFn = null,
  now = Date.now()
} = {}) {
  const st = loadPracticeState();
  const catalog = loadCatalog();

  if (!st.enabled) {
    return { ok: true, ran: false, skipped: true, reason: 'practica_desactivada', casesRun: 0, callsMade: 0, suggestionsCreated: 0, whatsappSends: 0, whatsappSent: 0, suggestions: [] };
  }

  if (hasWaitingCustomers || Number(liveQueueSize) > 0) {
    return { ok: true, ran: false, skipped: true, reason: 'clientes_en_espera_tienen_prioridad', casesRun: 0, callsMade: 0, suggestionsCreated: 0, whatsappSends: 0, whatsappSent: 0, suggestions: [] };
  }

  const model = st.model || 'gemini-flash-lite-latest';
  if (!VERIFIED_PRACTICE_PRICING_PER_1M[model]) {
    return { ok: false, ran: false, skipped: true, reason: 'precio_modelo_desconocido', casesRun: 0, callsMade: 0, suggestionsCreated: 0, whatsappSends: 0, whatsappSent: 0, suggestions: [] };
  }

  const budgetBefore = getTodayBudgetStatus(now);
  if (budgetBefore.budgetExhausted) {
    return { ok: true, ran: false, skipped: true, reason: 'presupuesto_diario_alcanzado', casesRun: 0, callsMade: 0, suggestionsCreated: 0, whatsappSends: 0, whatsappSent: 0, budget: budgetBefore, suggestions: [] };
  }

  const limitCount = Math.max(1, Math.min(Number(maxCases) || 2, budgetBefore.remainingCases));
  const picked = scenarioIds.length
    ? PRACTICE_SCENARIO_BANK.filter((s) => scenarioIds.includes(s.id)).slice(0, limitCount)
    : PRACTICE_SCENARIO_BANK.slice(0, limitCount);

  if (!picked.length) {
    return { ok: true, ran: false, skipped: true, reason: 'sin_casos_nuevos', casesRun: 0, callsMade: 0, suggestionsCreated: 0, whatsappSends: 0, whatsappSent: 0, suggestions: [] };
  }

  const geminiKey = String(config?.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  if (!geminiKey && !dryRun && typeof invokeFn !== 'function') {
    return { ok: false, ran: false, skipped: true, reason: 'falta_gemini_api_key', casesRun: 0, callsMade: 0, suggestionsCreated: 0, whatsappSends: 0, whatsappSent: 0, suggestions: [] };
  }

  const suggestions = [];
  let callsMade = 0;

  for (const sc of picked) {
    const estMicros = estimateCallCostMicros(model, 1100, 400);
    const resv = reservePracticeSlot({ model, casesCount: 1, callsCount: 1, estimatedMicros: estMicros, now });
    if (!resv.ok) {
      break;
    }

    const knowledgeRes = await searchProductKnowledge({
      query: sc.prompt,
      mapasEligible: sc.sku === 'CAPI_MAPAS',
      limit: 3
    });
    const knowledgeHits = Array.isArray(knowledgeRes) ? knowledgeRes : (knowledgeRes?.hits || []);

    if (dryRun || typeof invokeFn === 'function') {
      let parsed = {};
      if (typeof invokeFn === 'function') {
        const resObj = await invokeFn({ scenario: sc, knowledgeHits, model });
        try { parsed = JSON.parse(String(resObj?.text || '{}')); } catch { parsed = { suggestedAnswer: String(resObj?.text || '') }; }
      }
      settlePracticeSlot({ localDay: resv.localDay, reservedMicros: resv.reservedMicros, actualMicros: 500 });
      const cand = addLearningCaseCandidate({
        question: sc.prompt,
        suggestedAnswer: String(
          parsed.suggestedAnswer ||
          parsed.suggestedImprovement ||
          parsed.reply ||
          `[Práctica simulada · ${sc.label}] Respuesta alineada con catálogo ${catalog.version} (435 págs + 25 solucionario, S/10).`
        ).trim(),
        objectionType: String(parsed.category || parsed.objectionType || sc.id),
        outcome: 'simulation',
        evidence: knowledgeHits.map((k) => `${k.sku}:p${k.page}`).join(', '),
        source: 'practica_simulador',
        modelUsed: typeof invokeFn === 'function' ? `${model} (sim)` : `${model} (dry-run)`,
        sku: sc.sku
      });
      if (cand) suggestions.push(cand);
      callsMade++;
      continue;
    }

    try {
      const url = `${GEMINI_NATIVE_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const prompt = [
        'Eres un entrenador de ventas conversacionales humanas en Perú para Aula Prime (Profesor Capi).',
        'Catálogo verificado: Apuntes de Inglés del Profesor Capi (libro digital ilustrado PDF, 435 págs de contenido + 25 de solucionario y extras = 460 págs totales) + 200 tarjetas de frases por S/10 total. Mapas Mentales (301 págs) son complemento opcional S/6 SOLO tras entrega del libro (vigencia 5h).',
        'Fragmentos verificados del libro:',
        ...knowledgeHits.map((h) => `- [${h.sku} p.${h.page}] ${h.snippet.slice(0, 220)}`),
        '',
        `Escenario de práctica (${sc.label}): Cliente escribe: "${sc.prompt}"`,
        'Redacta la MEJOR respuesta humana, cálida, natural de Perú (1-2 párrafos cortos, sin sonar a bot, sin inventar precios/clases/certificados ni enlaces). Devuelve JSON: {"suggestedAnswer":"...","objectionType":"...","notes":"..."}'
      ].join('\n');

      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(16000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.35, responseMimeType: 'application/json', maxOutputTokens: 450 }
        })
      });
      const data = await resp.json().catch(() => ({}));
      const usage = data?.usageMetadata || {};
      const inTok = Number(usage.promptTokenCount) || 900;
      const outTok = (Number(usage.candidatesTokenCount) || 250) + (Number(usage.thoughtsTokenCount) || 0);
      const actualMicros = estimateCallCostMicros(model, inTok, outTok) || estMicros;
      settlePracticeSlot({ localDay: resv.localDay, reservedMicros: resv.reservedMicros, actualMicros });
      callsMade++;

      if (resp.ok) {
        const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        let parsed = {};
        try { parsed = JSON.parse(rawText); } catch { parsed = { suggestedAnswer: rawText }; }
        const cand = addLearningCaseCandidate({
          question: sc.prompt,
          suggestedAnswer: String(parsed.suggestedAnswer || rawText).trim(),
          objectionType: String(parsed.objectionType || sc.id),
          outcome: 'simulation',
          evidence: `${knowledgeHits.map((k) => `${k.sku}:p${k.page}`).join(', ')} · tokens=${inTok}+${outTok}`,
          source: 'practica_gemini',
          modelUsed: model,
          sku: sc.sku
        });
        if (cand) suggestions.push(cand);
      }
    } catch {
      settlePracticeSlot({ localDay: resv.localDay, reservedMicros: resv.reservedMicros, actualMicros: 0 });
    }
  }

  const runSummary = {
    id: `prun_${now}`,
    at: now,
    model,
    casesRun: callsMade,
    callsMade,
    suggestionsCreated: suggestions.length,
    suggestionsCount: suggestions.length,
    whatsappSends: 0,
    whatsappSent: 0,
    productionRulesChanged: false
  };
  st.recentRuns.unshift(runSummary);
  if (st.recentRuns.length > 30) st.recentRuns.length = 30;
  savePracticeState(st);

  return {
    ok: true,
    ran: true,
    skipped: false,
    casesRun: callsMade,
    callsMade,
    suggestionsCreated: suggestions.length,
    whatsappSends: 0,
    whatsappSent: 0,
    productionRulesChanged: false,
    suggestions,
    budget: getTodayBudgetStatus(now)
  };
}

// ==================== STABLE VIDEO A/B EXPERIMENT ASSIGNMENT ====================

export function assignVideoAbVariant({ jid = '', phone = '', origin = 'directo', channelSupportsVideo = true } = {}) {
  const st = loadPracticeState();
  const exp = st.videoExperiment || {};
  const catalog = loadCatalog();

  // Production safety switch: default OFF (images first!) unless explicitly enabled
  if (!exp.enabled || (catalog.comunicacion?.video_primero_en_produccion === true && !exp.enabled)) {
    return { active: false, variant: 'A', sendVideo: false, sendVideoFirst: false, skipReason: 'experimento_desactivado' };
  }
  if (origin === 'mismo_video_capi') {
    return { active: false, variant: 'A', sendVideo: false, sendVideoFirst: false, skipReason: 'origen_es_mismo_video_capi' };
  }
  if (!channelSupportsVideo) {
    return { active: false, variant: 'A', sendVideo: false, sendVideoFirst: false, skipReason: 'canal_sin_soporte_video' };
  }

  const key = hmacPhoneBuffer(phone || jid).toString('hex').slice(0, 16);
  if (exp.exposures[key]) {
    const existing = exp.exposures[key];
    return {
      active: true,
      variant: existing.variant,
      sendVideo: existing.variant === 'B',
      sendVideoFirst: existing.variant === 'B',
      skipReason: existing.skipReason || ''
    };
  }

  // Deterministic 50/50 split based on HMAC byte so the same contact ALWAYS keeps the same variant
  const byteVal = parseInt(key.slice(0, 2), 16);
  const variant = byteVal % 2 === 0 ? 'A' : 'B';
  exp.exposures[key] = {
    variant,
    origin,
    exposedAt: Date.now(),
    clipDelivered: false,
    skipReason: ''
  };
  savePracticeState(st);

  if (getDbStatus().ready) {
    dbQuery(
      `INSERT INTO aula_prime.video_ab_exposures (contact_hmac, variant, origin)
       VALUES ($1, $2, $3) ON CONFLICT (contact_hmac) DO NOTHING`,
      [hmacPhoneBuffer(phone || jid), variant, origin]
    ).catch(() => {});
  }

  return { active: true, variant, sendVideo: variant === 'B', sendVideoFirst: variant === 'B', skipReason: '' };
}

export function getVideoAbMetrics(orders = []) {
  const st = loadPracticeState();
  const exp = st.videoExperiment || { enabled: false, minSamplePerArm: 100, exposures: {} };
  const exposures = Object.entries(exp.exposures || {});
  const paidHashes = new Set(
    orders
      .filter((o) => o.sku === 'LIBRO_CAPI' && o.paymentStatus === 'CONFIRMADO')
      .map((o) => hmacPhoneBuffer(o.jid).toString('hex').slice(0, 16))
  );

  const arm = { A: { exposed: 0, assigned: 0, paid: 0, clipDelivered: 0 }, B: { exposed: 0, assigned: 0, paid: 0, clipDelivered: 0 } };
  for (const [hash, rec] of exposures) {
    const v = rec.variant === 'B' ? 'B' : 'A';
    arm[v].exposed++;
    arm[v].assigned++;
    if (rec.clipDelivered) arm[v].clipDelivered++;
    if (paidHashes.has(hash)) arm[v].paid++;
  }

  const minN = exp.minSamplePerArm || 100;
  const enoughSample = arm.A.exposed >= minN && arm.B.exposed >= minN;
  const armA = { ...arm.A, conversionRateLabel: arm.A.exposed ? `${arm.A.paid}/${arm.A.exposed} (${Math.round((arm.A.paid / arm.A.exposed) * 100)}%)` : '0/0' };
  const armB = { ...arm.B, conversionRateLabel: arm.B.exposed ? `${arm.B.paid}/${arm.B.exposed} (${Math.round((arm.B.paid / arm.B.exposed) * 100)}%)` : '0/0' };
  return {
    enabled: Boolean(exp.enabled),
    minSamplePerArm: minN,
    enoughSample,
    readyForConclusion: enoughSample,
    statusLabel: enoughSample
      ? 'Muestra suficiente para evaluar'
      : `Muestra insuficiente (A: ${arm.A.exposed}/${minN}, B: ${arm.B.exposed}/${minN} — no declarar ganador aún)`,
    arms: { A: armA, B: armB },
    armA,
    armB
  };
}
