import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';

const temporaryRoot = fs.realpathSync(os.tmpdir());
const simulationDir = fs.mkdtempSync(path.join(temporaryRoot, 'aula-prime-sales-'));
process.env.AULA_PRIME_SIMULATION_DATA_DIR = simulationDir;
for (const key of ['DATABASE_URL', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY']) delete process.env[key];
process.env.ACCESO_LIBRO_Y_TARJETAS = 'https://example.invalid/prueba/libro';
process.env.ACCESO_MAPAS = 'https://example.invalid/prueba/mapas';
process.env.AULA_PRIME_YAPE_QR_VERIFIED_NUMBER = '934468688';

const { WhatsAppManager } = await import('../src/whatsapp.js');
const { getChatByJid, loadConfig, saveConfig, flushChatsSync, resolveAuthorizedPaymentDetails } = await import('../src/storage.js');
const { findOpenOrdersByJid, getOrderById, registerOfficialMovement, reconcilePendingReceiptByMovement } = await import('../src/orders.js');
const { summarizeSalesLatency, readSalesEvents } = await import('../src/sales-telemetry.js');
const { SALES_COPY, isSafeSalesModelText } = await import('../src/sales-turn.js');
const config = loadConfig();
saveConfig({
  botEnabled: true,
  schedule: { mode: 'always' },
  openaiApiKey: '',
  geminiApiKey: '',
  groqApiKey: ''
});

const managers = [];
let sequence = 0;

after(() => {
  for (const wa of managers) {
    clearInterval(wa.followUpTimer);
    clearInterval(wa.schedulerTimer);
    for (const entry of wa.incomingBuffers.values()) {
      clearTimeout(entry.timer);
      clearTimeout(entry.typingTimer);
    }
  }
  flushChatsSync();
  const resolved = fs.realpathSync(simulationDir);
  assert.equal(path.dirname(resolved).toLowerCase(), temporaryRoot.toLowerCase());
  assert.match(path.basename(resolved), /^aula-prime-sales-/);
  fs.rmSync(resolved, { recursive: true, force: true });
});

function makeSimulation({ reject, generateReply, testPhone } = {}) {
  const wa = new WhatsAppManager({ generateReply });
  managers.push(wa);
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  wa.status = 'connected';
  wa.testTimingOverrides = {
    initialDelayMs: 15,
    mediaIntervalMs: 0,
    globalSendGapMs: 0,
    afterMediaPauseMs: 0,
    mediaRetryDelayMs: 0
  };
  sequence++;
  const destination = String(testPhone || 51990000000 + sequence) + '@s.whatsapp.net';
  const sent = [];
  const attempts = [];
  wa.sock = {
    async sendPresenceUpdate() {},
    async readMessages() {},
    async sendMessage(jid, payload, options) {
      assert.equal(jid, destination);
      const item = {
        id: options?.messageId || 'mock-' + (attempts.length + 1),
        type: payload.image ? 'image' : payload.video ? 'video' : 'text',
        text: payload.text || payload.caption || '',
        at: Date.now()
      };
      attempts.push(item);
      if (reject?.(item, attempts)) throw new Error('Fallo de transporte simulado');
      sent.push(item);
      if (process.env.AULA_PRIME_SIMULATION_TRANSCRIPT === '1') console.log(JSON.stringify({ chat: sequence, ...item }));
      return { key: { id: item.id, remoteJid: jid, fromMe: true } };
    }
  };

  const receive = (text, id, providerAt = Date.now(), upsertType = 'notify') => wa.handleIncomingUpsert({
    key: { remoteJid: destination, id, fromMe: false },
    pushName: 'Cliente de prueba',
    messageTimestamp: providerAt,
    message: { conversation: text }
  }, upsertType);

  const settle = async (timeoutMs = 2000) => {
    const until = Date.now() + timeoutMs;
    while (wa.incomingBuffers.has(destination)) {
      assert.ok(Date.now() < until, 'el turno debe salir del búfer');
      await wait(10);
    }
    await wa.chatLocks.get(destination);
  };

  const turn = async (text, id, providerAt) => {
    await receive(text, id, providerAt);
    await settle();
  };

  return { wa, jid: destination, sent, attempts, receive, settle, turn, chat: () => getChatByJid(destination) };
}

test('agrupa saludo e información sin precio ni QR y una repetición del mismo ID solo produce una respuesta', async () => {
  const sim = makeSimulation();
  await sim.receive('Hola', 'saludo');
  await sim.receive('quiero info', 'entrada');
  await sim.settle();
  assert.equal(sim.sent.filter((message) => message.type === 'text').length, 1);
  assert.match(sim.sent[0].text, /Profesor Capi.*desde cero.*p[aá]ginas/u);
  for (const out of sim.sent) {
    assert.doesNotMatch(out.text || '', /S\/\s*(?:10|50)|\bQR\b|934\s*468\s*688/i);
  }
  assert.equal(sim.chat().crm.salesQuestion.kind, 'samples');
  await sim.turn('quiero info', 'entrada');
  assert.equal(sim.sent.filter((message) => message.type === 'text').length, 1);
  assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
});

test('una solicitud directa envía cinco páginas y tres tarjetas ordenadas en dos bloques', async () => {
  const sim = makeSimulation();
  await sim.turn('Quiero muestra', 'solicitud');
  assert.equal(sim.sent.length, 10);
  assert.equal(sim.sent[0].text, SALES_COPY.samples);
  assert.equal(sim.sent[6].text, SALES_COPY.cards);
  assert.equal(sim.sent[9].text, SALES_COPY.paymentQuestion);
  const messages = sim.chat().messages.filter((message) => message.fromMe);
  assert.deepEqual(messages.filter((message) => message.mediaId).map((message) => message.mediaId), [
    'libro_p024', 'libro_p048', 'libro_p059', 'libro_p122', 'libro_p296',
    'tarjetas_reacciones_p002', 'tarjetas_trabajo_p043', 'tarjetas_restaurante_p062'
  ]);
  assert.equal(new Set(messages.map((message) => message.salesBlockId)).size, 2);
  assert.equal(new Set(messages.map((message) => message.salesStepId)).size, messages.length);
  assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
});

test('Sí deseo acepta muestras; el sí siguiente acepta datos de pago para el SKU del libro', async () => {
  const sim = makeSimulation();
  await sim.turn('¿Cuánto cuesta?', 'precio');
  assert.match(sim.sent[0].text, /Profesor Capi.*200 tarjetas.*S\/10 en total/);
  await sim.turn('Sí deseo', 'acepta-muestras');
  assert.equal(sim.sent.filter((message) => message.type === 'image').length, 8);
  assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
  await sim.turn('Sí', 'acepta-pago');
  assert.match(sim.sent.at(-2).text, /S\/10.*934 468 688/s);
  assert.equal(sim.sent.at(-1).type, 'image');
  assert.match(sim.sent.at(-1).text, /934 468 688.*S\/10/);
  assert.equal(findOpenOrdersByJid(sim.jid)[0].sku, 'LIBRO_CAPI');
});

test('el fallo del QR conserva el número y el reintento reenvía solo el QR con el mismo ID', async () => {
  let failed = false;
  const sim = makeSimulation({ reject: (item) => {
    if (item.type !== 'image' || failed) return false;
    failed = true;
    return true;
  } });
  await sim.turn('¿A qué número yapeo?', 'numero-yape');
  assert.equal(sim.sent.length, 1);
  assert.match(sim.sent[0].text, /S\/10.*934 468 688/s);
  const failedId = sim.attempts[1].id;
  sim.wa.retrySalesActions(Date.now() + 20000);
  await sim.settle();
  assert.equal(sim.sent.length, 2);
  assert.equal(sim.sent[1].id, failedId);
  assert.equal(sim.sent[1].type, 'image');
  assert.equal(findOpenOrdersByJid(sim.jid).length, 1);
});

test('un mismo chat pasa de las muestras al número de Yape con fallo de QR y recibe el libro una vez', async () => {
  const testPhone = (process.env.AULA_PRIME_TEST_PHONE || '51900007900').replace(/\D/g, '');
  assert.match(testPhone, /^[1-9]\d{8,14}$/);
  const sim = makeSimulation({
    testPhone,
    reject: (item) => item.type === 'image' && item.text.startsWith('Yape ·')
  });
  await sim.turn('quiero muestra', 'flujo-muestra');
  const book = sim.sent.slice(1, 6);
  const cards = sim.sent.slice(7, 10);
  assert.equal(book.length, 5);
  assert.equal(cards.length, 3);
  assert.ok([...book, ...cards].every((item) => item.type === 'image'));
  assert.equal(sim.sent[6].text, SALES_COPY.cards);
  assert.match(sim.sent[6].text, /intenta decir la frase.*mira la respuesta y repite/s);
  assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
  assert.equal(sim.wa.perChatBotReplyTimestamps.get(sim.jid).length, 1);
  assert.equal(sim.wa.hourlySendTimestamps.length, 10);

  await sim.turn('¿A qué número yapeo?', 'flujo-pago');
  assert.equal(sim.sent.length, 11);
  assert.equal(sim.attempts.length, 12);
  assert.match(sim.sent.at(-1).text, /S\/10.*934 468 688/s);
  assert.equal(sim.attempts.at(-1).type, 'image', 'el QR falló después de enviar el número');
  const [order] = findOpenOrdersByJid(sim.jid);
  assert.equal(order.sku, 'LIBRO_CAPI');

  const reference = 'TEST-FLUJO-7900';
  sim.wa.readIncomingReceipt = async () => ({
    imageBuffer: null,
    mimeType: 'image/jpeg',
    ocr: {
      tipo: 'yape', importe_visible: 'S/ 10.00', moneda_visible: 'PEN', referencia_visible: reference,
      estado_visible: 'Exitoso', legibilidad: 'alta'
    }
  });
  const receipt = {
    key: { remoteJid: sim.jid, id: 'flujo-comprobante', fromMe: false },
    messageTimestamp: Date.now(),
    message: { imageMessage: { mimetype: 'image/jpeg' } }
  };
  await sim.wa.handleIncomingUpsert(receipt, 'notify');
  assert.equal(getOrderById(order.id).paymentStatus, 'EN_REVISION');
  const receiver = resolveAuthorizedPaymentDetails(config).yapeNumber.replace(/\D/g, '');
  const settlement = registerOfficialMovement({ receiverAccount: receiver, txRef: reference, amountCents: 1000, status: 'ABONADO' });
  assert.equal(settlement.ok, true);
  const confirmed = reconcilePendingReceiptByMovement(settlement.movement, config);
  assert.equal(confirmed.paymentStatus, 'CONFIRMADO');
  await Promise.all([sim.wa.deliverConfirmedOrder(confirmed), sim.wa.deliverConfirmedOrder(confirmed)]);
  const deliveries = sim.sent.filter((item) => item.text.includes(process.env.ACCESO_LIBRO_Y_TARJETAS));
  assert.equal(deliveries.length, 1);
  sim.wa.recordProviderDelivery({ key: { id: deliveries[0].id, remoteJid: sim.jid, fromMe: true }, update: { status: 3 } });
  await sim.wa.handleIncomingUpsert(receipt, 'notify');
  await sim.wa.deliverConfirmedOrder(confirmed);
  assert.equal(sim.sent.filter((item) => item.text.includes(process.env.ACCESO_LIBRO_Y_TARJETAS)).length, 1);
  assert.equal(getOrderById(order.id).deliveryStatus, 'ENTREGADO');
});

test('un fallo entre las páginas reintenta el recurso pendiente y continúa en orden', async () => {
  const sim = makeSimulation({ reject: (_, attempts) => attempts.length === 4 });
  await sim.turn('Muéstreme las cinco páginas', 'libro-fallo');
  assert.equal(sim.sent.length, 3);
  const failedId = sim.attempts[3].id;
  sim.wa.retrySalesActions(Date.now() + 20000);
  await sim.settle();
  assert.equal(sim.sent.length, 10);
  assert.equal(sim.sent[3].id, failedId);
  assert.equal(new Set(sim.sent.map((message) => message.id)).size, 10);
});

test('el bot responde al pedido de audio y el silencio posterior no abre una secuencia de venta', async () => {
  const sim = makeSimulation();
  await sim.turn('Necesito audio para aprender', 'audio');
  assert.match(sim.sent[0].text, /PDF.*no incluye audios/s);
  assert.equal(sim.chat().crm.intentStatus, 'busca_audio');
  assert.equal(sim.chat().crm.followUpScheduledAt, 0);
  assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
  await sim.wa.checkAutoFollowUps(Date.now() + 61 * 60 * 1000);
  assert.equal(sim.sent.length, 1);
});

test('el despachador reemplaza instrucciones del modelo y descarta sus acciones', async () => {
  saveConfig({ groqApiKey: 'gsk_simulacion_sin_red' });
  try {
    for (const output of ['sendImages = ["libro_p024"]', 'Aquí tienes [[libro_p024]]', 'Abre Capi_Tarjetas_p004.jpg', 'Te escribo a las [hora real de Lima].']) {
      assert.equal(isSafeSalesModelText(output), false);
      const sim = makeSimulation({ generateReply: async () => ({
        replyText: output,
        crmMeta: { sendImages: ['pago_qr_yape'], orderIntent: 'LIBRO_CAPI' },
        providerUsed: 'simulado'
      }) });
      await sim.turn('¿Me sirve para practicar en clase?', 'consulta-' + sequence);
      assert.deepEqual(sim.sent.map((message) => message.text), [SALES_COPY.fallback]);
      assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
    }
  } finally {
    saveConfig({ groqApiKey: config.groqApiKey || '' });
  }
});

test('el primer turno entrega un texto incluso sin QR verificado y registra fases de un mensaje tardío', async () => {
  const sim = makeSimulation();
  delete process.env.AULA_PRIME_YAPE_QR_VERIFIED_NUMBER;
  try {
    await sim.turn('¿A qué número yapeo?', 'entrada-tardia', Date.now() - 179 * 60 * 1000);
    assert.equal(sim.sent.length, 1);
    assert.match(sim.sent[0].text, /934 468 688/);
    assert.equal(sim.sent[0].type, 'text');
    sim.wa.recordProviderDelivery({ key: { id: sim.sent[0].id, remoteJid: sim.jid, fromMe: true }, update: { status: 3 } });
    const timeline = await readSalesEvents();
    assert.ok(timeline.some((event) => event.kind === 'inbound' && event.at - event.providerAt >= 179 * 60 * 1000));
    assert.ok(timeline.some((event) => event.kind === 'queued'));
    assert.ok(timeline.some((event) => event.kind === 'processing'));
    assert.ok(timeline.some((event) => event.kind === 'delivered'));
    const phases = summarizeSalesLatency(timeline);
    assert.ok(phases.stages.fixedFirstSend.count > 0);
    assert.ok(phases.stages.fixedFirstSend.p95Ms < 60_000);
    console.log(`p95 local del primer envío fijo simulado: ${phases.stages.fixedFirstSend.p95Ms} ms (${phases.stages.fixedFirstSend.count} turnos).`);
  } finally {
    process.env.AULA_PRIME_YAPE_QR_VERIFIED_NUMBER = '934468688';
  }
});

test('el primer envío fijo cumple el objetivo con la temporización normal y transporte simulado', async () => {
  const conversations = Array.from({ length: 3 }, () => makeSimulation());
  const startedAt = Date.now();
  await Promise.all(conversations.map(async (sim, index) => {
    sim.wa.testTimingOverrides = null;
    await sim.receive('¿Cuánto cuesta?', `latencia-normal-${index}`);
    await sim.settle(20_000);
    assert.equal(sim.sent.length, 1);
    assert.match(sim.sent[0].text, /Profesor Capi.*200 tarjetas.*S\/10 en total/);
  }));
  const timeline = await readSalesEvents({ from: startedAt });
  const { fixedFirstSend } = summarizeSalesLatency(timeline).stages;
  assert.equal(fixedFirstSend.count, conversations.length);
  assert.ok(fixedFirstSend.p95Ms < 60_000);
  console.log(`p95 con temporización normal y socket simulado: ${fixedFirstSend.p95Ms} ms (${fixedFirstSend.count} turnos).`);
});
