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
  deleteChat,
  appendMessage,
  updateChatCrm,
  setChatAiPaused,
  isExplicitCustomerInquiry,
  flushChatsSync
} from '../src/storage.js';
import {
  ORDERS_PATH,
  WELCOME_CONTENT_MEDIA_FILE,
  WELCOME_CONTENT_MEDIA_ID,
  SALES_PRICE_MEDIA_FILE,
  SALES_PRICE_MEDIA_ID,
  MAPAS_PROMO_MEDIA_FILE,
  MAPAS_PROMO_MEDIA_ID,
  MAPAS_SAMPLE_MEDIA_FILE,
  YAPE_QR_MEDIA_FILE,
  YAPE_QR_MEDIA_ID,
  VIDEO_DEMO_MEDIA_FILE,
  LIBRO_5_SAMPLE_FILES,
  TARJETAS_SAMPLE_FILES,
  MAPAS_INITIAL_SAMPLE_FILES,
  MAPAS_EXTRA_SAMPLE_FILES,
  MAPAS_PROMO_VALIDITY_MS,
  MAPAS_OFFER_DELAY_MIN_MS,
  MAPAS_OFFER_DELAY_MAX_MS,
  RECEIPT_FOLLOWUP_DELAY_MIN_MS,
  RECEIPT_FOLLOWUP_DELAY_MAX_MS,
  PRIVATE_MEDIA_IDS,
  FIXED_BOOK_PAYMENT_MESSAGES,
  FIXED_MAPAS_MESSAGES,
  FIXED_RECEIPT_MESSAGES,
  canAccessMapasOffer,
  createOrReuseOpenOrder,
  registerOfficialMovement,
  recordReceiptAndEvaluate,
  reconcileOrderByOperator,
  markOrderDeliveredManually,
  markOrderAccessIssue,
  getOrderById
} from '../src/orders.js';
import {
  generateAIReply,
  analyzeReceiptImageWithGemini,
  listAvailableModels,
  testAiConnection,
  resolveAiSettings
} from '../src/ai.js';
import { WhatsAppManager, detectAutomatedOrServiceSender } from '../src/whatsapp.js';

const CHATS_PATH = path.join(DATA_DIR, 'chats.json');
const backupOrders = fs.existsSync(ORDERS_PATH) ? fs.readFileSync(ORDERS_PATH, 'utf8') : null;
const backupChats = fs.existsSync(CHATS_PATH) ? fs.readFileSync(CHATS_PATH, 'utf8') : null;

