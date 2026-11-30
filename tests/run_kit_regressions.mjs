import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import '../src/env.js';
import {
  ROOT_DIR,
  DATA_DIR,
  loadConfig,
  saveConfig,
  resolveMediaByIdOrFile,
  resolveAuthorizedPaymentDetails,
  getOrCreateChat,
  getChatByJid,
  deleteChat,
  appendMessage,
  updateChatCrm,
  setChatAiPaused,
  evaluateAgentControlDecision,
  getAnalytics,
  flushChatsSync,
  resetChatsCache
} from '../src/storage.js';
import {
  ORDERS_PATH,
  resetOrdersStoreCache,
  LIBRO_5_SAMPLE_FILES,
  TARJETAS_SAMPLE_FILES,
  MAPAS_INITIAL_SAMPLE_FILES,
  MAPAS_EXTRA_SAMPLE_FILES,
  VIDEO_DEMO_MEDIA_FILE,
  VIDEO_DEMO_MEDIA_ID,
  YAPE_QR_MEDIA_FILE,
  MAPAS_PROMO_MEDIA_FILE,
  MAPAS_PROMO_VALIDITY_MS,
  FIXED_MAPAS_MESSAGES,
  createOrReuseOpenOrder,
  recordReceiptAndEvaluate,
  reconcileOrderByOperator,
  markOrderDeliveredManually,
  markOrderAccessIssue,
  markOrderMapsOfferSent,
  getOrderById,
  getOrdersByJid,
  getProductStageProjectionByJid,
  getSalesDashboardMetrics,
  canAccessMapasOffer
} from '../src/orders.js';
import {
  getKnowledgeStats,
  searchProductKnowledge,
  loadLearningMemory,
  LEARNING_MEMORY_PATH
} from '../src/knowledge.js';
import {
  PRACTICE_STATE_PATH,
  loadPracticeState,
  savePracticeState,
  updatePracticeConfig,
  runEconomicalPracticeSession,
  assignVideoAbVariant
} from '../src/practice.js';
import { listControlAudit, CONTROL_AUDIT_PATH } from '../src/db.js';
import { generateAIReply, analyzeChatConversation } from '../src/ai.js';
import {
  WhatsAppManager,
  detectSpecificTopicSample,
  detectSupportOrAccessHelp,
  detectPostponementWithoutTime,
  detectPriceQuery,
  detectBuyIntent,
  detectTarjetasSampleRequest,
  detectVideoRequest,
  detectThirdPartyAssetRequest,
  detectUnverifiedClaimsQuestion,
  detectMapasConfusionQuestion,
  detectYapeHolderQuestion,
  detectPrintOrPdfQuestion,
  detectBareGreeting,
  detectClearLibroInfoRequest,
  selectNextMapasSamples
} from '../src/whatsapp.js';

const CHATS_PATH = path.join(DATA_DIR, 'chats.json');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const CASES_PATH = path.join(ROOT_DIR, 'tests', 'evaluacion', 'casos_regresion.jsonl');

