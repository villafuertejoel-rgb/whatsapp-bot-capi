import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('el flujo del panel usa el motor real con almacenamiento y transporte aislados', async (t) => {
  const root = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(root, 'aula-prime-panel-test-'));
  process.env.AULA_PRIME_SIMULATION_DATA_DIR = directory;
  for (const key of ['DATABASE_URL', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY']) delete process.env[key];
  const { loadConfig, saveConfig } = await import('../src/storage.js');
  const { simulatePanelTurn, resetPanelSimulation } = await import('../src/panel-simulation.js');
  let session;
  t.after(async () => {
    if (session) await resetPanelSimulation(session);
    const resolved = fs.realpathSync(directory);
    assert.equal(path.dirname(resolved), root);
    assert.match(path.basename(resolved), /^aula-prime-panel-test-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const active = saveConfig({
    privateDelivery: { libroLink: 'https://example.invalid/acceso-privado-fixture' },
    training: { tone: 'Tono activo de prueba' }
  });
  const snapshot = fs.readFileSync(path.join(directory, 'config.json'));

  async function turn(action, message, extra = {}) {
    const response = await simulatePanelTurn({
      session, action, message, training: { tone: 'Borrador de prueba' }, ...extra
    }, loadConfig());
    session = response.session;
    assert(response.ok, response.error);
    return response;
  }

  const intro = await turn('message', 'Info');
  const introText = intro.messages.map((m) => m.text).filter(Boolean).join('\n');
  assert.match(introText, /Profesor Capi.*desde cero.*p[aá]ginas/s);
  assert.doesNotMatch(introText, /S\/\s*(?:10|50)|\bQR\b|934\s*468\s*688/i);
  const samples = await turn('message', 'Sí');
  assert.deepEqual(samples.messages.filter(({ mediaId }) => mediaId).map(({ block }) => block), [
    'libro', 'libro', 'libro', 'libro', 'libro', 'tarjetas', 'tarjetas', 'tarjetas'
  ]);
  assert.match(samples.messages.find(({ block, text }) => block === 'tarjetas' && text).text, /intenta decir la frase.*mira la respuesta y repite/s);
  assert.equal(samples.stage, 'interested');

  const pay = await turn('message', '¿Cómo pago?', { failQr: true });
  assert.match(pay.messages.at(-1).text, /934 468 688/);
  assert(pay.canRetry);
  const retry = await turn('retry_qr');
  assert.deepEqual(retry.messages.map(({ qr, mediaUrl }) => [qr, mediaUrl]), [[true, '']]);

  assert.equal((await turn('receipt')).payment.status, 'EN_REVISION');
  assert.equal((await turn('wait_payment')).payment.waitMinutes, 10);
  const confirmation = await turn('confirm');
  assert.equal(confirmation.payment.delivery, 'ENVIADO');
  assert.match(confirmation.messages.at(-1).text, /example\.invalid\/aula-prime\/libro/);
  assert.equal((await turn('confirm')).messages.length, 0);
  assert.equal((await turn('ack')).payment.delivery, 'ENTREGADO');

  assert.deepEqual(fs.readFileSync(path.join(directory, 'config.json')), snapshot);
  assert.equal(loadConfig().training.tone, active.training.tone);
  assert.deepEqual(fs.readdirSync(directory), ['config.json']);
});
