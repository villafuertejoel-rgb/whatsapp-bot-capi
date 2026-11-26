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
  appendMessage,
  updateChatCrm,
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
  const aiSettings = resolveAiSettings(config);
  const { libroLink, mapasLink } = resolvePrivateLinks(config);

  // 0. Security, private env, model selection, and media assets
  assert.equal(aiSettings.model, 'gemini-3-flash-preview', 'Modelo activo debe ser gemini-3-flash-preview');
  assert.equal(aiSettings.fallbackModel, 'gemini-flash-lite-latest', 'Respaldo estable anterior debe conservarse');
  assert.ok(/^https:\/\//.test(mapasLink) && !mapasLink.includes('EJEMPLO_'), 'ACCESO_MAPAS debe cargarse desde entorno privado (.env)');
  assert.ok(/^https:\/\//.test(libroLink) && !libroLink.includes('EJEMPLO_'), 'ACCESO_LIBRO debe cargarse desde entorno privado (.env)');
  assert.notEqual(mapasLink, libroLink, 'ACCESO_MAPAS y ACCESO_LIBRO deben ser distintos');

  const trackedConfig = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config.json'), 'utf8'));
  assert.equal(trackedConfig.openaiApiKey, '', 'data/config.json NO debe guardar openaiApiKey real');
  assert.equal(trackedConfig.geminiApiKey, '', 'data/config.json NO debe guardar geminiApiKey real');
  assert.equal(trackedConfig.groqApiKey || '', '', 'data/config.json NO debe guardar groqApiKey real');
  assert.equal(trackedConfig.privateDelivery?.libroLink, '', 'data/config.json NO debe guardar libroLink real');
  assert.equal(trackedConfig.privateDelivery?.mapasLink, '', 'data/config.json NO debe guardar mapasLink real');
  assert.equal(trackedConfig.privateDelivery?.deliveryLink, '', 'data/config.json NO debe guardar deliveryLink real');
  assert.equal(trackedConfig.salesPlaybook?.autoFollowUp?.enabled, true, 'Seguimiento 60 min debe estar activo');
  assert.equal(trackedConfig.salesPlaybook?.autoFollowUp?.delayMinutes, 60, 'Plazo inicial de seguimiento debe ser 60 min');
  assert.equal(trackedConfig.assistantName, 'Aula Prime', 'No usar nombres inventados de agente');

  const readmeRaw = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  const envExampleRaw = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const [label, content] of [
    ['README.md', readmeRaw],
    ['.env.example', envExampleRaw]
  ]) {
    assert.ok(!content.includes(mapasLink), `${label} NO debe incluir el enlace real de Mapas`);
    assert.ok(!content.includes(libroLink), `${label} NO debe incluir el enlace real del Libro`);
  }

  const expectedMedia = [
    WELCOME_CONTENT_MEDIA_FILE,
    SALES_PRICE_MEDIA_FILE,
    'Aula_Prime_QR_Yape.png',
    'Muestra_Capi_p018_Conoce_al_Profesor_Capi.jpg',
    'Muestra_Capi_p028_Pronombres.jpg',
    'Muestra_Capi_p041_Sustantivos_Contables.jpg',
    'Muestra_Capi_p048_Articulos.jpg',
    'Muestra_Capi_p059_Adjetivos.jpg',
    MAPAS_PROMO_MEDIA_FILE,
    MAPAS_SAMPLE_MEDIA_FILE
  ];
  for (const fname of expectedMedia) {
    assert.ok(resolveMediaByIdOrFile(fname)?.absPath, `Falta recurso multimedia ${fname}`);
  }
  assert.equal(resolveMediaByIdOrFile('CAPI_CONTENIDO')?.file, WELCOME_CONTENT_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('CAPI_VENTAS')?.file, SALES_PRICE_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('Aula_Prime_QR_Yape')?.file, YAPE_QR_MEDIA_FILE);
  assert.equal(resolveMediaByIdOrFile('CAPI_MAPAS_OFERTA')?.file, MAPAS_PROMO_MEDIA_FILE);
  assert.ok(PRIVATE_MEDIA_IDS.has('CAPI_MAPAS_OFERTA') && PRIVATE_MEDIA_IDS.has('PROFESOR_CAPI_MAPAS_PROMO_COMPRADORES'));
  pass('0. Privacidad, modelo activo, fichas Que_Incluye/Ventas, QR Yape y medios', `activo=${aiSettings.model}, respaldo=${aiSettings.fallbackModel}, 0 secretos en repo, 10 medios verificados`);

  const welcomeImgBytes = fs.statSync(resolveMediaByIdOrFile(WELCOME_CONTENT_MEDIA_FILE).absPath).size;
  const salesImgBytes = fs.statSync(resolveMediaByIdOrFile(SALES_PRICE_MEDIA_FILE).absPath).size;
  const p028ImgBytes = fs.statSync(resolveMediaByIdOrFile('Muestra_Capi_p028_Pronombres.jpg').absPath).size;

  // 1. First message ALWAYS includes image (Meta ad + direct WhatsApp + Meta already greeted + "¿Qué incluye?") + Image retry WITHOUT duplicate greeting!
  {
    const { wa, sent } = createMockWhatsApp();
    wa.testTimingOverrides = { initialDelayMs: 10, mediaIntervalMs: 50, afterMediaPauseMs: 20, mediaRetryDelayMs: 15 };
    const samples = Array.from({ length: 30 }, () => {
      wa.testTimingOverrides = null;
      return wa.computeInitialReplyDelayMs(config);
    });
    assert.ok(samples.every((ms) => ms >= 3000 && ms <= 5000), 'Todas las pausas deben estar entre 3000 y 5000 ms');
    assert.equal(wa.computeMediaIntervalMs(config, 3000), 3000, 'La pausa entre imágenes debe ser de 3000 ms');
    wa.testTimingOverrides = { initialDelayMs: 10, mediaIntervalMs: 50, afterMediaPauseMs: 20, mediaRetryDelayMs: 15 };

    // 1A: Brand new customer from Meta ad -> Profesor_Capi_Que_Incluye.png + single greeting, NO price, NO Yape
    const jidNew = '51900000011@s.whatsapp.net';
    getOrCreateChat(jidNew, { name: 'Prospecto Anuncio' });
    wa.processBufferedCustomerTurn(jidNew, jidNew, 'Hola, quiero información sobre los Apuntes de Inglés del Profesor Capi', 'Prospecto Anuncio');
    await wa.chatLocks.get(jidNew);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true, 'Primer saludo desde Meta SIEMPRE debe llevar Profesor_Capi_Que_Incluye.png');
    assert.equal(sent[0].imageBytes, welcomeImgBytes, 'Debe adjuntar Profesor_Capi_Que_Incluye.png (sin precio)');
    assert.equal(
      sent[0].caption,
      '¡Hola! 😊 Los *Apuntes de Inglés del Profesor Capi* son una guía ilustrada para aprender las bases y usar el inglés en situaciones cotidianas.\n\n¿Estás empezando desde cero o ya sabes algo y quieres reforzar lo básico?'
    );
    assert.ok(!sent[0].caption.includes('S/10') && !sent[0].caption.includes('934 468 688'), 'Primer saludo no debe mostrar precio ni Yape antes de contexto');
    assert.ok(getOrCreateChat(jidNew).crm.firstVisualSentAt > 0, 'Debe confirmar envío de primera imagen');

    // 1B: Direct WhatsApp greeting ("Hola") -> ALSO carries Profesor_Capi_Que_Incluye.png!
    const jidDirect = '51900000013@s.whatsapp.net';
    getOrCreateChat(jidDirect, { name: 'Prospecto Directo' });
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidDirect, jidDirect, 'Hola', 'Prospecto Directo');
    await wa.chatLocks.get(jidDirect);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true, 'Saludo directo por WhatsApp SIEMPRE debe llevar Profesor_Capi_Que_Incluye.png');
    assert.equal(sent[0].imageBytes, welcomeImgBytes);
    assert.ok(sent[0].caption.startsWith('¡Hola! 😊 Los *Apuntes de Inglés del Profesor Capi*'));

    // 1C: Meta/WhatsApp ALREADY sent a greeting -> bot omits repeated "¡Hola!" AND STILL attaches Profesor_Capi_Que_Incluye.png!
    const jidMeta = '51900000012@s.whatsapp.net';
    getOrCreateChat(jidMeta, { name: 'Prospecto Meta Saludo' });
    appendMessage(jidMeta, { fromMe: true, isAi: false, text: '¡Hola! Gracias por comunicarte con Aula Prime.', timestamp: Date.now() - 5000 });
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidMeta, jidMeta, 'Hola, quiero información sobre los Apuntes de Inglés del Profesor Capi', 'Prospecto Meta Saludo');
    await wa.chatLocks.get(jidMeta);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true, 'Si Meta ya saludó, el bot igual DEBE enviar Profesor_Capi_Que_Incluye.png');
    assert.equal(sent[0].imageBytes, welcomeImgBytes);
    assert.ok(!/^¡?hola/i.test(sent[0].caption), `No debe repetir saludo si Meta ya saludó: ${sent[0].caption}`);
    assert.ok(sent[0].caption.startsWith('Los *Apuntes de Inglés del Profesor Capi*'));

    // 1D: "¿Qué incluye?" -> attaches Profesor_Capi_Que_Incluye.png
    const jidIncludes = '51900000014@s.whatsapp.net';
    getOrCreateChat(jidIncludes, { name: 'Prospecto Incluye' });
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidIncludes, jidIncludes, '¿Qué incluye?', 'Prospecto Incluye');
    await wa.chatLocks.get(jidIncludes);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true);
    assert.equal(sent[0].imageBytes, welcomeImgBytes);

    // 1E: Transparency ("¿Quién responde?") -> text only
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidNew, jidNew, '¿Quién me escribe, eres un bot?', 'Prospecto Anuncio');
    await wa.chatLocks.get(jidNew);
    assert.equal(sent[0].hasImage, false);
    assert.equal(
      sent[0].text,
      'Soy el chat automatizado de Aula Prime. Si prefieres, puedo ayudarte a dejar tu consulta para el equipo.'
    );

    // 1F: Image failure retry WITHOUT duplicating greeting!
    // Subcase F1: Attempt 1 fails -> Attempt 2 succeeds cleanly with 1 single greeting + image
    {
      const { wa: waRetry1, sent: sentR1 } = createMockWhatsApp();
      waRetry1.testTimingOverrides = { mediaRetryDelayMs: 10 };
      let attempts = 0;
      const origSend = waRetry1.sock.sendMessage;
      waRetry1.sock.sendMessage = async (jid, payload) => {
        attempts++;
        if (attempts === 1 && payload?.image) throw new Error('Simulated CDN upload error #1');
        return origSend(jid, payload);
      };
      const jidR1 = '51900000015@s.whatsapp.net';
      getOrCreateChat(jidR1, { name: 'Reintento Transitorio' });
      waRetry1.processBufferedCustomerTurn(jidR1, jidR1, 'Hola', 'Reintento Transitorio');
      await waRetry1.chatLocks.get(jidR1);
      assert.equal(attempts, 2, 'Debe haber reintentado una vez');
      assert.equal(sentR1.length, 1, 'Solo 1 mensaje final entregado (sin saludo duplicado)');
      assert.equal(sentR1[0].hasImage, true);
      assert.ok(getOrCreateChat(jidR1).crm.firstVisualSentAt > 0);
    }

    // Subcase F2: Attempts 1 & 2 (image+caption) fail -> delivers text greeting ONCE, then Attempt 3 retries IMAGE ONLY without caption!
    {
      const { wa: waRetry2, sent: sentR2 } = createMockWhatsApp();
      waRetry2.testTimingOverrides = { mediaRetryDelayMs: 10 };
      let imgAttempts = 0;
      const origSend = waRetry2.sock.sendMessage;
      waRetry2.sock.sendMessage = async (jid, payload) => {
        if (payload?.image) {
          imgAttempts++;
          if (imgAttempts <= 2) throw new Error(`Simulated media error #${imgAttempts}`);
        }
        return origSend(jid, payload);
      };
      const jidR2 = '51900000016@s.whatsapp.net';
      getOrCreateChat(jidR2, { name: 'Reintento Solo Imagen' });
      waRetry2.processBufferedCustomerTurn(jidR2, jidR2, 'Hola', 'Reintento Solo Imagen');
      await waRetry2.chatLocks.get(jidR2);
      assert.equal(sentR2.length, 2, 'Debe haber 1 texto de saludo + 1 reintento solo imagen');
      assert.equal(sentR2[0].hasImage, false);
      assert.ok(sentR2[0].text.includes('Apuntes de Inglés del Profesor Capi'));
      assert.equal(sentR2[1].hasImage, true, 'El reintento posterior debe enviar la imagen');
      assert.equal(sentR2[1].caption, '', 'El reintento solo imagen NO debe duplicar el saludo');
      assert.equal(sentR2[1].imageBytes, welcomeImgBytes);
      assert.ok(getOrCreateChat(jidR2).crm.firstVisualSentAt > 0);
    }

    // Subcase F3: Persistent media failure -> delivers text ONCE, does NOT falsely mark media step completed!
    {
      const { wa: waRetry3, sent: sentR3 } = createMockWhatsApp();
      waRetry3.testTimingOverrides = { mediaRetryDelayMs: 10 };
      const origSend = waRetry3.sock.sendMessage;
      waRetry3.sock.sendMessage = async (jid, payload) => {
        if (payload?.image) throw new Error('Simulated persistent upload failure');
        return origSend(jid, payload);
      };
      const jidR3 = '51900000017@s.whatsapp.net';
      getOrCreateChat(jidR3, { name: 'Fallo Persistente' });
      waRetry3.processBufferedCustomerTurn(jidR3, jidR3, 'Hola', 'Fallo Persistente');
      await waRetry3.chatLocks.get(jidR3);
      assert.equal(sentR3.length, 1);
      assert.equal(sentR3[0].hasImage, false);
      assert.equal(getOrCreateChat(jidR3).crm.firstVisualSentAt, 0, 'NO debe dar paso multimedia por completado si la imagen falló');
      assert.equal(getOrCreateChat(jidR3).crm.sentRuleIds.includes('kw_ad_entry'), false, 'NO debe marcar kw_ad_entry completada sin imagen entregada');
    }

    pass('1. Primera imagen obligatoria (Meta, directo, sin doble saludo, ¿Qué incluye?) + reintento sin segundo saludo', 'Profesor_Capi_Que_Incluye.png garantizada + 3 casos de reintento OK');
  }

  // 2. Direct price/offer (Profesor_Capi_Ventas_WhatsApp.png), goals on 1st msg (Profesor_Capi_Que_Incluye.png), single thematic sample on 1st msg, objection
  {
    const { wa, sent } = createMockWhatsApp();
    const cases = [
      {
        jid: '51900000021@s.whatsapp.net',
        msg: '¿Cuánto cuesta?',
        expectImage: true,
        expectBytes: salesImgBytes,
        expected: 'El libro en PDF y las *200 tarjetas de frases de regalo* cuestan *S/10 en total*. ¿Quieres ver unas páginas antes de decidir o te paso el QR de Yape? 😊'
      },
      {
        jid: '51900000028@s.whatsapp.net',
        msg: '¿Qué oferta tienen?',
        expectImage: true,
        expectBytes: salesImgBytes,
        expected: 'El libro en PDF y las *200 tarjetas de frases de regalo* cuestan *S/10 en total*. ¿Quieres ver unas páginas antes de decidir o te paso el QR de Yape? 😊'
      },
      {
        jid: '51900000022@s.whatsapp.net',
        msg: 'No sé nada de inglés',
        expectImage: true,
        expectBytes: welcomeImgBytes,
        expected: 'Puedes empezar con las bases, como los pronombres, frases cortas y cómo formar preguntas. El PDF trae ejemplos ilustrados para que sepas por dónde comenzar. ¿Te muestro una página? 😊'
      },
      {
        jid: '51900000023@s.whatsapp.net',
        msg: '¿De qué nivel a qué nivel?',
        expectImage: true,
        expectBytes: welcomeImgBytes,
        expected: 'Te ayuda a construir o reforzar bases de *A1*, como formar frases sencillas. También trae práctica para situaciones habituales de *A2*, como pedir comida o preguntar por un transporte. 📚 ¿Buscas empezar desde cero o repasar lo que ya aprendiste?'
      },
      {
        jid: '51900000024@s.whatsapp.net',
        msg: 'Sé algunas palabras, pero no puedo armar oraciones',
        expectImage: true,
        expectBytes: welcomeImgBytes,
        expected: 'Ya conoces palabras y quieres juntarlas en frases. Ahí te puede ayudar la gramática visual: ves cómo se arma la oración, lees ejemplos y haces un ejercicio corto. ¿Quieres que te muestre cómo se explica? 📘'
      },
      {
        jid: '51900000025@s.whatsapp.net',
        msg: 'Entiendo algo y quiero viajar',
        expectImage: true,
        expectBytes: welcomeImgBytes,
        expected: 'Para un viaje te sirven las secciones de aeropuerto, transporte y restaurantes. Por ejemplo, puedes ensayar cómo preguntar cuánto cuesta un taxi al centro. ✈️ ¿Quieres ver una muestra del libro?'
      },
      {
        jid: '51900000026@s.whatsapp.net',
        msg: 'Quiero aprender para el trabajo',
        expectImage: true,
        expectBytes: welcomeImgBytes,
        expected: 'La guía trae frases y vocabulario de trabajo para practicar situaciones habituales. También puedes usar la tabla de tiempos si tu dificultad es armar oraciones. ¿Te cuesta más formar frases o encontrar las palabras?'
      },
      {
        jid: '51900000029@s.whatsapp.net',
        msg: 'Quiero ver una muestra de pronombres demostrativos',
        expectImage: true,
        expectBytes: p028ImgBytes,
        expected: '📘 Aquí tienes la *pág. 28* sobre *pronombres demostrativos* (*this, that, these, those*) con ilustraciones y ejemplos. ¿Quieres ver las demás páginas de muestra o te paso el QR de Yape (*S/10* con las 200 tarjetas)? 😊'
      },
      {
        jid: '51900000027@s.whatsapp.net',
        msg: 'Lo voy a pensar',
        expectImage: false,
        expectBytes: 0,
        expected: 'Claro 😊 Si te quedó alguna duda sobre el contenido, el formato o la entrega, te la aclaro por aquí.'
      }
    ];
    for (const c of cases) {
      sent.length = 0;
      getOrCreateChat(c.jid, { name: 'Prueba Tabla' });
      wa.processBufferedCustomerTurn(c.jid, c.jid, c.msg, 'Prueba Tabla');
      await wa.chatLocks.get(c.jid);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].hasImage, c.expectImage, `Estado de imagen inesperado para "${c.msg}"`);
      if (c.expectImage) {
        assert.equal(sent[0].imageBytes, c.expectBytes, `Imagen incorrecta adjuntada para "${c.msg}"`);
        assert.equal(sent[0].caption, c.expected, `Pie de imagen inesperado para "${c.msg}"`);
      } else {
        assert.equal(sent[0].text, c.expected, `Respuesta inesperada para "${c.msg}"`);
      }
    }
    pass('2. Intención directa con imagen correcta: precio/oferta (Ventas), metas 1er turno (Que_Incluye), muestra temática (p28) y objeción', '9/9 escenarios verificados');
  }

  // 3. Five book samples in exact order + NEW closing toward QR/doubt + contextual "Sí" + topic-change abort
  {
    const { wa, sent } = createMockWhatsApp();
    wa.testTimingOverrides = { initialDelayMs: 40, mediaIntervalMs: 120, afterMediaPauseMs: 50 };
    const jid = '51900000031@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Cliente Muestras' });

    wa.processBufferedCustomerTurn(jid, jid, 'MUESTRA', 'Cliente Muestras');
    await wa.chatLocks.get(jid);

    assert.equal(sent.length, 6, `Esperaba 5 imágenes + 1 cierre, llegaron ${sent.length}`);
    for (let i = 0; i < 5; i++) {
      assert.equal(sent[i].hasImage, true);
      if (i > 0) assert.ok(sent[i].at - sent[i - 1].at >= 90);
    }
    assert.equal(
      sent[0].caption,
      '📘 Aquí puedes ver cómo se explican los temas en el libro, con ilustraciones y ejemplos. Te comparto cinco páginas.'
    );
    assert.equal(
      sent[5].text,
      'Con la guía puedes empezar a formar frases sencillas y luego practicar inglés para situaciones como pedir comida o tomar un taxi. 📘\n\nEl PDF y las *200 tarjetas de frases de regalo* cuestan *S/10 en total*.\n\n¿Te paso el QR de Yape para comprarlo o te quedó alguna duda sobre lo que incluye? 😊'
    );
    const chat = getOrCreateChat(jid);
    assert.ok(chat.crm.lastSamplesSentAt > 0, 'Debe registrar lastSamplesSentAt al completar las 5 muestras');
    const mediaIds = chat.messages.filter((m) => m.fromMe && m.mediaId).map((m) => m.mediaId);
    assert.deepEqual(mediaIds, [
      'Muestra_Capi_p018_Conoce_al_Profesor_Capi',
      'Muestra_Capi_p028_Pronombres',
      'Muestra_Capi_p041_Sustantivos_Contables',
      'Muestra_Capi_p048_Articulos',
      'Muestra_Capi_p059_Adjetivos'
    ]);

    // Natural affirmative "Sí" right after closing asking "¿Te paso el QR de Yape?" -> sends QR WITHOUT keyword!
    sent.length = 0;
    wa.processBufferedCustomerTurn(jid, jid, 'Sí', 'Cliente Muestras');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true, 'Debe adjuntar Aula_Prime_QR_Yape.png al responder "Sí" al cierre');
    assert.equal(sent[0].caption, FIXED_BOOK_PAYMENT_MESSAGES.QR);
    assert.ok(!sent[0].caption.includes('934 468 688'), 'Flujo principal de QR no debe repetir el número salvo que lo pida');

    // Number fallback ONLY when customer asks for number or QR doesn't load
    sent.length = 0;
    wa.processBufferedCustomerTurn(jid, jid, 'No me carga el QR, dame el número de Yape', 'Cliente Muestras');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, false);
    assert.equal(sent[0].text, FIXED_BOOK_PAYMENT_MESSAGES.NUMBER_FALLBACK);
    assert.ok(sent[0].text.includes('934 468 688'));

    // Topic change interrupts pending samples immediately
    const jidAbort = '51900000032@s.whatsapp.net';
    getOrCreateChat(jidAbort, { name: 'Cliente Interrumpe' });
    wa.testTimingOverrides = { initialDelayMs: 30, mediaIntervalMs: 280, afterMediaPauseMs: 50 };
    sent.length = 0;
    wa.processBufferedCustomerTurn(jidAbort, jidAbort, 'quiero ver por dentro', 'Cliente Interrumpe');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(sent.length, 1, 'Solo imagen 1 antes de interrumpir');
    wa.abortActiveSequence(jidAbort, 'cambio_tema');
    await wa.chatLocks.get(jidAbort);
    assert.equal(sent.length, 1, 'No debe enviar imágenes 2..5 ni cierre al interrumpir');
    pass('3. 5 muestras + nuevo cierre QR + "Sí" natural + respaldo por número + interrupción', 'secuencia ordenada, cierre actualizado, QR sin nombre y cancelación inmediata');
  }

  // 4. 60-minute silence follow-up:
  //    4A: After samples -> single message WITH Aula_Prime_QR_Yape.png + S/10, max 1 follow-up
  //    4B: After general info -> text-only gentle follow-up
  //    4C: Unreadable / incompatible incoming event CANCELS pending follow-up!
  //    4D: Open payment verification or agreed hour or >24h window respected!
  {
    const { wa, sent } = createMockWhatsApp();
    const baseNow = Date.now();

    // 4A: Received samples, went silent 61 minutes -> gets 1 message + QR image
    const jidSamples = '51900000041@s.whatsapp.net';
    getOrCreateChat(jidSamples, { name: 'Silencio Muestras' });
    appendMessage(jidSamples, { fromMe: false, text: 'MUESTRA', timestamp: baseNow - 70 * 60 * 1000 });
    appendMessage(jidSamples, { fromMe: true, isAi: true, text: 'Cierre tras muestras', timestamp: baseNow - 61 * 60 * 1000 });
    updateChatCrm(jidSamples, { stage: 'interested', lastSamplesSentAt: baseNow - 61 * 60 * 1000 });

    // 4B: General info only, went silent 61 minutes -> gets text-only follow-up
    const jidGeneral = '51900000042@s.whatsapp.net';
    getOrCreateChat(jidGeneral, { name: 'Silencio General' });
    appendMessage(jidGeneral, { fromMe: false, text: 'Hola', timestamp: baseNow - 70 * 60 * 1000 });
    appendMessage(jidGeneral, { fromMe: true, isAi: true, text: 'Entrada general', timestamp: baseNow - 61 * 60 * 1000 });
    updateChatCrm(jidGeneral, { stage: 'interested', lastSamplesSentAt: 0 });

    // 4C: Received samples, went silent, THEN sent an incompatible/unreadable WhatsApp event -> MUST CANCEL follow-up!
    const jidUnreadable = '51900000043@s.whatsapp.net';
    getOrCreateChat(jidUnreadable, { name: 'Evento Incompatible' });
    appendMessage(jidUnreadable, { fromMe: false, text: 'MUESTRA', timestamp: baseNow - 70 * 60 * 1000 });
    appendMessage(jidUnreadable, { fromMe: true, isAi: true, text: 'Cierre tras muestras', timestamp: baseNow - 65 * 60 * 1000 });
    updateChatCrm(jidUnreadable, { stage: 'interested', lastSamplesSentAt: baseNow - 65 * 60 * 1000 });
    // Simulate incompatible/empty message event arriving 20 min ago!
    await wa.handleIncomingUpsert(
      { key: { remoteJid: jidUnreadable, id: 'stub_evt_1', fromMe: false }, messageTimestamp: Math.floor((baseNow - 20 * 60 * 1000) / 1000), messageStubType: 2 },
      'notify'
    );

    // 4D: Outside 24h window -> MUST NOT send free-form follow-up!
    const jidOld = '51900000044@s.whatsapp.net';
    getOrCreateChat(jidOld, { name: 'Ventana 24h Expirada' });
    appendMessage(jidOld, { fromMe: false, text: 'Hola', timestamp: baseNow - 26 * 3600 * 1000 });
    appendMessage(jidOld, { fromMe: true, isAi: true, text: 'Entrada general', timestamp: baseNow - 25 * 3600 * 1000 });
    updateChatCrm(jidOld, { stage: 'interested' });

    // 4E: Customer asked to be messaged in 3 hours -> NOT sent at +61 min, SENT at +3h!
    const jidAgreed = '51900000045@s.whatsapp.net';
    getOrCreateChat(jidAgreed, { name: 'Hora Acordada' });
    appendMessage(jidAgreed, { fromMe: false, text: 'Escríbeme en 3 horas por favor', timestamp: baseNow - 62 * 60 * 1000 });
    appendMessage(jidAgreed, { fromMe: true, isAi: true, text: 'Listo, te escribo a esa hora', timestamp: baseNow - 61 * 60 * 1000 });
    const agreedTarget = baseNow + 2 * 3600 * 1000;
    updateChatCrm(jidAgreed, { stage: 'interested', followUpScheduledAt: agreedTarget });

    const test4Jids = new Set([jidSamples, jidGeneral, jidUnreadable, jidOld, jidAgreed]);
    await wa.checkAutoFollowUps(baseNow);
    const sent4A = sent.filter((m) => test4Jids.has(m.jid));
    assert.equal(sent4A.length, 2, `Debían enviarse exactamente 2 seguimientos (muestras+QR y general), fueron ${sent4A.length}`);

    const msgSamples = sent4A.find((m) => m.jid === jidSamples);
    assert.ok(msgSamples, 'Debe enviar seguimiento al cliente de muestras');
    assert.equal(msgSamples.hasImage, true, 'Seguimiento tras muestras DEBE incluir Aula_Prime_QR_Yape.png');
    assert.equal(
      msgSamples.caption,
      '¡Hola! 😊 ¿Te sirvieron las páginas que te mandé? Si algo no te quedó claro sobre la guía o cómo recibirla, te ayudo por aquí.\n\nSi ya te animaste a comprar, te dejo el QR de Yape. El libro y las *200 tarjetas de regalo* cuestan *S/10 en total*. 📘'
    );

    const msgGeneral = sent4A.find((m) => m.jid === jidGeneral);
    assert.ok(msgGeneral, 'Debe enviar seguimiento al cliente de consulta general');
    assert.equal(msgGeneral.hasImage, false, 'Seguimiento de consulta general es solo texto');
    assert.equal(
      msgGeneral.text,
      '¡Hola! 😊 ¿Te quedó alguna duda sobre la guía del Profesor Capi o te gustaría ver unas páginas antes de decidir?'
    );

    assert.equal(sent4A.some((m) => m.jid === jidUnreadable), false, 'Evento entrante incompatible DEBE cancelar el seguimiento pendiente');
    assert.equal(sent4A.some((m) => m.jid === jidOld), false, 'Fuera de ventana de 24h NO debe enviar texto libre');
    assert.equal(sent4A.some((m) => m.jid === jidAgreed), false, 'Con hora acordada NO debe enviarse antes de la hora pactada');

    // Second check 2 hours later -> NO duplicate for 4A/4B, AND 4E fires at exact agreed hour!
    sent.length = 0;
    await wa.checkAutoFollowUps(agreedTarget + 1000);
    const sent4B = sent.filter((m) => test4Jids.has(m.jid));
    assert.equal(sent4B.length, 1, 'Solo debe dispararse el de hora acordada y nunca duplicar los anteriores');
    assert.equal(sent4B[0].jid, jidAgreed);

    // Third check -> 0 sent for these 5 chats (max 1 follow-up per inquiry, sequence ends)
    sent.length = 0;
    await wa.checkAutoFollowUps(agreedTarget + 90 * 60 * 1000);
    const sent4C = sent.filter((m) => test4Jids.has(m.jid));
    assert.equal(sent4C.length, 0, 'Máximo 1 seguimiento por consulta; luego finaliza la secuencia');
    pass('4. Seguimiento 60 min (QR tras muestras, general, cancelación evento incompatible, 24h y hora acordada)', 'todas las reglas de silencio verificadas');
  }

  // 5. Full Buyer Lifecycle: pending receipt (5-10m follow-up, no duplicate reset) -> Book delivery ->
  //    Mapas promo 5-10 min (new exact template, no keyword needed!) -> 5h expiry preserved on retry ->
  //    Mapas QR S/6 -> Mapas delivery with ACCESO_MAPAS -> Expired promo & late vs on-time payment
  {
    const { wa, sent } = createMockWhatsApp();
    const jid = '51900000051@s.whatsapp.net';
    getOrCreateChat(jid, { name: 'Compradora Completa' });

    // Non-buyer blocked from Mapas
    wa.processBufferedCustomerTurn(jid, jid, '¿Cuánto cuestan los Mapas Mentales?', 'Compradora Completa');
    await wa.chatLocks.get(jid);
    assert.equal(sent[0].text, FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE);
    assert.ok(!sent[0].text.includes('S/6') && !sent[0].text.includes('S/12'));

    // Open Book order + receipt #1 + duplicate receipt #2
    const bookRes = createOrReuseOpenOrder({ jid, chatName: 'Compradora Completa', sku: 'LIBRO_CAPI', config });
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
    const firstRcptAt = rBook1.order.firstReceiptAt;
    const firstFollowUpAt = rBook1.order.receiptFollowUpScheduledAt;
    assert.ok(firstFollowUpAt - firstRcptAt >= RECEIPT_FOLLOWUP_DELAY_MIN_MS && firstFollowUpAt - firstRcptAt <= RECEIPT_FOLLOWUP_DELAY_MAX_MS);

    const rBook2 = recordReceiptAndEvaluate({
      jid,
      chatName: 'Compradora Completa',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 10.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: '26/11/2026 13:02',
        referencia_visible: 'BK-901',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(rBook2.order.receiptFollowUpScheduledAt, firstFollowUpAt, 'Duplicado no reinicia seguimiento de comprobante');

    // Silence follow-up MUST NOT fire while payment verification is open!
    appendMessage(jid, { fromMe: true, isAi: true, text: FIXED_RECEIPT_MESSAGES.LEGIBLE, timestamp: firstRcptAt + 1000 });
    updateChatCrm(jid, { stage: 'quoted' });
    sent.length = 0;
    const blockedSilence = await wa.checkAutoFollowUps(firstRcptAt + 90 * 60 * 1000);
    assert.equal(sent.some((m) => m.jid === jid), false, 'NO debe enviar seguimiento de silencio con verificación de pago abierta');

    // Run receipt follow-up while still EN_REVISION
    const job1 = await wa.runScheduledJobs(firstFollowUpAt + 1000);
    assert.equal(job1.receiptFollowUps, 1);
    assert.equal(sent[0].text, FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW);

    // Operator reconciles and delivers Book S/10
    reconcileOrderByOperator({ orderId: bookRes.order.id, txRef: 'BK-901' });
    sent.length = 0;
    await wa.deliverConfirmedOrder(getOrderById(bookRes.order.id));
    assert.ok(sent[0].text.includes(libroLink) && !sent[0].text.includes(mapasLink));

    // Mark delivered -> auto-schedules Mapas promo 5-10 min later
    const deliveredBook = markOrderDeliveredManually(bookRes.order.id, 'ACK entrega');
    const offerDelay = deliveredBook.mapsOfferScheduledAt - deliveredBook.deliveredAt;
    assert.ok(offerDelay >= MAPAS_OFFER_DELAY_MIN_MS && offerDelay <= MAPAS_OFFER_DELAY_MAX_MS);

    // Access issue blocks promo until resolved
    markOrderAccessIssue(jid, true, 'Me pide permiso');
    sent.length = 0;
    assert.equal((await wa.runScheduledJobs(deliveredBook.mapsOfferScheduledAt + 1000)).mapasSent, 0);
    markOrderAccessIssue(jid, false, 'Resuelto');

    // Auto-send Mapas promo with NEW exact template
    const offerSendTime = deliveredBook.mapsOfferScheduledAt + 2000;
    const offerJob = await wa.runScheduledJobs(offerSendTime);
    assert.equal(offerJob.mapasSent, 1);
    assert.equal(sent[0].hasImage, true);
    assert.ok(sent[0].caption.includes('🎉 ¡Por tu compra del libro tienes acceso a una promoción del Profesor Capi!'));
    assert.ok(sent[0].caption.includes('⏳ Tu promoción dura *5 horas* y vence el *'));
    assert.ok(sent[0].caption.includes('¿Quieres ver una muestra o te paso los datos para comprar los mapas? 😊'));

    const updatedBook = getOrderById(bookRes.order.id);
    const originalExpiresAt = updatedBook.mapsOfferExpiresAt;
    const originalExpiresLabel = updatedBook.mapsOfferExpiresLabel;
    assert.equal(originalExpiresAt, offerSendTime + MAPAS_PROMO_VALIDITY_MS);

    // Retry 45 min later preserves EXACT original expiry
    sent.length = 0;
    await wa.sendPrivateMapasOffer(jid, bookRes.order.id, { force: true, now: offerSendTime + 45 * 60 * 1000 });
    assert.equal(getOrderById(bookRes.order.id).mapsOfferExpiresAt, originalExpiresAt);
    assert.ok(sent[0].caption.includes(originalExpiresLabel));

    // Customer replies naturally "pásame los datos para comprar" -> sends QR Yape for S/6!
    sent.length = 0;
    wa.processBufferedCustomerTurn(jid, jid, 'Pásame los datos para comprar', 'Compradora Completa');
    await wa.chatLocks.get(jid);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].hasImage, true, 'Compra de mapas debe adjuntar Aula_Prime_QR_Yape.png');
    assert.equal(sent[0].caption, FIXED_MAPAS_MESSAGES.PAYMENT_YAPE);

    // Reconcile Mapas S/6 and deliver with ACCESO_MAPAS
    const mapasOrd = canAccessMapasOffer(jid, config, offerSendTime + 10 * 60 * 1000).mapasOrder;
    reconcileOrderByOperator({ orderId: mapasOrd.id, txRef: 'MP-906' });
    sent.length = 0;
    await wa.deliverConfirmedOrder(getOrderById(mapasOrd.id));
    assert.ok(sent[0].text.includes(mapasLink) && !sent[0].text.includes(libroLink));

    // Expired Mapas promo: blocks S/6 quote, preserves S/6 if paid before expiry, sends late payment to human review
    const jidExp = '51900000052@s.whatsapp.net';
    const jidOnTime = '51900000053@s.whatsapp.net';
    getOrCreateChat(jidExp, { name: 'Vencido' });
    getOrCreateChat(jidOnTime, { name: 'A Tiempo' });
    const pastOfferSentAt = Date.now() - MAPAS_PROMO_VALIDITY_MS - 10 * 60 * 1000;

    const b1 = createOrReuseOpenOrder({ jid: jidExp, chatName: 'Vencido', sku: 'LIBRO_CAPI', config });
    reconcileOrderByOperator({ orderId: b1.order.id, txRef: 'EXPB-1' });
    markOrderDeliveredManually(b1.order.id, 'ACK');
    await wa.sendPrivateMapasOffer(jidExp, b1.order.id, { now: pastOfferSentAt });

    sent.length = 0;
    wa.processBufferedCustomerTurn(jidExp, jidExp, 'Quiero comprar los mapas mentales', 'Vencido');
    await wa.chatLocks.get(jidExp);
    assert.equal(sent[0].text, FIXED_MAPAS_MESSAGES.EXPIRED);

    const lateMovAt = Date.now() - 2 * 60 * 1000;
    registerOfficialMovement({ source: 'yape', txRef: 'LATE-999', amountCents: 600, receivedAt: lateMovAt });
    const lateRcpt = recordReceiptAndEvaluate({
      jid: jidExp,
      chatName: 'Vencido',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 6.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: new Date(lateMovAt - 5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '),
        referencia_visible: 'LATE-999',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(lateRcpt.autoConfirmed, false);
    assert.equal(lateRcpt.classification, 'PAGO_TARDIO_MAPAS');

    const b2 = createOrReuseOpenOrder({ jid: jidOnTime, chatName: 'A Tiempo', sku: 'LIBRO_CAPI', config });
    reconcileOrderByOperator({ orderId: b2.order.id, txRef: 'ONTB-2' });
    markOrderDeliveredManually(b2.order.id, 'ACK');
    await wa.sendPrivateMapasOffer(jidOnTime, b2.order.id, { now: pastOfferSentAt });
    const onTimeMovAt = getOrderById(b2.order.id).mapsOfferExpiresAt - 15 * 60 * 1000;
    registerOfficialMovement({ source: 'yape', txRef: 'ONT-999', amountCents: 600, receivedAt: onTimeMovAt });
    const onTimeRcpt = recordReceiptAndEvaluate({
      jid: jidOnTime,
      chatName: 'A Tiempo',
      ocr: {
        tipo: 'yape',
        importe_visible: 'S/ 6.00',
        moneda_visible: 'PEN',
        fecha_hora_visible: new Date(onTimeMovAt - 5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '),
        referencia_visible: 'ONT-999',
        destino_ultimos_digitos_visibles: '688',
        estado_visible: 'Exitoso',
        legibilidad: 'alta'
      },
      config
    });
    assert.equal(onTimeRcpt.autoConfirmed, true);
    assert.equal(onTimeRcpt.classification, 'CONCILIADO_AUTO');
    pass('5. Ciclo completo pagos/entregas/Mapas 5h/vencimiento/QR S/6', 'comprobante, libro, oferta 5-10 min, QR S/6, vencimiento sin reinicio y entrega ACCESO_MAPAS OK');
  }

  // 6. Live Gemini Model Verification (Active model + first-reply image guarantee + Vision OCR!)
  if (aiSettings.apiKey) {
    const liveAi = await generateAIReply({
      config,
      history: [],
      userMessage: 'Ya tengo nivel B1 y quiero practicar conversación oral, ¿este libro me certifica?',
      senderName: 'Prueba Live',
      includeCrm: true,
      availableMedia: [
        { id: WELCOME_CONTENT_MEDIA_ID },
        { id: SALES_PRICE_MEDIA_ID },
        { id: 'Aula_Prime_QR_Yape' },
        { id: 'Muestra_Capi_p018_Conoce_al_Profesor_Capi' }
      ],
      alreadySentCard: false,
      alreadyGreeted: false,
      isFirstBotReply: true,
      mapasEligible: false
    });
    assert.ok(liveAi.replyText && liveAi.replyText.length > 20, 'IA debe devolver respuesta útil');
    assert.ok(!liveAi.replyText.includes('drive.google'), 'Nunca filtrar enlaces de Drive');
    assert.ok(!liveAi.replyText.includes('S/6') && !liveAi.replyText.includes('S/12'), 'Nunca revelar precios de Mapas a prospecto');
    assert.ok(!liveAi.replyText.includes('[[CRM:'), 'Tag interno CRM debe limpiarse de la respuesta visible');

    // End-to-end WhatsAppManager test: brand-new open doubt going straight to AI MUST attach an image on 1st reply!
    const { wa: waAiFirst, sent: sentAiFirst } = createMockWhatsApp();
    const jidAiFirst = '51900000061@s.whatsapp.net';
    getOrCreateChat(jidAiFirst, { name: 'Duda Abierta 1er Mensaje' });
    waAiFirst.processBufferedCustomerTurn(
      jidAiFirst,
      jidAiFirst,
      'Mi hijo tiene 13 años y está en colegio, ¿este material le ayuda a mejorar sus bases?',
      'Duda Abierta 1er Mensaje'
    );
    await waAiFirst.chatLocks.get(jidAiFirst);
    assert.equal(sentAiFirst.length, 1);
    assert.equal(sentAiFirst[0].hasImage, true, 'Primera respuesta procesada por IA SIEMPRE debe incluir imagen de referencia');
    assert.ok(sentAiFirst[0].caption.length > 20, 'La respuesta de IA debe acompañar como pie de imagen');

    const qrBuf = fs.readFileSync(resolveMediaByIdOrFile(YAPE_QR_MEDIA_FILE).absPath);
    const liveVision = await analyzeReceiptImageWithGemini({ config, imageBuffer: qrBuf, mimeType: 'image/png' });
    assert.equal(liveVision.ok, true, 'OCR Vision debe responder JSON válido');
    assert.equal(liveVision.ocr.pago_confirmado, undefined, 'OCR nunca debe incluir pago_confirmado');
    pass(
      '6. Verificación en vivo IA (texto + 1ra imagen garantizada en duda abierta + CRM + Vision OCR)',
      `texto=${liveAi.modelUsed} (${liveAi.latencyMs}ms) · vision=${liveVision.modelUsed}`
    );
  }

  // 7. Live Groq API Verifier + Model Picker + Cross-provider OCR Compatibility
  if (process.env.GROQ_API_KEY) {
    const groqDiscovery = await listAvailableModels({
      apiKey: process.env.GROQ_API_KEY,
      provider: 'groq',
      verifyLive: true
    });
    assert.equal(groqDiscovery.ok, true, 'Detección de modelos Groq debe responder ok=true');
    assert.equal(groqDiscovery.provider, 'groq');
    assert.ok(groqDiscovery.verifiedCount >= 2, 'Debe verificar en vivo al menos 2 modelos de chat de Groq');
    assert.ok(
      groqDiscovery.models.every((m) => !/whisper|orpheus|prompt-guard|safeguard/i.test(m.id)),
      'Debe filtrar modelos no-chat (whisper, orpheus, guard)'
    );

    const groqConn = await testAiConnection({
      apiKey: process.env.GROQ_API_KEY,
      provider: 'groq',
      model: groqDiscovery.recommendedModel,
      allowFailover: true
    });
    assert.equal(groqConn.ok, true, 'Prueba de conexión Groq debe pasar');

    // Verify Gemini Vision OCR still works even when chat provider is set to Groq!
    const groqConfig = { ...config, aiProvider: 'groq', openaiModel: groqDiscovery.recommendedModel };
    const qrBuf = fs.readFileSync(resolveMediaByIdOrFile(YAPE_QR_MEDIA_FILE).absPath);
    const ocrUnderGroq = await analyzeReceiptImageWithGemini({ config: groqConfig, imageBuffer: qrBuf, mimeType: 'image/png' });
    assert.equal(ocrUnderGroq.ok, true, 'Vision OCR con Gemini debe seguir operativo aunque el chat use Groq');
    pass(
      '7. Verificador en vivo de Groq (detección, selección, prueba y OCR compatible)',
      `recomendado=${groqDiscovery.recommendedModel} (${groqDiscovery.verifiedCount} operativos · prueba ${groqConn.latencyMs}ms)`
    );
  }

  console.log(`\n🎉 TODAS LAS PRUEBAS PASARON (${results.length}/${results.length})`);
} finally {
  flushChatsSync();
  if (backupOrders !== null) fs.writeFileSync(ORDERS_PATH, backupOrders, 'utf8');
  if (backupChats !== null) fs.writeFileSync(CHATS_PATH, backupChats, 'utf8');
}