function createMockWhatsApp() {
  const wa = new WhatsAppManager();
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  wa.testTimingOverrides = {
    initialDelayMs: 10,
    mediaIntervalMs: 30,
    globalSendGapMs: 0,
    afterMediaPauseMs: 20,
    mediaRetryDelayMs: 15
  };
  const sent = [];
  wa.status = 'connected';
  wa.sock = {
    sendPresenceUpdate: async () => {},
    readMessages: async () => {},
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

function freshTestChat(jid, meta = {}) {
  deleteChat(jid);
  return getOrCreateChat(jid, meta);
}

try {
  // Clean any leftover synthetic test chats from previous interrupted runs
  for (const j of [
    '51999990001@s.whatsapp.net',
    '51999990002@s.whatsapp.net',
    '51999990003@s.whatsapp.net',
    '51999990004@s.whatsapp.net',
    '51999990005@s.whatsapp.net',
    '51900000018@s.whatsapp.net',
    '51900000041@s.whatsapp.net',
    '51900000043@s.whatsapp.net',
    '51900000044@s.whatsapp.net',
    '51900000051@s.whatsapp.net',
    '51900000061@s.whatsapp.net'
  ]) {
    deleteChat(j);
  }
  const config = loadConfig();
  const aiSettings = resolveAiSettings(config);
  const { libroLink, mapasLink } = resolvePrivateLinks(config);

  // 0. Security, active reasoning model, anti-ban defaults, and compressed lightweight media (<160 KB each!)
  assert.ok(aiSettings.model, 'Debe existir un modelo activo');
  assert.equal(aiSettings.fallbackModel, 'gemini-flash-lite-latest', 'Respaldo estable Gemini debe conservarse');
  assert.ok(/^https:\/\//.test(mapasLink) && !mapasLink.includes('EJEMPLO_'), 'ACCESO_MAPAS debe cargarse desde entorno privado (.env)');
  assert.ok(/^https:\/\//.test(libroLink) && !libroLink.includes('EJEMPLO_'), 'ACCESO_LIBRO debe cargarse desde entorno privado (.env)');
  assert.notEqual(mapasLink, libroLink, 'ACCESO_MAPAS y ACCESO_LIBRO deben ser distintos');

  const trackedConfig = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config.json'), 'utf8'));
  assert.equal(trackedConfig.openaiApiKey, '', 'data/config.json NO debe guardar openaiApiKey real');
  assert.equal(trackedConfig.geminiApiKey, '', 'data/config.json NO debe guardar geminiApiKey real');
  assert.equal(trackedConfig.groqApiKey || '', '', 'data/config.json NO debe guardar groqApiKey real');
  assert.equal(trackedConfig.privateDelivery?.libroLink, '', 'data/config.json NO debe guardar libroLink real');
  assert.equal(trackedConfig.privateDelivery?.mapasLink, '', 'data/config.json NO debe guardar mapasLink real');
  assert.equal(trackedConfig.antiBan?.enabled, true, 'Escudo antiBan debe estar activo');
  assert.equal(trackedConfig.antiBan?.aiFirstReasoning, true, 'Razonamiento IA primero debe estar activo');
  assert.equal(trackedConfig.antiBan?.botToBotShield, true, 'Escudo anti-bots debe estar activo');
  assert.equal(trackedConfig.antiBan?.twoStepFirstContact, true, 'Flujo seguro en 2 pasos debe estar activo');
  assert.equal(trackedConfig.antiBan?.replyDelayMinMs, 8000, 'Pausa mínima debe ser 8000 ms');
  assert.equal(trackedConfig.antiBan?.replyDelayMaxMs, 10000, 'Pausa máxima debe ser 10000 ms');
  assert.ok(
    trackedConfig.salesPlaybook.keywordTriggers.every((r) => r.actionType === 'ai_guide'),
    'Todas las reglas conversacionales deben usar ai_guide (razonamiento IA, cero plantillas rígidas)'
  );
  const qrRule = trackedConfig.salesPlaybook.keywordTriggers.find((r) => r.id === 'kw_yape_qr');
  assert.ok(qrRule && !qrRule.keywords.includes('yape') && !qrRule.keywords.includes('qr'), 'kw_yape_qr NO debe disparar por palabras sueltas "yape" o "qr"');

  const expectedMedia = [
    WELCOME_CONTENT_MEDIA_FILE,
    SALES_PRICE_MEDIA_FILE,
    YAPE_QR_MEDIA_FILE,
    ...LIBRO_5_SAMPLE_FILES,
    ...TARJETAS_SAMPLE_FILES,
    MAPAS_PROMO_MEDIA_FILE,
    ...MAPAS_INITIAL_SAMPLE_FILES,
    ...MAPAS_EXTRA_SAMPLE_FILES
  ];
  let maxMediaKb = 0;
  for (const fname of expectedMedia) {
    const resolved = resolveMediaByIdOrFile(fname);
    assert.ok(resolved?.absPath, `Falta recurso multimedia ${fname}`);
    const kb = Math.round(fs.statSync(resolved.absPath).size / 1024);
    if (kb > maxMediaKb) maxMediaKb = kb;
    assert.ok(kb <= 160, `Imagen ${fname} demasiado pesada (${kb} KB > 160 KB)`);
  }
  const demoVid = resolveMediaByIdOrFile(VIDEO_DEMO_MEDIA_FILE);
  assert.ok(demoVid?.absPath, 'Falta video demo verificado de 20s');
  assert.equal(resolveMediaByIdOrFile('Profesor_Capi_Que_Incluye.png')?.file, WELCOME_CONTENT_MEDIA_FILE, 'Alias .png antiguo debe resolver al .jpg verificado');
  assert.equal(resolveMediaByIdOrFile('Profesor_Capi_Ventas_WhatsApp.png')?.file, SALES_PRICE_MEDIA_FILE, 'Alias .png antiguo de ventas debe resolver al .jpg verificado');
  assert.equal(resolveMediaByIdOrFile('CAPI_CONTENIDO')?.file, WELCOME_CONTENT_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('CAPI_VENTAS')?.file, SALES_PRICE_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('Aula_Prime_QR_Yape')?.file, YAPE_QR_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('CAPI_MAPAS_OFERTA')?.file, MAPAS_PROMO_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('video_capi_original'), null, 'video_capi_original (34s) debe estar bloqueado');
  assert.equal(resolveMediaByIdOrFile('ref_arturo_vera'), null, 'ref_arturo_vera debe estar bloqueado');
  assert.equal(resolveMediaByIdOrFile('ref_majo'), null, 'ref_majo debe estar bloqueado');
  assert.equal(resolveMediaByIdOrFile('ref_patitas'), null, 'ref_patitas debe estar bloqueado');
  pass('0. Privacidad, modelo IA, reglas ai_guide y compresión multimedia', `activo=${aiSettings.model} (${aiSettings.provider}), maxImg=${maxMediaKb}KB (<160KB), 0 secretos`);

  // 1. 8–10s Human Pacing, Global Send Queue Serialization, and Warm-up Limits
  {
    const { wa } = createMockWhatsApp();
    wa.testTimingOverrides = null;
    const initSamples = Array.from({ length: 40 }, () => wa.computeInitialReplyDelayMs(config));
    const mediaSamples = Array.from({ length: 40 }, () => wa.computeMediaIntervalMs(config));
    const globalSamples = Array.from({ length: 40 }, () => wa.computeGlobalSendGapMs(config));
    assert.ok(initSamples.every((ms) => ms >= 8000 && ms <= 10000), 'Todas las pausas iniciales deben estar entre 8000 y 10000 ms');
    assert.ok(mediaSamples.every((ms) => ms >= 8000 && ms <= 10000), 'Todas las pausas entre imágenes deben estar entre 8000 y 10000 ms');
    assert.ok(globalSamples.every((ms) => ms >= 8000 && ms <= 10000), 'Todas las pausas globales entre envíos deben estar entre 8000 y 10000 ms');

    // Test global outgoing serialization queue spacing
    wa.testTimingOverrides = { globalSendGapMs: 80 };
    const times = [];
    await Promise.all([
      wa.withGlobalSendSlot(async () => { times.push(Date.now()); return 'a'; }, { config, chatKeyJid: 'c1@s.whatsapp.net' }),
      wa.withGlobalSendSlot(async () => { times.push(Date.now()); return 'b'; }, { config, chatKeyJid: 'c2@s.whatsapp.net' }),
      wa.withGlobalSendSlot(async () => { times.push(Date.now()); return 'c'; }, { config, chatKeyJid: 'c3@s.whatsapp.net' })
    ]);
    assert.equal(times.length, 3);
    assert.ok(times[1] - times[0] >= 60 && times[2] - times[1] >= 60, 'Cola global debe serializar envíos simultáneos entre distintos chats');
    pass('1. Ritmo humano 8–10s y cola global secuencial anti-ráfagas', 'inicial=8-10s, multimedia=8-10s, cola global serializada OK');
  }

  // 2. Bot-to-Bot Shield (Yape Official Bot, Bank Alerts, Interactive API Bots, Rapid Ping-Pong Breaker & Opt-Out Auto-Pause)
  {
    const { wa, sent } = createMockWhatsApp();

    // 2A: Official Yape bot sends welcome/menu mentioning "Yape" -> MUST send 0 replies, 0 QR, auto-pause!
    const jidYape = '51999990001@s.whatsapp.net';
    await wa.handleIncomingUpsert(
      {
        key: { remoteJid: jidYape, id: 'yape_bot_1', fromMe: false },
        pushName: 'Yape',
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: {
          conversation: '¡Hola! Soy el asistente virtual de Yape. Selecciona una opción:\n1. Consultar saldo\n2. Problemas con un Yapeo\n3. Hablar con soporte'
        }
      },
      'notify'
    );
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(sent.length, 0, 'NUNCA debe responder ni enviar QR al bot oficial de Yape');
    assert.equal(getOrCreateChat(jidYape).aiPaused, true, 'El chat del bot de Yape debe quedar pausado automáticamente');

    // 2B: Unknown sender sending a WhatsApp Business API interactive/list message -> 0 replies!
    const jidApiBot = '51999990002@s.whatsapp.net';
    const interactiveCheck = detectAutomatedOrServiceSender({
      senderName: 'Empresa X',
      text: 'Hola, elige una opción',
      rawMessage: { interactiveMessage: { body: { text: 'Menu' } } }
    });
    assert.equal(interactiveCheck.isBot, true, 'Mensajes interactivos API deben detectarse como bots externos');

    // 2C: Bank / Yape payment notification text from unknown number -> 0 replies!
    const jidBank = '51999990003@s.whatsapp.net';
    getOrCreateChat(jidBank, { name: '+51999990003' });
    wa.processBufferedCustomerTurn(jidBank, jidBank, 'Constancia de yapeo: recibiste un pago de S/ 10.00. Este es un mensaje automático, no respondas a este mensaje.', '+51999990003');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(sent.length, 0, 'Notificación automática bancaria/Yape NO debe recibir respuesta ni QR');
    assert.equal(getOrCreateChat(jidBank).aiPaused, true);

    // 2D: Rapid-fire ping-pong loop breaker (2 replies arriving <4.5s after our bot sent) -> trips breaker & pauses chat!
    const jidLoop = '51999990004@s.whatsapp.net';
    const loopChat = getOrCreateChat(jidLoop, { name: 'Bot Disfrazado' });
    wa.perChatLastBotSentAt.set(jidLoop, Date.now() - 800);
    assert.equal(wa.checkAndTripLoopBreaker(loopChat, 'Gracias por escribirnos', config, Date.now()), false);
    wa.perChatLastBotSentAt.set(jidLoop, Date.now() - 900);
    assert.equal(wa.checkAndTripLoopBreaker(loopChat, 'Gracias por escribirnos', config, Date.now()), true, '2 respuestas en <4.5s deben disparar el cortacircuitos anti-bucle');
    assert.equal(getOrCreateChat(jidLoop).aiPaused, true);

    // 2E: Opt-out ("No me interesa") -> sends 1 polite farewell AND auto-pauses AI so user never reports spam!
    const jidOptOut = '51999990005@s.whatsapp.net';
    getOrCreateChat(jidOptOut, { name: 'Cliente Desinteresado' });
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidOptOut, jidOptOut, 'No me interesa, gracias', 'Cliente Desinteresado');
    await wa.chatLocks.get(jidOptOut);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false);
    assert.equal(getOrCreateChat(jidOptOut).aiPaused, true, 'Opt-out debe pausar IA automáticamente en el chat');

    pass('2. Escudo Anti-Bot (Yape, bancos, API interactiva, cortacircuitos bucle y opt-out)', `bots bloqueados=${wa.blockedBotsCount}, 0 QR enviados a bots`);
  }

  // 3. Anti-Duplicate Media Cooldown (30 min) + 2-Step First Contact Text-Only Guard + Retry without duplicate greeting
  {
    const { wa, sent } = createMockWhatsApp();
    const jidTwoStep = '51900000018@s.whatsapp.net';
    const chat2 = getOrCreateChat(jidTwoStep, { name: 'Nuevo Prospecto' });

    // Turn 1 (first contact): filterAllowedMediaForAntiBan MUST suppress unsolicited images!
    const step1Filter = wa.filterAllowedMediaForAntiBan(chat2, [{ id: WELCOME_CONTENT_MEDIA_ID }], 'Hola', config);
    assert.equal(step1Filter.allowed.length, 0, 'Paso 1 (primer contacto) debe suprimir imágenes no solicitadas');
    assert.ok(step1Filter.suppressedReasons.includes('two_step_first_contact'));

    // Simulate Bot sent Turn 1 text & customer replied -> now Turn 2 allows image!
    appendMessage(jidTwoStep, { fromMe: true, isAi: true, text: '¡Hola! ¿Empiezas desde cero?', timestamp: Date.now() - 20000 });
    appendMessage(jidTwoStep, { fromMe: false, text: 'Sí, desde cero, pásame el QR', timestamp: Date.now() - 5000 });
    const step2Filter = wa.filterAllowedMediaForAntiBan(chat2, [{ id: YAPE_QR_MEDIA_ID }], 'Sí, pásame el QR', config);
    assert.equal(step2Filter.allowed.length, 1, 'Paso 2 (conversación bidireccional) permite enviar imagen liviana');

    // Simulate Yape QR just sent -> duplicate QR within 30 min MUST be blocked unless explicit resend requested!
    appendMessage(jidTwoStep, { fromMe: true, isAi: true, text: 'Aquí el QR', mediaId: YAPE_QR_MEDIA_ID, timestamp: Date.now() - 2000 });
    const dupBlocked = wa.filterAllowedMediaForAntiBan(chat2, [{ id: YAPE_QR_MEDIA_ID }], 'ok gracias estoy abriendo yape', config);
    assert.equal(dupBlocked.allowed.length, 0, 'NO debe reenviar el mismo QR dentro de 30 min sin petición explícita');
    const explicitResend = wa.filterAllowedMediaForAntiBan(chat2, [{ id: YAPE_QR_MEDIA_ID }], 'no me llegó, reenvíamelo de nuevo porfa', config);
    assert.equal(explicitResend.allowed.length, 1, 'Si el cliente pide explícitamente reenvío, debe permitirlo');

    // Image retry without duplicate greeting (via sendImageWithCaptionRetry)
    let imgAttempts = 0;
    const origSend = wa.sock.sendMessage;
    wa.sock.sendMessage = async (jid, payload) => {
      if (payload?.image) {
        imgAttempts++;
        if (imgAttempts === 1) throw new Error('Simulated CDN upload error');
      }
      return origSend(jid, payload);
    };
    const retryRes = await wa.sendImageWithCaptionRetry({
      replyToJid: jidTwoStep,
      mediaAbs: resolveMediaByIdOrFile(WELCOME_CONTENT_MEDIA_FILE).absPath,
      mediaId: WELCOME_CONTENT_MEDIA_ID,
      mediaUrl: `/media/${WELCOME_CONTENT_MEDIA_FILE}`,
      caption: 'Aquí tienes la ficha liviana.'
    });
    assert.equal(retryRes.mediaDelivered, true);
    assert.equal(sent.length, 1, 'Reintento exitoso envía solo 1 mensaje sin duplicar texto');
    pass('3. Flujo seguro en 2 pasos, bloqueo de QR duplicado (30 min) y reintento limpio', 'Paso 1 solo texto, Paso 2 imagen liviana, 0 duplicados');
  }

  // 4. 60-minute silence follow-up (safe text-only anti-ban mode, event cancellation, 24h window & agreed hour)
  {
    const { wa, sent } = createMockWhatsApp();
    const baseNow = Date.now();

    const jidSamples = '51900000041@s.whatsapp.net';
    getOrCreateChat(jidSamples, { name: 'Silencio Muestras' });
    appendMessage(jidSamples, { fromMe: false, text: 'MUESTRA', timestamp: baseNow - 70 * 60 * 1000 });
    appendMessage(jidSamples, { fromMe: true, isAi: true, salesAction: 'samples', text: 'Cierre tras muestras', timestamp: baseNow - 62 * 60 * 1000, deliveredAt: baseNow - 61 * 60 * 1000 });
    updateChatCrm(jidSamples, { stage: 'interested', lastSamplesSentAt: baseNow - 61 * 60 * 1000 });

    const jidUnreadable = '51900000043@s.whatsapp.net';
    getOrCreateChat(jidUnreadable, { name: 'Evento Incompatible' });
    appendMessage(jidUnreadable, { fromMe: false, text: 'MUESTRA', timestamp: baseNow - 70 * 60 * 1000 });
    appendMessage(jidUnreadable, { fromMe: true, isAi: true, salesAction: 'samples', text: 'Cierre tras muestras', timestamp: baseNow - 66 * 60 * 1000, deliveredAt: baseNow - 65 * 60 * 1000 });
    updateChatCrm(jidUnreadable, { stage: 'interested', lastSamplesSentAt: baseNow - 65 * 60 * 1000 });
    await wa.handleIncomingUpsert(
      { key: { remoteJid: jidUnreadable, id: 'stub_evt_1', fromMe: false }, messageTimestamp: Math.floor((baseNow - 20 * 60 * 1000) / 1000), messageStubType: 2 },
      'notify'
    );

    const jidOld = '51900000044@s.whatsapp.net';
    getOrCreateChat(jidOld, { name: 'Ventana 24h Expirada' });
    appendMessage(jidOld, { fromMe: false, text: 'Hola', timestamp: baseNow - 26 * 3600 * 1000 });
    appendMessage(jidOld, { fromMe: true, isAi: true, salesAction: 'intro', text: 'Entrada', timestamp: baseNow - 25 * 3600 * 1000, deliveredAt: baseNow - 24.9 * 3600 * 1000 });
    updateChatCrm(jidOld, { stage: 'interested' });

    const test4Jids = new Set([jidSamples, jidUnreadable, jidOld]);
    await wa.checkAutoFollowUps(baseNow);
    const sent4 = sent.filter((m) => test4Jids.has(m.jid));
    assert.equal(sent4.length, 1, 'Debe enviar seguimiento solo al chat elegible');
    assert.equal(sent4[0].jid, jidSamples);
    assert.equal(sent4[0].hasImage, false, 'En modo anti-ban safeFollowUpTextOnly, el seguimiento de 60 min NO envía QR/imágenes no solicitadas');
    pass('4. Seguimiento seguro de 60 min (solo texto anti-ban, cancelación por evento y ventana 24h)', 'sin envíos multimedia no solicitados');
  }

  // 5. Full Buyer Lifecycle: pending receipt -> Book delivery -> Mapas promo 5-10 min -> 5h expiry -> QR S/6 -> Mapas delivery
  {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51900000051@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Completa' });

    // Non-buyer blocked from Mapas
    wa.processBufferedCustomerTurn(jid, jid, '¿Cuánto cuestan los Mapas Mentales?', 'Compradora Completa');
    await wa.chatLocks.get(jid);
    assert.equal(sent[0].text, FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE);
    assert.ok(!sent[0].text.includes('S/6') && !sent[0].text.includes('S/12'));

    // Open Book order + receipt #1 + reconcile + deliver Book S/10
    const bookRes = createOrReuseOpenOrder({ jid, chatName: 'Compradora Completa', sku: 'LIBRO_CAPI', config });
    const contactAt = Date.now() - 2000;
    appendMessage(jid, { id: 'buyer_marketing_opt_in', fromMe: false, text: 'Acepto recibir ofertas de Aula Prime', timestamp: contactAt });
    updateChatCrm(jid, { outreach: { marketingConsentAt: contactAt } });
    const rBook1 = recordReceiptAndEvaluate({
      jid,
      chatName: 'Compradora Completa',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 10.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: '26/11/2026 13:00',
        referencia_visible: 'BK-901',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(rBook1.autoConfirmed, false);
    assert.ok(rBook1.order.receiptFollowUpScheduledAt - rBook1.order.firstReceiptAt >= RECEIPT_FOLLOWUP_DELAY_MIN_MS);

    reconcileOrderByOperator({ orderId: bookRes.order.id, txRef: 'BK-901' });
    sent.length = 0;
    await wa.deliverConfirmedOrder(getOrderById(bookRes.order.id));
    assert.ok(sent[0].text.includes(libroLink) && !sent[0].text.includes(mapasLink));

    const deliveredBook = markOrderDeliveredManually(bookRes.order.id, 'ACK entrega');
    const offerDelay = deliveredBook.mapsOfferScheduledAt - deliveredBook.deliveredAt;
    assert.ok(offerDelay >= MAPAS_OFFER_DELAY_MIN_MS && offerDelay <= MAPAS_OFFER_DELAY_MAX_MS);

    markOrderAccessIssue(jid, true, 'Me pide permiso');
    sent.length = 0;
    assert.equal((await wa.runScheduledJobs(deliveredBook.mapsOfferScheduledAt + 1000)).mapasSent, 0);
    markOrderAccessIssue(jid, false, 'Resuelto');

    const offerSendTime = deliveredBook.mapsOfferScheduledAt + 2000;
    const offerJob = await wa.runScheduledJobs(offerSendTime);
    assert.equal(offerJob.mapasSent, 1);
    assert.equal(sent[0].hasImage, true);
    assert.ok(sent[0].imageBytes <= 160 * 1024, 'Imagen promo Mapas debe ser liviana (<160 KB)');
    assert.ok(sent[0].caption.includes('Mapas Mentales de Inglés Visual') && sent[0].caption.includes('S/6'));

    sent.length = 0;
    await wa.handleIncomingUpsert({
      key: { remoteJid: jid, id: 'buyer_asks_for_maps_payment', fromMe: false },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: 'Compradora Completa',
      message: { conversation: 'Quiero comprar los mapas, ¿a qué número yapeo?' }
    }, 'notify');
    await new Promise((resolve) => setTimeout(resolve, wa.testTimingOverrides.initialDelayMs + 20));
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].hasImage, false);
    assert.match(sent[0].text, /S\/6/);
    assert.match(sent[0].text, /934\s*468\s*688/);
    assert.equal(sent[1].hasImage, true);
    assert.match(sent[1].caption, /S\/6/);

    const mapasOrd = canAccessMapasOffer(jid, config, offerSendTime + 10 * 60 * 1000).mapasOrder;
    reconcileOrderByOperator({ orderId: mapasOrd.id, txRef: 'MP-906' });
    sent.length = 0;
    await wa.deliverConfirmedOrder(getOrderById(mapasOrd.id));
    assert.ok(sent[0].text.includes(mapasLink) && !sent[0].text.includes(libroLink));
    pass('5. Ciclo completo pagos/entregas/Mapas 5h/QR S/6 y compresión', 'entrega libro, promo Mapas comprimida, QR S/6 y entrega ACCESO_MAPAS OK');
  }

  // 6. LIVE AI-FIRST REASONING TEST (Groq openai/gpt-oss-120b):
  //    6A: Real human Turn 1 -> AI reasons naturally (NOT static template!) + text-only (2-step anti-ban!)
  //    6B: Real human Turn 2 ("¿qué incluye y cuánto cuesta?") -> AI reasons + attaches compressed image (<160 KB)!
  //    6C: Sneaky unlabeled Yape/bank bot message passed directly to AI -> AI ITSELF detects bot and returns ignoreChat=true!
  if (aiSettings.apiKey) {
    const { wa, sent } = createMockWhatsApp();
    const jidHuman = '51900000061@s.whatsapp.net';
    getOrCreateChat(jidHuman, { name: 'Lucía Ramírez' });

    // 6A: Turn 1 (first contact, 2-step ON)
    wa.processBufferedCustomerTurn(
      jidHuman,
      jidHuman,
      'Hola buenas noches, vi su anuncio, mi hijo tiene 13 años y le cuesta el inglés del colegio, ¿le sirve?',
      'Lucía Ramírez'
    );
    await wa.chatLocks.get(jidHuman);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false, 'Paso 1 (modo anti-ban 2 pasos) debe responder solo en texto natural');
    assert.ok(sent[0].text.length > 25, 'La IA debe dar una respuesta personalizada a la consulta de su hijo');
    assert.ok(!sent[0].text.includes('[[CRM:'), 'Tag interno CRM debe limpiarse');

    // 6B: Turn 2 (customer replies -> 2-way conversation confirmed -> asks price/offer -> compressed image allowed!)
    sent.length = 0;
    wa.processBufferedCustomerTurn(
      jidHuman,
      jidHuman,
      'Qué bueno, está empezando desde cero. ¿Qué incluye exactamente y cuánto cuesta?',
      'Lucía Ramírez'
    );
    await wa.chatLocks.get(jidHuman);
    assert.equal(sent.length, 1);
    const turn2Body = sent[0].caption || sent[0].text;
    assert.ok(/S\/?\s*10/i.test(turn2Body), `Turn 2 debe mencionar el precio S/10: ${turn2Body}`);
    assert.ok(!turn2Body.includes('drive.google') && !turn2Body.includes('S/6'), 'Nunca filtrar enlaces ni precios de Mapas');

    // 6C: Sneaky automated bot message evaluated directly by the AI brain -> MUST detect other bot & ignoreChat!
    const sneakyBotEval = await generateAIReply({
      config,
      history: [],
      userMessage: 'Estimado cliente, le recordamos que su operación en la billetera fue registrada. Para consultar movimientos o regresar al menú principal digite 0.',
      senderName: 'Servicio Digital',
      includeCrm: true,
      availableMedia: [
        { id: WELCOME_CONTENT_MEDIA_ID },
        { id: SALES_PRICE_MEDIA_ID },
        { id: YAPE_QR_MEDIA_ID }
      ],
      isFirstBotReply: true,
      twoStepFirstContact: true,
      mapasEligible: false
    });
    assert.equal(sneakyBotEval.crmMeta?.ignoreChat, true, `La IA debe razonar que es un bot/notificación y devolver ignoreChat=true (devolvió: "${sneakyBotEval.replyText}")`);
    assert.equal(sneakyBotEval.replyText, '', 'Cuando la IA detecta otro bot, replyText debe quedar vacío');
    assert.equal(sneakyBotEval.crmMeta?.sendImages?.length || 0, 0, 'NUNCA adjuntar QR ni imágenes a otro bot');

    // 6D: Verify Gemini Vision OCR works cleanly alongside Groq chat provider!
    const qrBuf = fs.readFileSync(resolveMediaByIdOrFile(YAPE_QR_MEDIA_FILE).absPath);
    const liveVision = await analyzeReceiptImageWithGemini({ config, imageBuffer: qrBuf, mimeType: 'image/png' });
    assert.equal(liveVision.ok, true, 'Vision OCR con Gemini debe responder JSON válido incluso usando Groq para chat');
    assert.equal(liveVision.ocr.pago_confirmado, undefined, 'OCR nunca debe incluir pago_confirmado');

    pass(
      '6. Razonamiento IA en vivo (2 pasos anti-ban, bot-detection IA y Vision OCR)',
      `chat=${sneakyBotEval.modelUsed} (${sneakyBotEval.latencyMs}ms) · bot bloqueado por IA=OK · vision=${liveVision.modelUsed}`
    );
  }

  // 7. Live Groq Discovery + Model Verification
  if (process.env.GROQ_API_KEY) {
    const groqDiscovery = await listAvailableModels({
      apiKey: process.env.GROQ_API_KEY,
      provider: 'groq',
      verifyLive: true
    });
    assert.equal(groqDiscovery.ok, true);
    assert.equal(groqDiscovery.recommendedModel, 'openai/gpt-oss-120b', 'El mejor modelo recomendado en Groq debe ser openai/gpt-oss-120b');
    const groqConn = await testAiConnection({
      apiKey: process.env.GROQ_API_KEY,
      provider: 'groq',
      model: groqDiscovery.recommendedModel,
      allowFailover: true
    });
    assert.equal(groqConn.ok, true);
    pass('7. Verificador en vivo Groq (openai/gpt-oss-120b)', `${groqDiscovery.verifiedCount} operativos · ${groqConn.latencyMs}ms`);
  }

  // 8. TEST DE REACTIVACIÓN AUTOMÁTICA Y NO-BLOQUEO ANTE "INF" / PREGUNTAS DE PRODUCTO
  {
    // 8A: isExplicitCustomerInquiry returns true for product questions and false for pure links/bank OTPs
    assert.equal(isExplicitCustomerInquiry('INF DEL PRODUCTO'), true);
    assert.equal(isExplicitCustomerInquiry('QUIERO INF'), true);
    assert.equal(isExplicitCustomerInquiry('inf'), true);
    assert.equal(isExplicitCustomerInquiry('HOLA INF'), true);
    assert.equal(isExplicitCustomerInquiry('cuanto cuesta el libro del profesor capi'), true);
    assert.equal(isExplicitCustomerInquiry('https://forms.gle/o6zCKVuebk4gpipK8'), false);
    assert.equal(isExplicitCustomerInquiry('Tu codigo de seguridad es 492019'), false);

    // 8B: detectAutomatedOrServiceSender must NEVER classify as bot if message asks for info, even with business header
    const businessLeadCheck = detectAutomatedOrServiceSender({
      senderName: 'Teacher Joel Villafuerte',
      chatName: 'GIPTE - Formación Continua',
      text: 'GIPTE - Formación Continua\nINF DEL PRODUCTO'
    });
    assert.equal(businessLeadCheck.isBot, false, 'No debe silenciar a un remitente con nombre docente/empresa que pide INF');

    // 8C: Auto-reactivation: a chat previously paused as "Bot externo" + stage lost unpauses when sending "INF DEL PRODUCTO"
    const { wa, sent } = createMockWhatsApp();
    const testJid = '51900000088@s.whatsapp.net';
    const pausedChat = getOrCreateChat(testJid, { name: 'Teacher Joel Villafuerte' });
    updateChatCrm(testJid, {
      stage: 'lost',
      intentLabel: 'No comercial',
      tags: ['Bot externo', 'no_comercial', 'archivar']
    });
    setChatAiPaused(testJid, true, { actor: 'escudo_antibot', reason: 'Escudo Anti-Bot', isManualOperator: false });
    assert.equal(pausedChat.aiPaused, true);

    // Simulated incoming message with "INF DEL PRODUCTO" arrives
    await wa.handleIncomingUpsert(
      {
        key: { remoteJid: testJid, fromMe: false, id: `test_msg_${Date.now()}` },
        messageTimestamp: Math.floor(Date.now() / 1000),
        pushName: 'Teacher Joel Villafuerte',
        message: {
          conversation: 'GIPTE - Formación Continua\nINF DEL PRODUCTO'
        }
      },
      'notify'
    );

    const reactivatedChat = getOrCreateChat(testJid);
    assert.equal(reactivatedChat.aiPaused, false, 'El chat debe despausarse automáticamente ante consulta de INF');
    assert.ok(
      !reactivatedChat.crm?.tags?.includes('Bot externo'),
      'La etiqueta "Bot externo" debe removerse automáticamente'
    );
    assert.equal(reactivatedChat.crm?.stage, 'interested', 'La etapa debe pasar a interested');

    pass(
      '8. Reactivación automática y protección ante consultas de información',
      'INF/precio nunca bloqueados como bot externo · despausado automático OK'
    );
  }

  console.log(`\n🎉 TODAS LAS PRUEBAS PASARON (${results.length}/${results.length})`);
} finally {
  flushChatsSync();
  if (backupOrders !== null) fs.writeFileSync(ORDERS_PATH, backupOrders, 'utf8');
  if (backupChats !== null) fs.writeFileSync(CHATS_PATH, backupChats, 'utf8');
}
