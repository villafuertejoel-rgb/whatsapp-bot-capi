import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { WhatsAppManager } from './whatsapp.js';
import { appendMessage, flushChatsSync, getChatByJid, loadConfig, resolveAuthorizedPaymentDetails, resolveMediaByIdOrFile, saveConfig, setChatAiPaused } from './storage.js';
import {
  getOrdersByJid, getSalesDashboardMetrics, openDuePaymentReviewAlerts,
  reconcilePendingReceiptByMovement, registerOfficialMovement, VIDEO_DEMO_MEDIA_ID, WELCOME_CONTENT_MEDIA_ID, YAPE_QR_MEDIA_ID
} from './orders.js';
import { readSalesEvents, summarizeSalesLatency } from './sales-telemetry.js';

const jid = '51900000111@s.whatsapp.net';
const testReceiver = '934468688';
const transferReference = 'PRUEBA-CAPI-001';
const wa = new WhatsAppManager();
clearInterval(wa.followUpTimer);
clearInterval(wa.schedulerTimer);
wa.status = 'connected';
wa.testTimingOverrides = { initialDelayMs: 15, mediaIntervalMs: 0, globalSendGapMs: 0, afterMediaPauseMs: 0, mediaRetryDelayMs: 0 };
let sequence = 0;
let failQr = false;
const outboundTimes = new Map();

wa.sock = {
  async sendPresenceUpdate() {},
  async readMessages() {},
  async sendMessage(destination, payload, options) {
    if (destination !== jid) throw new Error('Destino fuera de la simulación.');
    if (failQr && payload.image && payload.caption?.startsWith('Yape ·')) throw new Error('Fallo simulado de QR');
    const id = options?.messageId || 'prueba-salida-' + (++sequence);
    outboundTimes.set(id, Date.now());
    return { key: { id, remoteJid: jid, fromMe: true } };
  }
};

wa.readIncomingReceipt = async () => ({
  mimeType: 'image/jpeg',
  imageBuffer: null,
  ocr: {
    tipo: 'yape', importe_visible: 'S/ 10.00', moneda_visible: 'PEN',
    referencia_visible: transferReference, estado_visible: 'Exitoso', legibilidad: 'alta'
  }
});

function latestOrder() {
  return getOrdersByJid(jid).find((order) => order.sku === 'LIBRO_CAPI');
}

async function settle() {
  while (wa.incomingBuffers.has(jid)) await wait(10);
  await wa.chatLocks.get(jid);
}

async function receive(message, id = 'prueba-entrada-' + (++sequence)) {
  await wa.handleIncomingUpsert({
    key: { remoteJid: jid, id, fromMe: false },
    pushName: 'Cliente de prueba', messageTimestamp: Date.now(), message
  }, 'notify');
  await settle();
}

async function sendReceipt() {
  if (!latestOrder()) await receive({ conversation: '¿Cómo pago?' });
  await receive({ imageMessage: { mimetype: 'image/jpeg' } }, 'prueba-comprobante');
}

async function confirmOrder() {
  let order = latestOrder();
  if (!order || !['EN_REVISION', 'CONFIRMADO'].includes(order.paymentStatus)) {
    return 'Primero adjunta el comprobante de prueba.';
  }
  if (order.paymentStatus !== 'CONFIRMADO') {
    const config = loadConfig();
    const { movement, ok } = registerOfficialMovement({
      receiverAccount: resolveAuthorizedPaymentDetails(config).yapeNumber,
      txRef: transferReference,
      amountCents: order.amountCents,
      status: 'ABONADO'
    });
    order = ok && reconcilePendingReceiptByMovement(movement, config);
    if (order?.paymentStatus !== 'CONFIRMADO') return 'El comprobante de prueba sigue pendiente de conciliación.';
  }
  await wa.deliverConfirmedOrder(order);
  return '';
}

function acknowledge() {
  const order = latestOrder();
  const id = order?.deliveryMsgId || order?.deliveryAttemptMsgId;
  if (!id || !outboundTimes.has(id)) return 'Primero confirma y envía el pedido de prueba.';
  wa.recordProviderDelivery({ key: { id, remoteJid: jid, fromMe: true }, update: { status: 3 } });
  return '';
}

const resultReasons = {
  message: '', receipt: 'Comprobante recibido para revisión', wait_payment: 'Cola de revisión de pagos',
  confirm: 'Conciliación con movimiento de prueba', retry_qr: 'Reintento del adjunto pendiente',
  ack: 'Acuse simulado del canal', eligible: 'Comprador verificado en la simulación'
};

