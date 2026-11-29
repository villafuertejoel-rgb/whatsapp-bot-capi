import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const temporaryRoot = fs.realpathSync(os.tmpdir());
const dataDir = fs.mkdtempSync(path.join(temporaryRoot, 'aula-prime-payments-'));
process.env.AULA_PRIME_SIMULATION_DATA_DIR = dataDir;
process.env.ACCESO_LIBRO_Y_TARJETAS = 'https://example.test/libro';
process.env.ACCESO_MAPAS = 'https://example.test/mapas';
process.env.AULA_PRIME_PAYMENT_QUEUE_OWNER = 'Mesa de pagos de prueba';

const storage = await import('../src/storage.js');
const orders = await import('../src/orders.js');
const { WhatsAppManager } = await import('../src/whatsapp.js');
const config = storage.saveConfig({ botEnabled: true, schedule: { mode: 'always' }, antiBan: { enabled: false } });
const receivingAccount = storage.resolveAuthorizedPaymentDetails(config).yapeNumber.replace(/\D/g, '');

after(() => {
  storage.flushChatsSync();
  const resolved = fs.realpathSync(dataDir);
  assert.equal(path.dirname(resolved), temporaryRoot);
  assert.match(path.basename(resolved), /^aula-prime-payments-/);
  fs.rmSync(resolved, { recursive: true, force: true });
});

function fixture(jid, reference, amount = 10) {
  const ocr = {
    tipo: 'yape', importe_visible: `S/ ${amount}.00`, moneda_visible: 'PEN', referencia_visible: reference,
    estado_visible: 'Exitoso', legibilidad: 'alta'
  };
  storage.getOrCreateChat(jid, { name: 'Cliente simulado' });
  const sent = [];
  const wa = new WhatsAppManager();
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  wa.testTimingOverrides = { globalSendGapMs: 0 };
  const transport = {
    sendMessage: async (_jid, payload, options) => {
      sent.push({ payload, id: options.messageId });
      return { key: { id: options.messageId } };
    },
    readMessages: async () => {},
    sendPresenceUpdate: async () => {}
  };
  wa.sock = transport;
  wa.status = 'connected';
  wa.readIncomingReceipt = async () => ({ imageBuffer: null, mimeType: 'image/jpeg', ocr });
  const receive = (id) => wa.handleIncomingUpsert({
    key: { remoteJid: jid, id, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000),
    message: { imageMessage: { mimetype: 'image/jpeg' } }
  }, 'notify');
  return { wa, transport, sent, receive, ocr };
}

test('recibo repetido, alerta persistente a diez minutos y entrega única tras el abono', async () => {
  const jid = '51900008001@s.whatsapp.net';
  const reference = 'TEST-8001';
  const { wa, transport, sent, receive } = fixture(jid, reference);
  const order = orders.createOrReuseOpenOrder({ jid, config }).order;
  storage.updateChatCrm(jid, { followUpScheduledAt: Date.now() + 1000 });
  await Promise.all([receive('image-8001'), receive('image-8001')]);
  assert.equal(orders.getOrderById(order.id).paymentStatus, 'EN_REVISION');
  assert.equal(orders.getOrderById(order.id).receiptIds.length, 1);
  assert.equal(storage.getChatByJid(jid).crm.followUpScheduledAt, 0);
  assert.deepEqual(sent.map((message) => message.payload.text), [orders.FIXED_RECEIPT_MESSAGES.LEGIBLE]);

  const due = order.firstReceiptAt + 600000;
  wa.sock = null;
  assert.equal((await wa.runScheduledJobs(due - 1)).alertsOpened, 0);
  assert.equal((await wa.runScheduledJobs(due)).alertsOpened, 1);
  orders.resetOrdersStoreCache();
  const alert = orders.getSalesDashboardMetrics().paymentAlerts.find(({ orderId }) => orderId === order.id);
  assert.equal(alert.assignedTo, 'Mesa de pagos de prueba');
  assert.equal(alert.elapsedMinutes, 10);
  wa.sock = transport;
  assert.equal((await wa.runScheduledJobs(due)).receiptFollowUps, 1);
  assert.equal((await wa.runScheduledJobs(due + 1000)).receiptFollowUps, 0);

  const movementInput = { receiverAccount: receivingAccount, txRef: reference, amountCents: 1000 };
  const pending = orders.registerOfficialMovement({ ...movementInput, status: 'PENDIENTE' });
  assert.equal(orders.reconcilePendingReceiptByMovement(pending.movement, config), null);
  const settled = orders.registerOfficialMovement({ ...movementInput, status: 'ABONADO' });
  assert.equal(settled.movement.id, pending.movement.id);
  const verified = orders.reconcilePendingReceiptByMovement(settled.movement, config);
  assert.equal(verified.paymentStatus, 'CONFIRMADO');
  assert.equal(verified.receiptFollowUpScheduledAt, 0);
  assert.ok(verified.paymentAlert.closedAt);
  await Promise.all([wa.deliverConfirmedOrder(verified), wa.deliverConfirmedOrder(verified), wa.deliverConfirmedOrder(verified)]);
  const access = sent.filter((message) => message.payload.text.includes(process.env.ACCESO_LIBRO_Y_TARJETAS));
  assert.equal(access.length, 1);
  wa.recordProviderDelivery({ key: { remoteJid: jid, id: access[0].id, fromMe: true }, update: { status: 3 } });
  await receive('image-8001-late');
  await wa.runScheduledJobs(due + 10000);
  assert.equal(sent.length, 3);
  assert.equal(orders.getOrderById(order.id).deliveryStatus, 'ENTREGADO');
});

