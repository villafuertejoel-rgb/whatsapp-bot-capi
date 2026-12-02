import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aula-prime-two-modes-'));
process.env.AULA_PRIME_SIMULATION_DATA_DIR = runtimeRoot;
for (const key of ['DATABASE_URL', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY']) delete process.env[key];
process.env.AULA_PRIME_YAPE_QR_VERIFIED_NUMBER = '934468688';
process.env.ACCESO_LIBRO = 'https://entrega.aula-prime.test/libro-capi';
process.env.ACCESO_PACK_WEB = 'https://entrega.aula-prime.test/pack-web-4-pdf';

const { WhatsAppManager } = await import('../src/whatsapp.js');
const { SALES_COPY } = await import('../src/sales-turn.js');
const {
  DATA_DIR, flushChatsSync, getChatByJid, loadConfig, saveConfig, setChatAiPaused
} = await import('../src/storage.js');
const {
  findOpenOrdersByJid, getOrdersByJid, reconcileOrderByOperator, recordReceiptAndEvaluate
} = await import('../src/orders.js');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const managers = [];
let phoneSeq = 1;

function makeSimulation({
  botMode = 'direct_sales',
  reject = null,
  webOrderLookup = null,
  jid = ''
} = {}) {
  saveConfig({
    botEnabled: true,
    botMode,
    aiProvider: 'groq',
    groqApiKey: '',
    geminiApiKey: '',
    openaiApiKey: '',
    schedule: { mode: 'always', excludePersonalChats: false, excludedPhones: [] },
    salesPlaybook: {
      outreach: { followUpVideoEnabled: false, groupEnabled: false, prospectMapsEnabled: false }
    }
  });

  const wa = new WhatsAppManager();
  managers.push(wa);
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  wa.status = 'connected';
  wa.testTimingOverrides = { initialDelayMs: 10, mediaIntervalMs: 0, globalSendGapMs: 0, afterMediaPauseMs: 0, mediaRetryDelayMs: 0 };
  if (webOrderLookup) wa.webOrderLookup = webOrderLookup;

  const sent = [];
  const attempts = [];
  const phone = `5190009${String(phoneSeq++).padStart(4, '0')}`;
  const destination = jid || `${phone}@s.whatsapp.net`;

  wa.sock = {
    user: { id: '51922285588:1@s.whatsapp.net' },
    sendPresenceUpdate: async () => {},
    readMessages: async () => {},
    sendMessage: async (target, payload, options = {}) => {
      const id = options.messageId || `OUT_${attempts.length + 1}`;
      const type = payload.image ? 'image' : payload.video ? 'video' : 'text';
      const item = {
        id,
        target,
        type,
        text: payload.text || payload.caption || '',
        hasMedia: Boolean(payload.image || payload.video)
      };
      attempts.push(item);
      if (reject && reject(item)) throw new Error('fallo simulado de adjunto');
      sent.push(item);
      return { key: { id, remoteJid: target, fromMe: true } };
    }
  };

  let msgSeq = 1;
  const receive = (text, id = `IN_${phone}_${msgSeq++}`) => wa.handleIncomingUpsert({
    key: { id, remoteJid: destination, fromMe: false },
    pushName: 'Cliente Prueba',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: text }
  }, 'notify');

  const settle = async (timeoutMs = 3000) => {
    const until = Date.now() + timeoutMs;
    while (wa.incomingBuffers.has(destination)) {
      assert.ok(Date.now() < until, 'el turno debe salir del búfer');
      await wait(10);
    }
    await wa.chatLocks.get(destination);
  };

  const turn = async (text, id) => {
    const startIdx = sent.length;
    await receive(text, id);
    await settle();
    return sent.slice(startIdx);
  };

  return { wa, jid: destination, sent, attempts, turn, settle, chat: () => getChatByJid(destination) };
}

test('1. Venta directa · «Hola, info» y «Hola, quiero info» dan beneficio y pregunta sin precio ni QR en ninguna salida', async () => {
  for (const phrase of ['Hola, info', 'Hola, quiero info', 'info']) {
    const sim = makeSimulation({ botMode: 'direct_sales' });
    const outs = await sim.turn(phrase);
    assert.ok(outs.length >= 1, `debe responder a "${phrase}"`);
    assert.equal(outs[0].text, SALES_COPY.directGreeting);
    for (const out of outs) {
      assert.doesNotMatch(out.text, /S\/\s*(?:10|50|6)|10\s*soles|50\s*soles|\bQR\b|934\s*468\s*688/i);
    }
    const mediaIds = sim.chat().messages.filter((m) => m.fromMe && m.mediaId).map((m) => m.mediaId);
    for (const mid of mediaIds) {
      assert.notEqual(mid, 'libro_precio');
      assert.notEqual(mid, 'pago_qr_yape');
    }
    assert.equal(sim.chat().crm.effectiveMode, 'direct_sales');
    assert.equal(sim.chat().crm.salesQuestion?.kind, 'samples');
    assert.equal(findOpenOrdersByJid(sim.jid).length, 0);
  }
});

test('2. Venta directa · «Precio?» como primer mensaje responde S/10 sin obligar a ver muestras ni mandar QR', async () => {
  const sim = makeSimulation({ botMode: 'direct_sales' });
  const outs = await sim.turn('Precio?');
  assert.equal(outs.length, 1);
  assert.equal(outs[0].type, 'text');
  assert.match(outs[0].text, /^El libro digital del Profesor Capi y las 200 tarjetas cuestan S\/10 en total\./u);
  assert.doesNotMatch(outs[0].text, /\bQR\b|934\s*468\s*688/i);
  assert.equal(outs.filter((o) => o.type === 'image').length, 0);
});

test('3. Venta directa · «Sí» tras ofrecer muestras (y «Quiero ver») envía 5 páginas + 3 tarjetas en 2 bloques con explicación útil', async () => {
  const sim = makeSimulation({ botMode: 'direct_sales' });
  await sim.turn('Hola, quiero info');
  const sampleOuts = await sim.turn('Sí');
  assert.equal(sampleOuts.filter((o) => o.type === 'image').length, 8);
  assert.equal(sampleOuts[0].text, SALES_COPY.samples);
  assert.match(sampleOuts[6].text, /Primero intenta decir la frase en ingl[eé]s, luego mira la respuesta/u);
  assert.equal(sampleOuts[9].text, SALES_COPY.paymentQuestion);

  const sentFromSamples = sim.chat().messages.filter((m) => m.fromMe && m.salesBlockId && m.mediaId && m.mediaId !== 'libro_que_incluye');
  assert.deepEqual(sentFromSamples.map((m) => m.mediaId), [
    'libro_p024', 'libro_p048', 'libro_p059', 'libro_p122', 'libro_p296',
    'tarjetas_reacciones_p002', 'tarjetas_trabajo_p043', 'tarjetas_restaurante_p062'
  ]);
  assert.equal(new Set(sentFromSamples.map((m) => m.salesBlockId)).size, 2);

  // Also test "Quiero ver" directly
  const simDirect = makeSimulation({ botMode: 'direct_sales' });
  const verOuts = await simDirect.turn('Quiero ver');
  assert.equal(verOuts.filter((o) => o.type === 'image').length, 8);
});

test('4. Solicitud de llamada («¿Me puedes llamar?») genera alerta a asesor con autorización y solicita horario preferido', async () => {
  const sim = makeSimulation({ botMode: 'direct_sales' });
  const outs1 = await sim.turn('¿Me puedes llamar?');
  assert.equal(outs1.length, 1);
  assert.match(outs1[0].text, /asesor.*horario/iu);
  assert.match(outs1[0].text, /chat/iu);
  assert.equal(sim.chat().crm.needsHuman, true);
  assert.equal(sim.chat().crm.callbackRequest?.authorized, true);
  assert.ok(sim.chat().crm.tags.includes('Llamada solicitada'));

  const outs2 = await sim.turn('Hoy a las 6 pm');
  assert.equal(outs2.length, 1);
  assert.match(outs2[0].text, /6 pm/iu);
  assert.match(sim.chat().crm.callbackRequest?.preferredSchedule || '', /6 pm/i);
});

test('5. Web · «Tengo una duda» (sin editar y editado) entra en modo web incluso con predeterminado directo y conserva pack S/50 al pasar a pagar', async () => {
  const sim = makeSimulation({ botMode: 'direct_sales' });

  // Turno 1: mensaje prellenado exacto de "Tengo una duda"
  const t1 = await sim.turn('Hola, vengo de la web de Aula Prime. Tengo una duda sobre el pack de inglés. ¿Me pueden ayudar?');
  assert.equal(t1.length, 1);
  assert.equal(t1[0].text, SALES_COPY.webDoubtGreeting);
  assert.equal(sim.chat().crm.origin, 'web_duda');
  assert.equal(sim.chat().crm.effectiveMode, 'web_support');
  assert.equal(sim.chat().crm.conversationReason, 'web_duda');

  // Turno 2: cliente pregunta qué incluye el pack
  const t2 = await sim.turn('¿Qué archivos incluye exactamente el pack?');
  assert.equal(t2.length, 1);
  assert.match(t2[0].text, /S\/50/u);
  assert.match(t2[0].text, /460 p[aá]ginas/u);
  assert.match(t2[0].text, /301 p[aá]ginas/u);
  assert.match(t2[0].text, /12 p[aá]ginas/u);
  assert.match(t2[0].text, /No lo traduzcas, dilo · 200 tarjetas de frases/u);
  assert.doesNotMatch(t2[0].text, /\.pdf\(1\)\.pdf/i);
  assert.match(t2[0].text, /¿Quieres pagarlo con Yape o te ayudo con alguna otra duda\?/u);

  // Turno 3: cliente confirma pagar con Yape -> crea orden PACK_WEB de S/50 (NO S/10)
  const t3 = await sim.turn('Sí, quiero pagarlo con Yape');
  assert.equal(t3.length, 2);
  assert.match(t3[0].text, /S\/50/u);
  assert.match(t3[0].text, /934 468 688/u);
  assert.equal(t3[1].type, 'image');
  assert.match(t3[1].text, /934 468 688.*S\/50/u);

  const open = findOpenOrdersByJid(sim.jid);
  assert.equal(open.length, 1);
  assert.equal(open[0].sku, 'PACK_WEB');
  assert.equal(open[0].amountCents, 5000);

  // También verifica mensaje editado con duda concreta en el primer turno
  const simEdited = makeSimulation({ botMode: 'direct_sales' });
  const e1 = await simEdited.turn('Hola, vengo de la web de Aula Prime. Tengo una duda: ¿los 4 PDF se pueden imprimir?');
  assert.equal(e1.length, 1);
  assert.match(e1[0].text, /imprimir/iu);
  assert.match(e1[0].text, /¿Quieres pagarlo con Yape o te ayudo con alguna otra duda\?/u);
  assert.equal(simEdited.chat().crm.effectiveMode, 'web_support');
});

test('6. Web · «Pagar S/50 con Yape por WhatsApp» verifica referencia real, da S/50 + número + QR y sobrevive a fallo del QR', async () => {
  const fakeWebOrders = new Map([
    ['AP-WEB9911AA', { found: true, reference: 'AP-WEB9911AA', sku: 'PACK_WEB', amountCents: 5000, currency: 'PEN', status: 'pending' }]
  ]);

  const sim = makeSimulation({
    botMode: 'direct_sales',
    webOrderLookup: (ref) => fakeWebOrders.get(ref) || { found: false, reference: ref },
    reject: (item) => item.type === 'image' // Simula fallo del adjunto QR
  });

  const outs = await sim.turn('Hola, vengo del checkout de Aula Prime. Quiero pagar el pack con Yape. Mi pedido es AP-WEB9911AA.');
  // Aunque falle la imagen QR, el texto con el total S/50 y el número escrito 934 468 688 SIEMPRE se entrega
  assert.equal(outs.length, 1);
  assert.equal(outs[0].type, 'text');
  assert.match(outs[0].text, /Tu pack de Aula Prime est[aá] listo para pagar\. El total de tu pedido es S\/50\./u);
  assert.match(outs[0].text, /934 468 688/u);
  assert.equal(sim.chat().crm.origin, 'web_checkout');
  assert.equal(sim.chat().crm.effectiveMode, 'web_support');
  assert.equal(sim.chat().crm.webOrderRef, 'AP-WEB9911AA');

  const open = findOpenOrdersByJid(sim.jid);
  assert.equal(open.length, 1);
  assert.equal(open[0].sku, 'PACK_WEB');
  assert.equal(open[0].code, 'AP-WEB9911AA');
  assert.equal(open[0].amountCents, 5000);
});

test('7. Una línea atiende ambas rutas, persiste el selector al recargar y cambiarlo conserva pausa y pedidos previos', async () => {
  // 1) Modo predeterminado = direct_sales: cliente directo recibe oferta S/10 y pausa manual se conserva
  const directSim = makeSimulation({ botMode: 'direct_sales' });
  await directSim.turn('Quiero comprar');
  const directOrderBefore = findOpenOrdersByJid(directSim.jid)[0];
  assert.equal(directOrderBefore.sku, 'LIBRO_CAPI');
  assert.equal(directOrderBefore.amountCents, 1000);
  setChatAiPaused(directSim.jid, true, { actor: 'operador_panel', reason: 'Pausa manual de prueba', isManualOperator: true });

  // 2) Cambiar selector global a web_support y comprobar persistencia real en disco (como al recargar el servidor/panel)
  const configFile = path.join(DATA_DIR, 'config.json');
  saveConfig({ botMode: 'web_support' }, { actor: 'operador_panel', reason: 'Cambio a Atención desde la web' });
  assert.equal(loadConfig().botMode, 'web_support');
  assert.equal(JSON.parse(fs.readFileSync(configFile, 'utf8')).botMode, 'web_support');

  // Conserva la pausa del asesor y el pedido previo del cliente directo (S/10 intacto)
  assert.equal(getChatByJid(directSim.jid).aiPaused, true);
  assert.equal(findOpenOrdersByJid(directSim.jid)[0].amountCents, 1000);
  assert.equal(findOpenOrdersByJid(directSim.jid)[0].sku, 'LIBRO_CAPI');

  // 3) Consulta nueva sin señal ("Hola") con predeterminado web_support pregunta UNA vez
  const bareWebSim = makeSimulation({ botMode: 'web_support' });
  const w1 = await bareWebSim.turn('Hola');
  assert.equal(w1.length, 1);
  assert.equal(w1[0].text, SALES_COPY.webDisambiguate);
  assert.equal(bareWebSim.chat().crm.effectiveMode, 'web_support');
  assert.ok(bareWebSim.chat().crm.webDisambiguationAskedAt > 0);

  // 4) Cambiar de vuelta a direct_sales persiste en disco al recargar
  saveConfig({ botMode: 'direct_sales' });
  assert.equal(loadConfig().botMode, 'direct_sales');
  assert.equal(JSON.parse(fs.readFileSync(configFile, 'utf8')).botMode, 'direct_sales');
});

test('8. Comprobante en revisión, confirmación duplicada (entrega única de 4 PDF), «ya pagué» y referencia inválida', async () => {
  const fakeWebOrders = new Map([
    ['AP-WEB4455BB', { found: true, reference: 'AP-WEB4455BB', sku: 'PACK_WEB', amountCents: 5000, currency: 'PEN', status: 'pending' }],
    ['AP-PAID7788CC', { found: true, reference: 'AP-PAID7788CC', sku: 'PACK_WEB', amountCents: 5000, currency: 'PEN', status: 'approved' }]
  ]);

  // A) Referencia inválida -> pide aclaración sin inventar monto ni enviar QR
  const invalidSim = makeSimulation({
    botMode: 'direct_sales',
    webOrderLookup: (ref) => fakeWebOrders.get(ref) || { found: false, reference: ref }
  });
  const invOuts = await invalidSim.turn('Hola, vengo del checkout de Aula Prime. Quiero pagar el pack con Yape. Mi pedido es AP-NOEXISTE99.');
  assert.equal(invOuts.length, 1);
  assert.equal(invOuts[0].type, 'text');
  assert.match(invOuts[0].text, /No encontr[eé] el pedido \*AP-NOEXISTE99\*/u);
  assert.equal(findOpenOrdersByJid(invalidSim.jid).length, 0);

  // B) Pedido ya pagado -> pasa a soporte sin cobrar de nuevo ni duplicar entrega
  const paidSim = makeSimulation({
    botMode: 'direct_sales',
    webOrderLookup: (ref) => fakeWebOrders.get(ref) || { found: false, reference: ref }
  });
  const paidOuts = await paidSim.turn('Hola, vengo del checkout de Aula Prime. Quiero pagar el pack con Yape. Mi pedido es AP-PAID7788CC.');
  assert.equal(paidOuts.length, 1);
  assert.match(paidOuts[0].text, /ya figura con pago confirmado/iu);
  assert.doesNotMatch(paidOuts[0].text, /934 468 688/u);

  // C) Comprobante queda EN_REVISION y confirmación duplicada entrega los 4 archivos UNA SOLA VEZ
  const flowSim = makeSimulation({
    botMode: 'direct_sales',
    webOrderLookup: (ref) => fakeWebOrders.get(ref) || { found: false, reference: ref }
  });
  await flowSim.turn('Hola, vengo del checkout de Aula Prime. Quiero pagar el pack con Yape. Mi pedido es AP-WEB4455BB.');
  const order = findOpenOrdersByJid(flowSim.jid)[0];
  assert.equal(order.sku, 'PACK_WEB');
  assert.equal(order.amountCents, 5000);

  const rcptRes = recordReceiptAndEvaluate({
    jid: flowSim.jid,
    chatName: 'Cliente Prueba',
    phone: '51900090099',
    msgId: 'IMG_RCPT_WEB_1',
    imageBuffer: Buffer.from('fake-yape-receipt-50'),
    ocr: {
      tipo: 'yape',
      importe_visible: 'S/ 50.00',
      moneda_visible: 'PEN',
      fecha_hora_visible: '01/12/2026 19:20',
      referencia_visible: 'OP-YAPE-5099',
      destino_ultimos_digitos_visibles: '688',
      legibilidad: 'alta'
    },
    config: loadConfig(),
    allowDestinationSuffixes: ['934468688']
  });
  assert.equal(rcptRes.autoConfirmed, false);
  assert.equal(rcptRes.order.paymentStatus, 'EN_REVISION');

  // Primera confirmación del operador + entrega
  const c1 = reconcileOrderByOperator({ orderId: order.id, txRef: 'OP-YAPE-5099', operatorName: 'Asesor Prueba' });
  assert.equal(c1.ok, true);
  assert.equal(c1.order.paymentStatus, 'CONFIRMADO');
  const d1 = await flowSim.wa.deliverConfirmedOrder(c1.order);
  assert.equal(d1.ok, true);
  assert.ok(!d1.alreadyDelivered);

  // Segunda confirmación duplicada -> NO duplica entrega
  const c2 = reconcileOrderByOperator({ orderId: order.id, txRef: 'OP-YAPE-5099', operatorName: 'Asesor Prueba' });
  assert.equal(c2.ok, true);
  assert.equal(c2.alreadyConfirmed, true);
  const d2 = await flowSim.wa.deliverConfirmedOrder(c2.order);
  assert.equal(d2.ok, true);
  assert.equal(d2.alreadyDelivered, true);

  const deliveryMsgs = flowSim.sent.filter((m) => /Pack Completo de Ingl[eé]s de Aula Prime/u.test(m.text));
  assert.equal(deliveryMsgs.length, 1);
  assert.match(deliveryMsgs[0].text, /460 p[aá]ginas/u);
  assert.match(deliveryMsgs[0].text, /301 p[aá]ginas/u);
  assert.match(deliveryMsgs[0].text, /12 p[aá]ginas/u);
  assert.match(deliveryMsgs[0].text, /No lo traduzcas, dilo · 200 tarjetas de frases/u);
  assert.doesNotMatch(deliveryMsgs[0].text, /\.pdf\(1\)\.pdf/i);
  assert.equal(getOrdersByJid(flowSim.jid).filter((o) => o.paymentStatus === 'CONFIRMADO').length, 1);
});

test('9. Nuevos mensajes web: Yape checkout S/50, fallback estático sin ref y «Ya pagué con Mercado Pago» sin doble cobro', async () => {
  const fakeWebOrders = new Map([
    ['AP-MP5001AA', { found: true, reference: 'AP-MP5001AA', sku: 'PACK_WEB', amountCents: 5000, currency: 'PEN', status: 'pending' }],
    ['AP-MP5002BB', { found: true, reference: 'AP-MP5002BB', sku: 'PACK_WEB', amountCents: 5000, currency: 'PEN', status: 'pending' }]
  ]);

  // A) Nuevo mensaje checkout Yape con referencia real
  const yapeRefSim = makeSimulation({
    botMode: 'direct_sales',
    webOrderLookup: (ref) => fakeWebOrders.get(ref) || { found: false, reference: ref }
  });
  const yRefOuts = await yapeRefSim.turn('Hola, vengo del checkout de Aula Prime. Quiero pagar S/50 por el pack del Profesor Capi con Yape. Mi pedido es AP-MP5001AA.');
  assert.equal(yRefOuts.length, 2);
  assert.match(yRefOuts[0].text, /S\/50/u);
  assert.match(yRefOuts[0].text, /934 468 688/u);
  assert.equal(yapeRefSim.chat().crm.effectiveMode, 'web_support');
  assert.equal(yapeRefSim.chat().crm.webOrderRef, 'AP-MP5001AA');

  // B) Enlace fijo estático de Yape sin servidor -> entrega QR + número Yape en el mismo turno
  const staticYapeSim = makeSimulation({ botMode: 'direct_sales' });
  const stOuts = await staticYapeSim.turn('Hola, vengo de la web de Aula Prime. Quiero pagar S/50 por el pack del Profesor Capi con Yape.');
  assert.equal(stOuts.length, 2);
  assert.match(stOuts[0].text, /S\/50/u);
  assert.match(stOuts[0].text, /934 468 688/u);
  assert.equal(stOuts[1].type, 'image');
  assert.equal(findOpenOrdersByJid(staticYapeSim.jid)[0].sku, 'PACK_WEB');
  assert.equal(findOpenOrdersByJid(staticYapeSim.jid)[0].amountCents, 5000);

  // C) «Ya pagué con Mercado Pago» -> marca EN_REVISION, pide número de operación y NO manda QR ni cobra de nuevo
  const mpPaidSim = makeSimulation({
    botMode: 'direct_sales',
    webOrderLookup: (ref) => fakeWebOrders.get(ref) || { found: false, reference: ref }
  });
  const mpOuts = await mpPaidSim.turn('Hola, ya pagué el pack por Mercado Pago. Mi pedido es AP-MP5002BB. ¿Me ayudan a confirmar el acceso?');
  assert.equal(mpOuts.length, 1);
  assert.equal(mpOuts[0].type, 'text');
  assert.match(mpOuts[0].text, /AP-MP5002BB/u);
  assert.match(mpOuts[0].text, /n[uú]mero de operaci[oó]n/iu);
  assert.doesNotMatch(mpOuts[0].text, /934 468 688/u);
  assert.equal(mpPaidSim.chat().crm.needsHuman, true);
  assert.equal(mpPaidSim.chat().crm.conversationReason, 'web_mp_en_revision');
  assert.equal(getOrdersByJid(mpPaidSim.jid)[0].paymentStatus, 'EN_REVISION');
});

test.after(() => {
  for (const wa of managers) {
    clearInterval(wa.followUpTimer);
    clearInterval(wa.schedulerTimer);
    for (const entry of wa.incomingBuffers.values()) {
      clearTimeout(entry.timer);
      clearTimeout(entry.typingTimer);
    }
  }
  flushChatsSync();
  fs.rmSync(runtimeRoot, { recursive: true, force: true });
});