async function run({ action, message, config, simulateSleep, failQr: forceFailure, introVariant }) {
  const started = Date.now();
  failQr = forceFailure && action !== 'retry_qr';
  const mode = simulateSleep ? 'sleep' : 'always';
  saveConfig({
    ...config, botEnabled: true,
    privateDelivery: { libroLink: '', mapasLink: '', yapeNumber: testReceiver },
    schedule: { ...config.schedule, mode, forceActiveNow: simulateSleep },
    salesPlaybook: {
      ...config.salesPlaybook,
      autoFollowUp: { ...config.salesPlaybook?.autoFollowUp, enabled: action === 'silence', delayMinutes: 60 }
    }
  });
  const before = getChatByJid(jid);
  const previousOperation = before?.crm?.salesOperation;
  const previousIds = new Set(before?.messages.map(({ id }) => id));
  let error = '';
  switch (action) {
    case 'message':
      await receive({ conversation: message });
      if (!before?.messages.length && introVariant && getChatByJid(jid)?.crm?.salesOperation?.action === 'intro') {
        const mediaId = introVariant === 'video' ? VIDEO_DEMO_MEDIA_ID : WELCOME_CONTENT_MEDIA_ID;
        const media = resolveMediaByIdOrFile(mediaId);
        if (!media) return { ok: false, error: 'No está disponible el adjunto de la variante.' };
        const payload = { [introVariant === 'video' ? 'video' : 'image']: fs.readFileSync(media.absPath) };
        const sent = await wa.sendTrackedMessage(jid, payload, { action: 'practice_intro_asset' });
        appendMessage(jid, { id: sent.key.id, fromMe: true, isAi: true, text: '', mediaId, mediaUrl: media.url });
      }
      break;
    case 'receipt':
      await sendReceipt();
      break;
    case 'wait_payment':
      if (latestOrder()?.paymentStatus !== 'EN_REVISION') return { ok: false, error: 'Primero adjunta el comprobante de prueba.' };
      openDuePaymentReviewAlerts(Date.now() + 10 * 60 * 1000);
      break;
    case 'confirm':
      error = await confirmOrder();
      break;
    case 'retry_qr':
      wa.retrySalesActions(Date.now() + 60 * 1000);
      await settle();
      break;
    case 'ack':
      error = acknowledge();
      break;
    case 'advisor':
      setChatAiPaused(jid, true, { actor: 'Práctica', reason: 'Asesor simulado' });
      break;
    case 'silence': {
      const last = before?.messages.findLast((item) => item.fromMe);
      if (last) wa.recordProviderDelivery({ key: { id: last.id, remoteJid: jid, fromMe: true }, update: { status: 3 } });
      await wa.checkAutoFollowUps(Date.now() + 61 * 60 * 1000);
      break;
    }
    case 'eligible':
      if (!latestOrder() || latestOrder()?.paymentStatus === 'PENDIENTE') await sendReceipt();
      error = await confirmOrder();
      if (!error) error = acknowledge();
      if (!error) await wa.sendPrivateMapasOffer(jid, latestOrder().id);
      break;
  }
  if (error) return { ok: false, error };
  flushChatsSync();
  const chat = getChatByJid(jid);
  const plan = chat?.crm?.salesOperation;
  const planApplies = action === 'retry_qr' || action === 'message' && plan !== previousOperation;
  const events = await readSalesEvents({ from: started });
  const timing = summarizeSalesLatency(events);
  const order = latestOrder();
  if (action === 'ack' && order?.deliveredAt && outboundTimes.has(order.deliveryMsgId)) {
    timing.stages.delivery = { count: 1, p95Ms: Math.max(0, order.deliveredAt - outboundTimes.get(order.deliveryMsgId)) };
  }
  return {
    ok: true,
    messages: (chat?.messages || []).filter(({ id }) => !previousIds.has(id)).map((item) => {
      const qr = item.mediaId === YAPE_QR_MEDIA_ID;
      const block = plan?.steps.find(({ id }) => id === item.salesStepId)?.block;
      return {
        id: item.id, fromMe: item.fromMe, text: item.text, timestamp: item.timestamp,
        mediaId: item.mediaId, mediaUrl: qr ? '' : item.mediaUrl, qr, block
      };
    }),
    reason: resultReasons[action] || events.findLast((event) => event.kind === 'sent' && event.action)?.action
      || events.findLast((event) => event.kind === 'excluded')?.reason || 'Respuesta del agente',
    stage: chat?.crm?.stage || 'new',
    contactDecision: { optedOut: Boolean(chat?.crm?.followUpOptOut), intent: chat?.crm?.intentStatus || '' },
    intendedAttachments: planApplies
      ? (plan?.steps || []).filter(({ asset }) => asset).map(({ asset, block, done }) => ({ asset, block, sent: Boolean(done) }))
      : [],
    canRetry: Boolean(plan?.nextAttemptAt),
    latencyMs: Date.now() - started,
    timing: timing.stages,
    payment: order && {
      status: order.paymentStatus, delivery: order.deliveryStatus,
      owner: order.paymentAlert?.closedAt ? '' : order.paymentAlert?.assignedTo || '',
      waitMinutes: getSalesDashboardMetrics('all').paymentAlerts.find(({ orderId }) => orderId === order.id)?.elapsedMinutes ?? null
    }
  };
}

parentPort.on('message', async (turn) => {
  try {
    parentPort.postMessage(await run(turn));
  } catch {
    parentPort.postMessage({ ok: false, error: 'El motor no pudo terminar este turno de prueba. Puedes reiniciar el chat.' });
  }
});
