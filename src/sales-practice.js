import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dbQuery } from './db.js';
import { DATA_DIR, loadConfig, saveConfig } from './storage.js';
import { addLearningCaseCandidate, loadCatalog, redactPiiText, reviewLearningCase } from './knowledge.js';
import { simulatePanelTurn, resetPanelSimulation } from './panel-simulation.js';
import { budgetExample, evaluatePracticeTurn, practiceDraft, practiceScenarios } from './sales-practice-cases.js';
import { practiceProviderModels, practiceTokenReservation, testPracticeProvider } from './practice-providers.js';

const file = path.join(DATA_DIR, 'sales_practice_runs.json');
const timeFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' });
let state;
let busy = false;

function loaded() {
  if (!state) {
    const defaults = { settings: { enabled: false, time: '02:00', cases: 12, maxCalls: 0, maxTokens: 0 }, runs: [], imports: {}, providerTrials: [], updatedAt: 0 };
    try { state = { ...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = defaults;
    }
  }
  return state;
}

async function commit() {
  const data = loaded();
  data.updatedAt = Date.now();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const document = JSON.stringify(data, null, 2);
  fs.writeFileSync(file + '.tmp', document, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
  await dbQuery(`INSERT INTO aula_prime.sales_practice_state (name, saved_at, document)
    VALUES ('commercial', to_timestamp($1::double precision / 1000), $2::jsonb)
    ON CONFLICT (name) DO UPDATE SET saved_at = EXCLUDED.saved_at, document = EXCLUDED.document`,
  [data.updatedAt, document]).catch(() => {});
}

export async function restoreSalesPractice() {
  if (loaded().updatedAt) return;
  const saved = await dbQuery("SELECT document FROM aula_prime.sales_practice_state WHERE name = 'commercial'").catch(() => null);
  if (saved?.rows[0]?.document && !loaded().updatedAt) {
    state = saved.rows[0].document;
    await commit();
  }
}

export function salesPracticeStatus() {
  const data = loaded();
  return { settings: data.settings, draft: practiceDraft, busy, imports: Object.values(data.imports).length,
    providerTrials: (data.providerTrials || []).slice(0, 12),
    runs: data.runs.map(({ id, trigger, status, at, cases, catalogVersion, proposals, comparison, scriptRevision, model }) => ({
      id, trigger, status, at, total: cases.length, passed: cases.filter((item) => item.passed).length,
      catalogVersion, scriptRevision, model, improvements: proposals.length, improved: comparison?.improved ?? null
    })) };
}

export async function measurePracticeProvider(provider, id, options = {}) {
  if (!Object.hasOwn(practiceProviderModels, provider) || !/^[a-f0-9-]{36}$/i.test(id || '')) throw new Error('Prueba de proveedor inválida.');
  const data = loaded();
  data.providerTrials ||= [];
  const existing = data.providerTrials.find((item) => item.id === id);
  if (existing) return existing;
  const day = timeFormatter.format(new Date()).split(' ')[0];
  const today = data.providerTrials.filter((item) => item.day === day);
  const usedCalls = today.reduce((sum, item) => sum + item.calls, 0);
  const usedTokens = today.reduce((sum, item) => sum + (item.tokens ?? (item.calls ? practiceTokenReservation : 0)), 0);
  if (usedCalls >= data.settings.maxCalls || usedTokens + practiceTokenReservation > data.settings.maxTokens) {
    throw new Error('El presupuesto de llamadas o tokens de práctica no alcanza.');
  }
  const trial = { id, day, status: 'reserved', model: practiceProviderModels[provider], calls: 1, tokens: null };
  data.providerTrials.unshift(trial);
  await commit();
  const result = await testPracticeProvider(provider, options);
  Object.assign(trial, result);
  await commit();
  return trial;
}

export function readSalesPractice(id) {
  return loaded().runs.find((run) => run.id === id) || null;
}

function wholeNumber(value, fallback, min, max) {
  const number = Number(value);
  return Number.isSafeInteger(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

export async function saveSalesPracticeSettings(patch = {}) {
  if (patch.time !== undefined && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(patch.time)) throw new Error('Indica una hora válida de Lima.');
  const current = loaded().settings;
  loaded().settings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    time: patch.time ?? current.time,
    cases: wholeNumber(patch.cases, current.cases, 1, 12),
    maxCalls: wholeNumber(patch.maxCalls, current.maxCalls, 0, 1000),
    maxTokens: wholeNumber(patch.maxTokens, current.maxTokens, 0, 200000)
  };
  if (patch.draft && typeof patch.draft === 'object') loaded().scheduledDraft = trainingSnapshot(patch.draft, loadConfig());
  await commit();
  return loaded().settings;
}

function trainingSnapshot(draft, config) {
  const selected = draft && typeof draft === 'object' ? draft : practiceDraft;
  return {
    ...Object.fromEntries(Object.entries(practiceDraft).map(([key, fallback]) => [
      key, typeof selected[key] === 'string' ? redactPiiText(selected[key]).slice(0, 1600) : fallback
    ])),
    qaPairs: (Array.isArray(selected.qaPairs) ? selected.qaPairs : config.training?.qaPairs || []).slice(0, 50)
      .filter((item) => item && typeof item === 'object')
      .map(({ id, enabled, question, answer }) => ({
        id: String(id || '').slice(0, 100), enabled: enabled !== false,
        question: redactPiiText(question).slice(0, 500), answer: redactPiiText(answer).slice(0, 800)
      })),
    doRules: (Array.isArray(selected.doRules) ? selected.doRules : config.training?.doRules || []).slice(0, 30).map(redactPiiText),
    dontRules: (Array.isArray(selected.dontRules) ? selected.dontRules : config.training?.dontRules || []).slice(0, 30).map(redactPiiText),
    sources: []
  };
}

function draftVersion(training) {
  return createHash('sha256').update(JSON.stringify(training)).digest('hex').slice(0, 10);
}

async function executeCase(scenario, training, config) {
  const turns = [];
  let session;
  let transient = false;
  try {
    for (const turn of scenario.turns) {
      const text = turn.ifAction && turns.at(-1)?.observed !== turn.ifAction ? turn.otherwise : turn.text;
      let result;
      try {
        result = await simulatePanelTurn({ session, training, action: turn.action, message: text, failQr: turn.failQr }, config, { offline: true });
        session = result.session;
      } catch (error) {
        transient = [503, 504].includes(error.status);
        result = { ok: false, error: transient ? 'Transporte de simulación ocupado. Reintento pendiente.' : 'El caso falló al ejecutar el turno.' };
      }
      turns.push({
        action: turn.action, text: text || '', expected: turn.expects, observed: result.reason || 'sin resultado',
        elapsedMs: result.latencyMs ?? null, planned: result.intendedAttachments || [],
        messages: result.messages || [], payment: result.payment ?? null, contact: result.contactDecision || null,
        usage: { calls: 0, tokens: 0 },
        score: evaluatePracticeTurn(turn.expects, result)
      });
      if (transient) break;
    }
  } finally {
    if (session) await resetPanelSimulation(session).catch(() => {});
  }
  return { id: scenario.id, origin: scenario.origin, goal: scenario.goal, context: scenario.context, turns,
    passed: turns.every(({ score }) => score.ok), transient };
}

function proposalsFor(cases) {
  return cases.flatMap((item) => item.turns.filter(({ score }) => !score.ok).map((turn, index) => ({
    id: item.id + ':' + index, caseId: item.id, original: turn.text, reason: turn.score.reason,
    answer: turn.expected === 'budget' ? budgetExample.answer : '', status: 'pending', history: []
  })));
}

function reserveScenarios(limit) {
  const synthetic = Object.keys(practiceScenarios).map((id) => ({ id, scenario: id }));
  const reserved = Object.values(loaded().imports).filter((item) => item.reserved);
  return [...reserved, ...synthetic].slice(0, limit);
}

async function evaluateIntroVariants(training, config) {
  const variants = [];
  for (const [variant, expected] of [['text', 0], ['cover', 1], ['video', 1]]) {
    let result;
    try {
      result = await simulatePanelTurn({ message: 'Info', training, introVariant: variant }, config, { offline: true });
      const outgoing = result.messages?.filter(({ fromMe }) => fromMe) || [];
      const text = outgoing.find((item) => !item.mediaId)?.text || '';
      const media = outgoing.filter((item) => item.mediaId).map((item) => item.mediaUrl);
      variants.push({ variant, text, media, passed: Boolean(result.ok && text && media.length === expected &&
        (variant !== 'video' || media[0]?.endsWith('.mp4')) && (!variants.length || variants[0].text === text)) });
    } finally {
      if (result?.session) await resetPanelSimulation(result.session).catch(() => {});
    }
  }
  return variants;
}

export async function runSalesPractice({ draft, trigger = 'manual', now = Date.now(), id = randomUUID() } = {}) {
  let run = readSalesPractice(id);
  if (busy || run?.status === 'complete') return run || null;
  busy = true;
  try {
    const config = loadConfig();
    const catalogVersion = loadCatalog().version;
    if (!run) {
      const training = trainingSnapshot(draft, config);
      run = {
        id, trigger, at: now, status: 'running', scriptRevision: config.trainingRevision, catalogVersion,
        model: 'Reglas · sin llamadas externas', training, draftVersion: draftVersion(training),
        casePlan: reserveScenarios(loaded().settings.cases), cases: [], proposals: []
      };
      loaded().runs.unshift(run);
      await commit();
    } else if (run.catalogVersion !== catalogVersion) {
      throw new Error('El catálogo cambió. Comienza otra tanda para comparar los mismos datos.');
    }
    for (const entry of run.casePlan) {
      if (run.cases.some((item) => item.id === entry.id && !item.transient)) continue;
      const result = await executeCase({ ...practiceScenarios[entry.scenario], ...entry }, run.training, config);
      run.cases = run.cases.filter((item) => item.id !== entry.id);
      run.cases.push(result);
      await commit();
      if (result.transient) break;
    }
    const allCases = run.cases.length === run.casePlan.length && !run.cases.some((item) => item.transient);
    if (allCases) {
      try { run.variants = await evaluateIntroVariants(run.training, config); }
      catch { run.variants = null; }
    }
    run.status = allCases && run.variants ? 'complete' : 'interrupted';
    run.proposals = proposalsFor(run.cases);
    await commit();
    return run;
  } finally { busy = false; }
}

export function tickSalesPractice({ now = Date.now(), customerWaiting = false } = {}) {
  const { settings, runs } = loaded();
  if (!settings.enabled || customerWaiting || busy) return null;
  const [day, time] = timeFormatter.format(new Date(now)).split(' ');
  if (time < settings.time) return null;
  const id = 'horario-' + day;
  const existing = runs.find((run) => run.id === id);
  if (existing?.status === 'complete') return null;
  if (existing?.status === 'interrupted' && now - loaded().updatedAt < 60_000) return null;
  return runSalesPractice({ id, now, trigger: 'horario', draft: loaded().scheduledDraft });
}

export async function compareSalesPractice(id, proposalId) {
  const run = readSalesPractice(id);
  const proposal = run?.proposals.find((item) => item.id === proposalId);
  if (!run || run.status !== 'complete' || !proposal?.answer || busy) throw new Error('La sugerencia aún no se puede comparar.');
  const config = loadConfig();
  if (loadCatalog().version !== run.catalogVersion) throw new Error('El catálogo de esta tanda cambió.');
  busy = true;
  try {
    const candidate = { ...run.training, qaPairs: [...run.training.qaPairs.filter(({ id }) => id !== budgetExample.id), budgetExample] };
    const cases = [];
    for (const entry of run.casePlan) {
      cases.push(await executeCase({ ...practiceScenarios[entry.scenario], ...entry }, candidate, config));
    }
    const before = run.cases.filter((item) => item.passed).length;
    const after = cases.filter((item) => item.passed).length;
    const preserved = cases.every((item) => item.turns.every(({ score }) => !score.critical || score.ok)) &&
      run.cases.every((item) => item.turns.every((turn, index) =>
      !turn.score.critical || !turn.score.ok || cases.find((test) => test.id === item.id)?.turns[index]?.score.ok));
    run.comparison = { proposalId, before, after, preserved, improved: after > before && preserved,
      draftVersion: draftVersion(candidate), training: candidate, cases, at: Date.now() };
    proposal.history.push({ status: 'compared', at: Date.now(), before, after });
    await commit();
    return run;
  } finally { busy = false; }
}

export async function approveSalesPractice(id, proposalId) {
  const run = readSalesPractice(id);
  const proposal = run?.proposals.find((item) => item.id === proposalId);
  if (!proposal || !run.comparison?.improved || run.comparison.proposalId !== proposalId) throw new Error('Compara primero una corrección que mejore el resultado.');
  if (proposal.status === 'approved') return proposal;
  proposal.status = 'approved';
  proposal.history.push({ status: 'approved', at: Date.now(), actor: 'Operador del panel' });
  await commit();
  return proposal;
}

export async function activateSalesPractice(id, proposalId) {
  const run = readSalesPractice(id);
  const proposal = run?.proposals.find((item) => item.id === proposalId);
  if (proposal?.status !== 'approved' || run.comparison?.proposalId !== proposalId) throw new Error('Falta aprobación del operador.');
  if (proposal.activatedAt) return proposal;
  const config = loadConfig();
  if (config.trainingRevision !== run.scriptRevision) throw new Error('El guion activo cambió. Ejecuta otra comparación.');
  const { tone, goal, additionalInfo } = run.comparison.training;
  saveConfig({ training: {
    ...config.training, tone, goal, additionalInfo,
    qaPairs: [...config.training.qaPairs.filter(({ id }) => id !== budgetExample.id), budgetExample]
  } });
  const example = addLearningCaseCandidate({ question: proposal.original, suggestedAnswer: proposal.answer, source: 'practica_comercial' });
  if (example) reviewLearningCase(example.id, { decision: 'approved' });
  proposal.activatedAt = Date.now();
  proposal.history.push({ status: 'activated', at: proposal.activatedAt, actor: 'Operador del panel' });
  await commit();
  return proposal;
}

export async function importPracticeReferences(entries) {
  if (!Array.isArray(entries)) throw new Error('Se espera una lista de referencias anonimizadas.');
  for (const { conversationRef, scenario } of entries) {
    if (!/^[a-f0-9]{64}$/.test(conversationRef) || !Object.hasOwn(practiceScenarios, scenario)) {
      throw new Error('Usa una referencia derivada de un chat anonimizado y un escenario existente.');
    }
  }
  const refs = loaded().imports;
  for (const { conversationRef, scenario } of entries) {
    const id = 'ref-' + conversationRef;
    refs[id] ||= { id, scenario, origin: 'referencia comercial anonimizada', reserved: parseInt(conversationRef[0], 16) < 8 };
  }
  await commit();
  return Object.keys(refs).length;
}
