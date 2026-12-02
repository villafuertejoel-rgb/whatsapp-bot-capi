import fs from 'node:fs';
import path from 'node:path';
import EventEmitter from 'node:events';
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
  downloadMediaMessage,
  generateMessageIDV2
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  AUTH_DIR,
  DEFAULT_ANTIBAN,
  BLOCKED_PUBLIC_MEDIA_KEYS,
  loadConfig,
  loadChats,
  flushChatsSync,
  appendMessage,
  markMessageDelivered,
  getOrCreateChat,
  getChatByJid,
  setChatAiPaused,
  updateChatCrm,
  formatPhoneFromJid,
  evaluateSchedule,
  evaluateAgentControlDecision,
  isChatExcludedFromBot,
  isExplicitCustomerInquiry,
  evaluateKeywordRules,
  resolveMediaFilePath,
  resolveMediaByIdOrFile,
  resolvePrivateLinks,
  resolveAuthorizedPaymentDetails
} from './storage.js';
import { generateAIReply, analyzeReceiptImageWithGemini, transcribeVoiceNoteWithGroq, resolveAiSettings } from './ai.js';
import {
  WELCOME_CONTENT_MEDIA_FILE,
  WELCOME_CONTENT_MEDIA_ID,
  SALES_PRICE_MEDIA_FILE,
  SALES_PRICE_MEDIA_ID,
  MAPAS_PROMO_MEDIA_FILE,
  MAPAS_PROMO_MEDIA_ID,
  MAPAS_SAMPLE_MEDIA_FILE,
  MAPAS_SAMPLE_MEDIA_ID,
  YAPE_QR_MEDIA_FILE,
  YAPE_QR_MEDIA_ID,
  VIDEO_DEMO_MEDIA_FILE,
  VIDEO_DEMO_MEDIA_ID,
  LIBRO_5_SAMPLE_FILES,
  TARJETAS_SAMPLE_FILES,
  MAPAS_INITIAL_SAMPLE_FILES,
  MAPAS_EXTRA_SAMPLE_FILES,
  PRIVATE_MEDIA_IDS,
  BLOCKED_INTERNAL_MEDIA_IDS,
  FIXED_BOOK_PAYMENT_MESSAGES,
  FIXED_RECEIPT_MESSAGES,
  FIXED_MAPAS_MESSAGES,
  buildMapasOfferMessage,
  buildDeliveryMessage,
  randomBetweenMs,
  canAccessMapasOffer,
  createOrReuseOpenOrder,
  findOpenOrdersByJid,
  findPaymentReviewByJid,
  getReceiptByMessageId,
  lookupWebOrderReference,
  markOrderPaymentInReview,
  recordReceiptAndEvaluate,
  reserveOrderDelivery,
  markOrderDeliverySent,
  markOrderDeliveredByMsgId,
  markOrderDeliveryError,
  reserveMapasOfferExpiry,
  markOrderMapsOfferSent,
  markOrderReceiptFollowUpSent,
  openDuePaymentReviewAlerts,
  getDueScheduledOrders,
  markOrderAccessIssue,
  getOrdersByJid,
  getOrderById
} from './orders.js';
import { loadCatalog, loadMediaRegistry, recordUnresolvedQuestion } from './knowledge.js';
import { assignVideoAbVariant } from './practice.js';
import { syncContactAndThreadToNeon } from './db.js';
import {
  getAdAttribution, getObservedDeliveryAt, normalizeProviderTimestamp, recordSalesDelivery, recordSalesEvent
} from './sales-telemetry.js';
import {
  FOLLOW_UP_VIDEO_TEXT,
  canSendAulaPrimeOutreach,
  resolveAulaPrimeOutreachTurn,
  resolveGroupMembershipConfirmation,
  resolveSilenceFollowUp
} from './sales-outreach.js';
import {
  AFFIRMATIVE, SAMPLE_REQUEST, YAPE_NUMBER_REQUEST, AUDIO_NEEDED, SALES_COPY,
  bookPrice, buildWebDoubtReply, detectCallbackRequest, detectWebIngress,
  extractPreferredSchedule, identifySalesSteps, isSafeSalesModelText,
  isSampleRequest, resolveEffectiveBotMode, sampleSteps, soles
} from './sales-turn.js';

function getImageMimeType(filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

function isVideoMediaPath(filePath = '') {
  return path.extname(String(filePath)).toLowerCase() === '.mp4';
}

function isBlockedPublicMedia(idOrFile = '') {
  const raw = String(idOrFile || '').trim();
  if (!raw) return false;
  const base = path.basename(raw);
  const noExt = base.replace(/\.[^.]+$/, '');
  const lower = noExt.toLowerCase();
  const upper = noExt.toUpperCase();
  return (
    BLOCKED_PUBLIC_MEDIA_KEYS.has(lower) ||
    BLOCKED_PUBLIC_MEDIA_KEYS.has(base.toLowerCase()) ||
    BLOCKED_INTERNAL_MEDIA_IDS.has(upper) ||
    BLOCKED_INTERNAL_MEDIA_IDS.has(lower) ||
    /arturo_vera|majo_consejos|patitas_anuncio|sin_reconciliar|referencias_externas/i.test(raw)
  );
}

function normalizeSimpleText(rawText = '') {
  return String(rawText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¡!¿?.,;:"'()\[\]{}«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasConcreteBookDoubt(rawText = '') {
  const norm = normalizeSimpleText(rawText);
  if (!norm) return false;
  // Exact Meta prefilled message should get the clean general ad entry
  if (norm.includes('hola quiero informacion sobre los apuntes de ingles del profesor capi') && norm.length < 95) {
    return false;
  }
  const doubtTokens = [
    'audio', 'video', 'clase', 'fisic', 'impres', 'papel',
    'plin', 'bcp', 'bbva', 'interbank', 'tarjeta', 'efectivo', 'paypal',
    'descuent', 'rebaja', 'b1', 'b2', 'c1', 'examen', 'certific',
    'hablar fluido', 'conversacion', 'pronunciacion', 'avanzad', 'intermed',
    '12 tiempos', 'tiempos verbales', 'ejercic', 'sopas', 'bono',
    '200 frases', '200 tarjetas', 'computadora', 'tablet',
    'indice', 'temas', 'nombre de quien', 'titular', 'garantia',
    'sirve para', 'me sirve', 'explica', 'como se usa'
  ];
  return doubtTokens.some((tok) => norm.includes(tok));
}

const NON_VISUAL_RULE_IDS = new Set(['kw_handoff', 'kw_who_are_you', 'kw_yape_number', 'kw_think_about_it']);

function hasBotSentAnyMedia(chat) {
  if (!chat) return false;
  if (Number(chat.crm?.firstVisualSentAt) > 0) return true;
  const msgs = Array.isArray(chat.messages) ? chat.messages : [];
  return msgs.some((m) => m.fromMe && Boolean(m.mediaUrl || m.mediaId));
}

function isFirstBotReplyToProspect(chat) {
  if (!chat) return true;
  if (hasBotSentAnyMedia(chat)) return false;
  const msgs = Array.isArray(chat.messages) ? chat.messages : [];
  const priorAiBotReplies = msgs.filter((m) => m.fromMe && m.isAi);
  return priorAiBotReplies.length === 0;
}

function detectCustomerGoal(normText = '') {
  if (!normText) return '';
  if (/\b(no se nada|desde cero|empezando desde cero|estoy en cero|principiante)\b/.test(normText)) return 'cero';
  if (/\b(no puedo armar oraciones|armar oraciones|juntar palabras|se algunas palabras|armar frases)\b/.test(normText)) return 'armar_oraciones';
  if (/\b(viajar|para un viaje|viaje|aeropuerto|turismo)\b/.test(normText)) return 'viajar';
  if (/\b(trabajo|trabajar|oficina|laboral|entrevista)\b/.test(normText)) return 'trabajo';
  if (/\b(b1|intermedio)\b/.test(normText)) return 'b1';
  if (/\b(a1|a2|de que nivel|que nivel)\b/.test(normText)) return 'a1_a2';
  return '';
}

export function detectSpecificTopicSample(normText = '') {
  if (!normText) return null;
  if (/\b(pedir comida|comida|restaurante|menu|mesero|ordenar comida|pag 296|pagina 296)\b/.test(normText)) {
    return {
      ref: 'CAPI_LIBRO:p296',
      mediaId: 'libro_p296',
      mediaFile: '05_Capi_p296_Frases_para_pedir_comida.jpg',
      topicLabel: 'pedir comida en viajes y restaurantes',
      replyText:
        '¡Sí, claro! 😊 Justo en la *pág. 296* trae frases prácticas listas para pedir comida en restaurante y moverte en viajes (como pedir la carta, ordenar tu plato o pedir la cuenta). Te paso esa página real para que veas qué fácil se entiende.\n\n¿Te gustaría ver las demás páginas o tienes otra duda sobre el libro?'
    };
  }
  if (/\b(12 tiempos|tiempos verbales|pasado presente futuro|pag 122|pagina 122)\b/.test(normText)) {
    return {
      ref: 'CAPI_LIBRO:p122',
      mediaId: 'libro_p122',
      mediaFile: '04_Capi_p122_Tabla_12_tiempos_verbales.jpg',
      topicLabel: 'tabla de los 12 tiempos verbales',
      replyText:
        'Sí 😊 En la *pág. 122* tienes la tabla comparativa de los *12 tiempos verbales* explicada en español con ejemplos claros para armar oraciones sin enredarte. Te comparto esa página para que la veas.\n\n¿Te gustaría ver más páginas o prefieres que te pase el QR de Yape?'
    };
  }
  if (/\b(articulos|a an the|pag 48|pagina 48)\b/.test(normText)) {
    return {
      ref: 'CAPI_LIBRO:p048',
      mediaId: 'libro_p048',
      mediaFile: '02_Capi_p048_Articulos_ilustrados.jpg',
      topicLabel: 'artículos a, an y the',
      replyText:
        'Claro 😊 Mira cómo se explican los artículos *a, an y the* en la *pág. 48* con dibujos y ejemplos cortos para no confundirlos.\n\n¿Te gustaría ver más páginas o tienes alguna duda sobre el material?'
    };
  }
  if (/\b(adjetivos|adjectives|pag 59|pagina 59)\b/.test(normText)) {
    return {
      ref: 'CAPI_LIBRO:p059',
      mediaId: 'libro_p059',
      mediaFile: '03_Capi_p059_Adjetivos_ilustrados.jpg',
      topicLabel: 'adjetivos ilustrados',
      replyText:
        'Mira qué claro viene 😊 Aquí tienes la *pág. 59* con los adjetivos ilustrados y ejemplos del día a día.\n\n¿Quieres ver otras páginas o te paso el QR de Yape (*S/10*)?'
    };
  }
  return null;
}

export function detectSupportOrAccessHelp(normText = '') {
  if (!normText) return { isSupport: false, isIdentityConfusion: false };
  const isIdentityConfusion =
    /\b(son ustedes dos personas|dos personas que envian|son dos personas|me escribieron dos|dos personas distintas)\b/.test(
      normText
    );
  const isSupport =
    normText === 'acceso' ||
    /\b(me pide permiso|no puedo abrir|no se abrir|no se manejar estos equipos|no se manejar|debe explicarme|como lo abro|como abro el archivo|como abro el libro|donde esta el archivo|donde esta el libro|no encuentro el archivo|no descarga|no me abre|ayuda para abrir)\b/.test(
      normText
    );
  return { isSupport, isIdentityConfusion };
}

export function detectPostponementWithoutTime(normText = '') {
  if (!normText) return false;
  if (/\b(escribeme|escribe|hablame|avisame|contactame)\b/.test(normText)) return false;
  if (/\ba\s+las?\s+\d{1,2}\b|\ben\s+\d{1,2}\s*(hora|min)/.test(normText)) return false;
  return /^(manana|msnana|mnana|maniana|maana|luego|despues|mas tarde|otro dia|pasado manana|lo veo manana|manana lo veo|manana te aviso|luego te aviso|despues te escribo|mas adelante)$/.test(
    normText
  ) || /\b(msnana|mnana|maniana)\b/.test(normText);
}

export function detectPriceQuery(normText = '') {
  if (!normText) return false;
  return /\b(costo|csto|precio|cuanto cuesta|cuanto esta|kuanto sta|cuanto vale|cuanto es|cuanto sale|cual es el precio|valor del libro)\b/.test(
    normText
  );
}

export function detectBuyIntent(normText = '') {
  if (!normText) return false;
  return /\b(ya quiero comprar|quiero comprar|lo compro|lo quiero comprar|pase su yape|pasame el qr|dame el qr|enviame el qr|mandame el qr|quiero pagar|como pago|como lo compro|datos de pago|datos de yape|de cuanto es el yape|pasame tu yape|pasa el yape|quiero el qr)\b/.test(
    normText
  );
}

export function detectTarjetasSampleRequest(normText = '') {
  if (!normText) return false;
  return (
    /\b(tarjet\w*|bono|no lo traduzcas)\b/.test(normText) &&
    /\b(muestr\w*|ver|como son|ejempl\w*|pagin\w*|foto\w*|imagen\w*|ensen\w*|pas\w*|mand\w*|envi\w*)\b/.test(normText)
  );
}

export function detectVideoRequest(normText = '') {
  if (!normText) return false;
  return /\b(manda el video|mandame el video|pasame el video|enviame el video|tienes video|ver el video|quiero ver el video|video demo|un video del libro|video del libro)\b/.test(
    normText
  );
}

export function detectThirdPartyAssetRequest(normText = '') {
  if (!normText) return false;
  return /\b(video de la competencia|competencia que usas|arturo vera|ref_arturo|majo_consejos|ref_majo|patitas_anuncio|ref_patitas|video de majo|video de arturo|video de patitas)\b/.test(
    normText
  );
}

export function detectUnverifiedClaimsQuestion(normText = '') {
  if (!normText) return false;
  return /\b(clases en vivo|certificado c1|nivel c1|certificacion oficial|diploma oficial|profesor en vivo|clases por zoom|audio incluido|incluye audio)\b/.test(
    normText
  );
}

export function detectMapasConfusionQuestion(normText = '') {
  if (!normText) return false;
  return (
    /\b(mapas|mapa mental)\b/.test(normText) &&
    /\b(incluido|incluidos|estaban incluidos|venian incluidos|venia incluido|en el pago|en los 10|ya pague por)\b/.test(
      normText
    )
  );
}

export function detectYapeHolderQuestion(normText = '') {
  if (!normText) return false;
  return /\b(a nombre de quien|nombre de quien sale|nombre sale|titular del yape|titular de yape|quien es el titular|a nombre de que persona)\b/.test(
    normText
  );
}

export function detectPrintOrPdfQuestion(normText = '') {
  if (!normText) return false;
  return /\b(imprmir|imprimir(?:lo|la)?|es fisico|en papel|(?:es|formato) pdf|ver en el celular|abrir en el celular)\b/.test(
    normText
  );
}

export function detectBareGreeting(normText = '') {
  if (!normText) return false;
  return /^(hola+|holi+|holaa+|buenas|buenos dias|buenas tardes|buenas noches|hey|ola+|saludos)$/.test(normText);
}

export function detectClearLibroInfoRequest(normText = '', chatOrigin = '') {
  if (!normText) return false;
  if (/\b(apuntes de ingles del profesor capi|profesor capi|que trae el libro|que incluye el libro|que contiene el libro)\b/.test(normText)) {
    return true;
  }
  if (/^(info|inf|info xfa|info porfa|informacion|quiero informacion|quiero info|quiero inf|me das info)$/.test(normText)) {
    return true;
  }
  if (chatOrigin && chatOrigin !== 'directo' && /\b(info|informacion|libro|apuntes|ingles)\b/.test(normText)) {
    return true;
  }
  return false;
}

export function selectNextMapasSamples(chat = null, asksOtherSamples = false) {
  const sent = new Set((chat?.crm?.sentMapasSamples || []).map((s) => String(s).toLowerCase()));
  const initialPairs = [
    { id: 'mapas_p044', file: MAPAS_INITIAL_SAMPLE_FILES[0] },
    { id: 'mapas_p038', file: MAPAS_INITIAL_SAMPLE_FILES[1] }
  ];
  const extraPairs = [
    { id: 'mapas_p110', file: MAPAS_EXTRA_SAMPLE_FILES[0] },
    { id: 'mapas_p150', file: MAPAS_EXTRA_SAMPLE_FILES[1] }
  ];
  if (asksOtherSamples || sent.has('mapas_p044') || sent.has('mapas_p038')) {
    const unseenExtra = extraPairs.filter((p) => !sent.has(p.id));
    if (unseenExtra.length > 0) return unseenExtra;
    const unseenInit = initialPairs.filter((p) => !sent.has(p.id));
    if (unseenInit.length > 0) return unseenInit;
    return extraPairs;
  }
  return initialPairs;
}

export function detectFollowUpOptOut(normText = '') {
  if (!normText) return false;
  return /^(?:ya )?no me interesa(?: gracias)?$/.test(normText) || /\b(no me escriban|no me escribas|deja de escribir|dejen de escribir|dejen de escribirme|deja de escribirme|no quiero recibir mensajes|no enviar mensajes|no molestes|no molestar|no deseo nada|basta de mensajes|no volver a escribir|no escribas mas|numero equivocado|equivocado|no pedi esto|es spam|stop|cancelar mensajes|bloqueado)\b/.test(
    normText
  );
}

function hasExplicitResendMediaRequest(normText = '') {
  if (!normText) return false;
  return /\b(reenvia|reenviame|otra vez|de nuevo|nuevamente|no me llego|no cargo|no carga|manda de nuevo|pasa de nuevo|envia de nuevo|vuelve a enviar|volver a ver|pasa otra vez)\b/.test(
    normText
  );
}

function computeWordOverlapSimilarity(a = '', b = '') {
  const wordsA = new Set(normalizeSimpleText(a).split(' ').filter((w) => w.length >= 3));
  const wordsB = new Set(normalizeSimpleText(b).split(' ').filter((w) => w.length >= 3));
  if (!wordsA.size || !wordsB.size) return 0;
  let shared = 0;
  for (const w of wordsA) if (wordsB.has(w)) shared++;
  return shared / Math.max(wordsA.size, wordsB.size);
}

const KNOWN_SERVICE_OR_BOT_NAME_RE =
  /\b(yape|bcp|banco de credito|bbva|interbank|scotiabank|plin|izipay|niubiz|culqi|mercado pago|mercado libre|whatsapp|meta|facebook|instagram|tiktok|google|movistar|claro|entel|bitel|rappi|pedidosya|uber|didi|indrive|sunat|reniec|essalud|sedapal|enel|luz del sur|calidda|notificaciones|alertas|no responder|noreply|asistente virtual|canal oficial|servicio automatizado|bot)\b/;

const AUTOMATED_BOT_TEXT_RE =
  /\b(te yapeo|yapeaste|recibiste un yape|constancia de yapeo|constancia de operacion|recibiste un pago de|tu yapeo|bienvenido a yape|gracias por usar yape|gracias por comunicarte con yape|asistente virtual de yape|canal oficial de yape|tu codigo de verificacion|tu codigo de seguridad|codigo de un solo uso|no compartas este codigo|este es un mensaje automatico|no respondas a este mensaje|soy el asistente virtual|soy tu asistente virtual|bienvenido al canal oficial|elige una opcion|selecciona una opcion|digita el numero|responde con el numero|escribe menu para volver|volver al menu principal|para continuar selecciona|respuesta automatica|mensaje automatico|estamos fuera de horario de atencion|por favor selecciona una de las opciones|menu principal de yape|operacion realizada con exito)\b/;

export function detectAutomatedOrServiceSender({ senderName = '', chatName = '', text = '', rawMessage = null } = {}) {
  const unwrapped = rawMessage ? unwrapMessage(rawMessage) : null;
  if (
    unwrapped &&
    (unwrapped.buttonsMessage ||
      unwrapped.listMessage ||
      unwrapped.templateMessage ||
      unwrapped.interactiveMessage ||
      unwrapped.orderMessage ||
      unwrapped.productMessage)
  ) {
    return { isBot: true, reason: 'mensaje_interactivo_api_bot' };
  }

  const normSender = normalizeSimpleText(`${senderName || ''} ${chatName || ''}`);
  if (normSender && KNOWN_SERVICE_OR_BOT_NAME_RE.test(normSender)) {
    return { isBot: true, reason: `cuenta_oficial_o_bot (${normSender.slice(0, 40)})` };
  }

  const rawText = String(text || '');
  const normText = normalizeSimpleText(rawText);
  if (normText && AUTOMATED_BOT_TEXT_RE.test(normText)) {
    return { isBot: true, reason: 'patron_mensaje_automatico_o_banco' };
  }

  // Multi-option numbered IVR menu (e.g. "1. Consultar saldo\n2. Soporte")
  if (/(?:^|\n)\s*(?:1[.)\-\s]|1️⃣).{3,}\n\s*(?:2[.)\-\s]|2️⃣).{3,}/.test(rawText)) {
    return { isBot: true, reason: 'menu_numerado_automatico' };
  }

  return { isBot: false, reason: '' };
}

export function parseAgreedFollowUpTime(normText = '', now = Date.now()) {
  if (!normText) return 0;
  const asksLater = /\b(escribeme|escribe|hablame|avisa|avisame|contactame|mas tarde|luego|manana|en \d+)\b/.test(normText);
  if (!asksLater) return 0;

  // Pattern A: "en 2 horas" / "en 30 minutos"
  const rel = normText.match(/\ben\s+(\d{1,2})\s*(hora|horas|hr|hrs|minuto|minutos|min)\b/);
  if (rel) {
    const qty = Number(rel[1]);
    const isHour = rel[2].startsWith('h');
    const deltaMs = isHour ? qty * 3600 * 1000 : qty * 60 * 1000;
    if (deltaMs >= 5 * 60 * 1000 && deltaMs <= 23 * 3600 * 1000) {
      return now + deltaMs;
    }
  }

  // Pattern B: "a las 8 pm", "a las 19:30", "mañana a las 10 am"
  const tm = normText.match(/\ba\s+las?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m|de la manana|de la tarde|de la noche)?\b/);
  if (tm) {
    let hour = Number(tm[1]);
    const minute = tm[2] ? Number(tm[2]) : 0;
    const mer = (tm[3] || '').replace(/\s+/g, '');
    if ((mer === 'pm' || mer === 'delatarde' || mer === 'delanoche') && hour < 12) hour += 12;
    if ((mer === 'am' || mer === 'delamanana') && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const limaNow = new Date(now - 5 * 3600 * 1000);
      let targetUtc =
        Date.UTC(limaNow.getUTCFullYear(), limaNow.getUTCMonth(), limaNow.getUTCDate(), hour, minute, 0) +
        5 * 3600 * 1000;
      const saysTomorrow = /\bmanana\b/.test(normText);
      if (saysTomorrow || targetUtc <= now + 60 * 1000) {
        targetUtc += 24 * 3600 * 1000;
      }
      if (targetUtc > now && targetUtc - now <= 23.5 * 3600 * 1000) {
        return targetUtc;
      }
    }
  }
  return 0;
}

function hasRecentGreetingInChat(chat) {
  if (!chat) return false;
  if (Number(chat.crm?.greetedAt) > 0) return true;
  if (Array.isArray(chat.crm?.sentRuleIds) && chat.crm.sentRuleIds.includes('kw_ad_entry')) return true;
  const msgs = Array.isArray(chat.messages) ? chat.messages : [];
  return msgs.some(
    (m) =>
      m.fromMe &&
      typeof m.text === 'string' &&
      /\b(hola|bienvenid|buen[oa]s|gracias por escribir)\b/i.test(
        m.text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      )
  );
}

