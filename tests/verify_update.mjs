import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../src/env.js';
import {
  ROOT_DIR,
  DATA_DIR,
  loadConfig,
  resolveMediaByIdOrFile,
  resolvePrivateLinks,
  getOrCreateChat,
  flushChatsSync
} from '../src/storage.js';
import {
  ORDERS_PATH,
  MAPAS_PROMO_MEDIA_FILE,
  MAPAS_PROMO_MEDIA_ID,
  MAPAS_SAMPLE_MEDIA_FILE,
  MAPAS_PROMO_VALIDITY_MS,
  MAPAS_OFFER_DELAY_MIN_MS,
  MAPAS_OFFER_DELAY_MAX_MS,
  RECEIPT_FOLLOWUP_DELAY_MIN_MS,
  RECEIPT_FOLLOWUP_DELAY_MAX_MS,
  PRIVATE_MEDIA_IDS,
  FIXED_MAPAS_MESSAGES,
  FIXED_RECEIPT_MESSAGES,
  formatPeruDateTime,
  buildMapasOfferMessage,
  buildDeliveryMessage,
  canAccessMapasOffer,
  createOrReuseOpenOrder,
  registerOfficialMovement,
  recordReceiptAndEvaluate,
  reconcileOrderByOperator,
  markOrderDeliveredManually,
  markOrderAccessIssue,
  getOrderById
} from '../src/orders.js';
import { WhatsAppManager } from '../src/whatsapp.js';

const CHATS_PATH = path.join(DATA_DIR, 'chats.json');
const backupOrders = fs.existsSync(ORDERS_PATH) ? fs.readFileSync(ORDERS_PATH, 'utf8') : null;
const backupChats = fs.existsSync(CHATS_PATH) ? fs.readFileSync(CHATS_PATH, 'utf8') : null;

