import fs from 'node:fs';
import path from 'node:path';
import EventEmitter from 'node:events';
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
  downloadMediaMessage
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  AUTH_DIR,
  loadConfig,
  loadChats,
  appendMessage,
  getOrCreateChat,
  getChatByJid,
  setChatAiPaused,
  updateChatCrm,
  formatPhoneFromJid,
  evaluateSchedule,
  isChatExcludedFromBot,
  evaluateKeywordRules,
  resolveMediaFilePath,
  resolveMediaByIdOrFile,
  resolvePrivateLinks,
  listMediaFiles
} from './storage.js';
import { generateAIReply, analyzeReceiptImageWithGemini, resolveAiSettings } from './ai.js';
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
  PRIVATE_MEDIA_IDS,
  FIXED_BOOK_PAYMENT_MESSAGES,
  FIXED_RECEIPT_MESSAGES,
  FIXED_MAPAS_MESSAGES,
  buildMapasOfferMessage,
  buildDeliveryMessage,
  randomBetweenMs,
  canAccessMapasOffer,
  createOrReuseOpenOrder,
  findOpenOrdersByJid,
  recordReceiptAndEvaluate,
  markOrderDeliverySent,
  markOrderDeliveredByMsgId,
  markOrderDeliveryError,
  reserveMapasOfferExpiry,
  markOrderMapsOfferSent,
  markOrderReceiptFollowUpSent,
  getDueScheduledOrders,
  markOrderAccessIssue,
  getOrdersByJid
} from './orders.js';