test('el importe o una operación en otra cuenta no autorizan el pago', async () => {
  const jid = '51900008002@s.whatsapp.net';
  const { ocr } = fixture(jid, 'TEST-8002');
  orders.registerOfficialMovement({ receiverAccount: receivingAccount, txRef: 'SIN-COINCIDENCIA', amountCents: 1000 });
  orders.registerOfficialMovement({ receiverAccount: '519999999', txRef: 'TEST-8002', amountCents: 1000 });
  const receipt = orders.recordReceiptAndEvaluate({ jid, msgId: 'receipt-8002', ocr, config });
  assert.equal(receipt.autoConfirmed, false);
  assert.equal(receipt.order.paymentStatus, 'EN_REVISION');
  assert.equal(orders.reconcileOrderByOperator({ orderId: receipt.order.id, txRef: 'TEST-8002' }).ok, false);
  orders.reconcileOrderByOperator({ orderId: receipt.order.id, txRef: 'TEST-8002-CORREGIDA', autoDeliver: false });
});

test('un fallo de entrega se reintenta con el mismo ID y un ACK temprano conserva la entrega', async () => {
  const jid = '51900008003@s.whatsapp.net';
  const { wa, transport, sent } = fixture(jid, 'TEST-8003');
  const order = orders.createOrReuseOpenOrder({ jid, config }).order;
  orders.reconcileOrderByOperator({ orderId: order.id, txRef: 'TEST-8003' });
  transport.sendMessage = async (target, payload, options) => {
    sent.push({ payload, id: options.messageId });
    if (sent.length === 1) throw new Error('envío transitorio de prueba');
    wa.recordProviderDelivery({ key: { remoteJid: target, id: options.messageId, fromMe: true }, update: { status: 3 } });
    return { key: { id: options.messageId } };
  };
  await assert.rejects(wa.deliverConfirmedOrder(order), /transitorio/);
  assert.equal(order.deliveryStatus, 'ERROR');
  await wa.runScheduledJobs(order.deliveryRetryAt);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].id, sent[1].id);
  assert.equal(order.deliveryStatus, 'ENTREGADO');
  await wa.deliverConfirmedOrder(order);
  assert.equal(sent.length, 2);
});

test('una revisión que espera la cola se cancela si el asesor confirma el abono', async () => {
  const jid = '51900008004@s.whatsapp.net';
  const { wa, ocr, sent } = fixture(jid, 'TEST-8004');
  const receipt = orders.recordReceiptAndEvaluate({ jid, msgId: 'receipt-8004', ocr, config });
  let releaseQueue;
  wa.globalSendChain = new Promise((resolve) => { releaseQueue = resolve; });
  const scheduled = wa.runScheduledJobs(receipt.order.firstReceiptAt + 600000);
  await new Promise((resolve) => setImmediate(resolve));
  orders.reconcileOrderByOperator({ orderId: receipt.order.id, txRef: 'TEST-8004' });
  await wa.deliverConfirmedOrder(receipt.order);
  releaseQueue();
  assert.equal((await scheduled).receiptFollowUps, 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0].payload.text, /Pago confirmado/);
});

test('una captura de Mapas tardía no reabre una orden entregada ni repite el enlace', async () => {
  const jid = '51900008005@s.whatsapp.net';
  const { wa, sent, receive } = fixture(jid, 'TEST-8005-MAPAS', 6);
  const book = orders.createOrReuseOpenOrder({ jid, config }).order;
  orders.reconcileOrderByOperator({ orderId: book.id, txRef: 'TEST-8005-LIBRO' });
  orders.markOrderDeliveredManually(book.id);
  const maps = orders.createOrReuseOpenOrder({ jid, config, sku: 'MAPAS_CAPI' }).order;
  await receive('mapas-8005');
  orders.reconcileOrderByOperator({ orderId: maps.id, txRef: 'TEST-8005-MAPAS' });
  await wa.deliverConfirmedOrder(maps);
  wa.recordProviderDelivery({ key: { remoteJid: jid, id: maps.deliveryMsgId, fromMe: true }, update: { status: 3 } });
  await receive('mapas-8005-reenvio');
  await wa.runScheduledJobs(maps.firstReceiptAt + 600000);
  assert.equal(orders.getOrdersByJid(jid).length, 2);
  assert.equal(maps.paymentStatus, 'CONFIRMADO');
  assert.equal(maps.deliveryStatus, 'ENTREGADO');
  assert.equal(sent.filter((message) => message.payload.text.includes(process.env.ACCESO_MAPAS)).length, 1);
  assert.equal(sent.filter((message) => /revisión/u.test(message.payload.text)).length, 0);
});
