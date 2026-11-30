import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const root = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(root, 'aula-prime-scheduled-test-'));
process.env.AULA_PRIME_SIMULATION_DATA_DIR = directory;
delete process.env.DATABASE_URL;
const { loadConfig, saveConfig, evaluateSchedule } = await import('../src/storage.js');
const { getApprovedLearningMatches } = await import('../src/knowledge.js');
const { evaluatePracticeTurn } = await import('../src/sales-practice-cases.js');
const { assessPracticeProviderReply } = await import('../src/practice-providers.js');
const {
  activateSalesPractice, approveSalesPractice, compareSalesPractice, importPracticeReferences, measurePracticeProvider,
  runSalesPractice, salesPracticeStatus, saveSalesPracticeSettings, tickSalesPractice
} = await import('../src/sales-practice.js');

test('horario Limeño, corrección sobre casos reservados, activación explícita y recuperación', async (t) => {
  t.after(() => {
    const dir = fs.realpathSync(directory);
    assert.equal(path.dirname(dir), root);
    assert.match(path.basename(dir), /^aula-prime-scheduled-test-/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const actual = loadConfig();
  assert.equal(evaluateSchedule({ ...actual, schedule: { mode: 'suggest' } }).shouldRunKeywords, false);
  const normalized = await saveSalesPracticeSettings({ enabled: true, time: '02:01', cases: 12, maxCalls: 2, maxTokens: 1024 });
  assert.equal(normalized.time, '02:01');
  const when = Date.parse('2026-11-30T02:01:00-05:00');
  assert.equal(tickSalesPractice({ now: when - 60_000 }), null);
  assert.equal(tickSalesPractice({ now: when, customerWaiting: true }), null);

  let calls = 0;
  const fake = { env: { GROQ_API_KEY: 'fixture' }, request: async () => {
    calls++;
    return new Response(calls === 1 ? '{}' : JSON.stringify({
      choices: [{ message: { content: 'Te entiendo. Puedes ver las muestras con calma.' } }],
      usage: { total_tokens: 57 }
    }), { status: calls === 1 ? 429 : 200 });
  } };
  const probe = randomUUID();
  assert.equal((await measurePracticeProvider('groq', probe, fake)).status, 'rate_limited');
  assert.equal((await measurePracticeProvider('groq', probe, fake)).status, 'rate_limited');
  const completed = await measurePracticeProvider('groq', randomUUID(), fake);
  assert.equal(completed.tokens, 57);
  assert.equal(completed.passed, true);
  assert.equal(calls, 2);
  await assert.rejects(measurePracticeProvider('groq', randomUUID(), fake), /presupuesto/);

  const run = await tickSalesPractice({ now: when });
  assert.equal(run.trigger, 'horario');
  assert.equal(run.cases.length, 12);
  assert(run.cases.every((item) => item.turns.length >= 2));
  assert.deepEqual(run.variants.map(({ variant, passed }) => [variant, passed]), [['text', true], ['cover', true], ['video', true]]);
  assert(run.cases.find(({ id }) => id === 'si-muestra').passed);
  assert(tickSalesPractice({ now: when + 60_000 }) === null);
  assert(fs.existsSync(path.join(directory, 'sales_practice_runs.json')));
  assert(!fs.existsSync(path.join(directory, 'chats.json')));
  assert(!fs.existsSync(path.join(directory, 'orders.json')));

  const candidate = run.proposals.find(({ caseId }) => caseId === 'presupuesto');
  assert(candidate);
  await assert.rejects(activateSalesPractice(run.id, candidate.id), /aprobación/);
  const compared = await compareSalesPractice(run.id, candidate.id);
  assert(compared.comparison.improved);
  assert(compared.comparison.preserved);
  assert.equal(loadConfig().trainingRevision, actual.trainingRevision);
  await approveSalesPractice(run.id, candidate.id);
  assert.equal(loadConfig().trainingRevision, actual.trainingRevision);
  await activateSalesPractice(run.id, candidate.id);
  assert.match(getApprovedLearningMatches(candidate.original)[0].approvedAnswer, /revisar las páginas/);
  const previous = loadConfig().trainingPrevious;
  saveConfig({ training: previous });
  assert.deepEqual(loadConfig().training, actual.training);
  assert.equal((await runSalesPractice({ id: run.id })).cases.length, 12);

  const refs = [{ conversationRef: 'f'.repeat(64), scenario: 'audio' }];
  assert.equal(await importPracticeReferences(refs), 1);
  assert.equal(await importPracticeReferences(refs), 1);
  assert.equal(salesPracticeStatus().imports, 1);
  assert.equal(salesPracticeStatus().runs.length, 1);
});

test('el evaluador rechaza un QR enviado en lugar de la muestra', () => {
  const scored = evaluatePracticeTurn('samples', { ok: true, reason: 'samples', messages: [
    { fromMe: true, text: 'Gracias por escribir', mediaId: 'pago_qr_yape', qr: true, block: 'payment' }
  ] });
  assert(!scored.ok);
  assert(scored.critical);
});

test('la medición de modelos detecta respuestas truncadas y condiciones comerciales ajenas al caso', () => {
  assert.match(assessPracticeProviderReply('Puedes ver la muestra.', 'length'), /incompleta/);
  assert.match(assessPracticeProviderReply('Podrías adquirir primero el libro y luego comprar las tarjetas.'), /condición comercial/);
  assert.match(assessPracticeProviderReply('Son aproximadamente S/0.05 por recurso.'), /condición comercial/);
  assert.equal(assessPracticeProviderReply('Entiendo. Puedes mirar las muestras con calma.'), '');
});

test('la migración es idempotente en una base con telemetría existente', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE SCHEMA aula_prime; CREATE TABLE aula_prime.sales_telemetry(id text primary key); INSERT INTO aula_prime.sales_telemetry VALUES (\'fixture\');');
  const migration = fs.readFileSync(new URL('../db/migrations/003_sales_practice.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  assert.equal((await db.query('SELECT id FROM aula_prime.sales_telemetry')).rows[0].id, 'fixture');
});