function stripLeadingGreeting(text = '') {
  const stripped = String(text || '')
    .replace(/^\s*¡?hola[!,.]*\s*(?:[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?\s*)*/iu, '')
    .trim();
  if (!stripped) return String(text || '').trim();
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

function buildContextualSampleClosing(defaultClosing = '', chat = null) {
  const goal = String(chat?.crm?.customerGoal || '').trim();
  const priceAlreadyKnown = Number(chat?.crm?.priceSharedAt) > 0;
  if (!goal && !priceAlreadyKnown) return defaultClosing;

  const firstSentenceMap = {
    viajar: 'Con la guía puedes repasar frases de aeropuerto, transporte y restaurantes para tu viaje. ✈️',
    trabajo: 'Con la guía puedes practicar frases y vocabulario de trabajo y consultar la tabla de tiempos cuando lo necesites. 📘',
    cero: 'Con la guía puedes empezar desde cero con pronombres, frases cortas y ejemplos ilustrados paso a paso. 📘',
    armar_oraciones: 'Con la guía puedes usar la gramática visual para juntar palabras en oraciones claras con ejercicios cortos. 📘',
    a1_a2: 'Con la guía puedes reforzar bases de *A1* y practicar situaciones cotidianas de *A2* como pedir comida o tomar un taxi. 📘',
    b1: 'Con la guía puedes repasar rápidamente los temas de gramática y frases cotidianas que quieras reforzar. 📘'
  };

  const firstLine =
    firstSentenceMap[goal] ||
    'Con la guía puedes empezar a formar frases sencillas y luego practicar inglés para situaciones como pedir comida o tomar un taxi. 📘';
  const lines = [firstLine];
  if (!priceAlreadyKnown) {
    lines.push('', 'El PDF y las *200 tarjetas de frases de regalo* cuestan *S/10 en total*.');
  }
  lines.push('', '¿Te paso el QR de Yape para comprarlo o te quedó alguna duda sobre lo que incluye? 😊');
  return lines.join('\n');
}

function unwrapMessage(message) {
  if (!message) return null;
  if (message.ephemeralMessage?.message) return unwrapMessage(message.ephemeralMessage.message);
  if (message.viewOnceMessage?.message) return unwrapMessage(message.viewOnceMessage.message);
  if (message.viewOnceMessageV2?.message) return unwrapMessage(message.viewOnceMessageV2.message);
  if (message.documentWithCaptionMessage?.message) return unwrapMessage(message.documentWithCaptionMessage.message);
  return message;
}

function extractMessageText(rawMessage) {
  const msg = unwrapMessage(rawMessage);
  if (!msg) return { text: '', isTextual: false };

  if (typeof msg.conversation === 'string' && msg.conversation.trim()) {
    return { text: msg.conversation.trim(), isTextual: true };
  }
  if (msg.extendedTextMessage?.text) {
    return { text: msg.extendedTextMessage.text.trim(), isTextual: true };
  }
  if (msg.buttonsResponseMessage?.selectedDisplayText) {
    return { text: msg.buttonsResponseMessage.selectedDisplayText.trim(), isTextual: true };
  }
  if (msg.listResponseMessage?.title) {
    return { text: msg.listResponseMessage.title.trim(), isTextual: true };
  }
  if (msg.templateButtonReplyMessage?.selectedDisplayText) {
    return { text: msg.templateButtonReplyMessage.selectedDisplayText.trim(), isTextual: true };
  }
  if (msg.imageMessage) {
    const caption = msg.imageMessage.caption?.trim();
    return {
      text: caption ? `[Imagen] ${caption}` : '[Imagen enviada]',
      isTextual: Boolean(caption)
    };
  }
  if (msg.videoMessage) {
    const caption = msg.videoMessage.caption?.trim();
    return {
      text: caption ? `[Video] ${caption}` : '[Video enviado]',
      isTextual: Boolean(caption)
    };
  }
  if (msg.documentMessage) {
    const caption = msg.documentMessage.caption?.trim();
    const fname = msg.documentMessage.fileName || 'archivo';
    return {
      text: caption ? `[Documento: ${fname}] ${caption}` : `[Documento: ${fname}]`,
      isTextual: Boolean(caption)
    };
  }
  if (msg.audioMessage) {
    return { text: '[Nota de voz / Audio]', isTextual: false };
  }
  if (msg.stickerMessage) {
    return { text: '[Sticker]', isTextual: false };
  }
  if (msg.contactMessage?.displayName) {
    return { text: `[Contacto: ${msg.contactMessage.displayName}]`, isTextual: false };
  }
  if (msg.locationMessage) {
    return { text: '[Ubicación compartida]', isTextual: false };
  }
  return { text: '', isTextual: false };
}

function normalizeTimestamp(ts) {
  if (!ts) return Date.now();
  const num = typeof ts === 'object' && typeof ts.toNumber === 'function' ? ts.toNumber() : Number(ts);
  if (!Number.isFinite(num) || num <= 0) return Date.now();
  return num < 1e12 ? num * 1000 : num;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const STAGE_ORDER = { new: 0, interested: 1, quoted: 2, won: 3, lost: 3 };

export class WhatsAppManager extends EventEmitter {
  constructor({ generateReply = generateAIReply } = {}) {
    super();
    this.sock = null;
    this.status = 'disconnected';
    this.statusMessage = 'Iniciando conexión con WhatsApp...';
    this.qrDataUrl = null;
    this.user = null;
    this.connectionSeq = 0;
    this.reconnectTimer = null;
    this.botSentIds = new Map();
    this.uiSentIds = new Map();
    this.chatLocks = new Map();
    this.incomingBuffers = new Map();
    this.chatTurnEpoch = new Map();
    this.activeSequences = new Map();
    this.recentDedupe = new Map();
    this.runningScheduledIds = new Set();
    this.testTimingOverrides = null;
    this.generateReply = generateReply;
    this.contactsMap = new Map();
    this.connectedAt = 0;
    this.wasConnectedOnce = false;
    this.reconnectAttempts = 0;
    // Anti-ban global pacing queue, warm-up counters & bot-to-bot loop circuit breaker
    this.globalSendChain = Promise.resolve();
    this.lastGlobalSendAt = 0;
    this.consecutiveSendsSinceBreak = 0;
    this.hourlySendTimestamps = [];
    this.dailyNewContacts = { dateKey: '', jids: new Set() };
    this.perChatBotReplyTimestamps = new Map();
    this.perChatLastBotSentAt = new Map();
    this.perChatRapidInboundStreak = new Map();
    this.perChatRecentIncoming = new Map();
    this.blockedBotsCount = 0;
    this.queuedGlobalSends = 0;
    this.followUpTimer = setInterval(() => this.checkAutoFollowUps(), 60000);
    this.schedulerTimer = setInterval(async () => {
      await this.runScheduledJobs().catch(() => {});
      this.retrySalesActions();
    }, 15000);
  }

  getAntiBanConfig(config = {}) {
    return { ...DEFAULT_ANTIBAN, ...(config?.antiBan || {}) };
  }

  getPeruDateKey(now = Date.now()) {
    const lima = new Date(now - 5 * 3600 * 1000);
    const yyyy = lima.getUTCFullYear();
    const mm = String(lima.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(lima.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  getAntiBanStats(now = Date.now()) {
    const cutoff = now - 3600 * 1000;
    this.hourlySendTimestamps = this.hourlySendTimestamps.filter((t) => t >= cutoff);
    const todayKey = this.getPeruDateKey(now);
    const dailyCount = this.dailyNewContacts.dateKey === todayKey ? this.dailyNewContacts.jids.size : 0;
    return {
      hourlySent: this.hourlySendTimestamps.length,
      dailyNewContacts: dailyCount,
      blockedBotsCount: this.blockedBotsCount,
      queuedGlobalSends: this.queuedGlobalSends
    };
  }

  computeInitialReplyDelayMs(config = {}) {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.initialDelayMs)) {
      return Math.max(0, this.testTimingOverrides.initialDelayMs);
    }
    const ab = this.getAntiBanConfig(config);
    const minMs = Math.max(3000, Math.min(30000, Number(ab.replyDelayMinMs ?? config.replyDelayMinMs) || 8000));
    const maxMs = Math.max(minMs, Math.min(40000, Number(ab.replyDelayMaxMs ?? config.replyDelayMaxMs) || 10000));
    return randomBetweenMs(minMs, maxMs);
  }

  computeMediaIntervalMs(config = {}, requestedMs = 0) {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.mediaIntervalMs)) {
      return Math.max(0, this.testTimingOverrides.mediaIntervalMs);
    }
    const ab = this.getAntiBanConfig(config);
    const baseMin = Math.max(3000, Number(ab.mediaIntervalMinMs) || Number(requestedMs) || Number(config.mediaSequenceIntervalMs) || 8000);
    const baseMax = Math.max(baseMin, Number(ab.mediaIntervalMaxMs) || Math.max(baseMin, 10000));
    return randomBetweenMs(baseMin, baseMax);
  }

  computeGlobalSendGapMs(config = {}) {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.globalSendGapMs)) {
      return Math.max(0, this.testTimingOverrides.globalSendGapMs);
    }
    const ab = this.getAntiBanConfig(config);
    if (!ab.enabled) return 0;
    const minMs = Math.max(2000, Number(ab.globalSendGapMinMs) || 8000);
    const maxMs = Math.max(minMs, Number(ab.globalSendGapMaxMs) || 10000);
    return randomBetweenMs(minMs, maxMs);
  }

  computeAfterMediaPauseMs() {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.afterMediaPauseMs)) {
      return Math.max(0, this.testTimingOverrides.afterMediaPauseMs);
    }
    return randomBetweenMs(2000, 3500);
  }

  computeMediaRetryDelayMs() {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.mediaRetryDelayMs)) {
      return Math.max(0, this.testTimingOverrides.mediaRetryDelayMs);
    }
    return 2500;
  }

  getRecentlySentMediaIds(chat, cooldownMs = 30 * 60 * 1000, now = Date.now()) {
    if (!chat || !Array.isArray(chat.messages)) return [];
    const ids = new Set();
    for (const m of chat.messages) {
      if (m.fromMe && m.mediaId && now - (Number(m.timestamp) || 0) <= cooldownMs) {
        ids.add(String(m.mediaId));
      }
    }
    return [...ids];
  }

  filterAllowedMediaForAntiBan(chat, mediaList = [], incomingText = '', config = {}, { bypassTwoStep = false } = {}) {
    if (!Array.isArray(mediaList) || mediaList.length === 0) return { allowed: [], suppressedReasons: [] };
    const ab = this.getAntiBanConfig(config);
    if (!ab.enabled) return { allowed: mediaList, suppressedReasons: [] };

    const suppressedReasons = [];
    const firstBotReply = isFirstBotReplyToProspect(chat);
    if (!bypassTwoStep && ab.twoStepFirstContact && firstBotReply) {
      suppressedReasons.push('two_step_first_contact');
      return { allowed: [], suppressedReasons };
    }

    const normIn = normalizeSimpleText(incomingText);
    const explicitResend = hasExplicitResendMediaRequest(normIn);
    const recentIds = new Set(
      this.getRecentlySentMediaIds(chat, ab.mediaResendCooldownMs || 30 * 60 * 1000).map((id) => id.toUpperCase())
    );

    const allowed = [];
    for (const item of mediaList) {
      const idUpper = String(item?.id || item?.file || item || '')
        .replace(/\.[^.]+$/, '')
        .toUpperCase();
      if (!explicitResend && idUpper && recentIds.has(idUpper)) {
        suppressedReasons.push(`duplicate_media_cooldown:${idUpper}`);
        continue;
      }
      allowed.push(item);
    }
    return { allowed, suppressedReasons };
  }

  checkWarmUpLimits(chatKeyJid, config = {}, isFirstContactForChat = false, now = Date.now()) {
    const ab = this.getAntiBanConfig(config);
    if (!ab.enabled) return { allowed: true, reason: '' };

    const cutoff1h = now - 3600 * 1000;
    this.hourlySendTimestamps = this.hourlySendTimestamps.filter((t) => t >= cutoff1h);
    if (this.hourlySendTimestamps.length >= ab.maxMessagesPerHour) {
      return { allowed: false, reason: `limite_horario (${this.hourlySendTimestamps.length}/${ab.maxMessagesPerHour} msgs/h)` };
    }

    const todayKey = this.getPeruDateKey(now);
    if (this.dailyNewContacts.dateKey !== todayKey) {
      this.dailyNewContacts = { dateKey: todayKey, jids: new Set() };
    }
    if (
      isFirstContactForChat &&
      !this.dailyNewContacts.jids.has(chatKeyJid) &&
      this.dailyNewContacts.jids.size >= ab.maxNewContactsPerDay
    ) {
      return {
        allowed: false,
        reason: `limite_calentamiento_diario (${this.dailyNewContacts.jids.size}/${ab.maxNewContactsPerDay} nuevos/día)`
      };
    }

    return { allowed: true, reason: '' };
  }

  recordOutgoingAntiBanMetrics(chatKeyJid, isFirstContactForChat = false, now = Date.now(), countAsChatReply = true) {
    this.lastGlobalSendAt = now;
    this.consecutiveSendsSinceBreak++;
    this.hourlySendTimestamps.push(now);
    const todayKey = this.getPeruDateKey(now);
    if (this.dailyNewContacts.dateKey !== todayKey) {
      this.dailyNewContacts = { dateKey: todayKey, jids: new Set() };
    }
    if (isFirstContactForChat && chatKeyJid) {
      this.dailyNewContacts.jids.add(chatKeyJid);
    }
    if (chatKeyJid) {
      this.perChatLastBotSentAt.set(chatKeyJid, now);
      if (countAsChatReply) {
        const list = (this.perChatBotReplyTimestamps.get(chatKeyJid) || []).filter((t) => now - t <= 10 * 60 * 1000);
        list.push(now);
        this.perChatBotReplyTimestamps.set(chatKeyJid, list);
      }
    }
  }

  checkAndTripLoopBreaker(chat, incomingText, config, now = Date.now()) {
    const ab = this.getAntiBanConfig(config);
    if (!ab.enabled || !ab.botToBotShield || !chat) return false;

    // Real prospects sending "INF", "INFO", "PRECIO" repeatedly are humans waiting for info, not bot loops!
    const normalized = normalizeSimpleText(incomingText);
    const answersPendingQuestion = AFFIRMATIVE.test(normalized) &&
      (this.pendingSalesQuestion(chat) || chat.crm?.outreach?.pendingQuestion);
    const isRealCommercialSignal =
      isExplicitCustomerInquiry(incomingText) ||
      detectBuyIntent(normalized) ||
      YAPE_NUMBER_REQUEST.test(normalized) ||
      detectCallbackRequest(normalized) ||
      Boolean(detectWebIngress(incomingText, normalized)) ||
      /\b(pagarlo|yape|yapear|pack|archivos|incluye|descargar|imprimir)\b/.test(normalized) ||
      answersPendingQuestion;
    if (isRealCommercialSignal) {
      this.perChatRapidInboundStreak.delete(chat.jid);
      return false;
    }

    const jid = chat.jid;
    const lastSentAt = this.perChatLastBotSentAt.get(jid) || 0;
    const deltaAfterBot = lastSentAt > 0 ? now - lastSentAt : Infinity;

    // 1. Rapid-fire ping-pong detection: incoming reply < 4.5s after our bot sent a message, 2x in a row
    if (deltaAfterBot >= 0 && deltaAfterBot < 4500) {
      const nextStreak = (this.perChatRapidInboundStreak.get(jid) || 0) + 1;
      this.perChatRapidInboundStreak.set(jid, nextStreak);
      if (nextStreak >= 2) {
        this.silenceExternalBotChat(chat, `bucle_ping_pong (${nextStreak} respuestas en <4.5s)`);
        return true;
      }
    } else if (deltaAfterBot >= 6000) {
      this.perChatRapidInboundStreak.set(jid, 0);
    }

    // 2. Per-chat 10-min reply cap + repetitive incoming text detection
    const recentIn = this.perChatRecentIncoming.get(jid) || [];
    const normCur = normalized;
    const repeatedCount = recentIn.filter((prev) => computeWordOverlapSimilarity(prev, normCur) >= 0.72).length;
    recentIn.push(normCur);
    if (recentIn.length > 6) recentIn.shift();
    this.perChatRecentIncoming.set(jid, recentIn);

    const botReplies10m = (this.perChatBotReplyTimestamps.get(jid) || []).filter((t) => now - t <= 10 * 60 * 1000);
    this.perChatBotReplyTimestamps.set(jid, botReplies10m);

    if (botReplies10m.length >= ab.maxRepliesPerChatPer10Min && repeatedCount >= 1) {
      this.silenceExternalBotChat(chat, `limite_bucle_chat (${botReplies10m.length} respuestas/10min + texto repetido)`);
      return true;
    }
    if (botReplies10m.length >= ab.maxRepliesPerChatPer10Min + 3) {
      this.silenceExternalBotChat(chat, `limite_seguridad_chat (${botReplies10m.length} respuestas en 10min)`);
      return true;
    }

    return false;
  }

  silenceExternalBotChat(chat, reason = 'bot_externo') {
    if (!chat) return;
    this.blockedBotsCount++;
    setChatAiPaused(chat.jid, true, {
      actor: 'escudo_antibot',
      reason: `Escudo Anti-Bot: ${reason}`,
      isManualOperator: false
    });
    updateChatCrm(chat.jid, {
      stage: 'lost',
      intentStatus: 'no_comercial',
      intentLabel: 'No comercial',
      followUpOptOut: true,
      followUpScheduledAt: 0,
      botDetectedAt: Date.now(),
      addTag: 'Bot externo'
    });
    this.emit('chats-updated');
    this.emit('log', {
      level: 'warn',
      text: `🛡️ Escudo Anti-Bot activado en "${chat.name}": ${reason}. Chat silenciado y pausado automáticamente (0 respuestas enviadas).`
    });
  }

  withGlobalSendSlot(sendFn, {
    config = null, chatKeyJid = '', seqState = null, isFirstContact = false, skipGlobalGap = false, countAsChatReply = true
  } = {}) {
    const run = async () => {
      this.queuedGlobalSends++;
      try {
        const cfg = config || loadConfig();
        const ab = this.getAntiBanConfig(cfg);
        if (seqState?.aborted) return null;

        if (!skipGlobalGap && ab.enabled) {
          const gapMs = this.computeGlobalSendGapMs(cfg);
          if (gapMs > 0 && this.lastGlobalSendAt > 0) {
            const elapsed = Date.now() - this.lastGlobalSendAt;
            let waitMs = Math.max(0, gapMs - elapsed);
            // Natural micro-break every N consecutive messages (skipped when testTimingOverrides sets globalSendGapMs === 0)
            if (
              this.consecutiveSendsSinceBreak >= ab.batchBreakEvery &&
              !(this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.globalSendGapMs))
            ) {
              const breakMs = randomBetweenMs(ab.batchBreakMinMs, ab.batchBreakMaxMs);
              waitMs = Math.max(waitMs, breakMs);
              this.consecutiveSendsSinceBreak = 0;
              this.emit('log', {
                level: 'info',
                text: `🛡️ Pausa humana natural de ${Math.round(waitMs / 1000)}s tras ${ab.batchBreakEvery} mensajes consecutivos.`
              });
            }
            if (waitMs > 0) {
              if (seqState) await this.interruptibleSleep(waitMs, seqState);
              else await sleep(waitMs);
            }
          }
        }

        if (seqState?.aborted) return null;
        const result = await sendFn();
        if (result !== null && result !== undefined) {
          this.recordOutgoingAntiBanMetrics(chatKeyJid, isFirstContact, Date.now(), countAsChatReply);
        }
        return result;
      } finally {
        this.queuedGlobalSends = Math.max(0, this.queuedGlobalSends - 1);
      }
    };

    const next = this.globalSendChain.catch(() => {}).then(run);
    this.globalSendChain = next.catch(() => {});
    return next;
  }

  async sendImageWithCaptionRetry({
    replyToJid, mediaAbs, mediaId, mediaUrl, caption = '', seqState = null, tracking = {}, canSend = () => true
  }) {
    if (!canSend()) return null;
    if (isBlockedPublicMedia(mediaId) || isBlockedPublicMedia(mediaAbs)) {
      this.emit('log', {
        level: 'warn',
        text: `🛡️ Bloqueo de seguridad multimedia: se impidió el envío de recurso interno/no autorizado (${mediaId || mediaAbs}).`
      });
      return {
        mediaDelivered: false,
        primarySent: null,
        retryImageSent: null,
        storedMediaUrl: '',
        storedMediaId: '',
        retryMediaUrl: '',
        retryMediaId: '',
        retried: false
      };
    }

    const cleanCaption = String(caption || '').trim();
    const imgBuffer = fs.readFileSync(mediaAbs);
    const isVideo = isVideoMediaPath(mediaAbs);
    const mimetype = getImageMimeType(mediaAbs);
    const buildPayload = (withCaption = true) =>
      isVideo
        ? { video: imgBuffer, mimetype, caption: withCaption && cleanCaption ? cleanCaption : undefined }
        : { image: imgBuffer, mimetype, caption: withCaption && cleanCaption ? cleanCaption : undefined };
    const send = (payload, attempt) => canSend()
      ? this.sendTrackedMessage(replyToJid, payload, { ...tracking, attempt })
      : null;

    // Attempt 1: send media + caption together
    try {
      const sent = await send(buildPayload(true), 1);
      if (!sent) throw new Error('Sin confirmación de envío multimedia');
      return {
        mediaDelivered: true,
        primarySent: sent,
        retryImageSent: null,
        storedMediaUrl: mediaUrl,
        storedMediaId: mediaId,
        retryMediaUrl: '',
        retryMediaId: '',
        retried: false
      };
    } catch (err1) {
      console.error(`Error enviando recurso "${mediaId}" (intento 1):`, err1.message);
      this.emit('log', {
        level: 'warn',
        text: `Fallo al enviar recurso "${mediaId}" (${err1.message}). Reintentando sin duplicar el texto...`
      });
    }

    const retryWait = this.computeMediaRetryDelayMs();
    if (retryWait > 0) {
      if (seqState) await this.interruptibleSleep(retryWait, seqState);
      else await sleep(retryWait);
    }
    if (seqState?.aborted) {
      return {
        mediaDelivered: false,
        primarySent: null,
        retryImageSent: null,
        storedMediaUrl: '',
        storedMediaId: '',
        retryMediaUrl: '',
        retryMediaId: '',
        retried: true
      };
    }

    // Attempt 2: retry media + caption once
    try {
      const sent2 = await send(buildPayload(true), 2);
      if (!sent2) throw new Error('Sin confirmación de envío multimedia (reintento)');
      this.emit('log', {
        level: 'info',
        text: `Reintento de recurso "${mediaId}" completado correctamente sin duplicar el saludo.`
      });
      return {
        mediaDelivered: true,
        primarySent: sent2,
        retryImageSent: null,
        storedMediaUrl: mediaUrl,
        storedMediaId: mediaId,
        retryMediaUrl: '',
        retryMediaId: '',
        retried: true
      };
    } catch (err2) {
      console.error(`Error enviando recurso "${mediaId}" (intento 2):`, err2.message);
    }

    // Fallback + Attempt 3: deliver text ONCE, then retry media ONLY without caption
    let textSent = null;
    if (cleanCaption) {
      try {
        textSent = await send({ text: cleanCaption }, 3);
      } catch (txtErr) {
        console.error('Error enviando texto de respaldo:', txtErr.message);
      }
    }

    if (retryWait > 0) {
      if (seqState) await this.interruptibleSleep(retryWait, seqState);
      else await sleep(retryWait);
    }
    if (seqState?.aborted) {
      return {
        mediaDelivered: false,
        primarySent: textSent,
        retryImageSent: null,
        storedMediaUrl: '',
        storedMediaId: '',
        retryMediaUrl: '',
        retryMediaId: '',
        retried: true
      };
    }

    try {
      const imgOnlySent = await send(buildPayload(false), 4);
      if (!imgOnlySent) throw new Error('Sin confirmación de reintento solo media');
      this.emit('log', {
        level: 'info',
        text: `Recurso "${mediaId}" entregado en reintento posterior sin duplicar el saludo.`
      });
      return {
        mediaDelivered: true,
        primarySent: textSent,
        retryImageSent: imgOnlySent,
        storedMediaUrl: '',
        storedMediaId: '',
        retryMediaUrl: mediaUrl,
        retryMediaId: mediaId,
        retried: true
      };
    } catch (err3) {
      console.error(`No se pudo enviar recurso "${mediaId}" tras reintentos:`, err3.message);
      this.emit('log', {
        level: 'error',
        text: `Fallo persistente al enviar recurso "${mediaId}" (${err3.message}). El paso multimedia no se marcó como completado.`
      });
      return {
        mediaDelivered: false,
        primarySent: textSent,
        retryImageSent: null,
        storedMediaUrl: '',
        storedMediaId: '',
        retryMediaUrl: '',
        retryMediaId: '',
        retried: true
      };
    }
  }

  abortActiveSequence(chatKeyJid, reason = 'topic_change') {
    const nextEpoch = (this.chatTurnEpoch.get(chatKeyJid) || 0) + 1;
    this.chatTurnEpoch.set(chatKeyJid, nextEpoch);
    const active = this.activeSequences.get(chatKeyJid);
    if (active && !active.aborted) {
      active.aborted = true;
      active.abortReason = reason;
      if (typeof active.cancelSleep === 'function') {
        active.cancelSleep();
      }
      this.emit('log', {
        level: 'info',
        text: `Secuencia de imágenes pendiente detenida en ${chatKeyJid} (${reason}).`
      });
    }
    return nextEpoch;
  }

  interruptibleSleep(ms, seqState) {
    if (!ms || ms <= 0 || seqState?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (seqState && seqState.cancelSleep === cancel) seqState.cancelSleep = null;
        resolve();
      };
      const timer = setTimeout(finish, ms);
      const cancel = () => {
        clearTimeout(timer);
        finish();
      };
      if (seqState) {
        seqState.cancelSleep = cancel;
        if (seqState.aborted) cancel();
      }
    });
  }

  isDuplicateSend(dedupeKey, ttlMs = 300000) {
    if (!dedupeKey) return false;
    const now = Date.now();
    for (const [k, ts] of this.recentDedupe.entries()) {
      if (now - ts > ttlMs) this.recentDedupe.delete(k);
    }
    const prev = this.recentDedupe.get(dedupeKey);
    return Boolean(prev && now - prev <= ttlMs);
  }

  markDedupeSent(dedupeKey) {
    if (!dedupeKey) return;
    this.recentDedupe.set(dedupeKey, Date.now());
  }

  getState() {
    return {
      status: this.status,
      statusMessage: this.statusMessage,
      qrDataUrl: this.qrDataUrl,
      user: this.user,
      antiBanStats: this.getAntiBanStats()
    };
  }

  emitStatus() {
    if (this.lastTelemetryConnectionStatus !== this.status) {
      this.lastTelemetryConnectionStatus = this.status;
      recordSalesEvent({ kind: 'connection', reason: this.status, origin: 'provider' });
    }
    this.emit('status', this.getState());
  }

  async sendTrackedMessage(destination, payload, meta = {}, providerOptions = meta.options || {}) {
    if (meta.canSend?.() === false) return null;
    const { jid = destination, relatedMessageId, action, origin = 'bot', attempt = 1 } = meta;
    const id = providerOptions.messageId || generateMessageIDV2(this.sock?.user?.id);
    const sentIds = origin === 'operator' ? this.uiSentIds : this.botSentIds;
    const tracking = { jid, relatedMessageId, action, origin, attempt };
    // Baileys can emit its own upsert before sendMessage resolves.
    this.trackSentId(sentIds, id);
    recordSalesEvent({ ...tracking, kind: 'send_attempt', messageId: id });
    try {
      const sent = await this.sock.sendMessage(destination, payload, { ...providerOptions, messageId: id });
      if (sent?.key?.id) {
        this.trackSentId(sentIds, sent.key.id);
        recordSalesEvent({ ...tracking, kind: 'sent', messageId: sent.key.id });
      } else {
        recordSalesEvent({ ...tracking, kind: 'send_failed', messageId: id, reason: 'no_provider_ack' });
      }
      return sent;
    } catch (error) {
      recordSalesEvent({
        ...tracking,
        kind: 'send_failed',
        messageId: id,
        reason: Number(error?.statusCode || error?.output?.statusCode) === 429 ? 'provider_rate_limit' : 'transport_error'
      });
      throw error;
    }
  }

  recordProviderDelivery({ key, update } = {}, observedAt = Date.now()) {
    const msgId = key?.id;
    const jid = key?.remoteJid;
    if (!msgId || !jid || key.fromMe === false || Number(update?.status || 0) < 3) return;
    const chat = getChatByJid(jid) || (key.remoteJidAlt ? getChatByJid(key.remoteJidAlt) : null);
    const providerAt = normalizeProviderTimestamp(update?.messageTimestamp);
    const delivery = recordSalesDelivery({ jid: chat?.jid || jid, messageId: msgId, at: observedAt, providerAt });
    if (delivery && chat) {
      const result = markMessageDelivered(chat.jid, msgId, providerAt || observedAt);
      if (result) {
        this.emit('message-delivered', result);
        this.emit('chats-updated');
      }
    }
    const deliveredOrder = markOrderDeliveredByMsgId(msgId);
    if (deliveredOrder) {
      this.emit('orders-updated');
      this.emit('log', {
        level: 'success',
        text: `WhatsApp confirmó entrega (${deliveredOrder.sku}) de ${deliveredOrder.code}.`
      });
    }
  }

  trackSentId(map, id) {
    if (!id) return;
    const now = Date.now();
    map.set(id, now);
    for (const [k, t] of map.entries()) {
      if (now - t > 120000) map.delete(k);
    }
  }

  async start() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const seq = ++this.connectionSeq;

    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners();
        this.sock.ws?.close();
      } catch {
        // ignore close errors
      }
      this.sock = null;
    }

    this.status = 'connecting';
    this.statusMessage = 'Conectando con los servidores de WhatsApp...';
    this.qrDataUrl = null;
    this.emitStatus();

    try {
      if (!fs.existsSync(AUTH_DIR)) {
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }

      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

      let version;
      try {
        const fetched = await fetchLatestBaileysVersion();
        version = fetched.version;
      } catch {
        // Fallback to Baileys default version
      }

      if (seq !== this.connectionSeq) return;

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: pino({ level: 'silent' }),
        browser: Browsers.windows('Chrome'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false
      });

      this.sock = sock;

      sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch (err) {
          console.error('Error guardando credenciales de WhatsApp:', err.message);
        }
      });

      sock.ev.on('connection.update', async (update) => {
        if (seq !== this.connectionSeq) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const dataUrl = await QRCode.toDataURL(qr, {
              width: 320,
              margin: 2,
              color: { dark: '#0f172a', light: '#ffffff' }
            });
            this.status = 'qr';
            this.statusMessage = 'Escanea el código QR con WhatsApp en tu teléfono.';
            this.qrDataUrl = dataUrl;
            this.user = null;
            this.emitStatus();
          } catch (err) {
            console.error('Error generando imagen QR:', err.message);
          }
        }

        if (connection === 'open') {
          this.status = 'connected';
          this.statusMessage = 'Conectado a WhatsApp';
          this.qrDataUrl = null;
          this.connectedAt = Date.now();
          this.wasConnectedOnce = true;
          this.reconnectAttempts = 0;
          const rawId = sock.user?.id || '';
          this.user = {
            id: rawId,
            name: sock.user?.name || 'Mi WhatsApp',
            phone: formatPhoneFromJid(rawId)
          };
          this.emitStatus();
          this.emit('log', { level: 'success', text: `Conectado como ${this.user.name} (${this.user.phone})` });
        }

        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const reasonText = String(lastDisconnect?.error?.message || 'Desconexión');
          const lowerReason = reasonText.toLowerCase();
          this.qrDataUrl = null;

          const looksSuspended =
            statusCode === 403 ||
            statusCode === DisconnectReason.forbidden ||
            /\b(ban|banned|suspend|suspended|blocked|violation|restricted)\b/.test(lowerReason);

          if (looksSuspended) {
            this.status = 'suspended';
            this.user = null;
            this.statusMessage =
              '⚠️ Cuenta restringida o suspendida por WhatsApp (403). NO reconectes ni escanees QR: abre WhatsApp en tu teléfono, solicita una revisión y espera la reactivación.';
            this.emitStatus();
            this.emit('log', {
              level: 'error',
              text: `🚨 ALERTA DE SUSPENSIÓN DETECTADA (${statusCode || '403'}): ${reasonText}. Reconexión automática detenida para proteger tu número.`
            });
            this.clearAuthFiles();
            return;
          }

          if (statusCode === DisconnectReason.loggedOut) {
            this.status = 'disconnected';
            this.user = null;
            this.clearAuthFiles();
            if (this.wasConnectedOnce) {
              this.statusMessage =
                '⚠️ Sesión cerrada desde WhatsApp (puede ser cierre manual o restricción temporal). Revisa tu teléfono y pulsa "Reconectar" cuando esté listo.';
              this.emitStatus();
              this.emit('log', {
                level: 'warn',
                text: 'Sesión cerrada (401). Reconexión automática pausada para evitar saturar los servidores de WhatsApp.'
              });
            } else {
              this.statusMessage = 'Sesión anterior caducada. Generando nuevo código QR...';
              this.emitStatus();
              this.emit('log', { level: 'warn', text: 'Credenciales previas caducadas. Generando nuevo QR.' });
              this.scheduleReconnect(3000, seq);
            }
          } else if (statusCode === DisconnectReason.connectionReplaced) {
            this.status = 'disconnected';
            this.statusMessage = 'Conexión reemplazada por otra sesión activa. Pulsa Reconectar para volver a enlazar.';
            this.emitStatus();
            this.emit('log', { level: 'warn', text: 'Conexión reemplazada por otra sesión.' });
          } else if (statusCode === DisconnectReason.restartRequired) {
            this.status = 'connecting';
            this.statusMessage = 'Finalizando vinculación con WhatsApp...';
            this.emitStatus();
            this.scheduleReconnect(1200, seq);
          } else {
            this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 6);
            const backoffMs = Math.min(60000, 5000 * Math.pow(2, this.reconnectAttempts - 1));
            this.status = 'connecting';
            this.statusMessage = `Reconectando con WhatsApp en ${Math.round(backoffMs / 1000)}s... (${reasonText})`;
            this.emitStatus();
            this.scheduleReconnect(backoffMs, seq);
          }
        }
      });

      const handleContacts = (contacts) => {
        if (!Array.isArray(contacts)) return;
        let changed = false;
        for (const c of contacts) {
          const id = c.id;
          const name = c.name || c.notify || c.verifiedName;
          if (!id || !name) continue;
          this.contactsMap.set(id, name);
          if (c.lid) this.contactsMap.set(c.lid, name);
          if (c.phoneNumber) this.contactsMap.set(c.phoneNumber, name);
          const existing = getChatByJid(id);
          if (existing && name) {
            getOrCreateChat(id, { name, forceName: Boolean(c.name) });
            changed = true;
          }
        }
        if (changed) {
          this.emit('chats-updated');
        }
      };

      sock.ev.on('contacts.upsert', handleContacts);
      sock.ev.on('contacts.update', handleContacts);
      sock.ev.on('group-participants.update', (update) => {
        if (seq === this.connectionSeq) this.handleAulaPrimeGroupUpdate(update);
      });

      sock.ev.on('messaging-history.set', ({ contacts, messages }) => {
        if (seq !== this.connectionSeq) return;
        if (contacts?.length) handleContacts(contacts);
        if (Array.isArray(messages) && messages.length > 0) {
          const recent = messages.slice(-150);
          for (const raw of recent) {
            const remoteJid = raw?.key?.remoteJid;
            if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) continue;
            const { text } = extractMessageText(raw.message);
            if (!text) continue;
            const altJid = raw.key.remoteJidAlt || '';
            const fromMe = Boolean(raw.key.fromMe);
            const knownName =
              (!fromMe && raw.pushName) ||
              this.contactsMap.get(remoteJid) ||
              (altJid ? this.contactsMap.get(altJid) : '') ||
              '';
            const res = appendMessage(
              remoteJid,
              {
                id: raw.key.id,
                fromMe,
                isAi: false,
                senderName: fromMe ? 'Sin identificar' : (raw.pushName || knownName),
                text,
                timestamp: normalizeTimestamp(raw.messageTimestamp)
              },
              { name: knownName, altJid }
            );
            if (res.chat) res.chat.unreadCount = 0;
          }
          this.emit('chats-updated');
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (seq !== this.connectionSeq) return;
        if (!Array.isArray(messages)) return;

        const receivedAt = Date.now();
        for (const msg of messages) {
          try {
            await this.handleIncomingUpsert(msg, type, receivedAt);
          } catch (err) {
            console.error('Error procesando mensaje entrante:', err);
          }
        }
      });

      // Track WhatsApp DELIVERY_ACK (status >= 3) so LIBRO_CAPI upgrades ENVIADO -> ENTREGADO
      sock.ev.on('messages.update', async (updates) => {
        if (seq !== this.connectionSeq || !Array.isArray(updates)) return;
        const observedAt = Date.now();
        for (const u of updates) {
          try {
            this.recordProviderDelivery(u, observedAt);
          } catch (err) {
            console.error('Error procesando actualización de estado de mensaje:', err.message);
          }
        }
      });
    } catch (err) {
      console.error('Error iniciando WhatsApp:', err);
      this.status = 'disconnected';
      this.statusMessage = `Error al iniciar WhatsApp: ${err.message}`;
      this.emitStatus();
      this.scheduleReconnect(5000, seq);
    }
  }

  scheduleReconnect(delayMs, expectedSeq) {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (expectedSeq === this.connectionSeq) {
        this.start();
      }
    }, delayMs);
  }

  clearAuthFiles() {
    try {
      if (fs.existsSync(AUTH_DIR)) {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      }
    } catch (err) {
      console.error('Error eliminando carpeta auth_info_baileys:', err.message);
    }
  }

  async logoutAndReset() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connectionSeq++;
    const currentSock = this.sock;
    this.sock = null;

    if (currentSock) {
      try {
        currentSock.ev.removeAllListeners();
        await currentSock.logout();
      } catch {
        try {
          currentSock.ws?.close();
        } catch {
          // ignore
        }
      }
    }

    this.clearAuthFiles();
    this.user = null;
    this.qrDataUrl = null;
    this.status = 'connecting';
    this.statusMessage = 'Sesión cerrada. Solicitando un nuevo código QR...';
    this.emitStatus();

    await sleep(600);
    this.start();
  }

  resolveContactName(jid, altJid, pushName, fromMe) {
    if (!fromMe && pushName && pushName.trim()) {
      this.contactsMap.set(jid, pushName.trim());
      if (altJid) this.contactsMap.set(altJid, pushName.trim());
      return pushName.trim();
    }
    return this.contactsMap.get(jid) || (altJid ? this.contactsMap.get(altJid) : '') || '';
  }

  matchKeywordTrigger(config, incomingText) {
    const triggers = Array.isArray(config.salesPlaybook?.keywordTriggers)
      ? config.salesPlaybook.keywordTriggers
      : [];
    const normalized = String(incomingText || '').trim().toLowerCase();
    for (const tr of triggers) {
      if (!tr?.enabled || !tr.keyword) continue;
      const kw = String(tr.keyword).trim().toLowerCase();
      if (!kw) continue;
      if (normalized === kw || normalized.includes(kw)) {
        return tr;
      }
    }
    return null;
  }

  recordIncomingCustomerEvent(chatJid, timestamp = Date.now(), eventLabel = 'evento_no_legible') {
    if (!chatJid) return;
    const chat = getOrCreateChat(chatJid);
    const ts = Number(timestamp) || Date.now();
    this.abortActiveSequence(chat.jid, `evento_${eventLabel}`);
    updateChatCrm(chat.jid, {
      lastIncomingEventAt: Math.max(Number(chat.crm?.lastIncomingEventAt) || 0, ts),
      followUpBlockedByEventAt: Math.max(Number(chat.crm?.followUpBlockedByEventAt) || 0, ts),
      followUpScheduledAt: 0
    });
    this.emit('log', {
      level: 'info',
      text: `Evento entrante (${eventLabel}) en "${chat.name}": seguimiento pendiente cancelado hasta poder procesarlo.`
    });
  }

  async handleIncomingUpsert(rawMsg, upsertType, receivedAt = Date.now()) {
    if (!rawMsg?.key?.remoteJid) return;

    const remoteJid = rawMsg.key.remoteJid;
    if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) return;

    const msgId = rawMsg.key.id;
    const fromMe = Boolean(rawMsg.key.fromMe);
    const altJid = rawMsg.key.remoteJidAlt || '';
    const isGroup = remoteJid.endsWith('@g.us');
    const providerAt = normalizeProviderTimestamp(rawMsg.messageTimestamp);
    const timestamp = providerAt || receivedAt;
    const persistedChat = getChatByJid(remoteJid) || (altJid ? getChatByJid(altJid) : null);
    const jid = persistedChat?.jid || remoteJid;
    const ad = !fromMe && !isGroup && upsertType === 'notify'
      ? getAdAttribution(unwrapMessage(rawMsg.message))
      : null;
    const rawEvent = { jid, messageId: msgId, providerAt, at: receivedAt };
    const exclude = (reason) => recordSalesEvent({ ...rawEvent, kind: 'excluded', reason });

    // Fix #29/#31: Ignore ALL bot/UI/delivery echoes — including persisted bot message IDs after server restart!
    if (fromMe) {
      const isPersistedBotEcho = Boolean(
        msgId &&
          persistedChat?.messages?.some((m) => m.id === msgId && (m.isAi || m.isSystemDelivery || m.author === 'operator'))
      );
      if (this.botSentIds.has(msgId) || this.uiSentIds.has(msgId) || isPersistedBotEcho) {
        return;
      }
    }
    recordSalesEvent({
      ...rawEvent,
      kind: fromMe ? 'outbound_observed' : 'inbound',
      origin: fromMe ? 'unknown' : 'customer',
      attribution: ad
    });

    const { text, isTextual } = extractMessageText(rawMsg.message);

    // ANY incoming customer event — even incompatible, empty, stub, sticker, reaction or unreadable —
    // MUST cancel pending follow-ups and active image sequences until processed!
    if (!rawMsg.message || !text) {
      exclude('non_text_event');
      if (!fromMe && !isGroup && upsertType === 'notify') {
        const stubType = rawMsg.messageStubType ? `stub_${rawMsg.messageStubType}` : 'mensaje_incompatible';
        const chat = getOrCreateChat(remoteJid, { altJid, name: this.resolveContactName(remoteJid, altJid, rawMsg.pushName, false) });
        if (msgId) this.noteSalesIncoming(chat.jid, msgId, timestamp);
        this.recordIncomingCustomerEvent(chat.jid, timestamp, stubType);
        this.emit('chats-updated');
      }
      return;
    }

    const senderName = this.resolveContactName(remoteJid, altJid, rawMsg.pushName, fromMe);
    const groupMetaName = isGroup ? await this.tryGetGroupSubject(remoteJid) : '';
    const chatName = isGroup ? (groupMetaName || 'Grupo de WhatsApp') : senderName;

    const { chat, message, duplicate } = appendMessage(
      remoteJid,
      {
        id: msgId,
        fromMe,
        isAi: false,
        senderName: fromMe ? 'Sin identificar' : (senderName || formatPhoneFromJid(altJid || remoteJid)),
        text,
        timestamp,
        adCreative: ad?.creative,
        adGreetingShown: ad?.greetingShown
      },
      {
        name: chatName,
        altJid,
        forceName: Boolean(groupMetaName),
        adAttribution: ad ? { adId: ad.adId, creative: ad.creative, greetingShown: ad.greetingShown, at: timestamp } : null
      }
    );

    if (duplicate || !message) return;
    if (!fromMe && upsertType === 'notify') this.noteSalesIncoming(chat.jid, message.id, timestamp);

    this.emit('message', { jid: chat.jid, message, chat });
    this.emit('chats-updated');

    const config = loadConfig();
    // fromMe identifies the business line. Unmatched echoes cannot prove who used it.
    if (fromMe) return;

    if (upsertType !== 'notify') {
      exclude('history_sync');
      return;
    }
    if (providerAt && receivedAt - providerAt >= 24 * 60 * 60 * 1000) {
      exclude('stale_provider_event');
      return;
    }
    if (timestamp < Number(chat.crm?.lastIncomingEventAt || 0) && !unwrapMessage(rawMsg.message)?.imageMessage) {
      exclude('superseded_customer_event');
      return;
    }

    // Single authoritative control-state check (never alters global or chat modes silently)
    const controlCheck = evaluateAgentControlDecision({
      config,
      chat,
      channelConnected: true,
      incomingText: text
    });
    if (!config.botEnabled) {
      exclude('bot_disabled');
      this.emit('log', {
        level: 'info',
        text: `Mensaje de "${chat.name}" recibido, pero el agente global está pausado (${controlCheck.reason}).`
      });
      return;
    }
    if (controlCheck.schedule.mode === 'suggest') {
      exclude('suggest_only');
      return;
    }

    const normTextEarly = normalizeSimpleText(text);
    const hasCustomerInquiry = isExplicitCustomerInquiry(text) || detectBuyIntent(normTextEarly);

    // Fix #35 & #30/#36: Revisit revisable AI tags ("Bot externo", "no_comercial") on confirmed buyer signal,
    // WITHOUT overriding manual operator takeover, manualExclusion, or explicit followUpOptOut!
    if (chat.aiPaused && hasCustomerInquiry && !chat.crm?.manualExclusion && !chat.crm?.followUpOptOut) {
      const crmTags = Array.isArray(chat.crm?.tags) ? chat.crm.tags : [];
      const hasRevisableAiTag = crmTags.some((t) =>
        ['bot externo', 'bot_externo', 'no_comercial', 'no comercial', 'archivar'].includes(String(t).toLowerCase())
      );
      const isManualOperatorPause = Boolean(
        chat.crm?.manualTakeoverAt &&
          !hasRevisableAiTag &&
          /manual|operador|teléfono|telefono/i.test(String(chat.crm?.pauseReason || ''))
      );

      if (!isManualOperatorPause && (hasRevisableAiTag || chat.crm?.stage === 'lost' || String(chat.crm?.intentLabel || '').toLowerCase() === 'no comercial')) {
        setChatAiPaused(chat.jid, false, {
          actor: 'sistema_revisable',
          reason: 'Reactivado por consulta comercial confirmada del cliente',
          isManualOperator: false
        });
        const cleanTags = crmTags.filter(
          (t) => !['bot externo', 'bot_externo', 'no_comercial', 'no comercial', 'archivar', 'chat_personal'].includes(String(t).toLowerCase())
        );
        updateChatCrm(chat.jid, {
          stage: detectBuyIntent(normTextEarly) ? 'quoted' : 'interested',
          intentStatus: detectBuyIntent(normTextEarly) ? 'intencion_pago' : 'interesado',
          intentLabel: detectBuyIntent(normTextEarly) ? 'Intención de pago' : 'Interesado',
          intentScore: Math.max(Number(chat.crm?.intentScore) || 0, 75),
          followUpOptOut: false,
          followUpScheduledAt: 0,
          tags: cleanTags
        });
        chat.aiPaused = false;
        this.emit('chats-updated');
        this.emit('log', {
          level: 'info',
          text: `🔄 Chat "${chat.name}" reactivado tras revisar etiqueta previa por consulta comercial confirmada ("${text.slice(0, 45)}").`
        });
      }
    }

    if (chat.aiPaused) {
      exclude('manual_or_ai_pause');
      this.emit('log', {
        level: 'warn',
        text: `Mensaje de "${chat.name}" sin respuesta automática: el bot está pausado en este chat (pulsa "Reactivar IA" en la conversación).`
      });
      return;
    }
    if (isGroup && !config.replyInGroups) {
      exclude('group_disabled');
      return;
    }

    // 1. Personal / Excluded Contact Shield (never interrupt family or excluded contacts)
    if (isChatExcludedFromBot(config, chat, text)) {
      exclude('contact_excluded');
      this.emit('log', {
        level: 'info',
        text: `Contacto excluido o marcado como no comercial ("${chat.name}"): sin respuesta automática.`
      });
      return;
    }

    // 1B. Anti-Ban Bot-to-Bot & Official Service Account Shield (Yape, banks, OTP, IVR menus, rapid ping-pong loops)
    const antiBan = this.getAntiBanConfig(config);
    if (antiBan.enabled && antiBan.botToBotShield) {
      const botCheck = detectAutomatedOrServiceSender({
        senderName,
        chatName: chat.name,
        text,
        rawMessage: rawMsg.message
      });
      if (botCheck.isBot) {
        exclude('external_bot');
        this.silenceExternalBotChat(chat, botCheck.reason);
        return;
      }
      if (this.checkAndTripLoopBreaker(chat, text, config)) {
        exclude('loop_protection');
        return;
      }
    }

    // Stop any in-flight multi-image sequence immediately if customer sends a new message / changes topic
    this.abortActiveSequence(chat.jid, 'nuevo_mensaje_cliente');

    // Mark two-way conversation confirmed when customer replies after at least 1 prior bot message
    if ((chat.messages || []).some((m) => m.fromMe && m.isAi) && !chat.crm?.twoWayConfirmedAt) {
      updateChatCrm(chat.jid, { twoWayConfirmedAt: Date.now() });
    }

    // Delayed human read receipt (1.8-3.0s) so WhatsApp never sees robotic instant reads
    if (
      antiBan.enabled &&
      antiBan.delayedReadReceipt &&
      !this.testTimingOverrides &&
      this.sock &&
      this.status === 'connected' &&
      rawMsg.key
    ) {
      const readDelay = randomBetweenMs(1800, 3000);
      setTimeout(() => {
        if (this.sock && this.status === 'connected') {
          this.sock.readMessages([rawMsg.key]).catch(() => {});
        }
      }, readDelay);
    }

    // 2. Evaluate Sleep / Operating Schedule
    const schedule = evaluateSchedule(config);

    // Handle incoming payment receipt images via Gemini Vision OCR + deterministic reconciliation
    const unwrapped = unwrapMessage(rawMsg.message);
    if (unwrapped?.imageMessage && schedule.shouldRunKeywords) {
      await this.handleIncomingReceiptImage({
        rawMsg,
        chat,
        remoteJid,
        config,
        schedule
      });
      return;
    }

    // Handle incoming WhatsApp voice notes via Groq Whisper (answers audio notes like a real human!)
    if (unwrapped?.audioMessage && schedule.shouldRunKeywords) {
      const voiceHandled = await this.handleIncomingVoiceNote({
        rawMsg,
        chat,
        remoteJid,
        senderName,
        config,
        timestamp,
        incomingId: message.id
      });
      if (voiceHandled) return;
    }

    if (!isTextual) {
      // Non-textual event (audio without transcript, sticker, contact, location, video without caption): cancel pending silence follow-up!
      this.recordIncomingCustomerEvent(chat.jid, timestamp, 'contenido_no_textual');
      this.emit('chats-updated');
      return;
    }

    // 3. Natural human variable pacing (8-10s) & multi-message batching (non-blocking)
    this.scheduleBufferedTurn(chat.jid, remoteJid, text, senderName || chat.name, config, message.id);
  }

  async handleIncomingReceiptImage({ rawMsg, chat, remoteJid, config, schedule }) {
    const startedAt = Date.now();
    const msgId = rawMsg.key?.id || '';
    this.processingReceiptIds ||= new Set();
    const receiptKey = msgId ? `${chat.jid}:${msgId}` : '';
    if (receiptKey && (this.processingReceiptIds.has(receiptKey) || getReceiptByMessageId(chat.jid, msgId))) return;
    if (receiptKey) this.processingReceiptIds.add(receiptKey);
    try {
      this.recordIncomingCustomerEvent(chat.jid, normalizeTimestamp(rawMsg.messageTimestamp), 'imagen_cliente');
      const { imageBuffer, mimeType, ocr } = await this.readIncomingReceipt(rawMsg, config);
      const payment = resolveAuthorizedPaymentDetails(config);
      const accounts = [payment.yapeNumber, ...(payment.transferVerified ? [payment.backupTransferAccount, payment.backupTransferCci] : [])];
      const decision = recordReceiptAndEvaluate({
        jid: chat.jid, chatName: chat.name, phone: chat.phone, msgId, imageBuffer, mimeType, ocr, config,
        now: startedAt, allowDestinationSuffixes: accounts.filter(Boolean)
      });
      if (decision.duplicate) return;
      recordSalesEvent({
        kind: 'receipt_received', jid: chat.jid, messageId: msgId, relatedMessageId: decision.order?.id,
        at: startedAt, providerAt: normalizeTimestamp(rawMsg.messageTimestamp), reason: decision.classification,
        origin: 'customer', sku: decision.order?.sku
      });
      this.emit('orders-updated');
      if (decision.autoConfirmed && decision.order) {
        await this.deliverConfirmedOrder(decision.order);
        return;
      }
      if (decision.order?.paymentStatus === 'EN_REVISION' || decision.classification === 'DOS_ORDENES') {
        updateChatCrm(chat.jid, {
          needsHuman: true,
          followUpScheduledAt: 0,
          addTag: decision.classification === 'PAGO_TARDIO_MAPAS' ? 'Pago tardío mapas' : 'Comprobante en revisión'
        });
        this.emit('chats-updated');
      }
      if (!decision.replyText) return;
      await this.enqueueFixedReplies(chat.jid, remoteJid, [decision.replyText], {
        senderLabel: 'Estado del comprobante',
        duringSleep: schedule.isSleepWindow,
        guardOrderNotConfirmedId: decision.order?.id,
        ignoreEpoch: true,
        dedupeKey: receiptKey ? `rcpt_reply_${receiptKey}` : ''
      });
    } finally {
      if (receiptKey) this.processingReceiptIds.delete(receiptKey);
    }
  }

  async readIncomingReceipt(rawMsg, config) {
    const unwrapped = unwrapMessage(rawMsg.message);
    const mimeType = unwrapped?.imageMessage?.mimetype || 'image/jpeg';
    let imageBuffer = null;
    try {
      imageBuffer = await downloadMediaMessage(
        rawMsg,
        'buffer',
        {},
        { logger: pino({ level: 'silent' }), reuploadRequest: this.sock?.updateMediaMessage }
      );
    } catch (dlErr) {
      console.error('No se pudo descargar imagen de WhatsApp:', dlErr.message);
    }

    let ocr = { tipo: 'indeterminado', legibilidad: 'parcial', campos_ambiguos: ['descarga_pendiente'] };
    if (imageBuffer && Buffer.isBuffer(imageBuffer) && imageBuffer.length > 0) {
      try {
        const vision = await analyzeReceiptImageWithGemini({ config, imageBuffer, mimeType });
        ocr = vision.ocr;
      } catch {
        this.emit('log', {
          level: 'warn',
          text: 'No se pudo extraer la información del comprobante. Quedó disponible para revisión humana.'
        });
      }
    }
    return { imageBuffer, mimeType, ocr };
  }

  async handleIncomingVoiceNote({ rawMsg, chat, remoteJid, senderName, config, timestamp, incomingId }) {
    const unwrapped = unwrapMessage(rawMsg.message);
    const audioMsg = unwrapped?.audioMessage;
    if (!audioMsg) return false;
    const durationSec = Number(audioMsg.seconds || 0);
    if (durationSec > 180) return false;

    let audioBuffer = null;
    try {
      audioBuffer = await downloadMediaMessage(
        rawMsg,
        'buffer',
        {},
        { logger: pino({ level: 'silent' }), reuploadRequest: this.sock?.updateMediaMessage }
      );
    } catch {
      return false;
    }
    if (!audioBuffer || !Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) return false;

    const transcription = await transcribeVoiceNoteWithGroq({
      config,
      audioBuffer,
      mimeType: audioMsg.mimetype || 'audio/ogg'
    });
    if (!transcription.ok || !transcription.text) return false;

    this.recordIncomingCustomerEvent(chat.jid, timestamp, 'nota_de_voz_transcrita');
    appendMessage(chat.jid, {
      id: `${incomingId || Date.now()}_transcript`,
      fromMe: false,
      isAi: false,
      sender: senderName || chat.name,
      text: `[Nota de voz transcrita]: ${transcription.text}`,
      timestamp: Date.now()
    });
    this.emit('log', {
      level: 'info',
      text: `Nota de voz transcrita (${transcription.modelUsed}) para "${chat.name}".`
    });
    this.emit('chats-updated');
    this.scheduleBufferedTurn(chat.jid, remoteJid, transcription.text, senderName || chat.name, config, incomingId);
    return true;
  }

  noteSalesIncoming(jid, incomingId, timestamp) {
    const chat = getChatByJid(jid);
    if (!chat || !incomingId || timestamp < Number(chat.crm?.lastIncomingEventAt || 0)) return;
    this.cancelAulaPrimeFollowUp(jid);
    updateChatCrm(jid, { lastIncomingMessageId: incomingId });
  }

  scheduleBufferedTurn(chatKeyJid, remoteJid, text, senderName, config, incomingId = '') {
    const existing = this.incomingBuffers.get(chatKeyJid);
    if (existing) {
      clearTimeout(existing.timer);
      if (existing.typingTimer) clearTimeout(existing.typingTimer);
      existing.texts.push(text);
      existing.remoteJid = remoteJid;
      existing.incomingId = incomingId || existing.incomingId;
      if (senderName) existing.senderName = senderName;
    }

    const entry = existing || {
      remoteJid,
      senderName,
      texts: [text],
      incomingId,
      timer: null,
      typingTimer: null,
      scheduledDelayMs: 0
    };

    // Variable natural human pacing: 8 to 10 seconds before reply, non-blocking
    const debounceMs = this.computeInitialReplyDelayMs(config);
    entry.scheduledDelayMs = debounceMs;
    if (incomingId) recordSalesEvent({ kind: 'queued', jid: chatKeyJid, messageId: incomingId });

    // Realistic reading pause (~35% of wait = ~3s), then start "escribiendo..." for remaining ~5-6.5s
    const startTypingAt = Math.min(3500, Math.max(1200, Math.floor(debounceMs * 0.35)));
    entry.typingTimer = setTimeout(() => {
      if (this.sock && this.status === 'connected') {
        this.sock.sendPresenceUpdate('composing', entry.remoteJid).catch(() => {});
      }
      this.emit('typing', { jid: chatKeyJid, isTyping: true });
    }, startTypingAt);

    entry.timer = setTimeout(() => {
      this.incomingBuffers.delete(chatKeyJid);
      if (entry.typingTimer) clearTimeout(entry.typingTimer);
      const combinedText = entry.texts.join('\n').trim();
      if (combinedText) {
        this.processBufferedCustomerTurn(chatKeyJid, entry.remoteJid, combinedText, entry.senderName, entry.incomingId);
      }
    }, debounceMs);

    this.incomingBuffers.set(chatKeyJid, entry);
    return debounceMs;
  }

  processBufferedCustomerTurn(chatKeyJid, remoteJid, combinedText, senderName, incomingId = '') {
    const config = loadConfig();
    const chat = getChatByJid(chatKeyJid);
    incomingId ||= chat?.messages?.findLast((msg) => !msg.fromMe)?.id || chat?.crm?.lastIncomingMessageId || '';
    if (incomingId) recordSalesEvent({ kind: 'processing', jid: chatKeyJid, messageId: incomingId });
    if (!chat || !config.botEnabled || config.schedule?.mode === 'suggest') {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      return;
    }

    const normCombinedEarly = normalizeSimpleText(combinedText);
    const hasCustomerInquiry = isExplicitCustomerInquiry(combinedText) || detectBuyIntent(normCombinedEarly);

    // Revisable AI-tag auto-unpause ONLY (never overrides manualExclusion, followUpOptOut, or confirmed manual operator pause)
    if (chat.aiPaused && hasCustomerInquiry && !chat.crm?.manualExclusion && !chat.crm?.followUpOptOut) {
      const crmTags = Array.isArray(chat.crm?.tags) ? chat.crm.tags : [];
      const hasRevisableAiTag = crmTags.some((t) =>
        ['bot externo', 'bot_externo', 'no_comercial', 'no comercial', 'archivar'].includes(String(t).toLowerCase())
      );
      const isManualOperatorPause = Boolean(
        chat.crm?.manualTakeoverAt &&
          !hasRevisableAiTag &&
          /manual|operador|teléfono|telefono/i.test(String(chat.crm?.pauseReason || ''))
      );
      if (!isManualOperatorPause && (hasRevisableAiTag || chat.crm?.stage === 'lost' || String(chat.crm?.intentLabel || '').toLowerCase() === 'no comercial')) {
        setChatAiPaused(chat.jid, false, {
          actor: 'sistema_revisable',
          reason: 'Reactivado por consulta comercial confirmada',
          isManualOperator: false
        });
        const cleanTags = crmTags.filter(
          (t) => !['bot externo', 'bot_externo', 'no_comercial', 'no comercial', 'archivar', 'chat_personal'].includes(String(t).toLowerCase())
        );
        updateChatCrm(chat.jid, {
          stage: detectBuyIntent(normCombinedEarly) ? 'quoted' : 'interested',
          intentStatus: detectBuyIntent(normCombinedEarly) ? 'intencion_pago' : 'interesado',
          intentLabel: detectBuyIntent(normCombinedEarly) ? 'Intención de pago' : 'Interesado',
          intentScore: Math.max(Number(chat.crm?.intentScore) || 0, 75),
          followUpOptOut: false,
          followUpScheduledAt: 0,
          tags: cleanTags
        });
        chat.aiPaused = false;
        this.emit('chats-updated');
      }
    }

    if (chat.aiPaused) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      return;
    }
    if (isChatExcludedFromBot(config, chat, combinedText)) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      return;
    }

    const schedule = evaluateSchedule(config);
    const antiBan = this.getAntiBanConfig(config);
    if (antiBan.enabled && antiBan.botToBotShield) {
      const botCheck = detectAutomatedOrServiceSender({
        senderName,
        chatName: chat.name,
        text: combinedText
      });
      if (botCheck.isBot) {
        this.emit('typing', { jid: chatKeyJid, isTyping: false });
        this.silenceExternalBotChat(chat, botCheck.reason);
        return;
      }
    }

    const alreadySentCard =
      Array.isArray(chat.crm?.sentRuleIds) &&
      (chat.crm.sentRuleIds.includes('kw_capi_ventas') || chat.crm.sentRuleIds.includes('kw_resend_image'));
    const alreadyGreeted = hasRecentGreetingInChat(chat) || chat.messages.some((message) => message.adGreetingShown);
    const firstBotReply = isFirstBotReplyToProspect(chat);
    const normCombined = normalizeSimpleText(combinedText);

    // Warm-up hourly & daily new-contact cap check
    const quota = this.checkWarmUpLimits(chat.jid, config, firstBotReply);
    if (!quota.allowed) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      this.emit('log', {
        level: 'warn',
        text: `🛡️ Límite de calentamiento anti-ban alcanzado (${quota.reason}). Respuesta automática pausada para "${chat.name}" (puedes responder manualmente).`
      });
      return;
    }

    // Track customer goal, opt-out, or explicit agreed follow-up hour immediately
    const detectedGoal = detectCustomerGoal(normCombined);
    const earlyPatch = {};
    if (detectedGoal) earlyPatch.customerGoal = detectedGoal;
    if (detectFollowUpOptOut(normCombined)) {
      earlyPatch.followUpOptOut = true;
      earlyPatch.followUpScheduledAt = 0;
    }
    if (Object.keys(earlyPatch).length) {
      updateChatCrm(chat.jid, earlyPatch);
      this.emit('chats-updated');
    }

    if (earlyPatch.followUpOptOut) {
      // Auto-pause AI immediately after a polite farewell so uninterested users NEVER report spam (Scenario #36)
      setChatAiPaused(chat.jid, true, {
        actor: 'baja_cliente',
        reason: 'Solicitud de baja / opt-out del cliente',
        isManualOperator: false
      });
      updateChatCrm(chat.jid, {
        stage: 'lost',
        intentStatus: 'baja',
        intentLabel: 'Baja',
        followUpOptOut: true,
        followUpScheduledAt: 0,
        addTag: 'Baja'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        ['¡Entendido! 😊 Disculpa la molestia, no te volveremos a escribir por aquí. Que tengas un excelente día.'],
        { senderLabel: 'Baja automática (Anti-reporte)', duringSleep: schedule.isSleepWindow, skipMediaFilter: true }
      );
      return;
    }

    // Check if customer explicitly asked for phone number or said QR didn't load
    // 0A. Hard Server Gate: Support-First Access Help & Identity Clarification (Scenarios #23 & #47)
    const supportCheck = detectSupportOrAccessHelp(normCombined);
    if (supportCheck.isIdentityConfusion) {
      updateChatCrm(chat.jid, {
        intentStatus: 'soporte',
        intentLabel: 'Soporte',
        supportOpen: true,
        needsHuman: false,
        addTag: 'Soporte acceso'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [
          'Soy el asistente de Aula Prime y siempre te atiendo en este mismo hilo 😊 No somos dos personas distintas.\n\nEl acceso que te enviamos trae tu material ordenado en dos carpetas: *«El libro de inglés del Profesor Capi»* y *«El bono “No lo traduzcas, dilo”»*. Si prefieres hablar con una persona del equipo o necesitas que te guíe paso a paso para abrirlo, dime con confianza.'
        ],
        { senderLabel: 'Aclaración identidad y soporte', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    if (supportCheck.isSupport) {
      const paidOrders = getOrdersByJid(chat.jid).filter((o) => o.paymentStatus === 'CONFIRMADO');
      if (normCombined === 'acceso' && paidOrders.length > 0) {
        const links = resolvePrivateLinks(config);
        for (const ord of paidOrders) {
          const link = ord.sku === 'MAPAS_CAPI' ? links.mapasLink : links.libroLink;
          if (link) {
            this.deliverConfirmedOrder(ord, { isResend: true }).catch(() => {});
          }
        }
        return;
      }
      // Pause/defer Mapas promo immediately while access support is open (Scenario #23)
      markOrderAccessIssue(chat.jid, true, combinedText);
      updateChatCrm(chat.jid, {
        supportOpen: true,
        needsHuman: true,
        intentStatus: 'soporte',
        intentLabel: 'Soporte',
        addTag: 'Soporte acceso'
      });
      this.emit('orders-updated');
      this.emit('chats-updated');
      const helpReply =
        normCombined.includes('me pide permiso')
          ? 'Gracias por avisarme 😊 Vamos a revisarlo al toque. ¿Qué mensaje exacto te aparece en pantalla o con qué correo estás abriendo el enlace? Con ese dato el equipo de Aula Prime te habilita el acceso enseguida.'
          : 'Tranquilo/a, yo te guío paso a paso y sin apuro 😊\n\n1️⃣ Toca el enlace que te enviamos arriba.\n2️⃣ Se abrirán dos carpetas: *«El libro de inglés del Profesor Capi»* y *«El bono “No lo traduzcas, dilo”»*.\n3️⃣ Toca cualquiera de las dos para ver el PDF directo en tu celular.\n\nCuéntame qué te aparece en la pantalla al tocar el enlace y lo vemos juntos.';
      this.enqueueFixedReplies(chat.jid, remoteJid, [helpReply], {
        senderLabel: 'Soporte de acceso',
        duringSleep: schedule.isSleepWindow
      });
      return;
    }

    // 0A-2. Hard Block on Third-Party / Internal Competitor References (Scenario #41)
    if (detectThirdPartyAssetRequest(normCombined)) {
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [
          'Ese material interno no corresponde al catálogo público de Aula Prime 😊 Con gusto te muestro páginas reales de los *Apuntes de Inglés del Profesor Capi* o nuestro video demo corto de 20 segundos si quieres ver cómo es el libro.'
        ],
        { senderLabel: 'Bloqueo referencia externa', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    if (schedule.shouldRunKeywords && !chat.isGroup && this.handleSalesTurn({
      chat, remoteJid, incomingId, combinedText, norm: normCombined, config, schedule, firstBotReply, alreadyGreeted
    })) return;

    // 0A-3. Explicit Video Request -> Send ONLY verified 20s demo video (NEVER 34s original!) (Scenario #40)
    if (detectVideoRequest(normCombined)) {
      const demoAbs = resolveMediaFilePath(VIDEO_DEMO_MEDIA_FILE);
      if (demoAbs) {
        updateChatCrm(chat.jid, {
          stage: (STAGE_ORDER[chat.crm?.stage] || 0) < STAGE_ORDER.interested ? 'interested' : chat.crm.stage,
          intentStatus: 'interesado',
          intentLabel: 'Interesado',
          addTag: 'Vio video demo'
        });
        this.emit('chats-updated');
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          [
            '¡Claro! 😊 Aquí tienes un recorrido rápido de 20 segundos por dentro de los *Apuntes de Inglés del Profesor Capi* (todo explicado en español y súper visual).\n\n¿Te gustaría ver unas páginas con más calma o te paso el QR de Yape (*S/10*)?'
          ],
          {
            senderLabel: 'Video demo verificado (20s)',
            duringSleep: schedule.isSleepWindow,
            mediaFiles: [VIDEO_DEMO_MEDIA_FILE],
            mediaFile: VIDEO_DEMO_MEDIA_FILE,
            mediaId: VIDEO_DEMO_MEDIA_ID
          }
        );
        return;
      }
    }

    // 0A-4. Authorized Yape Holder Inquiry (Scenario #10) — reads private config/env ONLY on explicit request!
    if (detectYapeHolderQuestion(normCombined)) {
      const authPay = resolveAuthorizedPaymentDetails(config);
      const eligForPay = canAccessMapasOffer(chat.jid, config);
      const openOrds = findOpenOrdersByJid(chat.jid);
      const isMapasPay = openOrds.some((o) => o.sku === 'MAPAS_CAPI') && eligForPay.eligible;
      const amtText = isMapasPay ? 'S/6' : 'S/10';
      if (authPay.yapeHolderConfigured) {
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          [
            `Claro 😊 El Yape autorizado (*${authPay.yapeNumber}*) figura a nombre de *${authPay.yapeHolder}*. El monto total es *${amtText}*.\n\nApenas hagas el yapeo, pásame tu comprobante por aquí para verificar el abono y enviarte tu material.`
          ],
          { senderLabel: 'Titular autorizado Yape', duringSleep: schedule.isSleepWindow }
        );
        return;
      }
      updateChatCrm(chat.jid, { needsHuman: true, addTag: 'Confirmar titular Yape' });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [
          `Para darte total seguridad antes de yapear los *${amtText}*, acabo de pedir al equipo de Aula Prime que te confirme el titular exacto aquí mismo 😊`
        ],
        { senderLabel: 'Confirmar titular con equipo', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    // 0A-5. Unverified Claims Gate (Live classes / C1 certificate / audio) (Scenario #24)
    if (detectUnverifiedClaimsQuestion(normCombined)) {
      recordUnresolvedQuestion({
        question: combinedText,
        riskLevel: 'alto',
        jid: chat.jid,
        sku: 'CAPI_LIBRO'
      });
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [
          'Para ser totalmente sincero contigo 😊 El material de *S/10* son dos archivos *PDF descargables* (el libro ilustrado de 460 páginas + las 200 tarjetas de frases). *No* incluye clases en vivo, audios ni certificado C1; está enfocado en construir bases de *A1* y practicar situaciones cotidianas de *A2*.\n\nSi buscas algo distinto o tienes una consulta puntual, igual puedo dejarla para que el equipo la revise. ¿Te serviría para practicar lo básico por tu cuenta?'
        ],
        { senderLabel: 'Aclaración alcance verificado', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    // 0A-6. Postponement Without Explicit Time (Scenario #33: "Msñana")
    if (detectPostponementWithoutTime(normCombined)) {
      updateChatCrm(chat.jid, {
        intentStatus: 'espera',
        intentLabel: 'A la espera',
        followUpScheduledAt: 0,
        addTag: 'A la espera'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        ['¡Claro, sin ningún apuro! 😊 Cuando gustes retomar me escribes por aquí y con gusto te ayudo.'],
        { senderLabel: 'En espera (sin presión)', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    // 0A-7. Payment Claim Without Capture ("ya transferí" / "ya pagué") (Scenario #17)
    if (/\b(ya transferi|ya pague|ya yapee|ya hice el pago|ya deposite|ya cancele)\b/.test(normCombined) && !/\b(error|problema|no puedo)\b/.test(normCombined)) {
      const openForClaim = findOpenOrdersByJid(chat.jid);
      if (openForClaim.length === 1 && openForClaim[0].paymentStatus === 'PENDIENTE') {
        markOrderPaymentInReview(openForClaim[0].id, 'Cliente informó por WhatsApp que ya realizó el abono');
        this.emit('orders-updated');
      }
      updateChatCrm(chat.jid, {
        stage: 'quoted',
        intentStatus: 'intencion_pago',
        intentLabel: 'Pendiente verificación',
        needsHuman: true,
        addTag: 'Esperando comprobante'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        ['¡Gracias por avisarme! 😊 ¿Me podrías enviar por aquí la captura de tu comprobante para verificar el abono? Apenas quede confirmado por Aula Prime, te enviamos tu material digital en este mismo chat.'],
        { senderLabel: 'Solicitud de comprobante', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    // 0A-8. Explicit Tarjetas / Bono Preview Request (Scenario #12: ONLY when asked!)
    if (detectTarjetasSampleRequest(normCombined)) {
      updateChatCrm(chat.jid, {
        stage: (STAGE_ORDER[chat.crm?.stage] || 0) < STAGE_ORDER.interested ? 'interested' : chat.crm.stage,
        intentStatus: 'interesado',
        intentLabel: 'Interesado',
        addTag: 'Vio tarjetas bono'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [
          '¡Claro que sí! 😊 Aquí te paso dos páginas reales del bono de *200 tarjetas («No lo traduzcas, dilo»)* que viene incluido gratis con el libro.\n\nTe sirven para decir expresiones del día a día como realmente se hablan en inglés.'
        ],
        {
          senderLabel: 'Muestras tarjetas bono',
          duringSleep: schedule.isSleepWindow,
          mediaFiles: TARJETAS_SAMPLE_FILES,
          mediaFile: TARJETAS_SAMPLE_FILES[0],
          mediaId: 'tarjetas_p002'
        }
      );
      return;
    }

    // 0B. Hard Server Gate: Backup Bank Transfer / CCI (uses privateDelivery + env ONLY on request)
    if (/\b(transferencia|transferir|cci|cuenta bancaria|otro banco|cuenta de banco|bcp|bbva|interbank)\b/.test(normCombined)) {
      const authPay = resolveAuthorizedPaymentDetails(config);
      const asksCci = /\b(cci|otro banco|interbancaria)\b/.test(normCombined);
      const hasBankAndHolder = Boolean(authPay.backupTransferBank && authPay.backupTransferHolder && authPay.backupTransferAccount);
      const hasCci = Boolean(authPay.backupTransferCci);
      if ((asksCci && !hasCci) || !hasBankAndHolder) {
        updateChatCrm(chat.jid, { needsHuman: true, addTag: 'Pidió transferencia' });
        this.emit('chats-updated');
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          ['Te ayudo a coordinar la transferencia con Aula Prime para que puedas confirmar los datos antes de pagar.'],
          { senderLabel: 'Transferencia de respaldo', duringSleep: schedule.isSleepWindow }
        );
        return;
      }
      const eligMap = canAccessMapasOffer(chat.jid, config);
      const pendingAmt = eligMap.mapasOrder && eligMap.mapasOrder.paymentStatus !== 'CONFIRMADO' ? 'S/6' : 'S/10';
      const lines = [
        `Puedes realizar la transferencia de *${pendingAmt}* a nuestra cuenta de respaldo:`,
        `🏦 *Banco:* ${authPay.backupTransferBank}`,
        `👤 *Titular:* ${authPay.backupTransferHolder}`,
        `🔢 *Cuenta:* ${authPay.backupTransferAccount}`
      ];
      if (hasCci) lines.push(`🌐 *CCI:* ${authPay.backupTransferCci}`);
      lines.push('', 'Envíame el comprobante por este chat para verificar el abono.');
      this.enqueueFixedReplies(chat.jid, remoteJid, [lines.join('\n')], {
        senderLabel: 'Transferencia de respaldo',
        duringSleep: schedule.isSleepWindow
      });
      return;
    }

    // 0C. Hard Server Gate: Private Mapas Mentales Offer (S/6 ONLY for verified delivered LIBRO_CAPI buyers without access issues, with real 5h expiry!)
    const mentionsMapas = /\b(mapas|mapa mental|mapas mentales|ingles visual)\b/.test(normCombined);
    const mentionsOtherNumber =
      /\b(otro numero|otra linea|otro celular|otro telefono|otro whatsapp|numero de mi|desde otro|con otro numero|con otro cel|otro contacto)\b/.test(
        normCombined
      );
    const mapasElig = canAccessMapasOffer(chat.jid, config);
    const lastBotMsg = [...(chat.messages || [])].reverse().find((m) => m.fromMe);
    const lastBotText = String(lastBotMsg?.text || '').toLowerCase();
    const lastBotMediaId = String(lastBotMsg?.mediaId || '').toUpperCase();
    const isInMapasContext =
      Boolean(lastBotMsg) &&
      Date.now() - (Number(lastBotMsg.timestamp) || 0) < 24 * 3600 * 1000 &&
      (lastBotMediaId === 'PROFESOR_CAPI_MAPAS_PROMO_COMPRADORES' ||
        lastBotMediaId === 'CAPI_MAPAS_OFERTA' ||
        lastBotMediaId === 'CAPI_MAPAS_MUESTRA' ||
        lastBotMediaId === 'MUESTRA_MAPAS_P110_PREPOSICIONES' ||
        lastBotText.includes('mapas mentales de ingles') ||
        lastBotText.includes('mapas mentales de inglés') ||
        lastBotText.includes('muestra de mapas') ||
        lastBotText.includes('promoción del profesor capi') ||
        lastBotText.includes('promoción exclusiva por tu compra del profesor capi') ||
        lastBotText.includes('comprar los mapas') ||
        lastBotText.includes('antes de abrir tu pedido'));

    const wantsDeclineMapas =
      /^(no|no gracias|nop|nope|paso|por ahora no|ahora no|luego|despues|mas adelante|tal vez luego|solo el libro|solo queria el libro|gracias solo queria el libro)$/.test(
        normCombined
      ) ||
      /\b(no gracias|no quiero|no me interesa|ahora no|por ahora no|solo queria el libro|solo el libro|no los quiero|no voy a comprar)\b/.test(
        normCombined
      );
    const wantsSampleMapas =
      /\b(muestras? de mapas|muestras?|ver unas? muestras?|ver muestras?|paginas?|ejemplos?|como es|por dentro)\b/.test(normCombined) ||
      (AFFIRMATIVE.test(normCombined) && this.pendingSalesQuestion(chat)?.kind === 'samples');
    const wantsBuyMapas =
      ((AFFIRMATIVE.test(normCombined) && this.pendingSalesQuestion(chat)?.kind === 'payment') ||
        /\b(comprarlos|quiero comprar|lo quiero|los quiero|quiero pagar|adquirir|dame el yape|datos de pago|pasame los datos(?: para comprar)?|si comprarlo|si comprarlos|me interesa comprar)\b/.test(
          normCombined
        )) &&
      !wantsDeclineMapas &&
      !wantsSampleMapas;
    const isAmbiguousInOfferContext =
      isInMapasContext &&
      !mentionsMapas &&
      !wantsDeclineMapas &&
      !wantsSampleMapas &&
      !wantsBuyMapas &&
      /^(ok|okay|mmm|hmm|ya|gracias|interesante|veremos|puede ser|tal vez|quizas|bueno|bien)$/.test(normCombined);
    const wantsResendMapasLink =
      /\b(enlace|link|acceso|reenvi|otra vez|de nuevo|nuevamente|descarg|abrir|perdi|borr|pasa|mand)\b/.test(normCombined);

    const shouldHandleMapasGate =
      mentionsMapas ||
      (mapasElig.hasDeliveredLibro &&
        !mapasElig.alreadyBoughtMapas &&
        isInMapasContext &&
        (wantsDeclineMapas || wantsSampleMapas || wantsBuyMapas || isAmbiguousInOfferContext));

    if (shouldHandleMapasGate) {
      if (!mapasElig.hasDeliveredLibro) {
        // Hard block: NEVER reveal S/6, S/12 or private Mapas images to non-buyers, undelivered orders, or chats with pending access issues!
        if (mentionsOtherNumber) {
          updateChatCrm(chat.jid, { needsHuman: true, addTag: 'Revisar compra otro número' });
          this.emit('chats-updated');
          this.emit('log', {
            level: 'warn',
            text: `"${chat.name}" indica que compró el libro con otro número: escalado a revisión de Aula Prime antes de mostrar Mapas.`
          });
          this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.OTHER_NUMBER_REVIEW], {
            senderLabel: 'Revisión compra otro número',
            duringSleep: schedule.isSleepWindow
          });
          return;
        }
        this.emit('log', {
          level: 'info',
          text: `Bloqueo de servidor Mapas Mentales en "${chat.name}" (aún no compró/recibió el libro o tiene acceso pendiente).`
        });
        this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE], {
          senderLabel: 'Bloqueo promoción privada',
          duringSleep: schedule.isSleepWindow
        });
        return;
      }
      if (mapasElig.alreadyBoughtMapas) {
        if (wantsResendMapasLink && mapasElig.mapasOrder?.paymentStatus === 'CONFIRMADO') {
          this.deliverConfirmedOrder(mapasElig.mapasOrder, { isResend: true }).catch(() => {});
          return;
        }
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          ['Ya tienes tu compra confirmada de *Mapas Mentales de Inglés Visual*. Si necesitas que te reenvíe el enlace de los mapas, escríbeme *ACCESO* o pídeme el enlace de los mapas. 😊'],
          { senderLabel: 'Pedido Mapas existente', duringSleep: schedule.isSleepWindow }
        );
        return;
      }
      if (wantsDeclineMapas) {
        this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.DECLINE], {
          senderLabel: 'Cierre cordial Mapas',
          duringSleep: schedule.isSleepWindow
        });
        return;
      }
      // Scenario #15: Buyer asks whether Mapas were already included in the S/10 payment -> clarify warmly WITHOUT repeating full promo!
      if (detectMapasConfusionQuestion(normCombined)) {
        const promoHint = mapasElig.canOfferPromoPrice && mapasElig.mapsOfferExpiresLabel
          ? ` Si te interesan aparte, la promo opcional de *S/6* sigue vigente hasta ${mapasElig.mapsOfferExpiresLabel}, sin ningún compromiso.`
          : '';
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          [
            `Los *S/10* que pagaste incluyeron el libro completo (*460 páginas*) más las *200 tarjetas de frases de regalo* 😊 Los Mapas Mentales son un complemento aparte y totalmente opcional.${promoHint}\n\nPrimero, ¿pudiste abrir bien tu libro y tus tarjetas?`
          ],
          { senderLabel: 'Aclaración libro+tarjetas vs mapas', duringSleep: schedule.isSleepWindow }
        );
        return;
      }
      // Enforce real 5-hour expiration: stop offering S/6 and never quote another unapproved price
      if (mapasElig.mapsOfferExpired) {
        this.emit('log', {
          level: 'info',
          text: `Promoción de Mapas vencida en "${chat.name}" (venció el ${mapasElig.mapsOfferExpiresLabel}).`
        });
        this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.EXPIRED], {
          senderLabel: 'Promoción Mapas vencida',
          duringSleep: schedule.isSleepWindow
        });
        return;
      }
      if (wantsSampleMapas && !wantsBuyMapas) {
        // Scenario #13: Pick unseen Mapas samples (initial p044+p038 -> extra p110+p150 when asking for other samples!)
        const asksOtherMapas = /\b(otras|mas muestras|más muestras|otros ejemplos|otra pagina|otras paginas|nuevas muestras)\b/.test(normCombined);
        const chosenSamples = selectNextMapasSamples(chat, asksOtherMapas);
        const prevSent = Array.isArray(chat.crm?.sentMapasSamples) ? chat.crm.sentMapasSamples : [];
        const updatedSent = [...new Set([...prevSent, ...chosenSamples.map((s) => s.id)])];
        updateChatCrm(chat.jid, { sentMapasSamples: updatedSent });
        this.emit('chats-updated');
        const sampleCaption = asksOtherMapas
          ? '¡Claro! 😊 Aquí tienes otras dos páginas reales de los *Mapas Mentales de Inglés Visual* (preposiciones de tiempo y mapa de verbos). 🧠📖'
          : FIXED_MAPAS_MESSAGES.SAMPLE_CAPTION;
        this.enqueueFixedReplies(chat.jid, remoteJid, [sampleCaption], {
          senderLabel: 'Muestras privadas Mapas',
          duringSleep: schedule.isSleepWindow,
          mediaFiles: chosenSamples.map((s) => s.file),
          mediaFile: chosenSamples[0].file,
          mediaId: chosenSamples[0].id
        });
        return;
      }
      if (isAmbiguousInOfferContext) {
        this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.AMBIGUOUS_CONFIRM], {
          senderLabel: 'Confirmación intención Mapas',
          duringSleep: schedule.isSleepWindow
        });
        return;
      }
      if (wantsBuyMapas) {
        this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, { sku: 'MAPAS_CAPI' });
        return;
      }
      // Verified buyer asks about Mapas generally while active -> send promo image ONCE (preserving original expiry on follow-ups!)
      if (!mapasElig.mapasResourceReady) {
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          ['Los Mapas Mentales de Inglés Visual están en preparación para tu acceso privado. Aula Prime te avisará en cuanto quede listo.'],
          { senderLabel: 'Mapas Mentales', duringSleep: schedule.isSleepWindow }
        );
        return;
      }
      const targetLibroId = mapasElig.libroOrder?.id || '';
      const reserved = reserveMapasOfferExpiry(targetLibroId);
      const offerMsg = buildMapasOfferMessage(reserved.canPersist ? reserved.expiresAt : 0);
      if (!mapasElig.mapsOfferAlreadySent) {
        this.enqueueFixedReplies(chat.jid, remoteJid, [offerMsg], {
          senderLabel: 'Oferta privada Mapas S/6',
          duringSleep: schedule.isSleepWindow,
          mediaFiles: [MAPAS_PROMO_MEDIA_FILE],
          mediaFile: MAPAS_PROMO_MEDIA_FILE,
          mediaId: MAPAS_PROMO_MEDIA_ID,
          dedupeKey: targetLibroId ? `mapas_offer_${targetLibroId}` : '',
          onFirstSent: (sentMsg) => {
            if (targetLibroId) {
              markOrderMapsOfferSent(targetLibroId, {
                sentAt: Date.now(),
                expiresAt: reserved.canPersist ? reserved.expiresAt : 0,
                msgId: sentMsg?.key?.id || ''
              });
              this.emit('orders-updated');
            }
          }
        });
      } else {
        // Keep exact original expiry timestamp on subsequent inquiries without resending promo image
        this.enqueueFixedReplies(chat.jid, remoteJid, [offerMsg], {
          senderLabel: 'Oferta privada Mapas S/6',
          duringSleep: schedule.isSleepWindow
        });
      }
      return;
    }

    // 0F. Specific Topic Sample Request (Scenario #7: e.g. comida en viaje -> single page p296, NOT all 5!)
    const specificTopic = detectSpecificTopicSample(normCombined);
    if (specificTopic && !detectPriceQuery(normCombined)) {
      const topicMediaAllowed = this.filterAllowedMediaForAntiBan(chat, [specificTopic.mediaFile], combinedText, config);
      updateChatCrm(chat.jid, {
        stage: (STAGE_ORDER[chat.crm?.stage] || 0) < STAGE_ORDER.interested ? 'interested' : chat.crm.stage,
        intentStatus: 'interesado',
        intentLabel: 'Interesado',
        addTag: `Tema ${specificTopic.mediaId}`
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(chat.jid, remoteJid, [specificTopic.replyText], {
        senderLabel: `Muestra puntual (${specificTopic.ref})`,
        duringSleep: schedule.isSleepWindow,
        mediaFiles: topicMediaAllowed.allowed,
        mediaFile: topicMediaAllowed.allowed[0] || '',
        mediaId: topicMediaAllowed.allowed.length ? specificTopic.mediaId : ''
      });
      return;
    }

    // 0G. Beginner Who Already Saw Samples (Scenario #4: orient from p024 without repeating 5 samples or re-asking level)
    if (detectedGoal === 'cero' && Number(chat.crm?.lastSamplesSentAt) > 0) {
      updateChatCrm(chat.jid, {
        stage: (STAGE_ORDER[chat.crm?.stage] || 0) < STAGE_ORDER.interested ? 'interested' : chat.crm.stage,
        intentStatus: 'interesado',
        intentLabel: 'Interesado',
        customerGoal: 'cero'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [
          '¡Qué bien que te animes a empezar desde cero! 😊 Como ya viste en la *pág. 24* que te compartí, el libro arranca justo por lo más básico — pronombres, saludos y frases cortas explicadas en español paso a paso.\n\nEl libro completo (*460 páginas* en PDF) + las *200 tarjetas de regalo* cuestan *S/10 en total*. ¿Te paso el QR de Yape o te quedó alguna duda?'
        ],
        { senderLabel: 'Orientación principiante (p024)', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    // 0H. Bare Generic Greeting with Unknown Origin (Scenario #2: "Holaa" -> 1 warm question, 0 marketing sends!)
    if (detectBareGreeting(normCombined) && firstBotReply && (!chat.crm?.origin || chat.crm.origin === 'directo')) {
      const effectiveModeForGreeting = resolveEffectiveBotMode({
        config,
        chat,
        webIngress: null,
        orders: getOrdersByJid(chat.jid)
      });
      if (effectiveModeForGreeting === 'web_support' && !chat.crm?.webDisambiguationAskedAt) {
        updateChatCrm(chat.jid, {
          greetedAt: Date.now(),
          origin: 'web_predeterminado',
          effectiveMode: 'web_support',
          conversationReason: 'aclarar_motivo_web',
          webDisambiguationAskedAt: Date.now(),
          intentStatus: 'consulta',
          intentLabel: 'Consulta'
        });
        this.emit('chats-updated');
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          [SALES_COPY.webDisambiguate],
          {
            senderLabel: 'Saludo web (aclarar motivo)',
            duringSleep: schedule.isSleepWindow,
            salesAction: 'web_disambiguate',
            onFirstSent: (sent) => updateChatCrm(chat.jid, {
              salesQuestion: { kind: 'web_disambiguate', providerId: sent.key.id, sku: 'PACK_WEB', at: Date.now() }
            })
          }
        );
        return;
      }
      updateChatCrm(chat.jid, {
        greetedAt: Date.now(),
        effectiveMode: effectiveModeForGreeting,
        conversationReason: 'consulta_directa',
        intentStatus: 'consulta',
        intentLabel: 'Consulta'
      });
      this.emit('chats-updated');
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        ['¡Hola! 😊 ¿Nos escribes por los *Apuntes de Inglés del Profesor Capi*?'],
        {
          senderLabel: 'Saludo cálido (aclarar producto)', duringSleep: schedule.isSleepWindow, salesAction: 'greeting',
          onFirstSent: (sent) => updateChatCrm(chat.jid, {
            salesQuestion: { kind: 'intro', providerId: sent.key.id, sku: 'LIBRO_CAPI', at: Date.now() }
          })
        }
      );
      return;
    }

    // 1. Evaluate Sendy Pro / ManyChat Keyword Rules & Interactive Menus
    const kwMatch = evaluateKeywordRules({
      config,
      incomingText: combinedText,
      chat,
      scheduleActive: schedule.shouldRunKeywords
    });

    if (kwMatch) {
      if (kwMatch.type === 'menu_option') {
        updateChatCrm(chat.jid, { pendingMenuRuleId: '', pendingMenuAt: 0 });
        this.emit('chats-updated');
        this.emit('log', {
          level: 'info',
          text: `Opción de menú "${kwMatch.option.key}" activada para "${chat.name}".`
        });
        if (kwMatch.replyMessages.length > 0) {
          this.enqueueFixedReplies(chat.jid, remoteJid, kwMatch.replyMessages, {
            senderLabel: `Menú · ${kwMatch.option.label || kwMatch.option.key}`,
            duringSleep: schedule.isSleepWindow
          });
          return;
        }
      } else if (kwMatch.type === 'rule') {
        const rule = kwMatch.rule;

        // If customer combined an ad entry/greeting/what-includes with a concrete doubt (e.g., B1, audio, physical book, speaking),
        // let AI answer directly from context AND attach Profesor_Capi_Que_Incluye on the first reply!
        if ((rule.id === 'kw_ad_entry' || rule.id === 'kw_what_includes' || rule.id === 'kw_capi_ventas') && hasConcreteBookDoubt(combinedText) && schedule.shouldReplyAi) {
          const aiCreds = resolveAiSettings(config);
          if (aiCreds.apiKey) {
            this.emit('log', {
              level: 'info',
              text: `Consulta concreta detectada en "${chat.name}": respondiendo con IA desde el contexto.`
            });
            this.enqueueAiReply(chat.jid, remoteJid, combinedText, senderName || chat.name, {
              isSleepMode: schedule.isSleepWindow,
              alreadySentCard,
              alreadyGreeted,
              isFirstBotReply: firstBotReply,
              forceSendImage: firstBotReply || rule.id === 'kw_what_includes' ? WELCOME_CONTENT_MEDIA_FILE : '',
              keywordGuide:
                'El cliente ya trajo una consulta o meta concreta. Responde directo con precisión usando el catálogo de 435 páginas y niveles A1/A2/B1. Usa Profesor_Capi_Que_Incluye (sin precio prematuro, salvo que haya preguntado el precio) y cierra con una pregunta útil (por ejemplo, ofrecer una muestra).',
              markRuleId: rule.id
            });
            return;
          }
        }

        // If conversation is already ongoing (>=2 bot replies) and kw_ad_entry matched on a generic word like "libro" or "ingles",
        // let AI continue naturally from context instead of repeating the initial ad welcome!
        const priorBotMsgsCount = (chat.messages || []).filter((m) => m.fromMe && m.isAi).length;
        if (rule.id === 'kw_ad_entry' && priorBotMsgsCount >= 2 && schedule.shouldReplyAi && resolveAiSettings(config).apiKey) {
          this.enqueueAiReply(chat.jid, remoteJid, combinedText, senderName || chat.name, {
            isSleepMode: schedule.isSleepWindow,
            alreadySentCard,
            alreadyGreeted: true,
            isFirstBotReply: false
          });
          return;
        }

        const crmPatch = {};
        if (rule.tag) crmPatch.addTag = rule.tag;
        if (rule.stage && (STAGE_ORDER[rule.stage] || 0) >= (STAGE_ORDER[chat.crm?.stage] || 0)) {
          crmPatch.stage = rule.stage;
        }
        if (rule.pauseAndHandoff) {
          crmPatch.needsHuman = true;
          setChatAiPaused(chat.jid, true);
        }
        if (rule.id === 'kw_ad_entry') {
          crmPatch.greetedAt = Date.now();
        }
        if (rule.id === 'kw_price' || rule.id === 'kw_yape_qr' || rule.id === 'kw_yape_number' || rule.id === 'kw_resend_image') {
          crmPatch.priceSharedAt = Date.now();
        }
        if (rule.actionType === 'menu') {
          crmPatch.pendingMenuRuleId = rule.id;
          crmPatch.pendingMenuAt = Date.now();
        }

        const aiCredsForRule = resolveAiSettings(config);
        const shouldUseAiReasoningForRule =
          rule.actionType === 'ai_guide' ||
          (antiBan.enabled && antiBan.aiFirstReasoning && rule.actionType !== 'menu' && Boolean(aiCredsForRule.apiKey));

        if (shouldUseAiReasoningForRule && (schedule.shouldReplyAi || rule.when === 'always')) {
          if (Object.keys(crmPatch).length) {
            updateChatCrm(chat.jid, crmPatch);
            this.emit('chats-updated');
          }
          if (!aiCredsForRule.apiKey) {
            this.emit('log', { level: 'warn', text: `Falta clave API para responder regla IA "${rule.name}".` });
            this.emit('typing', { jid: chatKeyJid, isTyping: false });
            return;
          }
          const ruleSuggestedMedia = (kwMatch.mediaFiles?.length ? kwMatch.mediaFiles : (kwMatch.mediaFile ? [kwMatch.mediaFile] : []))
            .filter((f) => {
              const id = String(f).replace(/\.[^.]+$/, '').toUpperCase();
              return !PRIVATE_MEDIA_IDS.has(id) || mapasElig.eligible;
            });
          const guideParts = [
            `Intención detectada (${rule.name}, disparador "${kwMatch.matchedKeyword}").`,
            rule.response ? `Guía sugerida (NO la copies literal, adáptala naturalmente a lo que dijo el usuario): ${rule.response}` : ''
          ].filter(Boolean);
          this.enqueueAiReply(chat.jid, remoteJid, combinedText, senderName || chat.name, {
            isSleepMode: schedule.isSleepWindow,
            keywordGuide: guideParts.join('\n'),
            suggestedMediaFiles: ruleSuggestedMedia,
            afterMediaText: rule.id === 'kw_muestra' ? buildContextualSampleClosing(kwMatch.afterMediaText || '', chat) : '',
            markRuleId: rule.sendOncePerChat ? rule.id : '',
            isPaymentRule: rule.id === 'kw_yape_qr' || rule.id === 'kw_yape_number' || rule.id === 'kw_yape',
            alreadySentCard,
            alreadyGreeted,
            isFirstBotReply: firstBotReply
          });
          return;
        }

        if ((rule.actionType === 'exact' || rule.actionType === 'menu') && (kwMatch.replyMessages.length > 0 || kwMatch.mediaFile || (kwMatch.mediaFiles && kwMatch.mediaFiles.length > 0))) {
          // Enforce hard server gate on private Mapas images even on manual keyword rules!
          let allowedFiles = (kwMatch.mediaFiles?.length ? kwMatch.mediaFiles : (kwMatch.mediaFile ? [kwMatch.mediaFile] : []))
            .filter((f) => {
              const id = String(f).replace(/\.[^.]+$/, '').toUpperCase();
              return !PRIVATE_MEDIA_IDS.has(id) || mapasElig.eligible;
            });

          let effectiveMediaId = kwMatch.mediaId || '';
          // Universal first-reply visual rule ONLY when 2-step anti-ban first-contact mode is OFF
          if (firstBotReply && allowedFiles.length === 0 && !NON_VISUAL_RULE_IDS.has(rule.id) && !(antiBan.enabled && antiBan.twoStepFirstContact)) {
            allowedFiles.push(WELCOME_CONTENT_MEDIA_FILE);
            effectiveMediaId = WELCOME_CONTENT_MEDIA_ID;
          }

          // Enforce 2-step first contact & anti-duplicate-media cooldown
          const filteredMedia = this.filterAllowedMediaForAntiBan(chat, allowedFiles, combinedText, config);
          allowedFiles = filteredMedia.allowed;
          if (!allowedFiles.length) effectiveMediaId = '';

          // Defer marking sendOncePerChat until media delivery succeeds when media is required!
          const deferRuleMarkToMedia = Boolean(rule.sendOncePerChat && allowedFiles.length > 0);
          if (rule.sendOncePerChat && !deferRuleMarkToMedia) {
            crmPatch.addSentRuleId = rule.id;
          }
          if (Object.keys(crmPatch).length) {
            updateChatCrm(chat.jid, crmPatch);
            this.emit('chats-updated');
          }

          let finalReplyMessages = kwMatch.replyMessages.length ? [...kwMatch.replyMessages] : [''];
          // Never double-greet if Meta/WhatsApp already showed a greeting in the chat (still sends the welcome image!)
          if ((rule.id === 'kw_ad_entry' || rule.id === 'kw_what_includes') && alreadyGreeted && finalReplyMessages[0]) {
            finalReplyMessages[0] = stripLeadingGreeting(finalReplyMessages[0]);
          }
          // Context-aware mobile PDF reply (offer QR if samples already shown, otherwise sample or QR)
          if (rule.id === 'kw_mobile_pdf') {
            finalReplyMessages[0] =
              Number(chat.crm?.lastSamplesSentAt) > 0
                ? 'Sí 😊 El libro y las tarjetas vienen en PDF. Puedes abrirlos y guardarlos en tu celular. ¿Te paso el QR de Yape para comprarlo?'
                : 'Sí 😊 El libro y las tarjetas vienen en PDF. Puedes abrirlos y guardarlos en tu celular. ¿Quieres ver unas páginas de muestra o te paso el QR de Yape?';
          }

          const finalAfterMedia =
            rule.id === 'kw_muestra'
              ? buildContextualSampleClosing(kwMatch.afterMediaText || '', chat)
              : (kwMatch.afterMediaText || '');

          this.emit('log', {
            level: 'info',
            text: `Regla "${rule.name}"${allowedFiles.length ? ` + ${allowedFiles.length} imagen(es)` : ''} disparada por "${kwMatch.matchedKeyword}" en "${chat.name}".`
          });
          this.enqueueFixedReplies(chat.jid, remoteJid, finalReplyMessages, {
            senderLabel: rule.name,
            duringSleep: schedule.isSleepWindow,
            mediaFile: allowedFiles[0] || '',
            mediaFiles: allowedFiles,
            mediaId: effectiveMediaId,
            markRuleIdOnMediaSuccess: deferRuleMarkToMedia ? rule.id : '',
            afterMediaText: finalAfterMedia,
            mediaIntervalMs: kwMatch.mediaIntervalMs || 3000,
            onSequenceCompleted:
              rule.id === 'kw_muestra'
                ? () => {
                    updateChatCrm(chat.jid, { lastSamplesSentAt: Date.now(), priceSharedAt: Date.now() });
                    this.emit('chats-updated');
                  }
                : undefined
          });
          return;
        }

        if (rule.sendOncePerChat) {
          crmPatch.addSentRuleId = rule.id;
        }
        if (Object.keys(crmPatch).length) {
          updateChatCrm(chat.jid, crmPatch);
          this.emit('chats-updated');
        }

        if (rule.actionType === 'ai_guide') {
          if (schedule.shouldReplyAi || rule.when === 'always') {
            const aiCreds = resolveAiSettings(config);
            if (!aiCreds.apiKey) {
              this.emit('log', { level: 'warn', text: `Falta clave API para responder regla IA "${rule.name}".` });
              this.emit('typing', { jid: chatKeyJid, isTyping: false });
              return;
            }
            this.enqueueAiReply(chat.jid, remoteJid, combinedText, senderName || chat.name, {
              isSleepMode: schedule.isSleepWindow,
              keywordGuide: rule.response,
              alreadySentCard,
              alreadyGreeted,
              isFirstBotReply: firstBotReply
            });
            return;
          }
        }
      }
    }

    // 2. Enforce Sleep / Schedule gate for general AI responses
    if (!schedule.shouldReplyAi) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      this.emit('log', {
        level: 'info',
        text: `Mensaje de "${chat.name}" recibido fuera de horario (${schedule.shortLabel}). Sin respuesta automática.`
      });
      return;
    }

    const aiCreds = resolveAiSettings(config);
    if (!aiCreds.apiKey) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      this.emit('log', {
        level: 'warn',
        text: `Mensaje de "${chat.name}" recibido, pero falta configurar tu API Key (${aiCreds.provider === 'gemini' ? 'Google Gemini' : 'OpenAI'}).`
      });
      return;
    }

    this.enqueueAiReply(chat.jid, remoteJid, combinedText, senderName || chat.name, {
      isSleepMode: schedule.isSleepWindow,
      keywordGuide: '',
      alreadySentCard,
      alreadyGreeted,
      isFirstBotReply: firstBotReply
    });
  }

  handleSalesTurn({ chat, remoteJid, incomingId, combinedText, norm, config, schedule, firstBotReply, alreadyGreeted }) {
    const duringSleep = schedule.isSleepWindow;
    const send = (action, steps, opts) => {
      this.enqueueSalesAction(chat, remoteJid, incomingId, action, steps, { duringSleep, ...opts });
      return true;
    };
    const answer = (action, text, opts) => send(action, [{ block: 'answer', text }], opts);
    const review = findPaymentReviewByJid(chat.jid);
    if (review) {
      return answer('payment_review', review.sku === 'MAPAS_CAPI'
        ? FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW_MAPAS : FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW,
      { reviewOrderId: review.id });
    }

    const allOrders = getOrdersByJid(chat.jid);
    const openOrders = findOpenOrdersByJid(chat.jid);
    const paidOrders = allOrders.filter((order) => order.paymentStatus === 'CONFIRMADO');
    const webIngress = detectWebIngress(combinedText, norm);
    const effectiveMode = resolveEffectiveBotMode({ config, chat, webIngress, orders: allOrders });
    const question = this.pendingSalesQuestion(chat);
    const shortYes = AFFIRMATIVE.test(norm);

    if (chat.crm?.effectiveMode !== effectiveMode) {
      updateChatCrm(chat.jid, { effectiveMode });
      this.emit('chats-updated');
    }

    // Callback request ("¿Me puedes llamar?") -> advisor alert with reason & authorization, asks preferred schedule if missing
    if (detectCallbackRequest(norm)) {
      const preferredSchedule = extractPreferredSchedule(combinedText, norm);
      updateChatCrm(chat.jid, {
        needsHuman: true,
        effectiveMode,
        conversationReason: 'llamada_solicitada',
        addTag: 'Llamada solicitada',
        callbackRequest: {
          requestedAt: Date.now(),
          reason: combinedText.slice(0, 220),
          authorized: true,
          preferredSchedule,
          status: 'pendiente'
        },
        salesQuestion: null
      });
      this.emit('log', {
        level: 'warn',
        text: `📞 Alerta de llamada solicitada por "${chat.name}" (autorizada · horario: ${preferredSchedule || 'por confirmar'}).`
      });
      this.emit('chats-updated');
      if (preferredSchedule) {
        return answer(
          'callback_request',
          `¡Perfecto! 😊 Anoté tu horario preferido (*${preferredSchedule}*) y ya avisé a un asesor de Aula Prime para que te llame. Si prefieres, también puedes resolver cualquier duda o completar tu compra por este chat.`
        );
      }
      return send(
        'callback_request',
        [{ block: 'answer', text: SALES_COPY.callbackAskTime, question: 'callback_schedule' }],
        { sku: effectiveMode === 'web_support' ? 'PACK_WEB' : 'LIBRO_CAPI' }
      );
    }

    if (question?.kind === 'callback_schedule') {
      const preferredSchedule = extractPreferredSchedule(combinedText, norm) || (combinedText.trim().length <= 60 ? combinedText.trim() : '');
      const asksSomethingElse = detectPriceQuery(norm) || detectBuyIntent(norm) || isSampleRequest(norm) || Boolean(webIngress);
      if (preferredSchedule && !asksSomethingElse) {
        updateChatCrm(chat.jid, {
          needsHuman: true,
          conversationReason: 'llamada_solicitada',
          callbackRequest: {
            ...(chat.crm?.callbackRequest || { requestedAt: Date.now(), authorized: true }),
            preferredSchedule,
            status: 'horario_registrado'
          },
          salesQuestion: null
        });
        this.emit('log', {
          level: 'info',
          text: `📞 Horario preferido de llamada registrado para "${chat.name}": ${preferredSchedule}.`
        });
        this.emit('chats-updated');
        return answer(
          'callback_request',
          `¡Listo! 😊 Dejé anotado tu horario (*${preferredSchedule}*) para que el asesor de Aula Prime te llame. Si prefieres avanzar antes, también puedes completar tu compra por este chat.`
        );
      }
    }

    // ==================== WEB INGRESS & WEB SUPPORT MODE ====================
    if (webIngress?.kind === 'web_yape' || (question?.kind === 'web_ref_clarify' && /\bAP-[A-Z0-9-]{4,40}\b/i.test(combinedText))) {
      const refCandidate = webIngress?.reference || (combinedText.match(/\b(AP-[A-Z0-9-]{4,40})\b/i)?.[1] || '').toUpperCase();
      const claimsAlreadyPaid = Boolean(webIngress?.claimsAlreadyPaid || /\b(ya pague|ya yapee|ya transferi|ya hice el pago)\b/.test(norm));
      updateChatCrm(chat.jid, {
        origin: 'web_checkout',
        effectiveMode: 'web_support',
        conversationReason: 'web_yape',
        stage: chat.crm.stage === 'won' ? 'won' : 'quoted',
        intentStatus: 'intencion_pago',
        intentLabel: 'Intención de pago',
        addTag: 'Web · Yape'
      });
      this.emit('chats-updated');

      const isMercadoPagoClaim = Boolean(webIngress?.channel === 'mercadopago' && claimsAlreadyPaid);

      if (!refCandidate) {
        if (isMercadoPagoClaim) {
          const created = createOrReuseOpenOrder({
            jid: chat.jid,
            chatName: chat.name,
            phone: chat.phone,
            sku: 'PACK_WEB',
            config,
            customAmountCents: 5000,
            sourceChannel: 'web'
          });
          if (created.ok && created.order) {
            markOrderPaymentInReview(created.order.id, 'Cliente indicó que pagó el pack por Mercado Pago sin código de pedido');
            this.emit('orders-updated');
          }
          updateChatCrm(chat.jid, {
            conversationReason: 'web_mp_en_revision',
            needsHuman: true,
            addTag: 'Mercado Pago · En revisión',
            salesQuestion: null
          });
          this.emit('chats-updated');
          return answer(
            'payment_review',
            '¡Gracias por avisarme! 😊 Dejé tu pedido del Pack Completo (S/50) en revisión sin volver a cobrarte. Compárteme por aquí el *número de operación de Mercado Pago* (o la captura) para verificar tu pago y entregarte los cuatro archivos PDF.'
          );
        }

        if (webIngress?.isStaticWebYape && !claimsAlreadyPaid) {
          updateChatCrm(chat.jid, {
            conversationReason: 'web_yape_estatico',
            addTag: 'Web · Yape'
          });
          this.emit('chats-updated');
          this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, {
            sku: 'PACK_WEB',
            customAmountCents: 5000,
            webPromptStyle: true
          });
          return true;
        }

        updateChatCrm(chat.jid, { conversationReason: 'web_yape_sin_ref' });
        return send(
          'web_yape',
          [{
            block: 'answer',
            text: '¡Hola! 😊 Para ubicar tu pedido del pack web de Aula Prime, compárteme el código exacto que aparece en tu checkout (por ejemplo, AP-...). Si prefieres que abramos el pedido de S/50 aquí mismo, dime y te paso los datos de Yape.',
            question: 'web_ref_clarify'
          }],
          { sku: 'PACK_WEB' }
        );
      }

      const lookup = lookupWebOrderReference(refCandidate, {
        webOrderLookup: this.webOrderLookup,
        webDbPath: this.webDbPath
      });
      if (!lookup.found) {
        updateChatCrm(chat.jid, { conversationReason: 'web_yape_ref_invalida', webOrderRef: '' });
        return send(
          'web_yape',
          [{
            block: 'answer',
            text: `¡Hola! 😊 No encontré el pedido *${refCandidate}* en el sistema. ¿Puedes revisar el código exacto en tu pantalla de checkout y enviármelo aquí, o prefieres que generemos un pedido nuevo del pack de S/50 en este chat?`,
            question: 'web_ref_clarify'
          }],
          { sku: 'PACK_WEB' }
        );
      }

      if (lookup.ownerJid && lookup.ownerJid !== chat.jid) {
        updateChatCrm(chat.jid, {
          needsHuman: true,
          conversationReason: 'web_yape_verificar_titular',
          addTag: 'Verificar titularidad pedido'
        });
        this.emit('chats-updated');
        return answer(
          'web_yape',
          `Recibí la referencia *${lookup.reference}*, pero necesito que un asesor de Aula Prime verifique la titularidad del pedido antes de continuar. Ya dejé el aviso aquí mismo 😊`
        );
      }

      if (lookup.paymentStatus === 'CONFIRMADO') {
        updateChatCrm(chat.jid, {
          webOrderRef: lookup.reference,
          conversationReason: 'web_pedido_pagado',
          stage: 'won',
          intentStatus: 'cerrado',
          intentLabel: 'Cerrado',
          salesQuestion: null
        });
        this.emit('chats-updated');
        return answer(
          'order_status',
          `Tu pedido *${lookup.reference}* del pack completo de Aula Prime ya figura con pago confirmado 😊 Si necesitas ayuda para abrir o descargar los cuatro archivos PDF, dime qué te aparece y te ayudo por aquí.`
        );
      }

      if (claimsAlreadyPaid) {
        const created = createOrReuseOpenOrder({
          jid: chat.jid,
          chatName: chat.name,
          phone: chat.phone,
          sku: lookup.sku || 'PACK_WEB',
          config,
          externalRef: lookup.reference,
          customAmountCents: lookup.amountCents,
          sourceChannel: 'web'
        });
        if (created.ok && created.order) {
          markOrderPaymentInReview(
            created.order.id,
            isMercadoPagoClaim
              ? 'Cliente indicó al llegar del checkout que ya pagó por Mercado Pago'
              : 'Cliente indicó al llegar del checkout que ya realizó el abono'
          );
          this.emit('orders-updated');
        }
        updateChatCrm(chat.jid, {
          webOrderRef: lookup.reference,
          conversationReason: isMercadoPagoClaim ? 'web_mp_en_revision' : 'web_yape_en_revision',
          needsHuman: true,
          addTag: isMercadoPagoClaim ? 'Mercado Pago · En revisión' : 'Comprobante en revisión',
          salesQuestion: null
        });
        this.emit('chats-updated');
        return answer(
          'payment_review',
          isMercadoPagoClaim
            ? `¡Gracias por avisarme! 😊 Dejé tu pedido *${lookup.reference}* (${soles(lookup.amountCents)}) en revisión del pago de Mercado Pago sin volver a cobrarte. Compárteme por aquí el *número de operación* de Mercado Pago (o la captura) para verificar tu abono y enviarte tus cuatro archivos PDF.`
            : `¡Gracias por avisarme! 😊 Dejé tu pedido *${lookup.reference}* (${soles(lookup.amountCents)}) en revisión del abono sin volver a cobrarte. Envíame por aquí la captura de tu comprobante de Yape para validarlo y enviarte tus cuatro archivos.`
        );
      }

      updateChatCrm(chat.jid, {
        webOrderRef: lookup.reference,
        conversationReason: 'web_yape'
      });
      this.emit('chats-updated');
      this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, {
        sku: lookup.sku || 'PACK_WEB',
        externalRef: lookup.reference,
        customAmountCents: lookup.amountCents,
        webPromptStyle: true
      });
      return true;
    }

    if (webIngress?.kind === 'web_duda') {
      const openWebOrder = openOrders.find((o) => o.sku === 'PACK_WEB');
      const packAmount = soles(openWebOrder?.amountCents || 5000);
      updateChatCrm(chat.jid, {
        origin: 'web_duda',
        effectiveMode: 'web_support',
        conversationReason: 'web_duda',
        stage: chat.crm.stage === 'new' ? 'interested' : chat.crm.stage,
        intentStatus: 'interesado',
        intentLabel: 'Interesado',
        addTag: 'Web · Duda'
      });
      this.emit('chats-updated');

      if (!webIngress.isEdited) {
        return send(
          'web_duda',
          [{ block: 'answer', text: SALES_COPY.webDoubtGreeting, question: 'web_doubt_topic', anchor: true }],
          { sku: 'PACK_WEB' }
        );
      }

      return send(
        'web_duda',
        [{ block: 'answer', text: buildWebDoubtReply(norm, { packAmount }), question: 'web_pay_confirm', anchor: true }],
        { sku: 'PACK_WEB' }
      );
    }

    // Ongoing web_support conversation handling (disambiguation, doubt follow-up, payment confirmation)
    if (effectiveMode === 'web_support') {
      const openWebOrder = openOrders.find((o) => o.sku === 'PACK_WEB');
      const packAmount = soles(openWebOrder?.amountCents || 5000);

      if (question?.kind === 'web_disambiguate') {
        const wantsPayYape = /\b(yape|pagar|pago|continuar|pedido|checkout|comprar|qr)\b/.test(norm);
        const wantsDoubt = /\b(duda|pregunta|consulta|incluye|descarg|como funciona|precio|cuesta)\b/.test(norm);
        if (wantsPayYape && !wantsDoubt) {
          updateChatCrm(chat.jid, { conversationReason: 'web_yape' });
          this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, {
            sku: 'PACK_WEB',
            externalRef: chat.crm?.webOrderRef || '',
            customAmountCents: openWebOrder?.amountCents || 5000,
            webPromptStyle: true
          });
          return true;
        }
        if (wantsDoubt) {
          updateChatCrm(chat.jid, { conversationReason: 'web_duda' });
          const isGenericDoubtWord = /^(tengo una duda|una duda|duda|consulta|tengo una consulta)$/.test(norm);
          return send(
            'web_duda',
            [{
              block: 'answer',
              text: isGenericDoubtWord ? SALES_COPY.webDoubtGreeting : buildWebDoubtReply(norm, { packAmount }),
              question: isGenericDoubtWord ? 'web_doubt_topic' : 'web_pay_confirm'
            }],
            { sku: 'PACK_WEB' }
          );
        }
      }

      if (question?.kind === 'web_ref_clarify' && (shortYes || /\b(genera|nuevo|si|pagar|yape|aqui|por aqui)\b/.test(norm))) {
        this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, {
          sku: 'PACK_WEB',
          customAmountCents: openWebOrder?.amountCents || 5000,
          webPromptStyle: true
        });
        return true;
      }

      const confirmsWebYape =
        ((shortYes || /\b(si.*yape|con yape|pagarlo con yape|pagar con yape|quiero pagar|quiero comprarlo|pasame el yape|pasame el qr|dame el yape|dame el numero|a que numero yapeo)\b/.test(norm)) &&
          (question?.kind === 'web_pay_confirm' || question?.kind === 'payment' || detectBuyIntent(norm) || YAPE_NUMBER_REQUEST.test(norm)));

      if (confirmsWebYape && !/\b(ya pague|ya yapee|ya transferi|ya hice el pago)\b/.test(norm)) {
        updateChatCrm(chat.jid, { conversationReason: 'web_yape' });
        this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, {
          sku: 'PACK_WEB',
          externalRef: chat.crm?.webOrderRef || '',
          customAmountCents: openWebOrder?.amountCents || 5000,
          webPromptStyle: true
        });
        return true;
      }

      if (
        question?.kind === 'web_doubt_topic' ||
        question?.kind === 'web_pay_confirm' ||
        detectPriceQuery(norm) ||
        /\b(que incluye|incluye|trae|archivos|descarg|imprimir|celular|como pagar|como pago|nivel|audio|clases|garantia)\b/.test(norm)
      ) {
        if (!/\b(no gracias|no me interesa|ya no|despues|luego)\b/.test(norm)) {
          updateChatCrm(chat.jid, { conversationReason: chat.crm?.conversationReason || 'web_duda' });
          return send(
            'web_duda',
            [{ block: 'answer', text: buildWebDoubtReply(norm, { packAmount }), question: 'web_pay_confirm' }],
            { sku: 'PACK_WEB' }
          );
        }
      }
    }

    if (AUDIO_NEEDED.test(norm)) {
      updateChatCrm(chat.jid, { intentStatus: 'busca_audio', intentLabel: 'Busca audio', salesQuestion: null, followUpScheduledAt: 0 });
      return answer('audio', SALES_COPY.audio);
    }

    const outreach = resolveAulaPrimeOutreachTurn({
      chat, text: combinedText, config, now: Date.now(), hasOpenPurchase: openOrders.length > 0,
      hasPaidBook: paidOrders.some((order) => order.sku === 'LIBRO_CAPI'), transport: this.sock
    });
    if (outreach?.patch) updateChatCrm(chat.jid, outreach.patch);
    if (outreach?.text) {
      updateChatCrm(chat.jid, { salesQuestion: null });
      const purpose = ['group_invitation', 'group_question'].includes(outreach.kind) ? 'group'
        : ['prospect_maps_offer', 'prospect_maps_samples'].includes(outreach.kind) ? 'alternative' : '';
      this.enqueueFixedReplies(chat.jid, remoteJid, [outreach.text], {
        senderLabel: 'Aula Prime', duringSleep,
        dedupeKey: ['group_invitation', 'prospect_maps_offer'].includes(outreach.kind) ? `${chat.jid}:${outreach.kind}` : '',
        mediaFiles: outreach.kind === 'prospect_maps_samples' ? MAPAS_INITIAL_SAMPLE_FILES : outreach.mediaFiles,
        afterMediaText: outreach.afterMediaText,
        canSend: purpose ? () => canSendAulaPrimeOutreach(getChatByJid(chat.jid), {
          now: Date.now(), purpose, config: loadConfig(), transport: this.sock
        }) : undefined,
        onFirstSent: () => {
          if (outreach.onSentPatch) updateChatCrm(chat.jid, outreach.onSentPatch);
        }
      });
      return true;
    }

    const mentionsMapas = /\b(mapas?|ingles visual)\b/.test(norm);
    const mentionsBook = /\b(libro|apuntes|tarjetas)\b/.test(norm);
    const explicitPurchase = detectBuyIntent(norm) || YAPE_NUMBER_REQUEST.test(norm) ||
      /\b(como (?:puedo )?(?:yapear|pagar|comprarlo)|(?:manda|pasa|envia)(?:me)? (?:el|tu|su) (?:qr|yape)|quiero (?:el libro|adquirirlo)|quiero (?:comprar|pagar|adquirir) los mapas)\b/.test(norm);
    const declined = /\b(no (?:lo )?(?:quiero (?:pagar|comprar)|voy a comprar)|no me interesa|no deseo nada)\b/.test(norm);
    if (declined && !mentionsMapas) {
      updateChatCrm(chat.jid, {
        stage: chat.crm.stage === 'won' ? 'won' : 'lost',
        intentStatus: 'rechazada', intentLabel: 'No interesado', salesQuestion: null, followUpScheduledAt: 0
      });
      return answer('decline', 'Entendido. Gracias por avisarme.');
    }

    if (/\b(estado (?:de|del) (?:mi )?(?:pedido|pago)|que (?:compre|recibi)|cuanto (?:me (?:falta|queda)|debo)|cual (?:es|fue) mi pedido)\b/.test(norm)) {
      const products = loadCatalog().productos;
      const lines = [...paidOrders, ...openOrders].map((order) => {
        const title = order.sku === 'PACK_WEB'
          ? 'Pack Completo de Inglés · Aula Prime (4 archivos PDF)'
          : order.sku === 'LIBRO_CAPI'
            ? `${products.CAPI_LIBRO.titulo} con las 200 tarjetas incluidas`
            : `${products.CAPI_MAPAS.titulo} (opcional)`;
        const status = order.paymentStatus === 'EN_REVISION' ? 'comprobante en revisión'
          : order.paymentStatus !== 'CONFIRMADO' ? 'abono pendiente'
            : order.deliveryStatus === 'ENTREGADO' ? 'pago confirmado, acceso entregado' : 'pago confirmado, acceso en preparación';
        return `${title} · ${soles(order.amountCents)} · ${status}.`;
      });
      return answer('order_status', lines.join('\n') || 'Aún no hay un pedido registrado en este chat. El libro incluye las 200 tarjetas en el mismo precio.');
    }

    if (!declined && !detectYapeHolderQuestion(norm) && !/\b(ya pague|ya yapee|ya transferi|ya hice el pago)\b/.test(norm) &&
        (explicitPurchase || (shortYes && question?.kind === 'payment'))) {
      this.sendSalesPayment(chat, remoteJid, incomingId, config, schedule, {
        sku: mentionsMapas ? 'MAPAS_CAPI' : mentionsBook ? 'LIBRO_CAPI' : shortYes ? question?.sku : ''
      });
      return true;
    }

    const asksCardsOnly = detectTarjetasSampleRequest(norm) && !/\b(libro|cinco|5 paginas)\b/.test(norm);
    const specificSample = detectSpecificTopicSample(norm);
    if (!mentionsMapas && (shortYes && question?.kind === 'samples' ||
        /\b(quiero|kiero) ver como se usa\b/.test(norm) ||
        isSampleRequest(norm) && (!specificSample || /\b(cinco|5 paginas|el libro)\b/.test(norm)) ||
        asksCardsOnly)) {
      updateChatCrm(chat.jid, {
        stage: chat.crm.stage === 'new' ? 'interested' : chat.crm.stage,
        intentStatus: 'interesado', intentLabel: 'Interesado', salesQuestion: null, followUpScheduledAt: 0
      });
      return send(asksCardsOnly ? 'cards' : 'samples', sampleSteps({ cardsOnly: asksCardsOnly }), { sku: 'LIBRO_CAPI' });
    }

    // Explicit price inquiry ONLY (never triggered by "Hola, info" / "quiero info"!)
    if (!mentionsMapas && detectPriceQuery(norm)) {
      const activeSku = !mentionsBook && openOrders.length === 1 ? openOrders[0].sku : 'LIBRO_CAPI';
      const amount = activeSku === 'MAPAS_CAPI' || activeSku === 'PACK_WEB' ? soles(openOrders[0].amountCents) : bookPrice();
      const alreadySawSamples = Number(chat.crm?.lastSamplesSentAt) > 0;
      const followUpQ = alreadySawSamples ? '¿Te paso los datos de Yape?' : SALES_COPY.sampleQuestion;
      const nextQuestionKind = alreadySawSamples ? 'payment' : 'samples';
      const text = activeSku === 'MAPAS_CAPI'
        ? `${amount} por los Mapas Mentales de Inglés Visual. Son opcionales y se pagan por separado.`
        : activeSku === 'PACK_WEB'
          ? buildWebDoubtReply('precio incluye', { packAmount: amount })
          : `El libro digital del Profesor Capi y las 200 tarjetas cuestan ${amount} en total. ${followUpQ}`;
      if (chat.crm.stage === 'new') updateChatCrm(chat.jid, { stage: 'interested', intentStatus: 'interesado', intentLabel: 'Interesado' });
      return send('price', [{ block: 'price', text, anchor: true, ...(activeSku === 'LIBRO_CAPI' ? { question: nextQuestionKind } : activeSku === 'PACK_WEB' ? { question: 'web_pay_confirm' } : {}) }],
        { sku: activeSku });
    }

    if (!mentionsMapas && detectPrintOrPdfQuestion(norm)) {
      return answer('format', 'El libro es digital en PDF. Puedes abrirlo en el celular o imprimirlo por tu cuenta.');
    }

    if (/\bpresupuesto\b/.test(norm)) {
      const advice = config.training?.qaPairs?.find(({ id, enabled }) => id === 'practica_presupuesto' && enabled)?.answer;
      if (isSafeSalesModelText(advice) && !/\b(yape|yapea|paga|transfiere|compra ahora)\b/i.test(advice)) {
        return answer('budget', advice);
      }
    }

    // General direct-sales greeting / info request: ZERO price & ZERO QR in ALL outputs of this turn!
    const shortInfo = /^(?:(?:hola|buenas|buenos dias|buenas tardes|buenas noches) )?(?:inf|info|informacion)(?: (?:xfa|por favor))?$/.test(norm);
    const nonGreeting = combinedText.split('\n').map(normalizeSimpleText).filter((text) => !detectBareGreeting(text));
    const asksInfo = shortInfo || nonGreeting.some((text) => detectClearLibroInfoRequest(text, chat.crm?.origin) ||
      /\b(?:quiero|necesito|dame|pido|me das) (?:mas )?(?:info|informacion|inf)\b/.test(text));
    const adGreeting = detectBareGreeting(norm) && chat.crm.origin !== 'directo';
    const followsGreeting = question?.kind === 'intro' && (shortYes || asksInfo);
    if (!mentionsMapas && !hasConcreteBookDoubt(combinedText) && (followsGreeting || shortInfo || (firstBotReply && (asksInfo || adGreeting)))) {
      const greetingText = alreadyGreeted ? stripLeadingGreeting(SALES_COPY.directGreeting) : SALES_COPY.directGreeting;
      const steps = [{
        block: 'intro',
        text: greetingText,
        question: 'samples',
        anchor: true
      }];
      const creativeWasShown = chat.crm.adAttribution?.creative === 'image' ||
        (chat.crm.origin === 'anuncio_capi' && !chat.crm.adAttribution?.creative);
      if (!shortInfo && !creativeWasShown && !hasBotSentAnyMedia(chat)) {
        steps.push({ block: 'intro', asset: WELCOME_CONTENT_MEDIA_ID, optional: true });
      }
      updateChatCrm(chat.jid, {
        stage: 'interested',
        effectiveMode: 'direct_sales',
        conversationReason: chat.crm?.conversationReason || 'consulta_directa',
        intentStatus: 'interesado',
        intentLabel: 'Interesado'
      });
      return send('intro', steps, { sku: 'LIBRO_CAPI' });
    }
    return false;
  }

  pendingSalesQuestion(chat) {
    const message = chat.messages?.findLast((item) => item.fromMe && /[?¿]/.test(item.text));
    if (!message || Date.now() - message.timestamp > 24 * 60 * 60 * 1000) return null;
    const question = chat.crm?.salesQuestion;
    if (question?.providerId === message.id) return question;
    if (!message.isAi || message.salesAction) return null;
    const tail = normalizeSimpleText(message.text.split('¿').at(-1));
    const samples = /\b(muestra|muestras|ver .*pagina[s]?|te muestro)\b/.test(tail);
    const payment = /\b(qr|datos de yape|datos de pago)\b/.test(tail);
    if (samples !== payment) return { kind: samples ? 'samples' : 'payment', sku: /mapas/.test(tail) ? 'MAPAS_CAPI' : 'LIBRO_CAPI' };
    return null;
  }

  sendSalesPayment(chat, remoteJid, incomingId, config, schedule, { sku, externalRef = '', customAmountCents = null, webPromptStyle = false } = {}) {
    const orders = findOpenOrdersByJid(chat.jid);
    const send = (action, steps, opts) => this.enqueueSalesAction(chat, remoteJid, incomingId, action, steps,
      { duringSleep: schedule.isSleepWindow, ...opts });
    if (!sku && orders.some((order) => order.sku === 'LIBRO_CAPI') && orders.some((order) => order.sku === 'MAPAS_CAPI')) {
      return send('payment_choice', [{ block: 'payment', text: FIXED_BOOK_PAYMENT_MESSAGES.TWO_OPEN_ORDERS_CONFIRM }]);
    }
    sku ||= orders[0]?.sku || (chat.crm?.effectiveMode === 'web_support' ? 'PACK_WEB' : 'LIBRO_CAPI');
    const priorPaid = getOrdersByJid(chat.jid).find((order) => order.sku === sku && order.paymentStatus === 'CONFIRMADO');
    if (priorPaid) {
      return send('order_status', [{ block: 'answer', text: priorPaid.deliveryStatus === 'ENTREGADO'
        ? 'Tu pago para ese pedido ya está confirmado y el acceso está en este chat. Si necesitas ayuda para abrirlo, dime qué te aparece.'
        : 'Tu pago para ese pedido ya está confirmado. Aula Prime está preparando el acceso.' }], { sku });
    }
    const eligibility = sku === 'MAPAS_CAPI' ? canAccessMapasOffer(chat.jid, config) : null;
    if (eligibility?.mapsOfferExpired) {
      return send('order_status', [{ block: 'answer', text: FIXED_MAPAS_MESSAGES.EXPIRED }], { sku });
    }
    if (eligibility?.eligible && !eligibility.mapsOfferActive) {
      return send('order_status', [{ block: 'answer', text: 'Aún no hay una oferta de Mapas Mentales vigente para este pedido.' }], { sku });
    }

    const payment = resolveAuthorizedPaymentDetails(config);
    if (!payment.yapeNumber) return send('order_status', [{ block: 'answer', text: 'Aula Prime está revisando los datos de pago de este pedido.' }], { sku });
    const created = createOrReuseOpenOrder({
      jid: chat.jid,
      chatName: chat.name,
      phone: chat.phone,
      sku,
      config,
      externalRef,
      customAmountCents,
      sourceChannel: sku === 'PACK_WEB' ? 'web' : 'whatsapp'
    });
    if (!created.ok || created.alreadyPaid) {
      return send('order_status', [{ block: 'answer', text: created.message || 'Aula Prime está revisando el estado del pedido.' }], { sku });
    }
    const { order } = created;
    recordSalesEvent({ kind: 'payment_requested', jid: chat.jid, messageId: order.id, relatedMessageId: incomingId, sku });
    this.emit('orders-updated');
    const amount = soles(order.amountCents);
    const qr = payment.yapeQrVerified ? resolveMediaByIdOrFile(payment.yapeQrAsset) : null;
    const isWebPack = sku === 'PACK_WEB';
    const paymentText = isWebPack || webPromptStyle
      ? `¡Hola! 😊 Tu pack de Aula Prime está listo para pagar. El total de tu pedido es ${amount}. Puedes yapear al *${payment.yapeNumber}*${qr ? ' o usar este QR' : ''}. Cuando lo hagas, envíame el comprobante por aquí.`
      : `${sku === 'MAPAS_CAPI' ? 'Los Mapas Mentales de Inglés Visual cuestan' : 'El libro con las 200 tarjetas cuesta'} ${amount}. Puedes yapear al *${payment.yapeNumber}*${qr ? ' o usar el QR adjunto' : ''}. Cuando hagas el pago, envíame el comprobante por aquí 📩`;
    const steps = [{ block: 'payment', text: paymentText }];
    if (qr) {
      const refSuffix = order.externalRef ? ` · ${order.externalRef}` : '';
      steps.push({ block: 'payment', asset: payment.yapeQrAsset, text: `Yape · ${payment.yapeNumber} · ${amount}${refSuffix}` });
    }
    updateChatCrm(chat.jid, {
      salesQuestion: null, stage: chat.crm.stage === 'won' ? 'won' : 'quoted',
      intentStatus: 'intencion_pago', intentLabel: 'Intención de pago', followUpScheduledAt: 0, pendingSampleQueue: []
    });
    return send('payment', steps, { sku, orderId: order.id });
  }

  enqueueSalesAction(chat, destination, incomingId, action, steps, options = {}) {
    if (!incomingId || !steps.length) return;
    const previous = chat.crm?.salesOperation;
    if (previous?.incomingId === incomingId && previous.action === action) return this.runSalesAction(chat.jid, previous);
    if (chat.crm?.lastIncomingMessageId && chat.crm.lastIncomingMessageId !== incomingId) return;
    const operation = {
      incomingId, destination, action, ...options,
      steps: identifySalesSteps(chat.jid, incomingId, action, steps), nextAttemptAt: 0
    };
    updateChatCrm(chat.jid, { salesOperation: operation });
    flushChatsSync();
    return this.runSalesAction(chat.jid, operation);
  }

  retrySalesActions(now = Date.now()) {
    if (this.status !== 'connected') return;
    for (const chat of Object.values(loadChats())) {
      const operation = chat.crm?.salesOperation;
      if (operation?.nextAttemptAt > 0 && operation.nextAttemptAt <= now && !this.chatLocks.has(chat.jid)) {
        this.runSalesAction(chat.jid, operation);
      }
    }
  }

  runSalesAction(jid, operation) {
    const pending = this.chatLocks.get(jid) || Promise.resolve();
    const task = pending.catch(() => {}).then(async () => {
      const { action, incomingId, destination, sku, duringSleep, orderId, reviewOrderId } = operation;
      const config = loadConfig();
      const sequence = { aborted: false, cancelSleep: null };
      this.activeSequences.set(jid, sequence);
      const current = () => {
        const chat = getChatByJid(jid);
        if (!chat || chat.aiPaused || chat.crm.salesOperation !== operation || sequence.aborted) return false;
        if (chat.crm.lastIncomingMessageId && chat.crm.lastIncomingMessageId !== incomingId) return false;
        if (!evaluateSchedule(loadConfig()).shouldRunKeywords || chat.crm.manualExclusion || chat.crm.followUpOptOut) return false;
        if (orderId && getOrderById(orderId)?.paymentStatus !== 'PENDIENTE') return false;
        if (reviewOrderId && !['PENDIENTE', 'EN_REVISION'].includes(getOrderById(reviewOrderId)?.paymentStatus)) return false;
        return true;
      };
      const save = () => {
        if (getChatByJid(jid)?.crm.salesOperation !== operation) return;
        updateChatCrm(jid, { salesOperation: operation });
        flushChatsSync();
      };
      let mediaSentInRun = false;
      try {
        for (const step of operation.steps) {
          if (step.done || step.gaveUp) continue;
          if (!current() || !this.sock || this.status !== 'connected') break;
          if (mediaSentInRun && (step.asset || step.block === 'tarjetas')) {
            await this.interruptibleSleep(this.computeMediaIntervalMs(config), sequence);
          }
          const item = step.asset && loadMediaRegistry().archivos[step.asset];
          const media = item && item.publico !== false && resolveMediaByIdOrFile(step.asset);
          let sent;
          try {
            if (step.asset && !media) throw new Error('Recurso del catálogo no disponible');
            const payload = media
              ? { image: fs.readFileSync(media.absPath), mimetype: getImageMimeType(media.absPath), ...(step.text ? { caption: step.text } : {}) }
              : { text: step.text };
            const attempt = (step.attempts || 0) + 1;
            sent = await this.withGlobalSendSlot(
              () => current() && this.status === 'connected'
                ? this.sendTrackedMessage(destination, payload, {
                  jid, relatedMessageId: incomingId, action, origin: 'bot', attempt, options: { messageId: step.id }
                }) : null,
              {
                config, chatKeyJid: jid, seqState: sequence, skipGlobalGap: mediaSentInRun,
                // Keep counting each attachment for the channel's limit, but count one reply per commercial turn.
                countAsChatReply: !operation.steps.some((item) => item.done)
              }
            );
            if (!sent) break;
            if (!sent.key?.id) throw new Error('El conector no devolvió un ID de envío');
          } catch {
            if (!current()) break;
            step.attempts = (step.attempts || 0) + 1;
            step.gaveUp = Boolean(step.optional || step.attempts >= 3);
            save();
            if (!step.gaveUp) break;
            continue;
          }

          step.done = true;
          mediaSentInRun ||= Boolean(media);
          const label = { intro: 'Información Aula Prime', price: 'Precio Aula Prime', samples: 'Muestras Aula Prime', payment: 'Datos de Yape' }[action] || 'Aula Prime';
          const { message, chat } = appendMessage(jid, {
            id: sent.key.id, fromMe: true, isAi: true, duringSleep, senderName: label,
            text: step.text, mediaId: media ? step.asset : '', mediaUrl: media ? media.url : '',
            deliveredAt: getObservedDeliveryAt(sent.key.id) || 0,
            salesAction: step.anchor ? action : '', salesBlockId: step.blockId, salesStepId: step.id
          });
          if (step.question && current()) {
            updateChatCrm(jid, { salesQuestion: { kind: step.question, providerId: sent.key.id, sku, at: Date.now() } });
          }
          if (step.anchor && current()) {
            const patch = action === 'intro' ? { greetedAt: Date.now() }
              : action === 'price' ? { priceSharedAt: Date.now() }
                : action === 'samples' && operation.steps.every((entry) => entry.done)
                  ? { lastSamplesSentAt: Date.now(), sentTarjetasSamples: true, pendingSampleQueue: [] } : {};
            updateChatCrm(jid, patch);
          }
          if (message) this.emit('message', { jid, message, chat });
          save();
        }
        operation.nextAttemptAt = current() && operation.steps.some((step) => !step.done && !step.gaveUp) ? Date.now() + 15000 : 0;
        if (getChatByJid(jid)?.crm.salesOperation === operation) save();
        this.emit('chats-updated');
      } finally {
        if (this.activeSequences.get(jid) === sequence) this.activeSequences.delete(jid);
        this.emit('typing', { jid, isTyping: false });
        await this.sock?.sendPresenceUpdate('paused', destination).catch(() => {});
      }
    });
    this.chatLocks.set(jid, task);
    void task.catch((err) => this.emit('log', { level: 'error', text: `Error de envío comercial: ${err.name}` })).finally(() => {
      if (this.chatLocks.get(jid) === task) this.chatLocks.delete(jid);
    });
    return task;
  }

  async tryGetGroupSubject(jid) {
    if (!this.sock || !jid.endsWith('@g.us')) return '';
    const cached = this.contactsMap.get(jid);
    if (cached) return cached;
    try {
      const meta = await this.sock.groupMetadata(jid);
      if (meta?.subject) {
        this.contactsMap.set(jid, meta.subject);
        return meta.subject;
      }
    } catch {
      // ignore
    }
    return '';
  }

  enqueueFixedReplies(chatKeyJid, replyToJid, messages = [], opts = {}) {
    const expectedEpoch = this.chatTurnEpoch.get(chatKeyJid) || 0;
    const tracking = {
      jid: chatKeyJid,
      relatedMessageId: opts.relatedMessageId || getChatByJid(chatKeyJid)?.crm?.lastIncomingMessageId,
      action: opts.salesAction || 'fixed_reply'
    };
    const authorizedToSend = () => {
      if (loadConfig().schedule?.mode === 'suggest') return false;
      if (opts.guardOrderNotConfirmedId &&
          !['PENDIENTE', 'EN_REVISION'].includes(getOrderById(opts.guardOrderNotConfirmedId)?.paymentStatus)) {
        return false;
      }
      return opts.canSend?.() !== false;
    };
    const send = (payload) => authorizedToSend()
      ? this.sendTrackedMessage(replyToJid, payload, tracking)
      : null;
    const prev = this.chatLocks.get(chatKeyJid) || Promise.resolve();
    const task = prev
      .catch(() => {})
      .then(async () => {
        if (!this.sock || this.status !== 'connected') return;
        if (opts.dedupeKey && this.isDuplicateSend(opts.dedupeKey)) {
          this.emit('log', { level: 'info', text: `Envío duplicado evitado (${opts.dedupeKey}) en ${chatKeyJid}.` });
          return;
        }
        if (expectedEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0) && !opts.ignoreEpoch) {
          return;
        }

        if (!authorizedToSend()) return;

        const config = loadConfig();
        const freshChatForFixed = getChatByJid(chatKeyJid);
        const isFirstContactFixed = isFirstBotReplyToProspect(freshChatForFixed);
        const intervalMs = this.computeMediaIntervalMs(config, opts.mediaIntervalMs);
        const seqState = { epoch: expectedEpoch, aborted: false, cancelSleep: null };
        const rawMediaList = Array.isArray(opts.mediaFiles) && opts.mediaFiles.length
          ? opts.mediaFiles
          : (opts.mediaFile ? [opts.mediaFile] : []);
        const resolvedMediaList = rawMediaList
          .filter((f) => !isBlockedPublicMedia(f))
          .map((f) => {
            const abs = resolveMediaFilePath(f);
            if (!abs || isBlockedPublicMedia(abs)) return null;
            const bn = path.basename(abs);
            return { abs, file: bn, id: bn.replace(/\.[^.]+$/, ''), url: `/media/${encodeURIComponent(bn)}` };
          })
          .filter(Boolean);

        const isSequence = resolvedMediaList.length > 1 || Boolean(opts.afterMediaText);
        if (isSequence) {
          this.activeSequences.set(chatKeyJid, seqState);
        }

        try {
          const list = Array.isArray(messages) && messages.length ? messages : (resolvedMediaList.length ? [''] : []);
          let firstSentMsg = null;

          // 1. Send text bubbles (attaching first image as caption on bubble 0 if present) through global anti-ban pacing queue
          for (let i = 0; i < list.length; i++) {
            if (seqState.aborted || (!opts.ignoreEpoch && expectedEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
              return;
            }
            const replyText = String(list[i] || '').trim();
            const firstImg = i === 0 ? resolvedMediaList[0] : null;
            if (!replyText && !firstImg) continue;

            if (i > 0) {
              try {
                await this.sock.sendPresenceUpdate('composing', replyToJid);
              } catch {
                // optional
              }
              await this.interruptibleSleep(this.testTimingOverrides ? 30 : randomBetweenMs(2500, 4000), seqState);
              if (seqState.aborted) return;
            }

            let sent = null;
            let storedMediaUrl = '';
            let storedMediaId = '';
            let retryImageSent = null;
            let retryMediaUrl = '';
            let retryMediaId = '';
            let firstImgDelivered = false;
            if (firstImg) {
              const imgRes = await this.withGlobalSendSlot(
                () =>
                  this.sendImageWithCaptionRetry({
                    replyToJid,
                    mediaAbs: firstImg.abs,
                    mediaId: opts.mediaId || firstImg.id,
                    mediaUrl: firstImg.url,
                    caption: replyText,
                    seqState,
                    tracking,
                    canSend: authorizedToSend
                  }),
                { config, chatKeyJid, seqState, isFirstContact: isFirstContactFixed && i === 0 }
              );
              if (!imgRes) return;
              sent = imgRes.primarySent;
              storedMediaUrl = imgRes.storedMediaUrl;
              storedMediaId = imgRes.storedMediaId;
              retryImageSent = imgRes.retryImageSent;
              retryMediaUrl = imgRes.retryMediaUrl;
              retryMediaId = imgRes.retryMediaId;
              firstImgDelivered = imgRes.mediaDelivered;
              if (firstImgDelivered) {
                const mediaDonePatch = { firstVisualSentAt: Date.now() };
                if (opts.markRuleIdOnMediaSuccess) mediaDonePatch.addSentRuleId = opts.markRuleIdOnMediaSuccess;
                updateChatCrm(chatKeyJid, mediaDonePatch);
                this.emit('chats-updated');
              }
            } else {
              sent = await this.withGlobalSendSlot(
                () => send({ text: replyText }),
                { config, chatKeyJid, seqState, isFirstContact: isFirstContactFixed && i === 0 }
              );
            }

            if (!sent?.key?.id && !retryImageSent?.key?.id) continue;
            if (i === 0 && (sent || retryImageSent)) {
              firstSentMsg = sent || retryImageSent;
              const firstActionAccepted = !firstImg || firstImgDelivered || opts.acceptMediaFallback === true;
              if (opts.dedupeKey && firstActionAccepted) this.markDedupeSent(opts.dedupeKey);
              if (typeof opts.onFirstSent === 'function' && firstActionAccepted) {
                try {
                  opts.onFirstSent(firstSentMsg);
                } catch (cbErr) {
                  console.error('Error en onFirstSent:', cbErr.message);
                }
              }
            }
            if (sent?.key?.id) {
              const sentId = sent.key.id;
              this.trackSentId(this.botSentIds, sentId);
              const { message, chat } = appendMessage(chatKeyJid, {
                id: sentId,
                fromMe: true,
                isAi: true,
                duringSleep: Boolean(opts.duringSleep),
                senderName: opts.senderLabel || 'Regla automática',
                text: replyText,
                mediaUrl: storedMediaUrl,
                mediaId: storedMediaId,
                deliveredAt: getObservedDeliveryAt(sentId),
                salesAction: opts.salesAction,
                timestamp: Date.now(),
                status: 'sent'
              });
              if (message) {
                this.emit('message', { jid: chat.jid, message, chat });
                this.emit('chats-updated');
              }
            }
            if (retryImageSent?.key?.id) {
              const retryId = retryImageSent.key.id;
              this.trackSentId(this.botSentIds, retryId);
              const { message: rMsg, chat: rChat } = appendMessage(chatKeyJid, {
                id: retryId,
                fromMe: true,
                isAi: true,
                duringSleep: Boolean(opts.duringSleep),
                senderName: opts.senderLabel || 'Regla automática',
                text: '',
                mediaUrl: retryMediaUrl,
                mediaId: retryMediaId,
                deliveredAt: getObservedDeliveryAt(retryId),
                timestamp: Date.now(),
                status: 'sent'
              });
              if (rMsg) {
                this.emit('message', { jid: rChat.jid, message: rMsg, chat: rChat });
                this.emit('chats-updated');
              }
            }
          }

          // 2. Send remaining images in sequence with 8-10s human pause between images; stop immediately on topic change!
          for (let j = 1; j < resolvedMediaList.length; j++) {
            if (seqState.aborted || (!opts.ignoreEpoch && expectedEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
              return;
            }
            const stepWait = this.computeMediaIntervalMs(config, opts.mediaIntervalMs);
            await this.interruptibleSleep(stepWait, seqState);
            if (seqState.aborted || (!opts.ignoreEpoch && expectedEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
              return;
            }
            const extra = resolvedMediaList[j];
            try {
              const imgBuffer = fs.readFileSync(extra.abs);
              const sent = await this.withGlobalSendSlot(
                () =>
                  send({
                    image: imgBuffer,
                    mimetype: getImageMimeType(extra.abs)
                  }),
                { config, chatKeyJid, seqState, skipGlobalGap: true }
              );
              if (!sent?.key?.id) return;
              const sentId = sent.key.id;
              this.trackSentId(this.botSentIds, sentId);
              const { message, chat } = appendMessage(chatKeyJid, {
                id: sentId,
                fromMe: true,
                isAi: true,
                duringSleep: Boolean(opts.duringSleep),
                senderName: opts.senderLabel || 'Muestra del libro',
                text: '',
                mediaUrl: extra.url,
                mediaId: extra.id,
                deliveredAt: getObservedDeliveryAt(sentId),
                timestamp: Date.now(),
                status: 'sent'
              });
              if (message) {
                this.emit('message', { jid: chat.jid, message, chat });
                this.emit('chats-updated');
              }
            } catch (extraErr) {
              console.error(`Error enviando imagen adicional ${extra.id}:`, extraErr.message);
            }
          }

          // 3. Send single short closing question after the last image (only if sequence was NOT interrupted!)
          const closingText = String(opts.afterMediaText || '').trim();
          if (closingText && !seqState.aborted && (opts.ignoreEpoch || expectedEpoch === (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
            await this.interruptibleSleep(this.computeAfterMediaPauseMs(), seqState);
            if (!seqState.aborted && (opts.ignoreEpoch || expectedEpoch === (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
              const sentClosing = await send({ text: closingText });
              const closingId = sentClosing?.key?.id;
              if (!closingId) return;
              this.trackSentId(this.botSentIds, closingId);
              const { message, chat } = appendMessage(chatKeyJid, {
                id: closingId,
                fromMe: true,
                isAi: true,
                duringSleep: Boolean(opts.duringSleep),
                senderName: opts.senderLabel || 'Regla automática',
                text: closingText,
                deliveredAt: getObservedDeliveryAt(closingId),
                timestamp: Date.now(),
                status: 'sent'
              });
              if (message) {
                this.emit('message', { jid: chat.jid, message, chat });
                this.emit('chats-updated');
              }
            }
          }

          if (!seqState.aborted && typeof opts.onSequenceCompleted === 'function') {
            try {
              opts.onSequenceCompleted();
            } catch (cbErr) {
              console.error('Error en onSequenceCompleted:', cbErr.message);
            }
          }

          return firstSentMsg;
        } finally {
          if (this.activeSequences.get(chatKeyJid) === seqState) {
            this.activeSequences.delete(chatKeyJid);
          }
          try {
            await this.sock.sendPresenceUpdate('paused', replyToJid);
          } catch {
            // optional
          }
          this.emit('typing', { jid: chatKeyJid, isTyping: false });
        }
      });
    this.chatLocks.set(chatKeyJid, task);
    return task;
  }

  enqueueAiReply(chatKeyJid, replyToJid, incomingText, senderName, runtimeOpts = {}) {
    const inbound = getChatByJid(chatKeyJid)?.messages?.findLast((message) => !message.fromMe);
    const replyOptions = { ...runtimeOpts, incomingId: inbound?.id || '' };
    const prev = this.chatLocks.get(chatKeyJid) || Promise.resolve();
    const task = prev
      .catch(() => {})
      .then(() => this.processAiReply(chatKeyJid, replyToJid, incomingText, senderName, replyOptions));
    this.chatLocks.set(chatKeyJid, task);
    void task.catch(() => {}).finally(() => {
      if (this.chatLocks.get(chatKeyJid) === task) this.chatLocks.delete(chatKeyJid);
    });
  }

  async processAiReply(chatKeyJid, replyToJid, incomingText, senderName, runtimeOpts = {}) {
    const config = loadConfig();
    const chat = getChatByJid(chatKeyJid);
    const aiCreds = resolveAiSettings(config);
    if (!chat || !config.botEnabled || config.schedule?.mode === 'suggest' || chat.aiPaused || !aiCreds.apiKey) return;
    if (!this.sock || this.status !== 'connected') return;

    this.emit('typing', { jid: chatKeyJid, isTyping: true });

    try {
      try {
        await this.sock.sendPresenceUpdate('composing', replyToJid);
      } catch {
        // optional
      }

      const freshConfig = loadConfig();
      const freshChat = getChatByJid(chatKeyJid);
      if (!freshConfig.botEnabled || freshConfig.schedule?.mode === 'suggest' || freshChat?.aiPaused) {
        return;
      }

      const antiBan = this.getAntiBanConfig(freshConfig);
      const mapasElig = canAccessMapasOffer(chatKeyJid, freshConfig);
      const alreadySentCard =
        runtimeOpts.alreadySentCard ??
        (Array.isArray(freshChat.crm?.sentRuleIds) &&
          (freshChat.crm.sentRuleIds.includes('kw_capi_ventas') || freshChat.crm.sentRuleIds.includes('kw_resend_image')));
      const alreadyGreeted = runtimeOpts.alreadyGreeted ?? hasRecentGreetingInChat(freshChat);
      const isFirstBotReply = runtimeOpts.isFirstBotReply ?? isFirstBotReplyToProspect(freshChat);
      const twoStepActive = Boolean(antiBan.enabled && antiBan.twoStepFirstContact);
      const recentlySentMediaIds = this.getRecentlySentMediaIds(freshChat, antiBan.mediaResendCooldownMs);

      let { replyText, crmMeta, providerUsed, modelUsed, failoverUsed, modelFailed } = await this.generateReply({
        config: freshConfig,
        history: freshChat?.messages || [],
        userMessage: incomingText,
        senderName,
        includeCrm: true,
        isSleepMode: Boolean(runtimeOpts.isSleepMode),
        keywordGuide: runtimeOpts.keywordGuide || '',
        availableMedia: [],
        alreadySentCard,
        alreadyGreeted,
        isFirstBotReply,
        twoStepFirstContact: twoStepActive,
        recentlySentMediaIds,
        effectiveMode: resolveEffectiveBotMode({
          config: freshConfig,
          chat: freshChat,
          orders: getOrdersByJid(chatKeyJid)
        }),
        webOrderRef: freshChat?.crm?.webOrderRef || '',
        mapasEligible: mapasElig.eligible,
        mapasExpired: mapasElig.mapsOfferExpired,
        mapasExpiresLabel: mapasElig.mapsOfferExpiresLabel
      }).catch(() => ({ replyText: SALES_COPY.fallback, crmMeta: null, modelFailed: true }));
      const canSend = () => {
        const latest = loadConfig();
        const current = getChatByJid(chatKeyJid);
        return Boolean(current && latest.botEnabled && latest.schedule?.mode !== 'suggest' && !current.aiPaused &&
          (!runtimeOpts.incomingId || !current.crm.lastIncomingMessageId ||
            runtimeOpts.incomingId === current.crm.lastIncomingMessageId));
      };
      if (!canSend()) return;
      const modelRejected = Boolean(modelFailed || (replyText && !isSafeSalesModelText(replyText)));
      if (modelRejected) {
        replyText = SALES_COPY.fallback;
        crmMeta = null;
        recordSalesEvent({ kind: 'excluded', jid: chatKeyJid, messageId: runtimeOpts.incomingId, reason: 'model_reply_rejected' });
      }

      if (failoverUsed) {
        this.emit('log', {
          level: 'info',
          text: `Respaldo automático activado para "${freshChat?.name}": respondió ${providerUsed}/${modelUsed}.`
        });
      }
      this.emit('ai-usage', { providerUsed, modelUsed, failoverUsed, jid: chatKeyJid, at: Date.now() });

      if (crmMeta?.unresolvedQuestion) {
        recordUnresolvedQuestion({
          question: crmMeta.unresolvedQuestion,
          riskLevel: crmMeta.needsHuman ? 'alto' : 'medio',
          jid: chatKeyJid,
          sku: crmMeta.sku || 'CAPI_LIBRO'
        });
      }

      // AI-REASONED ANTI-BOT / NON-COMMERCIAL SILENCE GATE!
      if (crmMeta?.ignoreChat || crmMeta?.isOtherBot || !String(replyText || '').trim()) {
        if (isExplicitCustomerInquiry(incomingText)) {
          this.emit('log', {
            level: 'warn',
            text: `⚠️ Silenciamiento anulado para "${freshChat?.name}": el cliente solicitó información comercial ("${incomingText.slice(0, 40)}"). Se envía respuesta informativa.`
          });
          const effectiveFallbackMode = resolveEffectiveBotMode({
            config: freshConfig,
            chat: freshChat,
            orders: getOrdersByJid(chatKeyJid)
          });
          replyText = effectiveFallbackMode === 'web_support'
            ? SALES_COPY.webDoubtGreeting
            : SALES_COPY.directGreeting;
          crmMeta = {
            ...(crmMeta || {}),
            stage: 'interested',
            intentStatus: 'interesado',
            intentScore: 80,
            ignoreChat: false,
            isOtherBot: false
          };
        } else {
          this.silenceExternalBotChat(
            freshChat,
            crmMeta?.isOtherBot
              ? `razonamiento_IA_detecto_otro_bot (${modelUsed})`
              : `razonamiento_IA_no_comercial (${modelUsed})`
          );
          return;
        }
      }

      // Only server-selected resources can be attached to a model answer.
      const effectiveReqIds = runtimeOpts.forceSendImage ? [runtimeOpts.forceSendImage]
        : (Array.isArray(runtimeOpts.suggestedMediaFiles) ? runtimeOpts.suggestedMediaFiles : []);

      // Check optional Video A/B experiment (default OFF in production; NEVER duplicate video when origin === 'mismo_video_capi')
      const normInForMedia = normalizeSimpleText(incomingText);
      const isInfoLibroTurn = detectClearLibroInfoRequest(normInForMedia, freshChat?.crm?.origin || '');
      let abAssigned = null;
      if (isInfoLibroTurn && !detectPriceQuery(normInForMedia) && !detectVideoRequest(normInForMedia)) {
        abAssigned = assignVideoAbVariant({
          jid: chatKeyJid,
          phone: freshChat?.phone || '',
          origin: freshChat?.crm?.origin || 'directo',
          channelSupportsVideo: !twoStepActive || !isFirstBotReply
        });
        if (abAssigned?.variant && !freshChat?.crm?.abVariant) {
          updateChatCrm(chatKeyJid, { abVariant: abAssigned.variant });
        }
      }

      const combinedReqIds = modelRejected ? [] :
        abAssigned?.sendVideo && freshChat?.crm?.origin !== 'mismo_video_capi'
          ? [VIDEO_DEMO_MEDIA_FILE, ...effectiveReqIds]
          : effectiveReqIds;

      let resolvedList = [...new Set(combinedReqIds)]
        .filter((id) => !isBlockedPublicMedia(id))
        .map((id) => resolveMediaByIdOrFile(id))
        .filter((m) => m && !isBlockedPublicMedia(m.id) && !isBlockedPublicMedia(m.file) && (!PRIVATE_MEDIA_IDS.has(m.id.toUpperCase()) || mapasElig.eligible));

      // Hard first-reply guarantee ONLY when 2-step anti-ban mode is OFF
      if (!modelRejected && !twoStepActive && isFirstBotReply && resolvedList.length === 0 && !crmMeta?.followUpOptOut && !crmMeta?.needsHuman) {
        const asksPriceOrOffer = detectPriceQuery(normInForMedia);
        const fallbackMedia = resolveMediaByIdOrFile(asksPriceOrOffer ? SALES_PRICE_MEDIA_FILE : WELCOME_CONTENT_MEDIA_FILE);
        if (fallbackMedia) resolvedList.push(fallbackMedia);
      }

      // Enforce 2-step first contact (no unsolicited image on Turn 1) & 30-min duplicate-media cooldown!
      // Scenario #38: if Turn 1 suppresses 5 book samples, persist pendingSampleQueue so Turn 2 delivers them smoothly!
      const mediaGate = this.filterAllowedMediaForAntiBan(freshChat, resolvedList, incomingText, freshConfig);
      if (mediaGate.suppressedReasons.includes('two_step_first_contact') && resolvedList.length > 0) {
        updateChatCrm(chatKeyJid, {
          pendingSampleQueue: resolvedList.map((m) => m.file).slice(0, 5)
        });
      }
      if (mediaGate.suppressedReasons.length > 0) {
        this.emit('log', {
          level: 'info',
          text: `🛡️ Protección multimedia en "${freshChat.name}": recurso diferido (${mediaGate.suppressedReasons.join(', ')}).`
        });
      }
      resolvedList = mediaGate.allowed;

      const primaryMedia = resolvedList[0] || null;

      let sent = null;
      let storedMediaUrl = '';
      let storedMediaId = '';
      let aiRetryImgSent = null;
      let aiRetryMediaUrl = '';
      let aiRetryMediaId = '';
      let primaryMediaDelivered = false;
      if (primaryMedia) {
        const imgRes = await this.withGlobalSendSlot(
          () =>
            this.sendImageWithCaptionRetry({
              replyToJid,
              mediaAbs: primaryMedia.absPath,
              mediaId: primaryMedia.id,
              mediaUrl: primaryMedia.url,
              caption: replyText,
              canSend
            }),
          { config: freshConfig, chatKeyJid, isFirstContact: isFirstBotReply }
        );
        if (!imgRes) return;
        sent = imgRes.primarySent;
        storedMediaUrl = imgRes.storedMediaUrl;
        storedMediaId = imgRes.storedMediaId;
        aiRetryImgSent = imgRes.retryImageSent;
        aiRetryMediaUrl = imgRes.retryMediaUrl;
        aiRetryMediaId = imgRes.retryMediaId;
        primaryMediaDelivered = imgRes.mediaDelivered;
        if (primaryMediaDelivered) {
          this.emit('log', {
            level: 'info',
            text: `Imagen [${primaryMedia.id}]${resolvedList.length > 1 ? ` (+${resolvedList.length - 1})` : ''} + respuesta IA enviada a "${freshChat?.name}" (${modelUsed}).`
          });
        }
      } else {
        sent = await this.withGlobalSendSlot(
          () => {
            if (!canSend()) return null;
            return this.sendTrackedMessage(replyToJid, { text: replyText }, {
              jid: chatKeyJid, relatedMessageId: runtimeOpts.incomingId, action: 'answer', origin: 'bot'
            });
          },
          { config: freshConfig, chatKeyJid, isFirstContact: isFirstBotReply }
        );
      }

      if (!sent && !aiRetryImgSent) return;
      const sentId = sent?.key?.id || `ai_${Date.now()}`;
      this.trackSentId(this.botSentIds, sentId);

      const { message, chat: updatedChat } = appendMessage(chatKeyJid, {
        id: sentId,
        fromMe: true,
        isAi: true,
        duringSleep: Boolean(runtimeOpts.isSleepMode),
        senderName: freshConfig.assistantName || 'Agente Comercial',
        text: replyText,
        mediaUrl: storedMediaUrl,
        mediaId: storedMediaId,
        timestamp: Date.now(),
        status: 'sent',
        deliveredAt: getObservedDeliveryAt(sentId),
        salesAction: 'answer'
      });

      if (aiRetryImgSent) {
        const retryId = aiRetryImgSent?.key?.id || `ai_img_retry_${Date.now()}`;
        this.trackSentId(this.botSentIds, retryId);
        const { message: rMsg, chat: rChat } = appendMessage(chatKeyJid, {
          id: retryId,
          fromMe: true,
          isAi: true,
          duringSleep: Boolean(runtimeOpts.isSleepMode),
          senderName: freshConfig.assistantName || 'Agente Comercial',
          text: '',
          mediaUrl: aiRetryMediaUrl,
          mediaId: aiRetryMediaId,
          timestamp: Date.now(),
          status: 'sent'
        });
        if (rMsg) {
          this.emit('message', { jid: rChat.jid, message: rMsg, chat: rChat });
        }
      }

      // Send any additional sample images requested by AI with 8-10s human pause (interruptible on topic change)
      if (resolvedList.length > 1) {
        const aiEpoch = this.chatTurnEpoch.get(chatKeyJid) || 0;
        const aiSeqState = { epoch: aiEpoch, aborted: false, cancelSleep: null };
        this.activeSequences.set(chatKeyJid, aiSeqState);
        try {
          for (let j = 1; j < resolvedList.length; j++) {
            if (aiSeqState.aborted || aiEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0)) break;
            const aiMediaInterval = this.computeMediaIntervalMs(freshConfig, 9000);
            await this.interruptibleSleep(aiMediaInterval, aiSeqState);
            if (aiSeqState.aborted || aiEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0)) break;
            const extra = resolvedList[j];
            try {
              const buf = fs.readFileSync(extra.absPath);
              const extraSent = await this.withGlobalSendSlot(
                () =>
                  canSend() ? this.sock.sendMessage(replyToJid, {
                    image: buf,
                    mimetype: getImageMimeType(extra.absPath)
                  }) : null,
                { config: freshConfig, chatKeyJid, seqState: aiSeqState, skipGlobalGap: true }
              );
              if (!extraSent) break;
              const extraId = extraSent?.key?.id || `ai_img_${Date.now()}_${j}`;
              this.trackSentId(this.botSentIds, extraId);
              const { message: extraMsg, chat: extraChat } = appendMessage(chatKeyJid, {
                id: extraId,
                fromMe: true,
                isAi: true,
                duringSleep: Boolean(runtimeOpts.isSleepMode),
                senderName: 'Muestra del libro',
                text: '',
                mediaUrl: extra.url,
                mediaId: extra.id,
                timestamp: Date.now(),
                status: 'sent'
              });
              if (extraMsg) {
                this.emit('message', { jid: extraChat.jid, message: extraMsg, chat: extraChat });
              }
            } catch (exErr) {
              console.error(`Error enviando muestra adicional ${extra.id}:`, exErr.message);
            }
          }
          // Send contextual closing after multi-sample sequence if provided and uninterrupted
          const afterSampleText = String(runtimeOpts.afterMediaText || '').trim();
          if (afterSampleText && !aiSeqState.aborted && aiEpoch === (this.chatTurnEpoch.get(chatKeyJid) || 0)) {
            await this.interruptibleSleep(this.computeAfterMediaPauseMs(), aiSeqState);
            if (!aiSeqState.aborted && aiEpoch === (this.chatTurnEpoch.get(chatKeyJid) || 0)) {
              const sentClose = await this.withGlobalSendSlot(
                () => canSend() ? this.sock.sendMessage(replyToJid, { text: afterSampleText }) : null,
                { config: freshConfig, chatKeyJid, seqState: aiSeqState, skipGlobalGap: true }
              );
              if (sentClose) {
                const closeId = sentClose?.key?.id || `ai_end_${Date.now()}`;
                this.trackSentId(this.botSentIds, closeId);
                const { message: cMsg, chat: cChat } = appendMessage(chatKeyJid, {
                  id: closeId,
                  fromMe: true,
                  isAi: true,
                  duringSleep: Boolean(runtimeOpts.isSleepMode),
                  senderName: freshConfig.assistantName || 'Agente Comercial',
                  text: afterSampleText,
                  timestamp: Date.now(),
                  status: 'sent'
                });
                if (cMsg) {
                  this.emit('message', { jid: cChat.jid, message: cMsg, chat: cChat });
                }
              }
            }
          }
        } finally {
          if (this.activeSequences.get(chatKeyJid) === aiSeqState) {
            this.activeSequences.delete(chatKeyJid);
          }
        }
      }

      // Apply automatic AI CRM qualification + actual model/provider audit
      const crmPatch = {
        lastModelUsed: modelUsed || '',
        lastProviderUsed: providerUsed || ''
      };
      if (!alreadyGreeted) {
        crmPatch.greetedAt = Date.now();
      }
      if (primaryMediaDelivered) {
        crmPatch.firstVisualSentAt = Date.now();
      }
      if (/\bS\/?\s*10\b/i.test(replyText)) {
        crmPatch.priceSharedAt = Date.now();
      }
      if (resolvedList.length >= 5) {
        crmPatch.lastSamplesSentAt = Date.now();
        crmPatch.pendingSampleQueue = [];
      }
      const deliveredMediaId = storedMediaId || aiRetryMediaId;
      if (primaryMediaDelivered && deliveredMediaId && (runtimeOpts.markRuleId || ['CAPI_VENTAS', 'PROFESOR_CAPI_VENTAS_WHATSAPP', 'LIBRO_PRECIO', 'LIBRO_PRECIO_S10'].includes(deliveredMediaId.toUpperCase()))) {
        crmPatch.addSentRuleId = runtimeOpts.markRuleId || 'kw_capi_ventas';
      }
      if (crmMeta && updatedChat && !updatedChat.isGroup) {
        if (crmMeta.stage && (STAGE_ORDER[crmMeta.stage] ?? 0) > (STAGE_ORDER[updatedChat.crm?.stage] ?? 0)) {
          crmPatch.stage = crmMeta.stage;
        }
        if (crmMeta.intentStatus) {
          crmPatch.intentStatus = crmMeta.intentStatus;
        }
        if (typeof crmMeta.intentScore === 'number') {
          crmPatch.intentScore = Math.max(crmMeta.intentScore, updatedChat.crm?.intentScore || 0);
          crmPatch.intentLabel =
            crmMeta.intentStatus === 'espera'
              ? 'A la espera'
              : crmMeta.intentStatus === 'intencion_pago'
                ? 'Intención de pago'
                : crmPatch.intentScore >= 75
                  ? 'Muy interesado'
                  : crmPatch.intentScore >= 45
                    ? 'Interesado'
                    : 'Consulta';
        }
        if (crmMeta.isSuspectBuyer) {
          crmPatch.isSuspectBuyer = true;
        }
        if (crmMeta.interest) {
          crmPatch.interest = crmMeta.interest;
        }
        if (crmMeta.objection) {
          crmPatch.objection = crmMeta.objection;
        }
        if (crmMeta.customerGoal) {
          crmPatch.customerGoal = crmMeta.customerGoal;
        }
        if (crmMeta.hot) {
          crmPatch.addTag = 'Alto interés';
        }
        if (crmMeta.needsHuman) {
          crmPatch.needsHuman = true;
          this.emit('log', {
            level: 'warn',
            text: `"${updatedChat.name}" requiere atención de un asesor humano o está listo para pagar.`
          });
        }
      }
      if (updatedChat && Object.keys(crmPatch).length) {
        const syncedChat = updateChatCrm(updatedChat.jid, crmPatch);
        if (syncedChat) {
          syncContactAndThreadToNeon({
            jid: syncedChat.jid,
            phone: syncedChat.phone,
            name: syncedChat.name,
            mode: syncedChat.aiPaused ? 'manual' : 'auto',
            supportOpen: Boolean(syncedChat.crm?.supportOpen),
            origin: syncedChat.crm?.origin || 'directo',
            abVariant: syncedChat.crm?.abVariant || null,
            crm: syncedChat.crm || {}
          }).catch(() => {});
        }
      }

      if (message) {
        this.emit('message', { jid: updatedChat.jid, message, chat: updatedChat });
        this.emit('chats-updated');
      }
    } catch (err) {
      console.error('Error generando o enviando respuesta IA:', err.message);
      this.emit('log', {
        level: 'error',
        text: `Error de IA al responder a "${chat.name}": ${err.message}`
      });
    } finally {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      try {
        if (this.sock && this.status === 'connected') {
          await this.sock.sendPresenceUpdate('paused', replyToJid);
        }
      } catch {
        // ignore
      }
    }
  }

  async checkAutoFollowUps(now = Date.now()) {
    const config = loadConfig();
    if (this.followUpRunning || this.status !== 'connected' || !this.sock ||
        !config.botEnabled || config.schedule?.mode === 'suggest' || !config.salesPlaybook?.autoFollowUp?.enabled) {
      return { sentCount: 0, skippedCount: 0 };
    }
    this.followUpRunning = true;
    const startedAt = Date.now();
    const currentTime = () => now + Date.now() - startedAt;
    let sentCount = 0;
    let skippedCount = 0;
    try {
      for (const { jid, crm, messages } of Object.values(loadChats())) {
        const latest = messages?.at(-1);
        if (crm?.intentStatus === 'consulta' && latest?.salesAction === 'greeting' && latest.deliveredAt &&
            currentTime() - latest.deliveredAt >= (Number(config.salesPlaybook.autoFollowUp.delayMinutes) || 60) * 60000) {
          updateChatCrm(jid, { intentStatus: 'sin_respuesta', intentLabel: 'Sin respuesta' });
          this.emit('chats-updated');
        }
        const eligible = () => {
          const freshConfig = loadConfig();
          const chat = getChatByJid(jid);
          const at = currentTime();
          if (this.status !== 'connected' || !freshConfig.salesPlaybook?.autoFollowUp?.enabled ||
              isChatExcludedFromBot(freshConfig, chat) ||
              !canSendAulaPrimeOutreach(chat, { now: at, purpose: 'follow_up', config: freshConfig, transport: this.sock })) return null;
          return resolveSilenceFollowUp(chat, getOrdersByJid(jid), freshConfig, at);
        };
        const candidate = eligible();
        if (!candidate) continue;
        const dedupeKey = `commercial_follow_up_${jid}_${candidate.key}`;
        if (this.isDuplicateSend(dedupeKey, 24 * 60 * 60 * 1000)) continue;
        if (!this.checkWarmUpLimits(jid, config, false, currentTime()).allowed) {
          skippedCount++;
          continue;
        }
        const stillEligible = () => {
          const latest = eligible();
          return latest?.key === candidate.key && latest.customerId === candidate.customerId &&
            latest.customerAt === candidate.customerAt;
        };

        try {
          const result = await this.withGlobalSendSlot(async () => {
            if (!stillEligible()) return null;
            const chat = getChatByJid(jid);
            const crm = chat.crm || {};
            const inbound = chat.messages?.findLast((message) => !message.fromMe);
            const sourceWasVideo = crm.origin === 'mismo_video_capi' || /video/i.test(inbound?.adCreative || '');
            const sentVideo = crm.sentVideoDemoAt || chat.messages?.some((message) => message.mediaId === VIDEO_DEMO_MEDIA_ID);
            const useVideo = candidate.kind === 'intro' && !sentVideo && !sourceWasVideo &&
              loadConfig().salesPlaybook?.outreach?.followUpVideoEnabled !== false;
            const videoPath = useVideo ? resolveMediaFilePath(VIDEO_DEMO_MEDIA_FILE) : '';
            if (videoPath) {
              try {
                const sent = await this.sendTrackedMessage(jid, {
                  video: fs.readFileSync(videoPath), mimetype: 'video/mp4', caption: FOLLOW_UP_VIDEO_TEXT
                }, { relatedMessageId: candidate.customerId, action: 'follow_up_video' });
                if (sent?.key?.id) return { sent, text: FOLLOW_UP_VIDEO_TEXT, video: true };
              } catch {
                if (!stillEligible()) return null;
              }
            }
            if (!stillEligible()) return null;
            const text = candidate.kind === 'reminder'
              ? 'Te escribo como quedamos. Si quieres retomar lo del libro, te ayudo por aquí.'
              : candidate.kind === 'samples'
                ? 'Si quieres revisar otra parte de las páginas que te compartí, dime cuál y te ayudo.'
                : candidate.kind === 'price'
                  ? 'Si te quedó una duda sobre lo que incluye el libro digital de S/10, te ayudo por aquí.'
                  : 'Si te quedó una duda sobre cómo se usa el libro digital, puedes escribirme por aquí.';
            const sent = await this.sendTrackedMessage(jid, { text }, {
              relatedMessageId: candidate.customerId, action: 'follow_up'
            });
            return sent?.key?.id ? { sent, text, video: false } : null;
          }, { config, chatKeyJid: jid });
          if (!result) {
            skippedCount++;
            continue;
          }

          const sentAt = currentTime();
          const remainsSilent = stillEligible();
          const sentId = result.sent.key.id;
          this.trackSentId(this.botSentIds, sentId);
          this.markDedupeSent(dedupeKey);
          const { message, chat } = appendMessage(jid, {
            id: sentId,
            fromMe: true,
            isAi: true,
            senderName: 'Seguimiento Aula Prime',
            salesAction: 'follow_up',
            text: result.text,
            mediaUrl: result.video ? `/media/${encodeURIComponent(VIDEO_DEMO_MEDIA_FILE)}` : '',
            mediaId: result.video ? VIDEO_DEMO_MEDIA_ID : '',
            timestamp: sentAt,
            status: 'sent'
          });
          updateChatCrm(jid, {
            followUpSentAt: sentAt,
            followUpCount: 1,
            followUpScheduledAt: 0,
            ...(result.video ? { sentVideoDemoAt: sentAt } : {}),
            ...(remainsSilent ? { intentStatus: 'sin_respuesta' } : {}),
            addTag: 'Seguimiento enviado'
          });
          sentCount++;
          if (message) {
            this.emit('message', { jid, message, chat });
            this.emit('chats-updated');
          }
        } catch {
          this.emit('log', { level: 'warn', text: 'El conector no pudo enviar un seguimiento comercial.' });
        }
      }
    } finally {
      this.followUpRunning = false;
    }
    return { sentCount, skippedCount };
  }

  cancelAulaPrimeFollowUp(jid, { human = false, now = Date.now() } = {}) {
    const crm = getChatByJid(jid)?.crm;
    if (!crm || (!human && !crm.followUpScheduledAt)) return;
    updateChatCrm(jid, {
      followUpScheduledAt: 0,
      outreach: {
        reminderConsentedAt: 0,
        reminderCustomerMessageId: '',
        ...(human ? { lastHumanInteractionAt: now, pendingQuestion: '' } : {})
      }
    });
  }

  confirmAulaPrimeGroupMembership(jid, { source, now = Date.now() } = {}) {
    const chat = getChatByJid(jid);
    const patch = resolveGroupMembershipConfirmation(chat, { source, now });
    if (!patch) return null;
    const updated = updateChatCrm(jid, patch);
    this.emit('chats-updated');
    return updated;
  }

  handleAulaPrimeGroupUpdate({ id, action, participants = [] } = {}) {
    const groupJid = String(process.env.AULA_PRIME_GROUP_JID || '').trim();
    if (!groupJid.endsWith('@g.us') || id !== groupJid || action !== 'add') return;
    for (const participant of participants) {
      const ids = [participant.id, participant.lid, participant.phoneNumber].filter(Boolean);
      const exact = ids.map((candidate) => getChatByJid(candidate)).find(Boolean);
      const chat = exact || Object.values(loadChats()).find((candidate) => ids.includes(candidate.altJid));
      if (chat) this.confirmAulaPrimeGroupMembership(chat.jid, { source: 'proveedor' });
    }
  }

  async sendManualMessage(jidOrPhone, text, { origin = 'operator' } = {}) {
    if (!this.sock || this.status !== 'connected') {
      throw new Error('WhatsApp no está conectado. Escanea el código QR primero.');
    }

    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw new Error('El mensaje no puede estar vacío.');
    }

    let targetJid = String(jidOrPhone || '').trim();
    if (!targetJid.includes('@')) {
      const digits = targetJid.replace(/[^\d]/g, '');
      if (digits.length < 7) {
        throw new Error('Número de teléfono inválido. Incluye el código de país (ej: 51999888777).');
      }
      targetJid = `${digits}@s.whatsapp.net`;
    }

    const sent = await this.sendTrackedMessage(targetJid, { text: cleanText }, {
      origin, action: origin === 'operator' ? 'panel_reply' : 'system_reply'
    });
    const sentId = sent?.key?.id;
    if (!sentId) throw new Error('WhatsApp no confirmó el envío.');

    const { chat, message } = appendMessage(targetJid, {
      id: sentId,
      fromMe: true,
      isAi: origin === 'bot',
      author: origin,
      senderName: origin === 'operator' ? 'Asesor del panel' : 'Aula Prime',
      text: cleanText,
      timestamp: Date.now(),
      deliveredAt: getObservedDeliveryAt(sentId),
      status: 'sent'
    });

    if (origin === 'operator') {
      this.abortActiveSequence(chat.jid, 'respuesta_explicita_asesor');
      this.cancelAulaPrimeFollowUp(chat.jid, { human: true, now: Date.now() });
      if (loadConfig().pauseOnHumanReply && !chat.aiPaused) {
        setChatAiPaused(chat.jid, true, {
          actor: 'operador_panel',
          reason: 'Pausa por respuesta explícita desde el panel',
          isManualOperator: true
        });
      }
    }
    if (message) {
      this.emit('message', { jid: chat.jid, message, chat });
      this.emit('chats-updated');
    }

    return { chat, message };
  }

  async deliverConfirmedOrder(order, { isResend = false } = {}) {
    order = order?.id ? getOrderById(order.id) : null;
    if (!order || order.paymentStatus !== 'CONFIRMADO') {
      throw new Error('La orden debe tener pago CONFIRMADO antes de entregar.');
    }
    this.orderDeliveryTasks ||= new Map();
    if (this.orderDeliveryTasks.has(order.id)) return this.orderDeliveryTasks.get(order.id);
    if (!isResend && (order.deliveryStatus === 'ENVIADO' || order.deliveryStatus === 'ENTREGADO')) {
      return { ok: true, alreadyDelivered: true, order };
    }
    const task = Promise.resolve().then(() => this.sendVerifiedOrder(order, isResend));
    this.orderDeliveryTasks.set(order.id, task);
    try {
      return await task;
    } finally {
      this.orderDeliveryTasks.delete(order.id);
    }
  }

  async sendVerifiedOrder(order, isResend) {
    if (order.paymentStatus !== 'CONFIRMADO') throw new Error('El pedido dejó de estar confirmado.');
    if (!this.sock || this.status !== 'connected') throw new Error('WhatsApp está desconectado. La entrega confirmada queda en cola.');
    const config = loadConfig();
    const { libroLink, mapasLink, packWebLink } = resolvePrivateLinks(config);
    const accessLink = order.sku === 'MAPAS_CAPI'
      ? mapasLink
      : order.sku === 'PACK_WEB'
        ? (packWebLink || libroLink)
        : libroLink;
    if (!accessLink) {
      markOrderDeliveryError(order.id, `Falta configurar el enlace privado (${order.sku === 'MAPAS_CAPI' ? 'ACCESO_MAPAS' : order.sku === 'PACK_WEB' ? 'ACCESO_PACK_WEB' : 'ACCESO_LIBRO'}).`);
      this.emit('orders-updated');
      throw new Error(`Falta configurar el enlace privado de entrega para ${order.sku}. El pago quedó conservado como CONFIRMADO.`);
    }

    if (!isResend) {
      const reserved = reserveOrderDelivery(order.id, generateMessageIDV2(this.sock.user?.id));
      if (!reserved) return { ok: true, alreadyDelivered: true, order: getOrderById(order.id) };
      order = reserved;
    }
    const deliveryText = buildDeliveryMessage(order.sku, accessLink);
    try {
      const sent = await this.sendTrackedMessage(order.jid, { text: deliveryText }, {
        jid: order.jid, relatedMessageId: order.id, action: isResend ? 'order_delivery_resend' : 'order_delivery',
        origin: 'bot', attempt: isResend ? (Number(order.resendCount) || 0) + 1 : order.deliveryAttemptCount
      }, isResend ? {} : { messageId: order.deliveryAttemptMsgId });
      const sentId = sent?.key?.id;
      if (!sentId) throw new Error('WhatsApp no devolvió el ID de la entrega.');
      const acceptedOrder = markOrderDeliverySent(order.id, sentId, isResend);
      const deliveredAt = getObservedDeliveryAt(sentId);
      const updated = (!isResend && deliveredAt ? markOrderDeliveredByMsgId(sentId) : null) || acceptedOrder;
      const { chat, message } = appendMessage(order.jid, {
        id: sentId,
        fromMe: true,
        isAi: true,
        isSystemDelivery: true,
        senderName: 'Entrega Aula Prime',
        text: deliveryText,
        timestamp: Date.now(),
        status: deliveredAt ? 'delivered' : 'sent',
        deliveredAt: deliveredAt || 0
      });
      const totalConfirmedSoles =
        getOrdersByJid(order.jid)
          .filter((o) => o.paymentStatus === 'CONFIRMADO')
          .reduce((acc, o) => acc + (Number(o.amountCents) || 0), 0) / 100;
      updateChatCrm(order.jid, {
        stage: 'won',
        intentStatus: 'cerrado',
        intentLabel: 'Cerrado',
        estimatedValue: totalConfirmedSoles || (order.amountCents || 1000) / 100,
        needsHuman: Boolean(chat?.crm?.supportOpen || findPaymentReviewByJid(order.jid)),
        followUpScheduledAt: 0,
        salesQuestion: null,
        addTag: order.sku === 'MAPAS_CAPI' ? 'Mapas enviados' : order.sku === 'PACK_WEB' ? 'Pack web pagado' : 'Libro pagado'
      });
      if (message) {
        this.emit('message', { jid: chat.jid, message, chat });
      }
      this.emit('orders-updated');
      this.emit('chats-updated');
      this.emit('log', {
        level: 'success',
        text: `${isResend ? 'Reenvío' : 'Entrega'} de ${order.code} (${order.sku}) enviada a "${chat?.name || order.chatName}".`
      });
      return { ok: true, order: updated, chat, message };
    } catch (err) {
      if (!isResend) markOrderDeliveryError(order.id, err.message);
      this.emit('orders-updated');
      throw err;
    }
  }

  async sendPrivateMapasOffer(chatJid, libroOrderId, { now = Date.now() } = {}) {
    const config = loadConfig();
    const elig = canAccessMapasOffer(chatJid, config, now);
    if (!elig.hasDeliveredLibro || !elig.eligible) {
      throw new Error('Este cliente aún no cumple la condición de libro pagado y entregado sin problemas de acceso (o falta configurar ACCESO_MAPAS).');
    }
    if (elig.alreadyBoughtMapas) {
      return { ok: true, alreadyBought: true };
    }
    if (elig.mapsOfferExpired) {
      return { ok: false, expired: true, error: 'La promoción de 5 horas ya venció para este comprador.' };
    }
    if (elig.mapsOfferAlreadySent) {
      return { ok: true, alreadySent: true };
    }
    const targetOrderId = libroOrderId || elig.libroOrder?.id;
    const targetOrder = getOrderById(targetOrderId);
    if (!targetOrder || targetOrder.id !== elig.libroOrder?.id) return { ok: false, error: 'Pedido de libro inválido.' };
    const canSend = () => {
      const freshChat = getChatByJid(chatJid);
      return !getOrderById(targetOrderId)?.mapsOfferSentAt && !findPaymentReviewByJid(chatJid) &&
        canSendAulaPrimeOutreach(freshChat, { now, purpose: 'maps', config, transport: this.sock });
    };
    if (!canSend()) return { ok: false, error: 'Oferta de mapas sin consentimiento vigente o con atención pendiente.' };
    const reserved = reserveMapasOfferExpiry(targetOrderId, now);
    if (!reserved.canPersist) return { ok: false, error: 'No se pudo registrar la vigencia de la oferta.' };
    const expiresAt = reserved.expiresAt;
    const offerCaption = buildMapasOfferMessage(expiresAt, now);

    await this.enqueueFixedReplies(chatJid, chatJid, [offerCaption], {
      senderLabel: 'Promoción privada Mapas S/6',
      duringSleep: false,
      ignoreEpoch: true,
      mediaFiles: [MAPAS_PROMO_MEDIA_FILE],
      mediaFile: MAPAS_PROMO_MEDIA_FILE,
      mediaId: MAPAS_PROMO_MEDIA_ID,
      dedupeKey: `mapas_offer_${targetOrderId}`,
      acceptMediaFallback: true,
      canSend,
      onFirstSent: (sentMsg) => {
        markOrderMapsOfferSent(targetOrderId, { sentAt: now, expiresAt, msgId: sentMsg?.key?.id || '' });
        this.emit('orders-updated');
      }
    });
    return { ok: Boolean(getOrderById(targetOrderId)?.mapsOfferSentAt), expiresAt };
  }

  async runScheduledJobs(now = Date.now()) {
    const { dueMapasOffers, dueReceiptFollowUps, dueDeliveries } = getDueScheduledOrders(now);
    const alertsOpened = openDuePaymentReviewAlerts(now);
    if (alertsOpened) this.emit('orders-updated');
    if (!this.sock || this.status !== 'connected') return { mapasSent: 0, receiptFollowUps: 0, alertsOpened };

    const config = loadConfig();
    if (config.schedule?.mode === 'suggest') return { mapasSent: 0, receiptFollowUps: 0, alertsOpened };
    let mapasSent = 0;
    let receiptFollowUps = 0;

    for (const order of dueDeliveries) {
      try {
        await this.deliverConfirmedOrder(order);
      } catch (err) {
        console.error(`Entrega pendiente (${order.code}):`, err.message);
      }
    }

    for (const order of dueReceiptFollowUps) {
      const lockKey = `rcpt_${order.id}`;
      if (this.runningScheduledIds.has(lockKey)) continue;
      this.runningScheduledIds.add(lockKey);
      try {
        const canSend = () => {
          const freshChat = getChatByJid(order.jid);
          const lastCustomerAt = Math.max(Number(freshChat?.crm?.lastIncomingEventAt) || 0, order.firstReceiptAt);
          return config.botEnabled && !freshChat?.aiPaused && now - lastCustomerAt < 24 * 60 * 60 * 1000 &&
            (!this.sock?.allowsBusinessInitiatedMessage || this.sock.allowsBusinessInitiatedMessage({ jid: order.jid, purpose: 'payment_review', now }));
        };
        if (!canSend()) continue;
        const msgText = order.sku === 'MAPAS_CAPI' ? FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW_MAPAS : FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW;
        await this.enqueueFixedReplies(order.jid, order.jid, [msgText], {
          senderLabel: 'Estado del comprobante',
          ignoreEpoch: true,
          guardOrderNotConfirmedId: order.id,
          dedupeKey: `rcpt_followup_${order.id}`,
          canSend,
          onFirstSent: () => {
            markOrderReceiptFollowUpSent(order.id, 'Comprobante aún en revisión');
            receiptFollowUps++;
            this.emit('orders-updated');
          }
        });
      } catch (err) {
        console.error(`Error informando estado de pago (${order.code}):`, err.message);
      } finally {
        this.runningScheduledIds.delete(lockKey);
      }
    }

    for (const order of dueMapasOffers) {
      const lockKey = `mapas_${order.id}`;
      if (this.runningScheduledIds.has(lockKey)) continue;
      this.runningScheduledIds.add(lockKey);
      try {
        if (!canSendAulaPrimeOutreach(getChatByJid(order.jid), { now, purpose: 'maps', config, transport: this.sock })) continue;
        const result = await this.sendPrivateMapasOffer(order.jid, order.id, { now });
        if (result.ok && !result.alreadySent && !result.alreadyBought) mapasSent++;
      } catch (err) {
        console.error(`Error en oferta programada de mapas (${order.code}):`, err.message);
      } finally {
        this.runningScheduledIds.delete(lockKey);
      }
    }

    return { mapasSent, receiptFollowUps, alertsOpened };
  }
}