function createMockWhatsApp() {
  const wa = new WhatsAppManager();
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  const sent = [];
  wa.status = 'connected';
  wa.sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (jid, payload) => {
      const id = `mock_${Date.now()}_${sent.length + 1}`;
      sent.push({
        at: Date.now(),
        jid,
        hasImage: Boolean(payload?.image),
        imageBytes: payload?.image?.length || 0,
        caption: payload?.caption || '',
        text: payload?.text || ''
      });
      return { key: { id } };
    }
  };
  return { wa, sent };
}

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, detail });
  console.log(`✅ [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
};

try {
  const config = loadConfig();
  const { libroLink, mapasLink } = resolvePrivateLinks(config);

  // 0. Security & Private Env Verification (no real secrets or delivery links in tracked files)
  assert.ok(/^https:\/\//.test(mapasLink) && !mapasLink.includes('EJEMPLO_'), 'ACCESO_MAPAS debe cargarse desde entorno privado (.env)');
  assert.ok(/^https:\/\//.test(libroLink) && !libroLink.includes('EJEMPLO_'), 'ACCESO_LIBRO debe cargarse desde entorno privado (.env)');
  assert.notEqual(mapasLink, libroLink, 'ACCESO_MAPAS y ACCESO_LIBRO deben ser distintos');

  const trackedConfig = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config.json'), 'utf8'));
  assert.equal(trackedConfig.openaiApiKey, '', 'data/config.json NO debe guardar openaiApiKey real');
  assert.equal(trackedConfig.geminiApiKey, '', 'data/config.json NO debe guardar geminiApiKey real');
  assert.equal(trackedConfig.privateDelivery?.libroLink, '', 'data/config.json NO debe guardar libroLink real');
  assert.equal(trackedConfig.privateDelivery?.mapasLink, '', 'data/config.json NO debe guardar mapasLink real');
  assert.equal(trackedConfig.privateDelivery?.deliveryLink, '', 'data/config.json NO debe guardar deliveryLink real');

  const readmeRaw = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  const envExampleRaw = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const [label, content] of [
    ['README.md', readmeRaw],
    ['.env.example', envExampleRaw]
  ]) {
    assert.ok(!content.includes(mapasLink), `${label} NO debe incluir el enlace real de Mapas`);
    assert.ok(!content.includes(libroLink), `${label} NO debe incluir el enlace real del Libro`);
  }
  assert.ok(envExampleRaw.includes('ACCESO_MAPAS='), '.env.example debe documentar ACCESO_MAPAS con ejemplo');
  assert.ok(readmeRaw.includes('ACCESO_MAPAS'), 'README.md debe documentar ACCESO_MAPAS');

  // Verify all 5 sample images + mapas promo + mapas sample exist
  const expected5Samples = [
    'Muestra_Capi_p018_Conoce_al_Profesor_Capi.jpg',
    'Muestra_Capi_p028_Pronombres.jpg',
    'Muestra_Capi_p041_Sustantivos_Contables.jpg',
    'Muestra_Capi_p048_Articulos.jpg',
    'Muestra_Capi_p059_Adjetivos.jpg'
  ];
  for (const fname of expected5Samples) {
    assert.ok(resolveMediaByIdOrFile(fname)?.absPath, `Falta imagen de muestra ${fname}`);
  }
  assert.ok(resolveMediaByIdOrFile(MAPAS_PROMO_MEDIA_FILE)?.absPath, 'Falta Profesor_Capi_Mapas_Promo_Compradores.png');
  assert.equal(resolveMediaByIdOrFile('CAPI_MAPAS_OFERTA')?.file, MAPAS_PROMO_MEDIA_FILE, 'CAPI_MAPAS_OFERTA debe vincularse a Profesor_Capi_Mapas_Promo_Compradores.png');
  assert.ok(resolveMediaByIdOrFile(MAPAS_SAMPLE_MEDIA_FILE)?.absPath, 'Falta Muestra_Mapas_p110_Preposiciones.jpg');
  assert.ok(PRIVATE_MEDIA_IDS.has('CAPI_MAPAS_OFERTA') && PRIVATE_MEDIA_IDS.has('PROFESOR_CAPI_MAPAS_PROMO_COMPRADORES'));
  pass('0. Privacidad, variables de entorno y catálogo de medios', 'ACCESO_MAPAS/ACCESO_LIBRO en .env privado, 0 secretos en repo, 5 muestras + mapas verificados');

  // 1. Test "Hola" real variable delay between 5 and 10 seconds (non-blocking)
  {
    const { wa, sent } = createMockWhatsApp();
    const samples = Array.from({ length: 40 }, () => wa.computeInitialReplyDelayMs(config));
    assert.ok(samples.every((ms) => ms >= 5000 && ms <= 10000), 'Todas las pausas deben estar entre 5000 y 10000 ms');
    assert.ok(new Set(samples).size > 5, 'La pausa debe variar entre intervenciones');
    assert.equal(wa.computeMediaIntervalMs(config, 5000), 5000, 'La pausa entre imágenes debe ser de 5000 ms');

    const jidA = '51900000001@s.whatsapp.net';
    const jidB = '51900000002@s.whatsapp.net';
    getOrCreateChat(jidA, { name: 'Cliente Hola' });
    getOrCreateChat(jidB, { name: 'Cliente Paralelo' });

    const tStart = Date.now();
    const chosenDelay = wa.scheduleBufferedTurn(jidA, jidA, 'Hola', 'Cliente Hola', config);
    assert.ok(chosenDelay >= 5000 && chosenDelay <= 10000, `Delay elegido fuera de rango: ${chosenDelay}`);

    // Confirm non-blocking reception of another chat immediately while jidA is waiting
    const chosenDelayB = wa.scheduleBufferedTurn(jidB, jidB, 'Hola', 'Cliente Paralelo', config);
    assert.ok(Date.now() - tStart < 500, 'Programar otro chat NO debe bloquearse por la espera del primero');
    // Cancel jidB timer so only jidA waits real time
    const bufB = wa.incomingBuffers.get(jidB);
    if (bufB) {
      clearTimeout(bufB.timer);
      clearTimeout(bufB.typingTimer);
      wa.incomingBuffers.delete(jidB);
    }

    await new Promise((resolve, reject) => {
      const poll = setInterval(() => {
        if (sent.some((m) => m.jid === jidA)) {
          clearInterval(poll);
          resolve();
        } else if (Date.now() - tStart > 12000) {
          clearInterval(poll);
          reject(new Error('Timeout esperando respuesta a Hola'));
        }
      }, 100);
    });
    const elapsed = sent.find((m) => m.jid === jidA).at - tStart;
    assert.ok(elapsed >= 4900 && elapsed <= 11000, `Elapsed real fuera de 5-10s: ${elapsed}ms`);
    pass('1. Ritmo real en «Hola» (5–10s variables, no bloqueante)', `esperó ${(elapsed / 1000).toFixed(2)}s (programado ${chosenDelay}ms; paralelo ${chosenDelayB}ms sin bloqueo)`);
  }

  // 2. Test "MUESTRA" sends 5 images in exact order with pauses + intro + single closing question
  {
    const { wa, sent } = createMockWhatsApp();
    wa.testTimingOverrides = { initialDelayMs: 50, mediaIntervalMs: 180, afterMediaPauseMs: 80 };
    const jid = '51900000003@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Cliente Muestra' });

    wa.processBufferedCustomerTurn(jid, jid, 'MUESTRA', 'Cliente Muestra');
    await wa.chatLocks.get(jid);

    assert.equal(sent.length, 6, `Esperaba 5 imágenes + 1 pregunta final, llegaron ${sent.length}`);
    for (let i = 0; i < 5; i++) {
      assert.equal(sent[i].hasImage, true, `Elemento ${i + 1} debe ser imagen`);
      if (i > 0) {
        assert.ok(sent[i].at - sent[i - 1].at >= 140, `Debe haber pausa entre imagen ${i} y ${i + 1}`);
      }
    }
    assert.equal(
      sent[0].caption,
      '📘✨ ¡Mira cómo son por dentro los *Apuntes de Inglés del Profesor Capi*!\n\nTe comparto 5 páginas reales para que veas las ilustraciones y ejemplos del libro. 📖🇬🇧'
    );
    assert.equal(
      sent[5].text,
      '😊 ¿Qué tema te gustaría practicar primero? El libro y las *200 tarjetas de regalo* cuestan *S/10* en total. 📚'
    );

    const chat = getOrCreateChat(jid);
    const mediaIds = chat.messages.filter((m) => m.fromMe && m.mediaId).map((m) => m.mediaId);
    assert.deepEqual(mediaIds, [
      'Muestra_Capi_p018_Conoce_al_Profesor_Capi',
      'Muestra_Capi_p028_Pronombres',
      'Muestra_Capi_p041_Sustantivos_Contables',
      'Muestra_Capi_p048_Articulos',
      'Muestra_Capi_p059_Adjetivos'
    ]);

    // Specific topic request -> sends page 41 first!
    sent.length = 0;
    wa.processBufferedCustomerTurn(jid, jid, 'Quiero ver sustantivos contables', 'Cliente Muestra');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true);
    assert.ok(sent[0].caption.includes('pág. 41'));
    pass('2. Cinco muestras en orden (p18→p28→p41→p48→p59) + tema concreto', '5 imágenes con pausas + intro exacta + pregunta final única');
  }

  // 3. Topic change interrupts pending images and resumes cleanly if asked again
  {
    const { wa, sent } = createMockWhatsApp();
    wa.testTimingOverrides = { initialDelayMs: 40, mediaIntervalMs: 300, afterMediaPauseMs: 80 };
    const jid = '51900000004@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Cliente Interrumpe' });

    wa.processBufferedCustomerTurn(jid, jid, 'quiero ver por dentro', 'Cliente Interrumpe');
    // Wait until image #1 is sent, while sleeping before image #2
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(sent.length, 1, 'Debe haberse enviado solo la imagen 1 antes de interrumpir');

    // Customer changes topic!
    wa.abortActiveSequence(jid, 'cliente_cambio_tema');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1, 'Al cambiar de tema, NO deben enviarse imágenes 2..5 ni el cierre');

    // Now attend the new topic (Yape)
    wa.processBufferedCustomerTurn(jid, jid, '¿Cómo pago por Yape?', 'Cliente Interrumpe');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 2);
    assert.ok(sent[1].text.includes('934 468 688'));

    // Customer asks MUESTRA again -> resumes all 5 images cleanly
    sent.length = 0;
    wa.testTimingOverrides = { initialDelayMs: 40, mediaIntervalMs: 60, afterMediaPauseMs: 40 };
    wa.processBufferedCustomerTurn(jid, jid, 'MUESTRA', 'Cliente Interrumpe');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 6, 'Al volver a pedir MUESTRA debe enviar las 5 imágenes + pregunta final');
    pass('3. Interrupción por cambio de tema y reanudación', 'detuvo 4 imágenes pendientes al instante, atendió Yape y retomó MUESTRA al pedirla de nuevo');
  }

  // 4. Non-buyer prospect asking about Mapas
  {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51900000005@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Prospecto Nuevo' });

    wa.processBufferedCustomerTurn(jid, jid, '¿Cuánto cuestan los Mapas Mentales?', 'Prospecto Nuevo');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false);
    assert.equal(sent[0].text, FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE);
    assert.ok(!sent[0].text.includes('S/6') && !sent[0].text.includes('S/12') && !sent[0].text.includes('drive.google'));
    pass('4. Prospecto pregunta por Mapas', 'bloqueado con texto exacto, sin S/6, sin S/12 ni imagen privada');
  }

  // 5, 6, 7, 8, 9. Full Buyer Lifecycle:
  // Book paid & delivered -> auto Mapas offer scheduled 5-10 min -> access issue gate -> auto-send ->
  // retry preserves expiry -> receipt follow-up 5-10 min without duplicates -> expired promo + late vs on-time payment -> confirmed Mapas delivery
  {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51900000006@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Verificada' });

    // Create & pay Book S/10
    const bookRes = createOrReuseOpenOrder({ jid, chatName: 'Compradora Verificada', sku: 'LIBRO_CAPI', config });
    assert.equal(bookRes.ok, true);

    // Receipt #1 for book -> schedules 5-10 min follow-up
    const rBook1 = recordReceiptAndEvaluate({
      jid,
      chatName: 'Compradora Verificada',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 10.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: '25/11/2026 13:00',
        referencia_visible: 'BK-001',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(rBook1.autoConfirmed, false);
    const firstRcptAt = rBook1.order.firstReceiptAt;
    const firstFollowUpAt = rBook1.order.receiptFollowUpScheduledAt;
    assert.ok(
      firstFollowUpAt - firstRcptAt >= RECEIPT_FOLLOWUP_DELAY_MIN_MS &&
        firstFollowUpAt - firstRcptAt <= RECEIPT_FOLLOWUP_DELAY_MAX_MS,
      'Seguimiento de captura debe programarse entre 5 y 10 min'
    );

    // Repeated receipt #2 -> MUST NOT reset receiptFollowUpScheduledAt!
    const rBook2 = recordReceiptAndEvaluate({
      jid,
      chatName: 'Compradora Verificada',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 10.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: '25/11/2026 13:02',
        referencia_visible: 'BK-001',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(rBook2.order.firstReceiptAt, firstRcptAt, 'Capturas repetidas NO deben reiniciar firstReceiptAt');
    assert.equal(rBook2.order.receiptFollowUpScheduledAt, firstFollowUpAt, 'Capturas repetidas NO deben reiniciar el plazo de 5-10 min');

    // Run scheduler at follow-up time while STILL EN_REVISION -> calm status, no delivery time promised, no duplicates
    sent.length = 0;
    const job1 = await wa.runScheduledJobs(firstFollowUpAt + 1000);
    assert.equal(job1.receiptFollowUps, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW);
    assert.ok(!/\d+\s*(min|hora)/i.test(sent[0].text), 'No debe prometer hora de entrega mientras siga en revisión');
    const job1Dup = await wa.runScheduledJobs(firstFollowUpAt + 5000);
    assert.equal(job1Dup.receiptFollowUps, 0, 'Seguimiento NO debe duplicarse');
    pass('6A. Seguimiento de captura del libro (5–10 min, sin reinicio ni duplicados)', 'comunicó estado en revisión sin prometer hora y evitó duplicados');

    // Now operator confirms Book S/10 and delivers
    reconcileOrderByOperator({ orderId: bookRes.order.id, txRef: 'BK-001' });
    sent.length = 0;
    await wa.deliverConfirmedOrder(getOrderById(bookRes.order.id));
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.includes(libroLink), 'Entrega del libro debe sustituir ACCESO_LIBRO');
    assert.ok(!sent[0].text.includes(mapasLink), 'Entrega del libro NO debe incluir enlace de mapas');

    // Mark book delivered -> automatically schedules Mapas offer 5-10 min later!
    const deliveredBook = markOrderDeliveredManually(bookRes.order.id, 'ACK entrega');
    const offerDelay = deliveredBook.mapsOfferScheduledAt - deliveredBook.deliveredAt;
    assert.ok(
      offerDelay >= MAPAS_OFFER_DELAY_MIN_MS && offerDelay <= MAPAS_OFFER_DELAY_MAX_MS,
      `Oferta de mapas debe programarse entre 5 y 10 min tras entrega (fue ${offerDelay}ms)`
    );

    // If access issue is open, scheduler MUST NOT send Mapas offer yet!
    markOrderAccessIssue(jid, true, 'No puedo abrir el archivo');
    sent.length = 0;
    const blockedJob = await wa.runScheduledJobs(deliveredBook.mapsOfferScheduledAt + 1000);
    assert.equal(blockedJob.mapasSent, 0, 'NO debe enviar oferta de mapas mientras haya problema de acceso');
    assert.equal(sent.length, 0);

    // Resolve access issue -> scheduler sends offer automatically WITHOUT waiting for customer message!
    markOrderAccessIssue(jid, false, 'Acceso resuelto');
    const offerSendTime = deliveredBook.mapsOfferScheduledAt + 2000;
    const offerJob = await wa.runScheduledJobs(offerSendTime);
    assert.equal(offerJob.mapasSent, 1, 'Debe enviar oferta automáticamente entre 5-10 min tras entrega');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true);
    assert.ok(sent[0].caption.includes('🎉 *¡Tienes una promoción exclusiva por tu compra del Profesor Capi!*'));
    assert.ok(sent[0].caption.includes('⏳ *Tu promoción dura 5 horas desde este mensaje.*'));
    assert.ok(sent[0].caption.includes('MUESTRA DE MAPAS'));

    const updatedBook = getOrderById(bookRes.order.id);
    const originalExpiresAt = updatedBook.mapsOfferExpiresAt;
    const originalExpiresLabel = updatedBook.mapsOfferExpiresLabel;
    assert.equal(originalExpiresAt, offerSendTime + MAPAS_PROMO_VALIDITY_MS, 'Vigencia debe ser exactamente 5 horas desde primer envío');
    assert.ok(sent[0].caption.includes(originalExpiresLabel), 'Mensaje debe incluir fecha y hora Perú exacta');

    // Duplicate scheduler tick -> ZERO duplicate sends
    const offerJobDup = await wa.runScheduledJobs(offerSendTime + 60000);
    assert.equal(offerJobDup.mapasSent, 0, 'Oferta automática NO debe duplicarse');
    pass('5. Oferta automática Mapas (5–10 min post-entrega, 5h Perú, bloqueo por acceso)', `programada a +${(offerDelay / 60000).toFixed(1)} min, vence el ${originalExpiresLabel}`);

    // 7. Retry / resend 45 minutes later MUST preserve exact original expiry!
    sent.length = 0;
    await wa.sendPrivateMapasOffer(jid, bookRes.order.id, { force: true, now: offerSendTime + 45 * 60 * 1000 });
    const afterRetryBook = getOrderById(bookRes.order.id);
    assert.equal(afterRetryBook.mapsOfferExpiresAt, originalExpiresAt, 'Reintento/reenvío DEBE conservar el vencimiento original');
    assert.ok(sent[0].caption.includes(originalExpiresLabel), 'Reenvío debe mostrar exactamente la misma fecha y hora original');
    pass('7. Reintento / reenvío conserva vencimiento original', `se mantuvo intacto: ${originalExpiresLabel}`);

    // Mapas sample ("MUESTRA DE MAPAS") while active
    sent.length = 0;
    wa.processBufferedCustomerTurn(jid, jid, 'MUESTRA DE MAPAS', 'Compradora Verificada');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true);
    assert.equal(sent[0].caption, FIXED_MAPAS_MESSAGES.SAMPLE_CAPTION);

    // Confirm Mapas purchase while active -> opens separate MAPAS_CAPI order S/6
    sent.length = 0;
    wa.processBufferedCustomerTurn(jid, jid, 'Sí, los quiero comprar', 'Compradora Verificada');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, FIXED_MAPAS_MESSAGES.PAYMENT_YAPE);

    // 6B. Mapas receipt uploaded -> payment validated before follow-up -> follow-up delivers Mapas automatically with {{ACCESO_MAPAS}}!
    const mapasOrdBefore = canAccessMapasOffer(jid, config, offerSendTime + 10 * 60 * 1000).mapasOrder;
    assert.ok(mapasOrdBefore && mapasOrdBefore.sku === 'MAPAS_CAPI' && mapasOrdBefore.amountCents === 600);
    const rMapas = recordReceiptAndEvaluate({
      jid,
      chatName: 'Compradora Verificada',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 6.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: '25/11/2026 13:30',
        referencia_visible: 'MP-006',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(rMapas.replyText, FIXED_RECEIPT_MESSAGES.LEGIBLE_MAPAS);
    assert.ok(rMapas.order.receiptFollowUpScheduledAt >= rMapas.order.firstReceiptAt + RECEIPT_FOLLOWUP_DELAY_MIN_MS);

    // Validate payment BEFORE follow-up fires, then run scheduler at follow-up time -> delivers Mapas!
    reconcileOrderByOperator({ orderId: mapasOrdBefore.id, txRef: 'MP-006' });
    sent.length = 0;
    const mapasFollowJob = await wa.runScheduledJobs(rMapas.order.receiptFollowUpScheduledAt + 1000);
    assert.equal(mapasFollowJob.receiptFollowUps, 1);
    assert.equal(sent.length, 1);
    const expectedMapasDelivery = [
      '✅ *¡Pago confirmado! Gracias por tu compra.* 🎉',
      '',
      '🧠 Aquí tienes tus *Mapas Mentales de Inglés Visual*.',
      '',
      '📥 *Abre o descarga tu PDF aquí:*',
      mapasLink,
      '',
      'Si tienes problemas para abrirlo, escríbeme *ACCESO*. 😊'
    ].join('\n');
    assert.equal(sent[0].text, expectedMapasDelivery, 'Entrega de mapas debe coincidir 100% y sustituir {{ACCESO_MAPAS}}');
    // Re-running scheduler MUST NOT duplicate delivery!
    const mapasFollowJob2 = await wa.runScheduledJobs(rMapas.order.receiptFollowUpScheduledAt + 5000);
    assert.equal(mapasFollowJob2.receiptFollowUps, 0);
    pass('6B & 9. Seguimiento validado + Entrega de Mapas con {{ACCESO_MAPAS}}', 'entregado con enlace oficial y sin duplicados');
  }

  // 8. Expired promotion (after 5h): blocks new S/6 quote, preserves S/6 if paid BEFORE expiry, sends late payment to human review
  {
    const { wa, sent } = createMockWhatsApp();
    const jidExpired = '51900000007@s.whatsapp.net';
    const jidOnTime = '51900000008@s.whatsapp.net';
    getOrCreateChat(jidExpired, { name: 'Comprador Vencido' });
    getOrCreateChat(jidOnTime, { name: 'Comprador A Tiempo' });

    // Buyer 1: promo expired 10 minutes ago
    const b1 = createOrReuseOpenOrder({ jid: jidExpired, chatName: 'Comprador Vencido', sku: 'LIBRO_CAPI', config });
    reconcileOrderByOperator({ orderId: b1.order.id, txRef: 'EXP-BK-1' });
    markOrderDeliveredManually(b1.order.id, 'ACK');
    const pastOfferSentAt = Date.now() - MAPAS_PROMO_VALIDITY_MS - 10 * 60 * 1000;
    await wa.sendPrivateMapasOffer(jidExpired, b1.order.id, { now: pastOfferSentAt });

    // Now at Date.now() (10 min AFTER expiry): asking about mapas returns exact EXPIRED message, NO S/6!
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidExpired, jidExpired, 'Quiero comprar los mapas mentales', 'Comprador Vencido');
    await wa.chatLocks.get(jidExpired);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, FIXED_MAPAS_MESSAGES.EXPIRED);
    assert.ok(!sent[0].text.includes('S/6') && !sent[0].text.includes('S/12'), 'Promoción vencida NO debe ofrecer S/6 ni cotizar otro precio');

    // Late payment (movement timestamp AFTER expiry) -> PAGO_TARDIO_MAPAS, derived to review, NOT auto-confirmed!
    const lateMovAt = Date.now() - 2 * 60 * 1000;
    registerOfficialMovement({ source: 'yape', txRef: 'LATE-001', amountCents: 600, receivedAt: lateMovAt });
    const lateRcpt = recordReceiptAndEvaluate({
      jid: jidExpired,
      chatName: 'Comprador Vencido',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 6.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: new Date(lateMovAt - 5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '),
        referencia_visible: 'LATE-001',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(lateRcpt.autoConfirmed, false, 'Pago tardío tras vencimiento NO debe autoconfirmarse');
    assert.equal(lateRcpt.classification, 'PAGO_TARDIO_MAPAS');

    // Buyer 2: promo expired 10 min ago, BUT payment movement happened 20 min BEFORE expiry -> CONSERVES S/6!
    const b2 = createOrReuseOpenOrder({ jid: jidOnTime, chatName: 'Comprador A Tiempo', sku: 'LIBRO_CAPI', config });
    reconcileOrderByOperator({ orderId: b2.order.id, txRef: 'ONTIME-BK-2' });
    markOrderDeliveredManually(b2.order.id, 'ACK');
    await wa.sendPrivateMapasOffer(jidOnTime, b2.order.id, { now: pastOfferSentAt });
    const b2ExpiresAt = getOrderById(b2.order.id).mapsOfferExpiresAt;
    const onTimeMovAt = b2ExpiresAt - 20 * 60 * 1000;
    registerOfficialMovement({ source: 'yape', txRef: 'ONTIME-002', amountCents: 600, receivedAt: onTimeMovAt });
    const onTimeRcpt = recordReceiptAndEvaluate({
      jid: jidOnTime,
      chatName: 'Comprador A Tiempo',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 6.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: new Date(onTimeMovAt - 5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '),
        referencia_visible: 'ONTIME-002',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(onTimeRcpt.autoConfirmed, true, 'Abono realizado ANTES del vencimiento debe conservar S/6 aunque se confirme después');
    assert.equal(onTimeRcpt.classification, 'CONCILIADO_AUTO');
    pass('8. Promoción vencida (5h) + pago a tiempo vs pago tardío', 'dejó de ofrecer S/6 tras vencer, conservó S/6 si el abono fue previo y derivó pago tardío a revisión');
  }

  console.log(`\n🎉 TODAS LAS PRUEBAS PASARON (${results.length}/${results.length})`);
} finally {
  flushChatsSync();
  if (backupOrders !== null) fs.writeFileSync(ORDERS_PATH, backupOrders, 'utf8');
  if (backupChats !== null) fs.writeFileSync(CHATS_PATH, backupChats, 'utf8');
}