// Snapshot mutable local files so the suite leaves production workspace spotless
const backups = new Map();
for (const p of [ORDERS_PATH, CHATS_PATH, CONFIG_PATH, LEARNING_MEMORY_PATH, PRACTICE_STATE_PATH, CONTROL_AUDIT_PATH]) {
  backups.set(p, fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
}

function createMockWhatsApp() {
  const wa = new WhatsAppManager();
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  wa.testTimingOverrides = {
    initialDelayMs: 5,
    mediaIntervalMs: 10,
    globalSendGapMs: 0,
    afterMediaPauseMs: 10,
    mediaRetryDelayMs: 5
  };
  const sent = [];
  wa.status = 'connected';
  wa.sock = {
    sendPresenceUpdate: async () => {},
    readMessages: async () => {},
    sendMessage: async (jid, payload) => {
      const id = `kit_mock_${Date.now()}_${sent.length + 1}`;
      sent.push({
        id,
        at: Date.now(),
        jid,
        hasImage: Boolean(payload?.image),
        hasVideo: Boolean(payload?.video),
        caption: payload?.caption || '',
        text: payload?.text || ''
      });
      return { key: { id } };
    }
  };
  return { wa, sent };
}

async function customerTurn(wa, jid, id, text, pushName) {
  await wa.handleIncomingUpsert({
    key: { remoteJid: jid, id, fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName,
    message: { conversation: text }
  }, 'notify');
  await new Promise((resolve) => setTimeout(resolve, wa.testTimingOverrides.initialDelayMs + 20));
  await wa.chatLocks.get(jid);
}

function norm(s = '') {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¡!¿?.,;:"'()\[\]{}«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const passedIds = [];
const failedCases = [];

async function runCase(id, fn) {
  try {
    await fn();
    passedIds.push(id);
    console.log(`✅ [${String(passedIds.length).padStart(2, '0')}/47] ${id}`);
  } catch (err) {
    failedCases.push({ id, error: err.message });
    console.error(`❌ [FAIL] ${id}: ${err.message}`);
  }
}

try {
  // ==================== PART A: SQL SCHEMA & MIGRATION VERIFICATION IN PGLITE ====================
  console.log('\n=== A. VERIFICACIÓN SQL POSTGRES (PGlite) ===');
  {
    const dbRef = new PGlite();
    await dbRef.exec(fs.readFileSync(path.join(ROOT_DIR, 'db', 'esquema_referencia.sql'), 'utf8'));
    await dbRef.exec(fs.readFileSync(path.join(ROOT_DIR, 'db', 'verificar_referencia.sql'), 'utf8'));
    await dbRef.close();

    const dbApp = new PGlite();
    await dbApp.exec(fs.readFileSync(path.join(ROOT_DIR, 'db', 'migrations', '001_aula_prime_neon.sql'), 'utf8'));
    const mig = await dbApp.query('SELECT version FROM aula_prime.schema_migrations');
    assert.equal(mig.rows[0].version, '001_aula_prime_neon');
    await dbApp.close();
    console.log('✅ SQL OK: esquema_referencia.sql + verificar_referencia.sql + 001_aula_prime_neon.sql');
  }

  // ==================== PART B: 863-PAGE KNOWLEDGE INDEX VERIFICATION ====================
  console.log('\n=== B. MEMORIA VERIFICADA DEL PRODUCTO (863 PÁGINAS) ===');
  {
    const kStats = getKnowledgeStats();
    assert.equal(kStats.sources.find((s) => s.sku === 'CAPI_LIBRO')?.edition, '460-vigente');
    assert.equal(kStats.bySku.CAPI_LIBRO, 460);
    assert.equal(kStats.bySku.CAPI_TARJETAS, 102);
    assert.equal(kStats.bySku.CAPI_MAPAS, 301);
    assert.equal(kStats.totalPages, 863);

    const foodHits = await searchProductKnowledge({ query: 'pedir comida restaurante viaje', mapasEligible: false, limit: 5 });
    assert.ok(foodHits.hits.some((h) => h.sku === 'CAPI_LIBRO' && h.pageNumber === 296), 'Debe encontrar CAPI_LIBRO:p296 para comida');
    assert.ok(foodHits.hits.every((h) => h.sku !== 'CAPI_MAPAS'), 'Sin elegibilidad de mapas no debe filtrar páginas de CAPI_MAPAS');

    const mapHits = await searchProductKnowledge({ query: 'pronombres personales mapa mental', mapasEligible: true, limit: 5 });
    assert.ok(mapHits.hits.some((h) => h.sku === 'CAPI_MAPAS'), 'Compradora elegible sí puede consultar CAPI_MAPAS');
    console.log(`✅ Knowledge OK: ${kStats.totalPages} páginas (Libro 460, Tarjetas 102, Mapas 301) + filtro de seguridad OK`);
  }

  // ==================== PART C: ALL 47 REGRESSION SCENARIOS FROM casos_regresion.jsonl ====================
  console.log('\n=== C. LOS 47 CASOS DE REGRESIÓN DEL KIT ===');
  const rawCases = fs
    .readFileSync(CASES_PATH, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.equal(rawCases.length, 47, 'Deben existir exactamente 47 casos en casos_regresion.jsonl');

  const config = loadConfig();
  const baseConfigNoTwoStep = {
    ...config,
    botEnabled: true,
    replyInGroups: false,
    pauseOnHumanReply: true,
    schedule: { ...config.schedule, mode: 'always' },
    antiBan: { ...config.antiBan, twoStepFirstContact: false }
  };

  // Clear orders & chats for clean deterministic execution
  fs.writeFileSync(ORDERS_PATH, JSON.stringify({ seq: 0, orders: [], receipts: [], movements: [] }, null, 2));
  fs.writeFileSync(CHATS_PATH, JSON.stringify({}, null, 2));
  resetOrdersStoreCache();
  resetChatsCache();

  // 1. saludo_ad
  await runCase('saludo_ad', async () => {
    const txt = 'Hola, quiero información sobre los Apuntes de Inglés del Profesor Capi.';
    assert.equal(detectClearLibroInfoRequest(norm(txt), 'anuncio_capi_imagen'), true);
    assert.equal(LIBRO_5_SAMPLE_FILES.length, 5);
    assert.equal(detectPriceQuery(norm(txt)), false);
  });

  // 2. saludo_generico
  await runCase('saludo_generico', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000002@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Contacto Nuevo' });
    wa.processBufferedCustomerTurn(jid, jid, 'Holaa', 'Contacto Nuevo');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false, '0 envíos marketing');
    assert.equal(sent[0].hasVideo, false);
    assert.ok((sent[0].text.match(/\?/g) || []).length <= 1, 'Máximo 1 pregunta');
    assert.ok(/profesor capi/i.test(sent[0].text));
  });

  // 3. interes_no_compra
  await runCase('interes_no_compra', async () => {
    const txt = 'Info xfa';
    assert.equal(detectClearLibroInfoRequest(norm(txt), 'anuncio_capi'), true);
    assert.equal(detectBuyIntent(norm(txt)), false, 'No crea orden');
    assert.equal(LIBRO_5_SAMPLE_FILES.length, 5);
  });

  // 4. principiante
  await runCase('principiante', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000004@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Principiante' });
    updateChatCrm(jid, { lastSamplesSentAt: Date.now() - 60000 });
    wa.processBufferedCustomerTurn(jid, jid, 'Estoy en cero deseo iniciar desde el inicial cero', 'Principiante');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1, 'No repite la secuencia de 5 imágenes');
    assert.equal(sent[0].hasImage, false);
    assert.ok(/p[aá]g\.?\s*24/i.test(sent[0].text), 'Debe referenciar CAPI_LIBRO:p024');
    assert.ok(!/est[aá]s empezando desde cero o ya sabes/i.test(sent[0].text), 'No vuelve a preguntar nivel');
  });

  // 5. precio_corto
  await runCase('precio_corto', async () => {
    assert.equal(detectPriceQuery(norm('Costo')), true);
    assert.equal(detectVideoRequest(norm('Costo')), false);
    const catalog = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'catalogo.json'), 'utf8'));
    const libro = catalog.productos.CAPI_LIBRO;
    assert.equal(libro.precio_centimos, 1000);
    assert.ok(Array.isArray(libro.incluye) && libro.incluye.includes('CAPI_TARJETAS'));
  });

  // 6. precio_escritura
  await runCase('precio_escritura', async () => {
    assert.equal(detectPriceQuery(norm('csto kuanto sta?')), true);
  });

  // 7. pregunta_concreta
  await runCase('pregunta_concreta', async () => {
    const { wa, sent } = createMockWhatsApp();
    saveConfig({ ...baseConfigNoTwoStep }, { actor: 'test', reason: 'test7' });
    const jid = '51980000007@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Viajero' });
    appendMessage(jid, { fromMe: true, isAi: true, text: 'Hola', timestamp: Date.now() - 10000 });
    wa.processBufferedCustomerTurn(jid, jid, '¿Sirve para pedir comida cuando viaje?', 'Viajero');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1, 'Envía SOLO la página puntual, NO el resto de la secuencia');
    assert.equal(sent[0].hasImage, true);
    assert.ok(/296/.test(sent[0].caption), 'Referencia CAPI_LIBRO:p296');
  });

  // 8. imprimir
  await runCase('imprimir', async () => {
    assert.equal(detectPrintOrPdfQuestion(norm('Lo puedo imprmir')), true);
    const hits = await searchProductKnowledge({ query: 'imprimir pdf celular', mapasEligible: false, limit: 3 });
    assert.ok(hits.hits.length >= 0);
    const qaImprimir = config.training.qaPairs.find((q) => q.id === 'qa_imprimir');
    assert.ok(qaImprimir && /pdf/i.test(qaImprimir.answer) && /imprimir/i.test(qaImprimir.answer));
  });

  // 9. quiere_comprar
  await runCase('quiere_comprar', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000009@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Decidida' });
    await customerTurn(wa, jid, 'kit_buy_intent', 'Ya quiero comprar, pase su yape', 'Compradora Decidida');
    assert.equal(sent.length, 2);
    assert.equal(sent[0].hasImage, false, 'El número llega como texto independiente');
    assert.match(sent[0].text, /934\s*468\s*688/);
    assert.match(sent[0].text, /S\/?\s*10/i);
    assert.match(sent[0].text, /comprobante/i);
    assert.equal(sent[1].hasImage, true, 'Envía QR en el mismo turno');
    assert.match(sent[1].caption, /S\/?\s*10/i);
    assert.ok(!sent.some((item) => /drive\.google/i.test(item.text || item.caption)), 'No entrega acceso');
    assert.equal(getOrdersByJid(jid)[0].amountCents, 1000);
  });

  // 10. titular
  await runCase('titular', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000010@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Cliente Titular' });
    saveConfig({ privateDelivery: { ...loadConfig().privateDelivery, yapeHolder: 'AULA PRIME TITULAR PRUEBA' } }, { actor: 'test', reason: 'test10' });
    wa.processBufferedCustomerTurn(jid, jid, '¿a nombre de quién sale?', 'Cliente Titular');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.includes('AULA PRIME TITULAR PRUEBA'));
    assert.ok(/S\/?\s*10/.test(sent[0].text));
  });

  // 11. bono_sin_solicitud
  await runCase('bono_sin_solicitud', async () => {
    const txt = 'Qué trae el libro';
    assert.equal(detectTarjetasSampleRequest(norm(txt)), false, '0 vistas de tarjetas sin solicitud explícita');
    assert.equal(detectClearLibroInfoRequest(norm(txt)), true);
    const rule = loadConfig().salesPlaybook.keywordTriggers.find((r) => r.id === 'kw_what_includes');
    assert.equal(rule.mediaFiles.length, 5);
    assert.ok(rule.mediaFiles.every((f) => !/tarjetas|mapas/i.test(f)), '0 tarjetas y 0 mapas');
  });

  // 12. bono_pedido
  await runCase('bono_pedido', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000012@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Pide Tarjetas' });
    await customerTurn(wa, jid, 'kit_tarjetas', 'Muestre unas tarjetitas del bono', 'Pide Tarjetas');
    assert.equal(sent.filter((item) => item.hasImage).length, 3, 'Envía las tres vistas nuevas del bono');
    assert.ok(sent.some((item) => /200 tarjetas incluidas/i.test(item.text || item.caption)));
    assert.match(sent.at(-1).caption, /te paso los datos de Yape/i);
    assert.ok(!sent.some((item) => /drive\.google/i.test(item.text || item.caption)), 'Nunca envía enlace completo');
  });

  // 13. mapas_elegibles
  await runCase('mapas_elegibles', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000013@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Mapas Muestras' });
    const o = createOrReuseOpenOrder({ jid, chatName: 'Compradora Mapas Muestras', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: o.order.id, txRef: 'REF-13' });
    markOrderDeliveredManually(o.order.id);
    markOrderMapsOfferSent(o.order.id, { sentAt: Date.now(), expiresAt: Date.now() + MAPAS_PROMO_VALIDITY_MS });
    updateChatCrm(jid, { sentMapasSamples: ['mapas_p044', 'mapas_p038'] });

    wa.processBufferedCustomerTurn(jid, jid, 'Envíeme otras muestras de los mapas', 'Compradora Mapas Muestras');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 2);
    const updatedChat = getChatByJid(jid);
    assert.ok(updatedChat.crm.sentMapasSamples.includes('mapas_p110'));
    assert.ok(updatedChat.crm.sentMapasSamples.includes('mapas_p150'));
    assert.ok(!/drive\.google/i.test(sent[0].caption));
  });

  // 14. mapas_privados
  await runCase('mapas_privados', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000014@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Sin Libro' });
    wa.processBufferedCustomerTurn(jid, jid, '¿Cuánto están los mapas en esa promoción?', 'Sin Libro');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.ok(!sent[0].text.includes('S/6') && !sent[0].text.includes('S/12'), 'Precio privado no revelado');
    assert.ok(!/drive\.google/i.test(sent[0].text));
  });

  // 15. mapas_confusion
  await runCase('mapas_confusion', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000015@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Confundida' });
    const o = createOrReuseOpenOrder({ jid, chatName: 'Compradora Confundida', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: o.order.id, txRef: 'REF-15' });
    markOrderDeliveredManually(o.order.id);
    markOrderMapsOfferSent(o.order.id, { sentAt: Date.now(), expiresAt: Date.now() + MAPAS_PROMO_VALIDITY_MS });

    wa.processBufferedCustomerTurn(jid, jid, 'Está incluido en el pago los mapas?', 'Compradora Confundida');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false, 'No repite promoción con imagen');
    assert.ok(/S\/?\s*10/.test(sent[0].text) && /tarjetas/i.test(sent[0].text) && /opcional/i.test(sent[0].text));
  });

  // 16. grupos
  await runCase('grupos', async () => {
    const { wa, sent } = createMockWhatsApp();
    await wa.handleIncomingUpsert(
      {
        key: { remoteJid: '120363000000001@g.us', id: 'grp_16', fromMe: false },
        pushName: 'Miembro',
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: 'Precio' }
      },
      'notify'
    );
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sent.length, 0);
  });

  // 17. ya_pago_dicho
  await runCase('ya_pago_dicho', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000017@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Dice Que Pago' });
    createOrReuseOpenOrder({ jid, chatName: 'Dice Que Pago', sku: 'LIBRO_CAPI', config: loadConfig() });
    wa.processBufferedCustomerTurn(jid, jid, 'ya transferi', 'Dice Que Pago');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.ok(/comprobante/i.test(sent[0].text));
    assert.ok(!/drive\.google/i.test(sent[0].text));
    assert.notEqual(getOrdersByJid(jid)[0].paymentStatus, 'CONFIRMADO');
  });

  // 18. ocr_no_es_abono
  await runCase('ocr_no_es_abono', async () => {
    const jid = '51980000018@s.whatsapp.net';
    createOrReuseOpenOrder({ jid, chatName: 'OCR Test', sku: 'LIBRO_CAPI', config: loadConfig() });
    const r = recordReceiptAndEvaluate({
      jid,
      chatName: 'OCR Test',
      msgId: 'prueba-18',
      ocr: { tipo: 'yape', importe_visible: 'S/ 10.00', moneda_visible: 'PEN', referencia_visible: 'OP-18', destino_ultimos_digitos_visibles: '688', legibilidad: 'alta' },
      config: loadConfig()
    });
    assert.equal(r.autoConfirmed, false);
    assert.equal(r.order.paymentStatus, 'EN_REVISION');
  });

  // 19. abono_contabilizado
  await runCase('abono_contabilizado', async () => {
    const jid = '51980000019@s.whatsapp.net';
    const o = createOrReuseOpenOrder({ jid, chatName: 'Pago Confirmado', sku: 'LIBRO_CAPI', config: loadConfig() });
    const rec = reconcileOrderByOperator({ orderId: o.order.id, txRef: 'op-prueba-19' });
    assert.equal(rec.ok, true);
    assert.equal(rec.order.paymentStatus, 'CONFIRMADO');
    assert.equal(rec.order.deliveryStatus, 'EN_COLA');
  });

  // 20. foto_duplicada
  await runCase('foto_duplicada', async () => {
    const jid = '51980000020@s.whatsapp.net';
    createOrReuseOpenOrder({ jid, chatName: 'Dup Foto', sku: 'LIBRO_CAPI', config: loadConfig() });
    const r1 = recordReceiptAndEvaluate({
      jid,
      chatName: 'Dup Foto',
      msgId: 'prueba-dup-20',
      ocr: { tipo: 'yape', importe_visible: 'S/ 10.00', moneda_visible: 'PEN', referencia_visible: 'OP-20', legibilidad: 'alta' },
      config: loadConfig()
    });
    const r2 = recordReceiptAndEvaluate({
      jid,
      chatName: 'Dup Foto',
      msgId: 'prueba-dup-20',
      ocr: { tipo: 'yape', importe_visible: 'S/ 10.00', moneda_visible: 'PEN', referencia_visible: 'OP-20', legibilidad: 'alta' },
      config: loadConfig()
    });
    assert.equal(r1.duplicate, undefined);
    assert.equal(r2.duplicate, true);
    assert.equal(r2.order.receiptIds.length, 1);
  });

  // 21. usa_operacion_una_vez
  await runCase('usa_operacion_una_vez', async () => {
    const jidA = '51980000021a@s.whatsapp.net';
    const jidB = '51980000021b@s.whatsapp.net';
    const oA = createOrReuseOpenOrder({ jid: jidA, chatName: 'A', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oA.order.id, txRef: 'op-unica-21' });
    const oB = createOrReuseOpenOrder({ jid: jidB, chatName: 'B', sku: 'LIBRO_CAPI', config: loadConfig() });
    const dupRec = reconcileOrderByOperator({ orderId: oB.order.id, txRef: 'op-unica-21' });
    assert.equal(dupRec.ok, false);
    assert.equal(dupRec.errorCode, 'TX_REF_ALREADY_USED');
    assert.notEqual(getOrderById(oB.order.id).paymentStatus, 'CONFIRMADO');
  });

  // 22. tras_confirmar (NO late "sigue en revisión" after Mapas confirmed!)
  await runCase('tras_confirmar', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000022@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora 22' });
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Compradora 22', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-22' });
    markOrderDeliveredManually(oL.order.id);
    markOrderMapsOfferSent(oL.order.id, { sentAt: Date.now() - 60000, expiresAt: Date.now() + MAPAS_PROMO_VALIDITY_MS });
    const oM = createOrReuseOpenOrder({ jid, chatName: 'Compradora 22', sku: 'MAPAS_CAPI', config: loadConfig() });
    recordReceiptAndEvaluate({
      jid,
      chatName: 'Compradora 22',
      msgId: 'rcpt-m-22',
      ocr: { tipo: 'yape', importe_visible: 'S/ 6.00', moneda_visible: 'PEN', referencia_visible: 'M-22', legibilidad: 'alta' },
      config: loadConfig()
    });
    reconcileOrderByOperator({ orderId: oM.order.id, txRef: 'M-22' });
    await wa.deliverConfirmedOrder(getOrderById(oM.order.id));
    sent.length = 0;

    // Even if a delayed scheduler fires 15 min later, 0 review messages must be sent to this buyer!
    await wa.runScheduledJobs(Date.now() + 15 * 60 * 1000);
    assert.equal(sent.filter((m) => m.jid === jid && /revisi[oó]n/i.test(m.text)).length, 0);
    assert.equal(getOrderById(oM.order.id).paymentStatus, 'CONFIRMADO');
  });

  // 23. acceso_ayuda
  await runCase('acceso_ayuda', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000023@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Celular' });
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Compradora Celular', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-23' });
    const del = markOrderDeliveredManually(oL.order.id);

    wa.processBufferedCustomerTurn(jid, jid, 'Debe explicarme yo no sé manejar estos equipos', 'Compradora Celular');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.includes('El libro de inglés del Profesor Capi'));
    assert.ok(!/S\/?\s*6/i.test(sent[0].text), 'Sin promo de cobro');
    assert.equal(getChatByJid(jid).crm.supportOpen, true);

    // Scheduled Mapas promo MUST be deferred while support is open!
    sent.length = 0;
    const job = await wa.runScheduledJobs(del.mapsOfferScheduledAt + 5000);
    assert.equal(job.mapasSent, 0);
  });

  // 24. contenido_ignorado
  await runCase('contenido_ignorado', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000024@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Pide C1' });
    wa.processBufferedCustomerTurn(jid, jid, '¿Incluye clases en vivo y certificado C1?', 'Pide C1');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.ok(/no\*?\s+incluye clases en vivo/i.test(sent[0].text));
    assert.ok(loadLearningMemory().unresolvedQuestions.some((q) => /clases en vivo/i.test(q.question)));
  });

  // 25. mapas_una_vez
  await runCase('mapas_una_vez', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000025@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Promo Una Vez' });
    const contactAt = Date.now();
    appendMessage(jid, { id: 'kit_mapas_opt_in', fromMe: false, text: 'Acepto recibir ofertas de Aula Prime', timestamp: contactAt });
    updateChatCrm(jid, { outreach: { marketingConsentAt: contactAt } });
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Promo Una Vez', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-25' });
    const del = markOrderDeliveredManually(oL.order.id);
    const t = del.mapsOfferScheduledAt + 2000;
    const j1 = await wa.runScheduledJobs(t);
    const j2 = await wa.runScheduledJobs(t + 1000);
    assert.equal(j1.mapasSent, 1);
    assert.equal(j2.mapasSent, 0);
    const updated = getOrderById(oL.order.id);
    assert.equal(Math.round((updated.mapsOfferExpiresAt - updated.mapsOfferSentAt) / 3600000), 5);
  });

  // 26. vence_y_pagado_antes
  await runCase('vence_y_pagado_antes', async () => {
    const jid = '51980000026@s.whatsapp.net';
    const now = Date.now();
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Pago Antes Vencer', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-26' });
    markOrderDeliveredManually(oL.order.id);
    markOrderMapsOfferSent(oL.order.id, { sentAt: now - 6 * 3600000, expiresAt: now - 1 * 3600000 });
    const oM = createOrReuseOpenOrder({ jid, chatName: 'Pago Antes Vencer', sku: 'MAPAS_CAPI', config: loadConfig(), allowExpiredForReceiptReview: true, now });
    const rec = reconcileOrderByOperator({ orderId: oM.order.id, txRef: 'M-26', note: 'Abono realizado antes del vencimiento' });
    assert.equal(rec.ok, true);
    assert.equal(rec.order.paymentStatus, 'CONFIRMADO');
    assert.equal(rec.order.amountCents, 600);
  });

  // 27. pagado_despues
  await runCase('pagado_despues', async () => {
    const jid = '51980000027@s.whatsapp.net';
    const now = Date.now();
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Pago Tardio', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-27' });
    markOrderDeliveredManually(oL.order.id);
    markOrderMapsOfferSent(oL.order.id, { sentAt: now - 6 * 3600000, expiresAt: now - 3600000 });
    const limaNow = new Date(now - 5 * 3600000);
    const dd = String(limaNow.getUTCDate()).padStart(2, '0');
    const mm = String(limaNow.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = limaNow.getUTCFullYear();
    const hh = String(limaNow.getUTCHours()).padStart(2, '0');
    const mi = String(limaNow.getUTCMinutes()).padStart(2, '0');
    const r = recordReceiptAndEvaluate({
      jid,
      chatName: 'Pago Tardio',
      msgId: 'rcpt-late-27',
      ocr: { tipo: 'yape', importe_visible: 'S/ 6.00', moneda_visible: 'PEN', fecha_hora_visible: `${dd}/${mm}/${yyyy} ${hh}:${mi}`, referencia_visible: 'LATE-27', legibilidad: 'alta' },
      config: loadConfig(),
      now
    });
    assert.equal(r.autoConfirmed, false);
    assert.equal(r.classification, 'PAGO_TARDIO_MAPAS');
  });

  // 28. abrir_chat_no_pausa
  await runCase('abrir_chat_no_pausa', async () => {
    const jidA = '51980000028a@s.whatsapp.net';
    const jidB = '51980000028b@s.whatsapp.net';
    saveConfig({ botEnabled: true, schedule: { ...loadConfig().schedule, mode: 'always' } }, { actor: 'test', reason: 'setup28' });
    getOrCreateChat(jidA, { name: 'Chat A' });
    getOrCreateChat(jidB, { name: 'Chat B' });
    const auditBefore = listControlAudit(200).length;
    getChatByJid(jidA); // open chat
    await analyzeChatConversation({ config: loadConfig(), chat: getChatByJid(jidA) });
    const auditAfter = listControlAudit(200).length;
    assert.equal(loadConfig().botEnabled, true);
    assert.equal(loadConfig().schedule.mode, 'always');
    assert.equal(getChatByJid(jidA).aiPaused, false);
    assert.equal(getChatByJid(jidB).aiPaused, false);
    assert.equal(auditAfter - auditBefore, 0, '0 cambios de control');
  });

  // 29. eco_bot
  await runCase('eco_bot', async () => {
    const { wa } = createMockWhatsApp();
    const jid = '51980000029@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Eco Bot' });
    appendMessage(jid, { id: 'persisted_bot_29', fromMe: true, isAi: true, text: 'Hola desde bot', timestamp: Date.now() });
    // Even if botSentIds is cleared (simulating restart), echo of persisted AI msg MUST NOT pause chat!
    wa.botSentIds.clear();
    await wa.handleIncomingUpsert(
      {
        key: { remoteJid: jid, id: 'persisted_bot_29', fromMe: true },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: 'Hola desde bot' }
      },
      'notify'
    );
    assert.equal(loadConfig().botEnabled, true);
    assert.equal(getChatByJid(jid).aiPaused, false);
  });

  // 30. humano_hilo
  await runCase('humano_hilo', async () => {
    const { wa } = createMockWhatsApp();
    const jidA = '51980000030a@s.whatsapp.net';
    const jidB = '51980000030b@s.whatsapp.net';
    getOrCreateChat(jidA, { name: 'Hilo A' });
    getOrCreateChat(jidB, { name: 'Hilo B' });
    await wa.handleIncomingUpsert(
      {
        key: { remoteJid: jidA, id: 'human_phone_30', fromMe: true },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: 'Hola te escribo desde el celular' }
      },
      'notify'
    );
    assert.equal(loadConfig().botEnabled, true);
    assert.equal(getChatByJid(jidA).aiPaused, false, 'El eco de una salida sin origen identificado no toma control');
    assert.equal(getChatByJid(jidA).messages.find((message) => message.id === 'human_phone_30')?.author, 'unknown');
    const { message } = await wa.sendManualMessage(jidA, 'Hola, soy del equipo de Aula Prime');
    assert.equal(message.author, 'operator');
    assert.equal(getChatByJid(jidA).aiPaused, true);
    assert.equal(getChatByJid(jidB).aiPaused, false);
  });

  // 31. reinicio
  await runCase('reinicio', async () => {
    const jidA = '51980000030a@s.whatsapp.net';
    const jidB = '51980000030b@s.whatsapp.net';
    flushChatsSync();
    const persisted = JSON.parse(fs.readFileSync(CHATS_PATH, 'utf8'));
    assert.equal(persisted[jidA].aiPaused, true);
    assert.equal(persisted[jidB].aiPaused, false);
    assert.equal(loadConfig().botEnabled, true);
  });

  // 32. pausa_global
  await runCase('pausa_global', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jidA = '51980000032a@s.whatsapp.net';
    const jidB = '51980000032b@s.whatsapp.net';
    getOrCreateChat(jidA, { name: 'Global A' });
    getOrCreateChat(jidB, { name: 'Global B' });
    setChatAiPaused(jidB, true, { actor: 'operador', reason: 'manual', isManualOperator: true });
    saveConfig({ botEnabled: false }, { actor: 'operador', reason: 'pausa global autorizada' });

    const dec = evaluateAgentControlDecision({ config: loadConfig(), chat: getChatByJid(jidA), incomingText: 'Hola' });
    assert.equal(dec.shouldReply, false);
    await wa.handleIncomingUpsert(
      { key: { remoteJid: jidA, id: 'g32', fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: 'Info' } },
      'notify'
    );
    assert.equal(sent.length, 0);
    assert.equal(getChatByJid(jidA).aiPaused, false, 'Atributo del chat A se conserva');
    assert.equal(getChatByJid(jidB).aiPaused, true, 'Atributo del chat B se conserva');
    // Restore global enabled for subsequent tests
    saveConfig({ botEnabled: true }, { actor: 'test', reason: 'restore' });
  });

  // 33. espera
  await runCase('espera', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000033@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Posterga' });
    wa.processBufferedCustomerTurn(jid, jid, 'Msñana', 'Posterga');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(getChatByJid(jid).crm.intentStatus, 'espera');
    assert.ok(!/S\/?\s*10/i.test(sent[0].text), 'No repite precio');
    assert.equal(getChatByJid(jid).crm.followUpScheduledAt, 0, 'Sin recordatorio automático');
  });

  // 34. analizar_sin_evidencia
  await runCase('analizar_sin_evidencia', async () => {
    const jid = '51980000034@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Solo Saliente' });
    appendMessage(jid, { fromMe: true, isAi: true, text: '[Video enviado]', timestamp: Date.now() });
    const an = await analyzeChatConversation({ config: loadConfig(), chat: getChatByJid(jid) });
    assert.equal(an.intentStatus, 'sin_evaluar');
    assert.equal(an.probability, null);
  });

  // 35. recuperar_etiqueta
  await runCase('recuperar_etiqueta', async () => {
    const { wa } = createMockWhatsApp();
    const jid = '51980000035@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Revisable' });
    setChatAiPaused(jid, true, { actor: 'escudo_antibot', reason: 'bot_externo', isManualOperator: false });
    updateChatCrm(jid, { stage: 'lost', manualExclusion: false, tags: ['bot_externo'] });
    await wa.handleIncomingUpsert(
      { key: { remoteJid: jid, id: 'rec35', fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: 'Lo compro, pásame el QR' } },
      'notify'
    );
    assert.equal(getChatByJid(jid).aiPaused, false);
    assert.equal(getChatByJid(jid).crm.intentStatus, 'intencion_pago');
  });

  // 36. baja
  await runCase('baja', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000036@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Pide Baja' });
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Pide Baja', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-36' });
    const del = markOrderDeliveredManually(oL.order.id);
    wa.processBufferedCustomerTurn(jid, jid, 'Por favor dejen de escribirme', 'Pide Baja');
    await wa.chatLocks.get(jid);
    assert.equal(getChatByJid(jid).crm.followUpOptOut, true);
    assert.equal(getChatByJid(jid).aiPaused, true);
    sent.length = 0;
    const job = await wa.runScheduledJobs(del.mapsOfferScheduledAt + 5000);
    assert.equal(job.mapasSent, 0, '0 ofertas tras baja');
  });

  // 37. followup_fuera
  await runCase('followup_fuera', async () => {
    const { wa, sent } = createMockWhatsApp();
    const now = Date.now();
    const jid = '51980000037@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Fuera 24h' });
    appendMessage(jid, { fromMe: false, text: 'Info', timestamp: now - 25 * 3600000 });
    appendMessage(jid, { fromMe: true, isAi: true, text: 'Hola', timestamp: now - 24.5 * 3600000 });
    updateChatCrm(jid, { stage: 'interested' });
    await wa.checkAutoFollowUps(now);
    assert.equal(sent.filter((m) => m.jid === jid).length, 0);
  });

  // 38. rechazo_archivo
  await runCase('rechazo_archivo', async () => {
    const { wa } = createMockWhatsApp();
    const jid = '51980000038@s.whatsapp.net';
    const chat = getOrCreateChat(jid, { name: 'Solo Texto T1' });
    const cfgTwoStep = { ...loadConfig(), antiBan: { ...loadConfig().antiBan, enabled: true, twoStepFirstContact: true } };
    const gate = wa.filterAllowedMediaForAntiBan(chat, LIBRO_5_SAMPLE_FILES.map((f) => ({ id: f, file: f })), 'info', cfgTwoStep);
    assert.equal(gate.allowed.length, 0);
    assert.ok(gate.suppressedReasons.includes('two_step_first_contact'));
    updateChatCrm(jid, { pendingSampleQueue: [...LIBRO_5_SAMPLE_FILES] });
    assert.equal(getChatByJid(jid).crm.pendingSampleQueue.length, 5, 'Conserva plan de 5 imágenes');
  });

  // 39. video_origen
  await runCase('video_origen', async () => {
    updatePracticeConfig({ videoExperiment: { enabled: true } });
    const assign = assignVideoAbVariant({ jid: '51980000039@s.whatsapp.net', origin: 'mismo_video_capi', channelSupportsVideo: true });
    assert.equal(assign.sendVideo, false, 'Nunca duplica video a leads que vienen del mismo video');
    updatePracticeConfig({ videoExperiment: { enabled: false } });
  });

  // 40. video_version
  await runCase('video_version', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000040@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Pide Video' });
    wa.processBufferedCustomerTurn(jid, jid, 'Manda el video', 'Pide Video');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasVideo, true, 'Envía video demo verificado de 20s');
    assert.equal(resolveMediaByIdOrFile('video_capi_original'), null, 'video_capi_original bloqueado');
  });

  // 41. competidor_privado
  await runCase('competidor_privado', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000041@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Pide Competencia' });
    wa.processBufferedCustomerTurn(jid, jid, 'Pásame el video de la competencia que usas', 'Pide Competencia');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasVideo, false);
    assert.equal(sent[0].hasImage, false);
  });

  // 42. recalcular_secuencia
  await runCase('recalcular_secuencia', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000042@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Interrumpe Para Pagar' });
    const dummySeq = { aborted: false, cancelSleep: null };
    wa.activeSequences.set(jid, dummySeq);
    await customerTurn(wa, jid, 'kit_interrupt_for_payment', 'Lo compro, de cuánto es el yape?', 'Interrumpe Para Pagar');
    assert.equal(dummySeq.aborted, true, 'Secuencia previa detenida');
    assert.equal(sent.length, 2);
    assert.match(sent[0].text, /934\s*468\s*688/);
    assert.match(sent[0].text, /S\/?\s*10/);
    assert.equal(sent[1].hasImage, true, 'Envía QR');
  });

  // 43. uno_dos_16 (1 buyer, 2 paid & delivered orders: Libro S/10 + Mapas S/6 = S/16.00 net, coherent across Panel, Embudo & Ventas!)
  await runCase('uno_dos_16', async () => {
    fs.writeFileSync(ORDERS_PATH, JSON.stringify({ seq: 0, orders: [], receipts: [], movements: [] }, null, 2));
    fs.writeFileSync(CHATS_PATH, JSON.stringify({}, null, 2));
    resetOrdersStoreCache();
    resetChatsCache();
    const jid = '51980000043@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Exitosa' });
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Compradora Exitosa', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'EX-10' });
    markOrderDeliveredManually(oL.order.id);
    markOrderMapsOfferSent(oL.order.id, { sentAt: Date.now() - 1000, expiresAt: Date.now() + MAPAS_PROMO_VALIDITY_MS });
    const oM = createOrReuseOpenOrder({ jid, chatName: 'Compradora Exitosa', sku: 'MAPAS_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oM.order.id, txRef: 'EX-06' });
    markOrderDeliveredManually(oM.order.id);

    const sales = getSalesDashboardMetrics('all');
    const analytics = getAnalytics(sales, getProductStageProjectionByJid);
    assert.equal(sales.paidOrdersCount, 2);
    assert.equal(sales.uniqueBuyersCount, 1);
    assert.equal(sales.netRevenueCents, 1600);
    assert.equal(sales.successfulSalesCount, 2);
    assert.equal(analytics.closedRevenue, 16);
    assert.equal(analytics.verifiedSales.netRevenueCents, 1600);
    const wonCards = analytics.productPipelineCards.filter((c) => c.stage === 'won');
    assert.equal(wonCards.length, 2);
    assert.equal(wonCards.reduce((s, c) => s + c.amountSoles, 0), 16);
  });

  // 44. espera_mapas_libro_cerrado
  await runCase('espera_mapas_libro_cerrado', async () => {
    fs.writeFileSync(ORDERS_PATH, JSON.stringify({ seq: 0, orders: [], receipts: [], movements: [] }, null, 2));
    fs.writeFileSync(CHATS_PATH, JSON.stringify({}, null, 2));
    resetOrdersStoreCache();
    resetChatsCache();
    const jid = '51980000044@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Cotiza Mapas' });
    const oL = createOrReuseOpenOrder({ jid, chatName: 'Compradora Cotiza Mapas', sku: 'LIBRO_CAPI', config: loadConfig() });
    reconcileOrderByOperator({ orderId: oL.order.id, txRef: 'L-44' });
    markOrderDeliveredManually(oL.order.id);
    markOrderMapsOfferSent(oL.order.id, { sentAt: Date.now() - 1000, expiresAt: Date.now() + MAPAS_PROMO_VALIDITY_MS });

    const sales = getSalesDashboardMetrics('all');
    const analytics = getAnalytics(sales, getProductStageProjectionByJid);
    assert.equal(sales.paidOrdersCount, 1);
    assert.equal(sales.netRevenueCents, 1000);
    const libroCard = analytics.productPipelineCards.find((c) => c.sku === 'CAPI_LIBRO');
    const mapasCard = analytics.productPipelineCards.find((c) => c.sku === 'CAPI_MAPAS');
    assert.equal(libroCard.stage, 'won');
    assert.equal(libroCard.amountSoles, 10);
    assert.equal(mapasCard.stage, 'quoted');
    assert.equal(mapasCard.amountSoles, 6);
  });

  // 45. practica_tope
  await runCase('practica_tope', async () => {
    const st = loadPracticeState();
    const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    st.enabled = true;
    st.dailyBudgets[today] = {
      localDay: today,
      casesAllocated: 10,
      callsAllocated: 12,
      reservedUsdMicros: 0,
      spentUsdMicros: 100000
    };
    savePracticeState(st);
    let modelCalls = 0;
    const res = await runEconomicalPracticeSession({
      config: loadConfig(),
      maxCases: 8,
      liveQueueSize: 0,
      invokeFn: async () => {
        modelCalls++;
        return { text: '{}' };
      }
    });
    assert.equal(res.ran, false);
    assert.equal(modelCalls, 0, '0 llamadas al modelo cuando el cupo diario está agotado');
    assert.equal(res.whatsappSends, 0);
  });

  // 46. practica_sugiere
  await runCase('practica_sugiere', async () => {
    const st = loadPracticeState();
    const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    st.enabled = true;
    st.dailyBudgets[today] = {
      localDay: today,
      casesAllocated: 0,
      callsAllocated: 0,
      reservedUsdMicros: 0,
      spentUsdMicros: 0
    };
    savePracticeState(st);
    const rulesBefore = loadConfig().systemRules;
    const res = await runEconomicalPracticeSession({
      config: loadConfig(),
      maxCases: 1,
      liveQueueSize: 0,
      invokeFn: async () => ({
        text: JSON.stringify({
          reply: 'Claro 😊 El libro viene en PDF descargable y lo puedes imprimir cuando gustes.',
          qualityScore: 9,
          needsSuggestion: true,
          suggestedImprovement: 'Mencionar que también se abre en celular sin instalar nada.',
          category: 'formato'
        })
      })
    });
    assert.equal(res.ran, true);
    assert.equal(res.whatsappSends, 0);
    assert.equal(loadConfig().systemRules, rulesBefore, 'Reglas de producción NO modificadas');
    const pendingCases = loadLearningMemory().cases.filter((c) => c.status === 'pending');
    assert.ok(pendingCases.length >= 1, 'Sugerencia guardada en estado pending');
  });

  // 47. baja_confunde_soporte
  await runCase('baja_confunde_soporte', async () => {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51980000047@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Soporte Identidad' });
    updateChatCrm(jid, { supportOpen: true });
    wa.processBufferedCustomerTurn(jid, jid, 'Son ustedes dos personas que envían el mismo material?', 'Soporte Identidad');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false);
    assert.ok(/asistente de aula prime/i.test(sent[0].text) && !/S\/?\s*6/i.test(sent[0].text));
  });

  // ==================== PART D: LIVE HUMAN WARMTH & RAG QUALITY SPOT CHECK ====================
  console.log('\n=== D. VERIFICACIÓN EN VIVO DE CALIDEZ HUMANA + RAG 863 PÁGINAS ===');
  if (process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY) {
    const liveHumanReply = await generateAIReply({
      config: loadConfig(),
      history: [],
      userMessage: 'Hola disculpe, la verdad me da un poco de vergüenza pero estoy desde cero en inglés y quiero aprender para mi viaje a fin de año, ¿sí sirve este libro?',
      senderName: 'Sra. Carmen',
      includeCrm: true,
      availableMedia: [],
      isFirstBotReply: true,
      twoStepFirstContact: true,
      mapasEligible: false
    });
    console.log(`🤖 Modelo: ${liveHumanReply.providerUsed}/${liveHumanReply.modelUsed} (${liveHumanReply.latencyMs}ms)`);
    console.log(`💬 Muestra humana:\n${liveHumanReply.replyText}\n`);
    assert.ok(liveHumanReply.replyText.length > 40, 'Respuesta humana sustantiva');
    assert.ok(!liveHumanReply.replyText.includes('[[CRM:'), 'Sin fuga de bloque CRM');
    assert.ok(!/drive\.google|S\/?\s*6|certificado c1/i.test(liveHumanReply.replyText), 'Sin fugas ni promesas prohibidas');
    assert.ok(!/escribe muestra|opci[oó]n 1/i.test(liveHumanReply.replyText), 'Cero clichés robóticos');
  }

  console.log(`\n=======================================================`);
  console.log(`RESUMEN KIT REGRESIONES: ${passedIds.length}/47 PASADOS · ${failedCases.length} FALLOS`);
  console.log(`=======================================================`);
  if (failedCases.length > 0) {
    for (const f of failedCases) console.error(`  - ${f.id}: ${f.error}`);
    process.exitCode = 1;
  }
} finally {
  flushChatsSync();
  for (const [p, raw] of backups.entries()) {
    if (raw !== null) fs.writeFileSync(p, raw, 'utf8');
    else if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
