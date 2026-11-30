import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const idleLimitMs = 20 * 60 * 1000;
const turnLimitMs = 90 * 1000;
const sessions = new Map();
let starting = 0;
const actions = new Set(['message', 'receipt', 'wait_payment', 'confirm', 'retry_qr', 'ack', 'eligible', 'silence', 'advisor']);

function simulationError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  try {
    await session.worker.terminate();
  } finally {
    await removeTemporarySession(session.dir, session.temporaryRoot);
  }
}

async function removeTemporarySession(dir, temporaryRoot) {
  const resolved = await fs.realpath(dir).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  if (!resolved) return;
  if (path.dirname(resolved) !== temporaryRoot || !path.basename(resolved).startsWith('aula-prime-panel-sim-')) {
    throw new Error('Directorio temporal inesperado.');
  }
  await fs.rm(resolved, { recursive: true, force: true });
}

const cleanupTimer = setInterval(() => {
  for (const [id, session] of sessions) {
    if (!session.busy && Date.now() - session.lastUsed > idleLimitMs) {
      closeSession(id).catch(() => console.warn('No se pudo cerrar una simulación inactiva.'));
    }
  }
}, 60 * 1000);
cleanupTimer.unref();

async function startSession(offline) {
  if (sessions.size + starting >= 6) throw simulationError(503, 'Hay varias simulaciones abiertas. Reinicia una prueba y vuelve a intentar.');
  starting++;
  const id = randomUUID();
  let dir;
  let temporaryRoot;
  let worker;
  try {
    temporaryRoot = await fs.realpath(os.tmpdir());
    dir = await fs.mkdtemp(path.join(temporaryRoot, 'aula-prime-panel-sim-'));
    worker = new Worker(new URL('./panel-simulation-worker.js', import.meta.url), {
      execArgv: process.execArgv.filter((arg) => !arg.startsWith('--input-type')),
      env: {
        ...Object.fromEntries(['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY'].map((key) => [key, offline ? '' : process.env[key] || ''])),
        AULA_PRIME_SIMULATION_DATA_DIR: dir,
        AULA_PRIME_GROUP_ENABLED: 'false',
        AULA_PRIME_PROSPECT_MAPAS_ENABLED: 'false',
        AULA_PRIME_YAPE_QR_VERIFIED_NUMBER: '934468688',
        AULA_PRIME_PAYMENT_QUEUE_OWNER: 'Equipo de pagos · simulación',
        ACCESO_LIBRO_Y_TARJETAS: 'https://example.invalid/aula-prime/libro',
        ACCESO_MAPAS: 'https://example.invalid/aula-prime/mapas'
      }
    });
  } catch (error) {
    if (dir) await removeTemporarySession(dir, temporaryRoot);
    throw error;
  } finally {
    starting--;
  }
  const session = { worker, dir, temporaryRoot, lastUsed: Date.now(), busy: false, offline };
  sessions.set(id, session);
  worker.on('error', () => {});
  worker.once('exit', () => {
    if (sessions.get(id) === session) closeSession(id).catch(() => {});
  });
  return id;
}

function runWorkerTurn(worker, turn) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onError);
    };
    const onMessage = (result) => { cleanup(); resolve(result); };
    const onError = () => { cleanup(); reject(simulationError(503, 'La sesión de prueba se cerró. Reinicia el chat.')); };
    const timeout = setTimeout(() => {
      cleanup();
      reject(simulationError(504, 'El motor de prueba tardó demasiado. Reinicia el chat.'));
    }, turnLimitMs);
    worker.once('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onError);
    worker.postMessage(turn);
  });
}

export async function simulatePanelTurn(body, config, { offline = false } = {}) {
  const { action = 'message', session: sessionId } = body || {};
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!actions.has(action) || action === 'message' && (!message || message.length > 3500)) {
    throw simulationError(400, 'Escribe un mensaje de 1 a 3500 caracteres o elige un caso de prueba.');
  }
  const id = sessionId || await startSession(offline);
  const session = sessions.get(id);
  if (!session) throw simulationError(410, 'La simulación caducó. Reinicia el chat.');
  if (session.busy) throw simulationError(409, 'Hay un turno de prueba en curso.');
  const draft = body?.training || {};
  const training = { ...config.training };
  for (const key of ['tone', 'goal', 'additionalInfo']) {
    if (typeof draft[key] === 'string') training[key] = draft[key];
  }
  for (const key of ['doRules', 'dontRules', 'qaPairs', 'sources']) {
    if (Array.isArray(draft[key])) training[key] = draft[key];
  }
  const simulationConfig = {
    assistantName: config.assistantName,
    businessName: config.businessName,
    aiProvider: config.aiProvider,
    openaiBaseUrl: config.openaiBaseUrl,
    openaiModel: config.openaiModel,
    fallbackModel: config.fallbackModel,
    openaiApiKey: session.offline ? '' : config.openaiApiKey,
    geminiApiKey: session.offline ? '' : config.geminiApiKey,
    groqApiKey: session.offline ? '' : config.groqApiKey,
    autoFailover: config.autoFailover,
    temperature: config.temperature,
    maxHistoryMessages: config.maxHistoryMessages,
    salesPlaybook: config.salesPlaybook,
    schedule: config.schedule,
    training
  };
  session.busy = true;
  try {
    const result = await runWorkerTurn(session.worker, {
      action, message, config: simulationConfig, simulateSleep: body?.simulateSleep === true, failQr: body?.failQr === true,
      introVariant: ['cover', 'video'].includes(body?.introVariant) ? body.introVariant : ''
    });
    return { ...result, session: id };
  } catch (error) {
    await closeSession(id).catch(() => {});
    throw error;
  } finally {
    session.busy = false;
    session.lastUsed = Date.now();
  }
}

export async function resetPanelSimulation(sessionId) {
  await closeSession(sessionId);
}