function getImageMimeType(filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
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

function detectFollowUpOptOut(normText = '') {
  if (!normText) return false;
  return /\b(no me escriban|no me escribas|deja de escribir|no quiero recibir mensajes|no enviar mensajes|no molestes|ya no me interesa|no deseo nada|basta de mensajes|no volver a escribir)\b/.test(
    normText
  );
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
  constructor() {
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
    this.contactsMap = new Map();
    this.connectedAt = 0;
    this.followUpTimer = setInterval(() => this.checkAutoFollowUps(), 60000);
    this.schedulerTimer = setInterval(() => this.runScheduledJobs().catch(() => {}), 15000);
  }

  computeInitialReplyDelayMs(config = {}) {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.initialDelayMs)) {
      return Math.max(0, this.testTimingOverrides.initialDelayMs);
    }
    const minMs = Math.max(3000, Math.min(10000, Number(config.replyDelayMinMs) || 3000));
    const maxMs = Math.max(minMs, Math.min(10000, Number(config.replyDelayMaxMs) || 5000));
    return randomBetweenMs(minMs, maxMs);
  }

  computeMediaIntervalMs(config = {}, requestedMs = 0) {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.mediaIntervalMs)) {
      return Math.max(0, this.testTimingOverrides.mediaIntervalMs);
    }
    const val = Number(requestedMs) || Number(config.mediaSequenceIntervalMs) || 3000;
    return Math.max(3000, val);
  }

  computeAfterMediaPauseMs() {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.afterMediaPauseMs)) {
      return Math.max(0, this.testTimingOverrides.afterMediaPauseMs);
    }
    return 1200;
  }

  computeMediaRetryDelayMs() {
    if (this.testTimingOverrides && Number.isFinite(this.testTimingOverrides.mediaRetryDelayMs)) {
      return Math.max(0, this.testTimingOverrides.mediaRetryDelayMs);
    }
    return 1500;
  }

  async sendImageWithCaptionRetry({ replyToJid, mediaAbs, mediaId, mediaUrl, caption = '', seqState = null }) {
    const cleanCaption = String(caption || '').trim();
    const imgBuffer = fs.readFileSync(mediaAbs);
    const mimetype = getImageMimeType(mediaAbs);

    // Attempt 1: send image + caption together
    try {
      const sent = await this.sock.sendMessage(replyToJid, {
        image: imgBuffer,
        mimetype,
        caption: cleanCaption || undefined
      });
      if (!sent) throw new Error('Sin confirmación de envío de imagen');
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
      console.error(`Error enviando imagen "${mediaId}" (intento 1):`, err1.message);
      this.emit('log', {
        level: 'warn',
        text: `Fallo al enviar imagen "${mediaId}" (${err1.message}). Reintentando envío de imagen sin duplicar el saludo...`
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

    // Attempt 2: retry image + caption once (greeting was NOT sent yet because Attempt 1 threw)
    try {
      const sent2 = await this.sock.sendMessage(replyToJid, {
        image: imgBuffer,
        mimetype,
        caption: cleanCaption || undefined
      });
      if (!sent2) throw new Error('Sin confirmación de envío de imagen (reintento)');
      this.emit('log', {
        level: 'info',
        text: `Reintento de imagen "${mediaId}" completado correctamente sin duplicar el saludo.`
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
      console.error(`Error enviando imagen "${mediaId}" (intento 2):`, err2.message);
    }

    // Fallback + Attempt 3: deliver text ONCE (so customer is never left hanging), then retry IMAGE ONLY without caption/greeting!
    let textSent = null;
    if (cleanCaption) {
      try {
        textSent = await this.sock.sendMessage(replyToJid, { text: cleanCaption });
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
      const imgOnlySent = await this.sock.sendMessage(replyToJid, {
        image: imgBuffer,
        mimetype
      });
      if (!imgOnlySent) throw new Error('Sin confirmación de reintento solo imagen');
      this.emit('log', {
        level: 'info',
        text: `Imagen "${mediaId}" entregada en reintento posterior sin duplicar el saludo.`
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
      console.error(`No se pudo enviar imagen "${mediaId}" tras reintentos:`, err3.message);
      this.emit('log', {
        level: 'error',
        text: `Fallo persistente al enviar imagen "${mediaId}" (${err3.message}). El paso multimedia no se marcó como completado.`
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
      user: this.user
    };
  }

  emitStatus() {
    this.emit('status', this.getState());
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
          const reasonText = lastDisconnect?.error?.message || 'Desconexión';
          this.qrDataUrl = null;

          if (statusCode === DisconnectReason.loggedOut) {
            this.status = 'disconnected';
            this.user = null;
            this.statusMessage = 'Sesión cerrada desde el teléfono. Generando nuevo QR...';
            this.emitStatus();
            this.emit('log', { level: 'warn', text: 'Sesión cerrada. Limpiando credenciales para nuevo QR.' });
            this.clearAuthFiles();
            this.scheduleReconnect(1500, seq);
          } else if (statusCode === DisconnectReason.connectionReplaced) {
            this.status = 'disconnected';
            this.statusMessage = 'Conexión reemplazada por otra sesión activa. Pulsa Reconectar para volver a enlazar.';
            this.emitStatus();
            this.emit('log', { level: 'warn', text: 'Conexión reemplazada por otra sesión.' });
          } else if (statusCode === DisconnectReason.restartRequired) {
            this.status = 'connecting';
            this.statusMessage = 'Finalizando vinculación con WhatsApp...';
            this.emitStatus();
            this.scheduleReconnect(600, seq);
          } else {
            this.status = 'connecting';
            this.statusMessage = `Reconectando con WhatsApp... (${reasonText})`;
            this.emitStatus();
            this.scheduleReconnect(3000, seq);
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
                senderName: fromMe ? 'Tú' : (raw.pushName || knownName),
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

        for (const msg of messages) {
          try {
            await this.handleIncomingUpsert(msg, type);
          } catch (err) {
            console.error('Error procesando mensaje entrante:', err);
          }
        }
      });

      // Track WhatsApp DELIVERY_ACK (status >= 3) so LIBRO_CAPI upgrades ENVIADO -> ENTREGADO
      sock.ev.on('messages.update', async (updates) => {
        if (seq !== this.connectionSeq || !Array.isArray(updates)) return;
        for (const u of updates) {
          try {
            const st = Number(u?.update?.status || 0);
            const msgId = u?.key?.id;
            if (msgId && st >= 3) {
              const deliveredOrder = markOrderDeliveredByMsgId(msgId);
              if (deliveredOrder) {
                this.emit('orders-updated');
                this.emit('log', {
                  level: 'success',
                  text: `WhatsApp confirmó entrega (ENTREGADO) de ${deliveredOrder.code} (${deliveredOrder.sku}) a "${deliveredOrder.chatName}".`
                });
                // Automatic private Mapas Mentales S/6 offer is scheduled persistently 5-10 min after book delivery
                if (deliveredOrder.sku === 'LIBRO_CAPI' && deliveredOrder.mapsOfferScheduledAt) {
                  this.emit('log', {
                    level: 'info',
                    text: `Oferta exclusiva Mapas S/6 programada automáticamente (5–10 min) para "${deliveredOrder.chatName}".`
                  });
                }
              }
            }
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

  async handleIncomingUpsert(rawMsg, upsertType) {
    if (!rawMsg?.key?.remoteJid) return;

    const remoteJid = rawMsg.key.remoteJid;
    if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) return;

    const msgId = rawMsg.key.id;
    const fromMe = Boolean(rawMsg.key.fromMe);
    const altJid = rawMsg.key.remoteJidAlt || '';
    const isGroup = remoteJid.endsWith('@g.us');
    const timestamp = normalizeTimestamp(rawMsg.messageTimestamp);

    if (fromMe && (this.botSentIds.has(msgId) || this.uiSentIds.has(msgId))) {
      return;
    }

    const { text, isTextual } = extractMessageText(rawMsg.message);

    // ANY incoming customer event — even incompatible, empty, stub, sticker, reaction or unreadable —
    // MUST cancel pending follow-ups and active image sequences until processed!
    if (!rawMsg.message || !text) {
      if (!fromMe && !isGroup && upsertType === 'notify') {
        const stubType = rawMsg.messageStubType ? `stub_${rawMsg.messageStubType}` : 'mensaje_incompatible';
        const chat = getOrCreateChat(remoteJid, { altJid, name: this.resolveContactName(remoteJid, altJid, rawMsg.pushName, false) });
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
        senderName: fromMe ? 'Tú' : (senderName || formatPhoneFromJid(altJid || remoteJid)),
        text,
        timestamp
      },
      { name: chatName, altJid, forceName: Boolean(groupMetaName) }
    );

    if (duplicate || !message) return;

    this.emit('message', { jid: chat.jid, message, chat });
    this.emit('chats-updated');

    const config = loadConfig();
    if (fromMe) {
      if (upsertType === 'notify' && config.pauseOnHumanReply && !chat.aiPaused) {
        setChatAiPaused(chat.jid, true);
        this.emit('chats-updated');
        this.emit('log', {
          level: 'info',
          text: `Bot pausado automáticamente en "${chat.name}" porque respondiste desde tu teléfono.`
        });
      }
      return;
    }

    if (upsertType !== 'notify') return;
    if (Date.now() - timestamp > 120000) return;
    if (!config.botEnabled) {
      this.emit('log', {
        level: 'info',
        text: `Mensaje de "${chat.name}" recibido, pero el bot global está desactivado.`
      });
      return;
    }
    if (chat.aiPaused) {
      this.emit('log', {
        level: 'warn',
        text: `Mensaje de "${chat.name}" sin respuesta automática: el bot está pausado en este chat (pulsa "Reactivar IA" en la conversación).`
      });
      return;
    }
    if (isGroup && !config.replyInGroups) return;

    // 1. Personal / Excluded Contact Shield (never interrupt family or excluded contacts)
    if (isChatExcludedFromBot(config, chat)) {
      this.emit('log', {
        level: 'info',
        text: `Contacto excluido o marcado como no comercial ("${chat.name}"): sin respuesta automática.`
      });
      return;
    }

    // Stop any in-flight multi-image sequence immediately if customer sends a new message / changes topic
    this.abortActiveSequence(chat.jid, 'nuevo_mensaje_cliente');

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

    if (!isTextual) {
      // Non-textual event (audio, sticker, contact, location, video without caption): cancel pending silence follow-up!
      this.recordIncomingCustomerEvent(chat.jid, timestamp, 'contenido_no_textual');
      this.emit('chats-updated');
      return;
    }

    // 3. Natural human variable pacing (5-10s) & multi-message batching (non-blocking)
    this.scheduleBufferedTurn(chat.jid, remoteJid, text, senderName || chat.name, config);
  }

  async handleIncomingReceiptImage({ rawMsg, chat, remoteJid, config, schedule }) {
    const startedAt = Date.now();
    const targetPacingMs = this.computeInitialReplyDelayMs(config);

    // Rate-limit bursts (e.g. if user sends 10 gallery photos in 1 second, process only 1 every 12s per chat)
    const now = Date.now();
    const lastImgAt = this.lastReceiptAt?.get(chat.jid) || 0;
    if (!this.lastReceiptAt) this.lastReceiptAt = new Map();
    if (now - lastImgAt < 12000) {
      return;
    }
    this.lastReceiptAt.set(chat.jid, now);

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
        this.emit('log', {
          level: 'info',
          text: `OCR Vision (${vision.modelUsed}) en "${chat.name}": ${ocr.tipo} · ${ocr.importe_visible || 'sin monto'} · ref: ${ocr.referencia_visible || '—'} (${ocr.legibilidad}).`
        });
      } catch (ocrErr) {
        this.emit('log', {
          level: 'warn',
          text: `OCR Vision falló en "${chat.name}" (${ocrErr.message}): enviando captura a revisión humana.`
        });
      }
    }

    const evalRes = recordReceiptAndEvaluate({
      jid: chat.jid,
      chatName: chat.name,
      phone: chat.phone,
      msgId: rawMsg.key?.id || '',
      imageBuffer,
      mimeType,
      ocr,
      config
    });

    this.emit('orders-updated');

    // Enforce natural 5-10s pacing before replying without blocking other incoming messages
    const elapsed = Date.now() - startedAt;
    const remainingWait = Math.max(0, targetPacingMs - elapsed);
    const dispatchReceiptResponse = async () => {
      if (evalRes.autoConfirmed && evalRes.order) {
        await this.deliverConfirmedOrder(evalRes.order);
        return;
      }

      updateChatCrm(chat.jid, {
        needsHuman: evalRes.classification !== 'NO_ES_PAGO' && evalRes.classification !== 'BORROSA',
        addTag:
          evalRes.classification === 'BORROSA'
            ? 'Pedir captura clara'
            : evalRes.classification === 'PAGO_TARDIO_MAPAS'
              ? 'Pago tardío mapas'
              : 'Comprobante en revisión',
        stage: 'quoted'
      });
      this.emit('chats-updated');

      this.enqueueFixedReplies(chat.jid, remoteJid, [evalRes.replyText], {
        senderLabel: `Conciliación OCR (${evalRes.classification})`,
        duringSleep: schedule.isSleepWindow,
        dedupeKey: rawMsg.key?.id ? `rcpt_reply_${rawMsg.key.id}` : ''
      });
    };

    if (remainingWait > 0) {
      setTimeout(() => {
        dispatchReceiptResponse().catch((err) => console.error('Error respondiendo captura:', err.message));
      }, remainingWait);
    } else {
      await dispatchReceiptResponse();
    }
  }

  scheduleBufferedTurn(chatKeyJid, remoteJid, text, senderName, config) {
    const existing = this.incomingBuffers.get(chatKeyJid);
    if (existing) {
      clearTimeout(existing.timer);
      if (existing.typingTimer) clearTimeout(existing.typingTimer);
      existing.texts.push(text);
      existing.remoteJid = remoteJid;
      if (senderName) existing.senderName = senderName;
    }

    const entry = existing || {
      remoteJid,
      senderName,
      texts: [text],
      timer: null,
      typingTimer: null,
      scheduledDelayMs: 0
    };

    // Variable natural human pacing: 3 to 5 seconds before first reply, non-blocking
    const debounceMs = this.computeInitialReplyDelayMs(config);
    entry.scheduledDelayMs = debounceMs;

    // Start subtle "escribiendo..." while preparing the reply
    entry.typingTimer = setTimeout(() => {
      if (this.sock && this.status === 'connected') {
        this.sock.sendPresenceUpdate('composing', entry.remoteJid).catch(() => {});
      }
      this.emit('typing', { jid: chatKeyJid, isTyping: true });
    }, Math.min(1200, Math.floor(debounceMs * 0.3)));

    entry.timer = setTimeout(() => {
      this.incomingBuffers.delete(chatKeyJid);
      if (entry.typingTimer) clearTimeout(entry.typingTimer);
      const combinedText = entry.texts.join('\n').trim();
      if (combinedText) {
        this.processBufferedCustomerTurn(chatKeyJid, entry.remoteJid, combinedText, entry.senderName);
      }
    }, debounceMs);

    this.incomingBuffers.set(chatKeyJid, entry);
    return debounceMs;
  }

  processBufferedCustomerTurn(chatKeyJid, remoteJid, combinedText, senderName) {
    const config = loadConfig();
    const chat = getChatByJid(chatKeyJid);
    if (!chat || !config.botEnabled || chat.aiPaused) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      return;
    }
    if (isChatExcludedFromBot(config, chat)) {
      this.emit('typing', { jid: chatKeyJid, isTyping: false });
      return;
    }

    const schedule = evaluateSchedule(config);
    const alreadySentCard =
      Array.isArray(chat.crm?.sentRuleIds) &&
      (chat.crm.sentRuleIds.includes('kw_capi_ventas') || chat.crm.sentRuleIds.includes('kw_resend_image'));
    const alreadyGreeted = hasRecentGreetingInChat(chat);
    const firstBotReply = isFirstBotReplyToProspect(chat);
    const normCombined = normalizeSimpleText(combinedText);

    // Track customer goal, opt-out, or explicit agreed follow-up hour immediately
    const detectedGoal = detectCustomerGoal(normCombined);
    const earlyPatch = {};
    if (detectedGoal) earlyPatch.customerGoal = detectedGoal;
    if (detectFollowUpOptOut(normCombined)) {
      earlyPatch.followUpOptOut = true;
      earlyPatch.followUpScheduledAt = 0;
    }
    const agreedFollowUpTs = parseAgreedFollowUpTime(normCombined, Date.now());
    if (agreedFollowUpTs > 0 && !earlyPatch.followUpOptOut) {
      earlyPatch.followUpScheduledAt = agreedFollowUpTs;
    }
    if (Object.keys(earlyPatch).length) {
      updateChatCrm(chat.jid, earlyPatch);
      this.emit('chats-updated');
    }

    if (earlyPatch.followUpOptOut) {
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        ['Entendido 😊 No te enviaremos más mensajes por aquí. Si algún día tienes una consulta, nos escribes con confianza.'],
        { senderLabel: 'Baja de seguimiento', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    // Check if customer explicitly asked for phone number or said QR didn't load
    const asksYapeNumberFallback =
      /\b(numero de yape|numero para yapear|dame el numero|pasame el numero|por numero|no carga el qr|no me carga el qr|no puedo escanear|no escanea|sin qr)\b/.test(
        normCombined
      );

    // 0A. Hard Server Gate: ACCESO / Access Issue (check paid orders first!)
    if (normCombined === 'acceso' || normCombined.includes('me pide permiso') || normCombined.includes('no puedo abrir')) {
      const paidOrders = getOrdersByJid(chat.jid).filter((o) => o.paymentStatus === 'CONFIRMADO');
      if (normCombined.includes('me pide permiso') || normCombined.includes('no puedo abrir')) {
        markOrderAccessIssue(chat.jid, true, combinedText);
        updateChatCrm(chat.jid, { needsHuman: true, addTag: 'Soporte acceso' });
        this.emit('orders-updated');
        this.emit('chats-updated');
        this.enqueueFixedReplies(
          chat.jid,
          remoteJid,
          ['Gracias por avisar. ¿Qué mensaje exacto te aparece al abrir el acceso? Con ese dato, Aula Prime revisará tu caso de inmediato.'],
          { senderLabel: 'Soporte de acceso', duringSleep: schedule.isSleepWindow }
        );
        return;
      }
      if (paidOrders.length > 0) {
        const links = resolvePrivateLinks(config);
        for (const ord of paidOrders) {
          const link = ord.sku === 'MAPAS_CAPI' ? links.mapasLink : links.libroLink;
          if (link) {
            this.deliverConfirmedOrder(ord, { isResend: true }).catch(() => {});
          }
        }
        return;
      }
    }

    // 0B. Hard Server Gate: Backup Bank Transfer / CCI (uses privateDelivery.backupTransfer* ONLY on request)
    if (/\b(transferencia|transferir|cci|cuenta bancaria|otro banco|cuenta de banco|bcp|bbva|interbank)\b/.test(normCombined)) {
      const pd = config.privateDelivery || {};
      const asksCci = /\b(cci|otro banco|interbancaria)\b/.test(normCombined);
      const hasBankAndHolder = Boolean(String(pd.backupTransferBank || '').trim() && String(pd.backupTransferHolder || '').trim() && String(pd.backupTransferAccount || '').trim());
      const hasCci = Boolean(String(pd.backupTransferCci || '').trim());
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
        `🏦 *Banco:* ${pd.backupTransferBank}`,
        `👤 *Titular:* ${pd.backupTransferHolder}`,
        `🔢 *Cuenta:* ${pd.backupTransferAccount}`
      ];
      if (hasCci) lines.push(`🌐 *CCI:* ${pd.backupTransferCci}`);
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
      /\b(muestra de mapas|muestra|ver una muestra|ver muestra|pagina|ejemplo|como es|por dentro)\b/.test(normCombined);
    const wantsBuyMapas =
      (/^(si|sí|dale|va|listo|ok si|claro|por favor|me interesa|me interesan)$/.test(normCombined) ||
        /\b(comprar|comprarlos|quiero comprar|lo quiero|los quiero|yape|pagar|pedido|adquirir|dame el yape|datos de pago|pasame los datos|si quiero|si por favor|si los quiero|si comprarlo|si comprarlos|si me interesa|si me interesan|me interesan|me interesa comprar)\b/.test(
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
        this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.SAMPLE_CAPTION], {
          senderLabel: 'Muestra privada Mapas',
          duringSleep: schedule.isSleepWindow,
          mediaFiles: [MAPAS_SAMPLE_MEDIA_FILE],
          mediaFile: MAPAS_SAMPLE_MEDIA_FILE,
          mediaId: MAPAS_SAMPLE_MEDIA_ID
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
        const openOrders = findOpenOrdersByJid(chat.jid);
        const hasTwoDifferentOpenOrders =
          openOrders.some((o) => o.sku === 'LIBRO_CAPI') &&
          openOrders.some((o) => o.sku === 'MAPAS_CAPI') &&
          !mentionsMapas;
        if (hasTwoDifferentOpenOrders) {
          this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_BOOK_PAYMENT_MESSAGES.TWO_OPEN_ORDERS_CONFIRM], {
            senderLabel: 'Confirmar pedido activo',
            duringSleep: schedule.isSleepWindow
          });
          return;
        }
        const created = createOrReuseOpenOrder({
          jid: chat.jid,
          chatName: chat.name,
          phone: chat.phone,
          sku: 'MAPAS_CAPI',
          paymentMethod: 'yape',
          config
        });
        this.emit('orders-updated');
        if (!created.ok) {
          this.enqueueFixedReplies(chat.jid, remoteJid, [created.message || FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE], {
            senderLabel: 'Mapas Mentales',
            duringSleep: schedule.isSleepWindow
          });
          return;
        }
        if (asksYapeNumberFallback) {
          this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.PAYMENT_YAPE_NUMBER], {
            senderLabel: `Orden ${created.order.code} (Mapas S/6 · Número)`,
            duringSleep: schedule.isSleepWindow
          });
        } else {
          this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.PAYMENT_YAPE], {
            senderLabel: `Orden ${created.order.code} (Mapas S/6 · QR)`,
            duringSleep: schedule.isSleepWindow,
            mediaFiles: [YAPE_QR_MEDIA_FILE],
            mediaFile: YAPE_QR_MEDIA_FILE,
            mediaId: YAPE_QR_MEDIA_ID
          });
        }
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

    // 0D. Natural contextual affirmative replies (NO keyword needed!) and explicit follow-up time agreement
    if (agreedFollowUpTs > 0 && normCombined.length < 95 && !/\b(muestra|precio|cuanto|qr|yape|pagar|comprar)\b/.test(normCombined)) {
      const agreedLabel = new Date(agreedFollowUpTs - 5 * 3600 * 1000).toLocaleTimeString('es-PE', {
        timeZone: 'UTC',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      });
      this.enqueueFixedReplies(
        chat.jid,
        remoteJid,
        [`¡Listo! 😊 Te escribo a esa hora (${agreedLabel}, hora de Perú) para retomar con calma.`],
        { senderLabel: 'Seguimiento acordado', duringSleep: schedule.isSleepWindow }
      );
      return;
    }

    const isShortAffirmative =
      /^(si|sí|si por favor|sí por favor|claro|dale|va|por favor|ok si|okey si|bueno si|si muestrame|sí muéstrame|muestrame|si pasamelo|sí pásamelo|pasamelo|si mandame|si enviame)$/.test(
        normCombined
      );
    if (isShortAffirmative && lastBotMsg && !isInMapasContext) {
      if (/qr de yape|datos de pago/.test(lastBotText) && !/muestro una página|ver una muestra|cómo se explica|ver unas páginas/.test(lastBotText)) {
        const openOrders = findOpenOrdersByJid(chat.jid);
        if (openOrders.some((o) => o.sku === 'LIBRO_CAPI') && openOrders.some((o) => o.sku === 'MAPAS_CAPI')) {
          this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_BOOK_PAYMENT_MESSAGES.TWO_OPEN_ORDERS_CONFIRM], {
            senderLabel: 'Confirmar pedido activo',
            duringSleep: schedule.isSleepWindow
          });
          return;
        }
        if (!mapasElig.hasPaidLibro) {
          createOrReuseOpenOrder({ jid: chat.jid, chatName: chat.name, phone: chat.phone, sku: 'LIBRO_CAPI', paymentMethod: 'yape', config });
          this.emit('orders-updated');
        }
        updateChatCrm(chat.jid, { stage: 'quoted', priceSharedAt: Date.now(), addTag: 'Pidió QR Yape' });
        this.emit('chats-updated');
        this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_BOOK_PAYMENT_MESSAGES.QR], {
          senderLabel: 'Pago QR de Yape (S/10)',
          duringSleep: schedule.isSleepWindow,
          mediaFiles: [YAPE_QR_MEDIA_FILE],
          mediaFile: YAPE_QR_MEDIA_FILE,
          mediaId: YAPE_QR_MEDIA_ID
        });
        return;
      }
      if (/¿te muestro una página|¿quieres ver una muestra|¿quieres que te muestre|ver unas páginas|muestra del libro/.test(lastBotText)) {
        const muestraRule = (config.salesPlaybook?.keywordTriggers || []).find((r) => r.id === 'kw_muestra' && r.enabled);
        if (muestraRule) {
          const closing = buildContextualSampleClosing(muestraRule.afterMediaText || '', chat);
          updateChatCrm(chat.jid, { addTag: 'Pidió muestra', stage: (STAGE_ORDER[chat.crm?.stage] || 0) < STAGE_ORDER.interested ? 'interested' : chat.crm.stage });
          this.emit('chats-updated');
          this.enqueueFixedReplies(chat.jid, remoteJid, [muestraRule.response], {
            senderLabel: muestraRule.name,
            duringSleep: schedule.isSleepWindow,
            mediaFiles: muestraRule.mediaFiles,
            mediaFile: muestraRule.mediaFiles?.[0] || muestraRule.mediaFile,
            mediaId: muestraRule.mediaId || '',
            afterMediaText: closing,
            mediaIntervalMs: muestraRule.mediaIntervalMs || 3000,
            onSequenceCompleted: () => {
              updateChatCrm(chat.jid, { lastSamplesSentAt: Date.now(), priceSharedAt: Date.now() });
              this.emit('chats-updated');
            }
          });
          return;
        }
      }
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

        // Check two open orders or active Mapas promo when asking for Yape QR / number
        if (rule.id === 'kw_yape_qr' || rule.id === 'kw_yape_number' || rule.id === 'kw_yape') {
          const openOrders = findOpenOrdersByJid(chat.jid);
          const hasBothOpen =
            openOrders.some((o) => o.sku === 'LIBRO_CAPI') &&
            openOrders.some((o) => o.sku === 'MAPAS_CAPI') &&
            !/\b(libro|apuntes|tarjetas|mapas)\b/.test(normCombined);
          if (hasBothOpen) {
            this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_BOOK_PAYMENT_MESSAGES.TWO_OPEN_ORDERS_CONFIRM], {
              senderLabel: 'Confirmar pedido activo',
              duringSleep: schedule.isSleepWindow
            });
            return;
          }
          // If customer already received the book, promo is active, and MAPAS_CAPI is the active order -> S/6!
          if (
            mapasElig.hasDeliveredLibro &&
            !mapasElig.alreadyBoughtMapas &&
            mapasElig.canOfferPromoPrice &&
            (openOrders.some((o) => o.sku === 'MAPAS_CAPI') || isInMapasContext)
          ) {
            const createdM = createOrReuseOpenOrder({
              jid: chat.jid,
              chatName: chat.name,
              phone: chat.phone,
              sku: 'MAPAS_CAPI',
              paymentMethod: 'yape',
              config
            });
            this.emit('orders-updated');
            if (createdM.ok) {
              if (rule.id === 'kw_yape_number' || asksYapeNumberFallback) {
                this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.PAYMENT_YAPE_NUMBER], {
                  senderLabel: `Orden ${createdM.order.code} (Mapas S/6 · Número)`,
                  duringSleep: schedule.isSleepWindow
                });
              } else {
                this.enqueueFixedReplies(chat.jid, remoteJid, [FIXED_MAPAS_MESSAGES.PAYMENT_YAPE], {
                  senderLabel: `Orden ${createdM.order.code} (Mapas S/6 · QR)`,
                  duringSleep: schedule.isSleepWindow,
                  mediaFiles: [YAPE_QR_MEDIA_FILE],
                  mediaFile: YAPE_QR_MEDIA_FILE,
                  mediaId: YAPE_QR_MEDIA_ID
                });
              }
              return;
            }
          }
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

        if ((rule.actionType === 'exact' || rule.actionType === 'menu') && (kwMatch.replyMessages.length > 0 || kwMatch.mediaFile || (kwMatch.mediaFiles && kwMatch.mediaFiles.length > 0))) {
          // Enforce hard server gate on private Mapas images even on manual keyword rules!
          const allowedFiles = (kwMatch.mediaFiles?.length ? kwMatch.mediaFiles : (kwMatch.mediaFile ? [kwMatch.mediaFile] : []))
            .filter((f) => {
              const id = String(f).replace(/\.[^.]+$/, '').toUpperCase();
              return !PRIVATE_MEDIA_IDS.has(id) || mapasElig.eligible;
            });

          let effectiveMediaId = kwMatch.mediaId || '';
          // Universal first-reply visual rule: first bot response to a prospect ALWAYS includes a reference image
          // (except pure support/transparency/receipt/decline/number-fallback turns).
          if (firstBotReply && allowedFiles.length === 0 && !NON_VISUAL_RULE_IDS.has(rule.id)) {
            allowedFiles.push(WELCOME_CONTENT_MEDIA_FILE);
            effectiveMediaId = WELCOME_CONTENT_MEDIA_ID;
          }

          // Defer marking sendOncePerChat until media delivery succeeds when media is required!
          const deferRuleMarkToMedia = Boolean(rule.sendOncePerChat && allowedFiles.length > 0);
          if (rule.sendOncePerChat && !deferRuleMarkToMedia) {
            crmPatch.addSentRuleId = rule.id;
          }
          if (Object.keys(crmPatch).length) {
            updateChatCrm(chat.jid, crmPatch);
            this.emit('chats-updated');
          }

          // If rule is payment info ("yape" / "qr" / "pagar"), ensure an open LIBRO_CAPI order exists before receipt arrives
          if ((rule.id === 'kw_yape_qr' || rule.id === 'kw_yape_number' || rule.id === 'kw_yape') && !mapasElig.hasPaidLibro) {
            createOrReuseOpenOrder({ jid: chat.jid, chatName: chat.name, phone: chat.phone, sku: 'LIBRO_CAPI', paymentMethod: 'yape', config });
            this.emit('orders-updated');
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

        const config = loadConfig();
        const intervalMs = this.computeMediaIntervalMs(config, opts.mediaIntervalMs);
        const seqState = { epoch: expectedEpoch, aborted: false, cancelSleep: null };
        const rawMediaList = Array.isArray(opts.mediaFiles) && opts.mediaFiles.length
          ? opts.mediaFiles
          : (opts.mediaFile ? [opts.mediaFile] : []);
        const resolvedMediaList = rawMediaList
          .map((f) => {
            const abs = resolveMediaFilePath(f);
            if (!abs) return null;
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

          // 1. Send text bubbles (attaching first image as caption on bubble 0 if present)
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
              await this.interruptibleSleep(1100, seqState);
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
              const imgRes = await this.sendImageWithCaptionRetry({
                replyToJid,
                mediaAbs: firstImg.abs,
                mediaId: opts.mediaId || firstImg.id,
                mediaUrl: firstImg.url,
                caption: replyText,
                seqState
              });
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
              sent = await this.sock.sendMessage(replyToJid, { text: replyText });
            }

            if (!sent && !replyText && !storedMediaUrl && !retryImageSent) continue;
            if (i === 0 && (sent || retryImageSent)) {
              firstSentMsg = sent || retryImageSent;
              if (opts.dedupeKey && (!firstImg || firstImgDelivered)) this.markDedupeSent(opts.dedupeKey);
              if (typeof opts.onFirstSent === 'function' && (!firstImg || firstImgDelivered)) {
                try {
                  opts.onFirstSent(firstSentMsg);
                } catch (cbErr) {
                  console.error('Error en onFirstSent:', cbErr.message);
                }
              }
            }
            if (sent || replyText || storedMediaUrl) {
              const sentId = sent?.key?.id || `kw_${Date.now()}_${i}`;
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
                timestamp: Date.now(),
                status: 'sent'
              });
              if (message) {
                this.emit('message', { jid: chat.jid, message, chat });
                this.emit('chats-updated');
              }
            }
            if (retryImageSent) {
              const retryId = retryImageSent?.key?.id || `kw_img_retry_${Date.now()}_${i}`;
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
                timestamp: Date.now(),
                status: 'sent'
              });
              if (rMsg) {
                this.emit('message', { jid: rChat.jid, message: rMsg, chat: rChat });
                this.emit('chats-updated');
              }
            }
          }

          // 2. Send remaining images in sequence with 5-second pause between images; stop immediately on topic change!
          for (let j = 1; j < resolvedMediaList.length; j++) {
            if (seqState.aborted || (!opts.ignoreEpoch && expectedEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
              return;
            }
            await this.interruptibleSleep(intervalMs, seqState);
            if (seqState.aborted || (!opts.ignoreEpoch && expectedEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0))) {
              return;
            }
            const extra = resolvedMediaList[j];
            try {
              const imgBuffer = fs.readFileSync(extra.abs);
              const sent = await this.sock.sendMessage(replyToJid, {
                image: imgBuffer,
                mimetype: getImageMimeType(extra.abs)
              });
              const sentId = sent?.key?.id || `kw_img_${Date.now()}_${j}`;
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
              const sentClosing = await this.sock.sendMessage(replyToJid, { text: closingText });
              const closingId = sentClosing?.key?.id || `kw_end_${Date.now()}`;
              this.trackSentId(this.botSentIds, closingId);
              const { message, chat } = appendMessage(chatKeyJid, {
                id: closingId,
                fromMe: true,
                isAi: true,
                duringSleep: Boolean(opts.duringSleep),
                senderName: opts.senderLabel || 'Regla automática',
                text: closingText,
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
    const prev = this.chatLocks.get(chatKeyJid) || Promise.resolve();
    const task = prev
      .catch(() => {})
      .then(() => this.processAiReply(chatKeyJid, replyToJid, incomingText, senderName, runtimeOpts));
    this.chatLocks.set(chatKeyJid, task);
  }

  async processAiReply(chatKeyJid, replyToJid, incomingText, senderName, runtimeOpts = {}) {
    const config = loadConfig();
    const chat = getChatByJid(chatKeyJid);
    const aiCreds = resolveAiSettings(config);
    if (!chat || !config.botEnabled || chat.aiPaused || !aiCreds.apiKey) return;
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
      if (!freshConfig.botEnabled || freshChat?.aiPaused) {
        return;
      }

      const mapasElig = canAccessMapasOffer(chatKeyJid, freshConfig);
      // Stage-gated media list: exclude private Mapas images unless verified buyer!
      const availableMedia = listMediaFiles().filter(
        (m) => !PRIVATE_MEDIA_IDS.has(m.id.toUpperCase()) || mapasElig.eligible
      );
      const alreadySentCard =
        runtimeOpts.alreadySentCard ??
        (Array.isArray(freshChat.crm?.sentRuleIds) &&
          (freshChat.crm.sentRuleIds.includes('kw_capi_ventas') || freshChat.crm.sentRuleIds.includes('kw_resend_image')));
      const alreadyGreeted = runtimeOpts.alreadyGreeted ?? hasRecentGreetingInChat(freshChat);
      const isFirstBotReply = runtimeOpts.isFirstBotReply ?? isFirstBotReplyToProspect(freshChat);

      const { replyText, crmMeta, modelUsed, failoverUsed } = await generateAIReply({
        config: freshConfig,
        history: freshChat?.messages || [],
        userMessage: incomingText,
        senderName,
        includeCrm: true,
        isSleepMode: Boolean(runtimeOpts.isSleepMode),
        keywordGuide: runtimeOpts.keywordGuide || '',
        availableMedia,
        alreadySentCard,
        alreadyGreeted,
        isFirstBotReply,
        mapasEligible: mapasElig.eligible,
        mapasExpired: mapasElig.mapsOfferExpired,
        mapasExpiresLabel: mapasElig.mapsOfferExpiresLabel
      });

      if (failoverUsed) {
        this.emit('log', {
          level: 'info',
          text: `Respaldo automático activado para "${freshChat?.name}": respondió ${modelUsed}.`
        });
      }

      // Create/reuse open order if AI detected explicit purchase intent
      if (crmMeta?.orderIntent === 'LIBRO_CAPI' && !mapasElig.hasPaidLibro) {
        createOrReuseOpenOrder({ jid: chatKeyJid, chatName: freshChat.name, phone: freshChat.phone, sku: 'LIBRO_CAPI', config: freshConfig });
        this.emit('orders-updated');
      } else if (crmMeta?.orderIntent === 'MAPAS_CAPI' && mapasElig.eligible) {
        createOrReuseOpenOrder({ jid: chatKeyJid, chatName: freshChat.name, phone: freshChat.phone, sku: 'MAPAS_CAPI', config: freshConfig });
        this.emit('orders-updated');
      }

      // Resolve requested image(s) with hard server gate on PRIVATE_MEDIA_IDS
      const reqIds = [
        ...(runtimeOpts.forceSendImage ? [runtimeOpts.forceSendImage] : []),
        ...(Array.isArray(crmMeta?.sendImages) ? crmMeta.sendImages : (crmMeta?.sendImage ? [crmMeta.sendImage] : []))
      ];
      const resolvedList = [...new Set(reqIds)]
        .map((id) => resolveMediaByIdOrFile(id))
        .filter((m) => m && (!PRIVATE_MEDIA_IDS.has(m.id.toUpperCase()) || mapasElig.eligible));

      // Hard first-reply guarantee: first bot reply to a new prospect ALWAYS carries an appropriate image
      if (isFirstBotReply && resolvedList.length === 0 && !crmMeta?.followUpOptOut && !crmMeta?.needsHuman) {
        const normIn = normalizeSimpleText(incomingText);
        const asksPriceOrOffer = /\b(cuanto cuesta|cuanto esta|cuanto vale|precio|costo|que oferta|oferta)\b/.test(normIn);
        const fallbackMedia = resolveMediaByIdOrFile(asksPriceOrOffer ? SALES_PRICE_MEDIA_FILE : WELCOME_CONTENT_MEDIA_FILE);
        if (fallbackMedia) resolvedList.push(fallbackMedia);
      }

      const primaryMedia = resolvedList[0] || null;

      let sent = null;
      let storedMediaUrl = '';
      let storedMediaId = '';
      let aiRetryImgSent = null;
      let aiRetryMediaUrl = '';
      let aiRetryMediaId = '';
      let primaryMediaDelivered = false;
      if (primaryMedia) {
        const imgRes = await this.sendImageWithCaptionRetry({
          replyToJid,
          mediaAbs: primaryMedia.absPath,
          mediaId: primaryMedia.id,
          mediaUrl: primaryMedia.url,
          caption: replyText
        });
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
        sent = await this.sock.sendMessage(replyToJid, { text: replyText });
      }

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
        status: 'sent'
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

      // Send any additional sample images requested by AI with 5-second pause (interruptible on topic change)
      if (resolvedList.length > 1) {
        const aiEpoch = this.chatTurnEpoch.get(chatKeyJid) || 0;
        const aiSeqState = { epoch: aiEpoch, aborted: false, cancelSleep: null };
        this.activeSequences.set(chatKeyJid, aiSeqState);
        const aiMediaInterval = this.computeMediaIntervalMs(freshConfig, 3000);
        try {
          for (let j = 1; j < resolvedList.length; j++) {
            if (aiSeqState.aborted || aiEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0)) break;
            await this.interruptibleSleep(aiMediaInterval, aiSeqState);
            if (aiSeqState.aborted || aiEpoch !== (this.chatTurnEpoch.get(chatKeyJid) || 0)) break;
            const extra = resolvedList[j];
            try {
              const buf = fs.readFileSync(extra.absPath);
              const extraSent = await this.sock.sendMessage(replyToJid, {
                image: buf,
                mimetype: getImageMimeType(extra.absPath)
              });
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
        } finally {
          if (this.activeSequences.get(chatKeyJid) === aiSeqState) {
            this.activeSequences.delete(chatKeyJid);
          }
        }
      }

      // Apply automatic AI CRM qualification
      const crmPatch = {};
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
      }
      const deliveredMediaId = storedMediaId || aiRetryMediaId;
      if (primaryMediaDelivered && deliveredMediaId && (runtimeOpts.markRuleId || ['CAPI_VENTAS', 'PROFESOR_CAPI_VENTAS_WHATSAPP'].includes(deliveredMediaId.toUpperCase()))) {
        crmPatch.addSentRuleId = runtimeOpts.markRuleId || 'kw_capi_ventas';
      }
      if (crmMeta && updatedChat && !updatedChat.isGroup) {
        if (crmMeta.stage && (STAGE_ORDER[crmMeta.stage] ?? 0) > (STAGE_ORDER[updatedChat.crm?.stage] ?? 0)) {
          crmPatch.stage = crmMeta.stage;
        }
        if (typeof crmMeta.intentScore === 'number') {
          crmPatch.intentScore = Math.max(crmMeta.intentScore, updatedChat.crm?.intentScore || 0);
          crmPatch.intentLabel =
            crmPatch.intentScore >= 75
              ? 'Muy interesado'
              : crmPatch.intentScore >= 45
                ? 'Interesado'
                : 'Curioso';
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
        if (crmMeta.followUpOptOut) {
          crmPatch.followUpOptOut = true;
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
        updateChatCrm(updatedChat.jid, crmPatch);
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
    if (!this.sock || this.status !== 'connected') return { sentCount: 0, skippedCount: 0 };
    const config = loadConfig();
    const followUp = config.salesPlaybook?.autoFollowUp;
    if (!config.botEnabled || !followUp?.enabled) return { sentCount: 0, skippedCount: 0 };

    const defaultDelayMs = Math.max(5, Number(followUp.delayMinutes) || 60) * 60 * 1000;
    const generalMsg =
      String(followUp.message || '').trim() ||
      '¡Hola! 😊 ¿Te quedó alguna duda sobre la guía del Profesor Capi o te gustaría ver unas páginas antes de decidir?';
    const samplesMsg =
      String(followUp.samplesMessage || '').trim() ||
      '¡Hola! 😊 ¿Te sirvieron las páginas que te mandé? Si algo no te quedó claro sobre la guía o cómo recibirla, te ayudo por aquí.\n\nSi ya te animaste a comprar, te dejo el QR de Yape. El libro y las *200 tarjetas de regalo* cuestan *S/10 en total*. 📘';
    const samplesMediaFile = String(followUp.samplesMediaFile || YAPE_QR_MEDIA_FILE).trim();

    const chats = Object.values(loadChats());
    let sentCount = 0;
    let skippedCount = 0;

    for (const chat of chats) {
      if (chat.isGroup || chat.aiPaused || isChatExcludedFromBot(config, chat)) {
        skippedCount++;
        continue;
      }
      const crm = chat.crm || {};
      if (crm.stage !== 'interested' && crm.stage !== 'quoted') continue;
      // Max 1 silence follow-up per purchase inquiry; stop if opted out or already sent!
      if (crm.followUpOptOut) continue;
      if (crm.followUpSentAt > 0 || (crm.followUpCount || 0) >= 1) continue;

      // Live check: skip if customer already bought or has an open payment verification (EN_REVISION / receipts)
      const chatOrders = getOrdersByJid(chat.jid);
      const hasPaidOrInReview = chatOrders.some(
        (o) =>
          o.paymentStatus === 'CONFIRMADO' ||
          o.paymentStatus === 'EN_REVISION' ||
          (Array.isArray(o.receiptIds) && o.receiptIds.length > 0)
      );
      if (hasPaidOrInReview) continue;

      // Live check: skip if any customer message OR unreadable/incompatible incoming event arrived after our last reply!
      const lastCustEventTs = Math.max(
        Number(crm.lastCustomerMsgAt) || 0,
        Number(crm.lastIncomingEventAt) || 0,
        Number(crm.followUpBlockedByEventAt) || 0
      );
      const lastReplyAt = Number(crm.lastReplyAt) || 0;
      if (!lastReplyAt || lastReplyAt <= lastCustEventTs) continue;

      // Enforce 24-hour WhatsApp free-form window from last customer message/event
      if (lastCustEventTs > 0 && now - lastCustEventTs > 24 * 3600 * 1000) continue;

      // Respect customer's agreed follow-up hour if set; otherwise use configurable 60-minute delay
      const dueAt = Number(crm.followUpScheduledAt) > 0 ? Number(crm.followUpScheduledAt) : lastReplyAt + defaultDelayMs;
      if (now < dueAt) continue;

      const dedupeKey = `silence_followup_${chat.jid}_${lastReplyAt}`;
      if (this.isDuplicateSend(dedupeKey, 24 * 3600 * 1000)) continue;

      try {
        const receivedSamples = Number(crm.lastSamplesSentAt) > 0;
        const firstName = (chat.name || '').split(' ')[0] || 'hola';
        const text = (receivedSamples ? samplesMsg : generalMsg).replaceAll('{nombre}', firstName);

        let sent = null;
        let storedMediaUrl = '';
        let storedMediaId = '';

        if (receivedSamples) {
          const qrAbs = resolveMediaFilePath(samplesMediaFile) || resolveMediaFilePath(YAPE_QR_MEDIA_FILE);
          if (qrAbs) {
            const imgBuffer = fs.readFileSync(qrAbs);
            const bn = path.basename(qrAbs);
            sent = await this.sock.sendMessage(chat.jid, {
              image: imgBuffer,
              mimetype: getImageMimeType(qrAbs),
              caption: text
            });
            storedMediaUrl = `/media/${encodeURIComponent(bn)}`;
            storedMediaId = YAPE_QR_MEDIA_ID;
          } else {
            sent = await this.sock.sendMessage(chat.jid, { text });
          }
        } else {
          sent = await this.sock.sendMessage(chat.jid, { text });
        }

        const sentId = sent?.key?.id || `fu_${now}`;
        this.trackSentId(this.botSentIds, sentId);
        this.markDedupeSent(dedupeKey);

        const { message, chat: updated } = appendMessage(chat.jid, {
          id: sentId,
          fromMe: true,
          isAi: true,
          senderName: receivedSamples ? 'Seguimiento tras muestras (QR)' : 'Seguimiento automático (60 min)',
          text,
          mediaUrl: storedMediaUrl,
          mediaId: storedMediaId,
          timestamp: now,
          status: 'sent'
        });
        updateChatCrm(chat.jid, {
          followUpSentAt: now,
          followUpCount: (crm.followUpCount || 0) + 1,
          followUpScheduledAt: 0,
          addTag: receivedSamples ? 'Seguimiento con QR enviado' : 'Seguimiento enviado'
        });
        sentCount++;

        if (message) {
          this.emit('message', { jid: updated.jid, message, chat: updated });
          this.emit('chats-updated');
          this.emit('log', {
            level: 'info',
            text: `Seguimiento de silencio enviado a "${updated.name}" (${receivedSamples ? 'tras muestras + QR Yape' : 'consulta general'}).`
          });
        }
      } catch (err) {
        console.error('Error en seguimiento automático:', err.message);
      }
    }

    return { sentCount, skippedCount };
  }

  async sendManualMessage(jidOrPhone, text) {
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

    const sent = await this.sock.sendMessage(targetJid, { text: cleanText });
    const sentId = sent?.key?.id || `ui_${Date.now()}`;
    this.trackSentId(this.uiSentIds, sentId);

    const { chat, message } = appendMessage(targetJid, {
      id: sentId,
      fromMe: true,
      isAi: false,
      senderName: 'Tú',
      text: cleanText,
      timestamp: Date.now(),
      status: 'sent'
    });

    if (message) {
      this.emit('message', { jid: chat.jid, message, chat });
      this.emit('chats-updated');
    }

    return { chat, message };
  }

  async deliverConfirmedOrder(order, { isResend = false } = {}) {
    if (!order || order.paymentStatus !== 'CONFIRMADO') {
      throw new Error('La orden debe tener pago CONFIRMADO antes de entregar.');
    }
    // Prevent duplicate initial deliveries on retries
    if (!isResend && (order.deliveryStatus === 'ENVIADO' || order.deliveryStatus === 'ENTREGADO')) {
      return { ok: true, alreadyDelivered: true, order };
    }
    const config = loadConfig();
    const { libroLink, mapasLink } = resolvePrivateLinks(config);
    const accessLink = order.sku === 'MAPAS_CAPI' ? mapasLink : libroLink;

    if (!accessLink) {
      markOrderDeliveryError(order.id, `Falta configurar el enlace privado (${order.sku === 'MAPAS_CAPI' ? 'ACCESO_MAPAS' : 'ACCESO_LIBRO'}).`);
      this.emit('orders-updated');
      if (this.sock && this.status === 'connected') {
        await this.sendManualMessage(
          order.jid,
          'Tu pago está confirmado. Aula Prime está revisando el envío de tu material por este chat.'
        ).catch(() => {});
      }
      throw new Error(`Falta configurar el enlace privado de entrega para ${order.sku}. El pago quedó conservado como CONFIRMADO.`);
    }

    const deliveryText = buildDeliveryMessage(order.sku, accessLink);
    try {
      const { chat, message } = await this.sendManualMessage(order.jid, deliveryText);
      const updated = markOrderDeliverySent(order.id, message?.id || '', isResend);
      updateChatCrm(order.jid, {
        stage: 'won',
        estimatedValue: (order.amountCents || 1000) / 100,
        needsHuman: false,
        addTag: order.sku === 'MAPAS_CAPI' ? 'Mapas entregados' : 'Libro pagado'
      });
      setChatAiPaused(order.jid, false);
      this.emit('orders-updated');
      this.emit('chats-updated');
      this.emit('log', {
        level: 'success',
        text: `${isResend ? 'Reenvío' : 'Entrega'} de ${order.code} (${order.sku}) enviada a "${chat?.name || order.chatName}".`
      });
      return { ok: true, order: updated, chat, message };
    } catch (err) {
      markOrderDeliveryError(order.id, err.message);
      this.emit('orders-updated');
      throw err;
    }
  }

  async sendPrivateMapasOffer(chatJid, libroOrderId, { force = false, now = Date.now() } = {}) {
    const config = loadConfig();
    const elig = canAccessMapasOffer(chatJid, config, now);
    if (!elig.eligible) {
      throw new Error('Este cliente aún no cumple la condición de libro pagado y entregado sin problemas de acceso (o falta configurar ACCESO_MAPAS).');
    }
    if (elig.alreadyBoughtMapas) {
      return { ok: true, alreadyBought: true };
    }
    if (elig.mapsOfferExpired) {
      return { ok: false, expired: true, error: 'La promoción de 5 horas ya venció para este comprador.' };
    }
    if (elig.mapsOfferAlreadySent && !force) {
      return { ok: true, alreadySent: true };
    }
    const targetOrderId = libroOrderId || elig.libroOrder?.id;
    const reserved = reserveMapasOfferExpiry(targetOrderId, now);
    const expiresAt = reserved.canPersist ? reserved.expiresAt : 0;
    const offerCaption = buildMapasOfferMessage(expiresAt, now);

    const chat = getChatByJid(chatJid);
    const replyToJid = chat?.jid || chatJid;
    const dedupeKey = !force && targetOrderId ? `mapas_offer_${targetOrderId}` : '';

    await this.enqueueFixedReplies(chatJid, replyToJid, [offerCaption], {
      senderLabel: 'Promoción privada Mapas S/6',
      duringSleep: false,
      ignoreEpoch: true,
      mediaFiles: [MAPAS_PROMO_MEDIA_FILE],
      mediaFile: MAPAS_PROMO_MEDIA_FILE,
      mediaId: MAPAS_PROMO_MEDIA_ID,
      dedupeKey,
      onFirstSent: (sentMsg) => {
        if (targetOrderId) {
          markOrderMapsOfferSent(targetOrderId, {
            sentAt: now,
            expiresAt,
            msgId: sentMsg?.key?.id || ''
          });
          this.emit('orders-updated');
        }
      }
    });

    this.emit('log', {
      level: 'success',
      text: `Promoción privada de Mapas Mentales (S/6) enviada con ${MAPAS_PROMO_MEDIA_FILE} (${MAPAS_PROMO_MEDIA_ID}) a "${chat?.name || chatJid}".`
    });
    return { ok: true, expiresAt };
  }

  async runScheduledJobs(now = Date.now()) {
    if (!this.sock || this.status !== 'connected') return { mapasSent: 0, receiptFollowUps: 0 };
    const config = loadConfig();
    const { dueMapasOffers, dueReceiptFollowUps } = getDueScheduledOrders(now);
    let mapasSent = 0;
    let receiptFollowUps = 0;

    // 1. Automatic Mapas Mentales offer 5-10 min after confirmed book delivery (no customer message required)
    for (const order of dueMapasOffers) {
      const lockKey = `mapas_${order.id}`;
      if (this.runningScheduledIds.has(lockKey)) continue;
      this.runningScheduledIds.add(lockKey);
      try {
        const elig = canAccessMapasOffer(order.jid, config, now);
        if (elig.eligible && !elig.hasAccessIssue && !elig.alreadyBoughtMapas && !elig.mapsOfferAlreadySent && !elig.mapsOfferExpired) {
          const res = await this.sendPrivateMapasOffer(order.jid, order.id, { now });
          if (res?.ok && !res.alreadySent) mapasSent++;
        }
      } catch (err) {
        console.error(`Error en oferta programada de mapas (${order.code}):`, err.message);
      } finally {
        this.runningScheduledIds.delete(lockKey);
      }
    }

    // 2. Receipt follow-up 5-10 min from FIRST receipt of any order (Libro or Mapas), without duplicates
    for (const order of dueReceiptFollowUps) {
      const lockKey = `rcpt_${order.id}`;
      if (this.runningScheduledIds.has(lockKey)) continue;
      this.runningScheduledIds.add(lockKey);
      try {
        if (order.paymentStatus === 'CONFIRMADO') {
          if (['SIN_ENVIAR', 'EN_COLA', 'ERROR'].includes(order.deliveryStatus)) {
            await this.deliverConfirmedOrder(order);
            markOrderReceiptFollowUpSent(order.id, 'Abono validado: confirmación y material enviados');
            receiptFollowUps++;
          } else {
            markOrderReceiptFollowUpSent(order.id, 'Abono validado y material ya entregado previamente');
          }
        } else if (order.paymentStatus === 'EN_REVISION' || order.paymentStatus === 'PENDIENTE') {
          const msgText =
            order.sku === 'MAPAS_CAPI'
              ? FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW_MAPAS
              : FIXED_RECEIPT_MESSAGES.FOLLOWUP_STILL_REVIEW;
          await this.enqueueFixedReplies(order.jid, order.jid, [msgText], {
            senderLabel: 'Seguimiento revisión comprobante',
            duringSleep: false,
            ignoreEpoch: true,
            dedupeKey: `rcpt_followup_${order.id}`
          });
          markOrderReceiptFollowUpSent(order.id, 'Comprobante aún en revisión: estado informado sin prometer hora');
          receiptFollowUps++;
        } else {
          markOrderReceiptFollowUpSent(order.id, `Estado final ${order.paymentStatus}: sin envío adicional`);
        }
        this.emit('orders-updated');
      } catch (err) {
        console.error(`Error en seguimiento programado de comprobante (${order.code}):`, err.message);
      } finally {
        this.runningScheduledIds.delete(lockKey);
      }
    }

    return { mapasSent, receiptFollowUps };
  }
}
