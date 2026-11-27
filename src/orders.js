import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, resolvePrivateLinks } from './storage.js';

export const ORDERS_PATH = path.join(DATA_DIR, 'orders.json');
export const RECEIPTS_DIR = path.join(DATA_DIR, 'receipts');

export const WELCOME_CONTENT_MEDIA_FILE = 'Profesor_Capi_Que_Incluye.jpg';
export const WELCOME_CONTENT_MEDIA_ID = 'Profesor_Capi_Que_Incluye';
export const SALES_PRICE_MEDIA_FILE = 'Profesor_Capi_Ventas_WhatsApp.jpg';
export const SALES_PRICE_MEDIA_ID = 'Profesor_Capi_Ventas_WhatsApp';
export const MAPAS_PROMO_MEDIA_FILE = 'Profesor_Capi_Mapas_Promo_Compradores.jpg';
export const MAPAS_PROMO_MEDIA_ID = 'CAPI_MAPAS_OFERTA';
export const MAPAS_SAMPLE_MEDIA_FILE = 'Muestra_Mapas_p110_Preposiciones.jpg';
export const MAPAS_SAMPLE_MEDIA_ID = 'Muestra_Mapas_p110_Preposiciones';
export const YAPE_QR_MEDIA_FILE = 'Aula_Prime_QR_Yape.png';
export const YAPE_QR_MEDIA_ID = 'Aula_Prime_QR_Yape';

export const MAPAS_PROMO_VALIDITY_MS = 5 * 3600 * 1000;
export const MAPAS_OFFER_DELAY_MIN_MS = 5 * 60 * 1000;
export const MAPAS_OFFER_DELAY_MAX_MS = 10 * 60 * 1000;
export const RECEIPT_FOLLOWUP_DELAY_MIN_MS = 5 * 60 * 1000;
export const RECEIPT_FOLLOWUP_DELAY_MAX_MS = 10 * 60 * 1000;

export const PRIVATE_MEDIA_IDS = new Set([
  'PROFESOR_CAPI_MAPAS_PROMO_COMPRADORES',
  'CAPI_MAPAS_OFERTA',
  'CAPI_MAPAS_MUESTRA',
  'MUESTRA_MAPAS_P110_PREPOSICIONES'
]);

export function randomBetweenMs(minMs, maxMs) {
  const lo = Math.max(0, Math.round(Number(minMs) || 0));
  const hi = Math.max(lo, Math.round(Number(maxMs) || lo));
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

export function formatPeruDateTime(ts, referenceTs = Date.now()) {
  const target = Number(ts);
  if (!Number.isFinite(target) || target <= 0) return '';
  // America/Lima is fixed UTC-5 (no daylight saving time)
  const d = new Date(target - 5 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  let h = d.getUTCHours();
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'p. m.' : 'a. m.';
  h = h % 12;
  if (h === 0) h = 12;

  const ref = new Date(Number(referenceTs || Date.now()) - 5 * 3600 * 1000);
  const crossesMidnight =
    d.getUTCFullYear() !== ref.getUTCFullYear() ||
    d.getUTCMonth() !== ref.getUTCMonth() ||
    d.getUTCDate() !== ref.getUTCDate();

  return crossesMidnight
    ? `${dd}/${mm}/${yyyy} a las ${h}:${min} ${ampm} (hora de Perú)`
    : `${dd}/${mm}/${yyyy} a las ${h}:${min} ${ampm} (hora de Perú)`;
}

export function parseLimaVisibleTimestamp(fechaHoraStr = '', fallbackNow = Date.now()) {
  const raw = String(fechaHoraStr || '').trim().toLowerCase();
  if (!raw) return null;

  const months = {
    ene: 0, enero: 0, jan: 0,
    feb: 1, febrero: 1,
    mar: 2, marzo: 2,
    abr: 3, abril: 3, apr: 3,
    may: 4, mayo: 4,
    jun: 5, junio: 5,
    jul: 6, julio: 6,
    ago: 7, agosto: 7, aug: 7,
    sep: 8, set: 8, septiembre: 8, setiembre: 8,
    oct: 9, octubre: 9,
    nov: 10, noviembre: 10,
    dic: 11, diciembre: 11, dec: 11
  };

  const refLima = new Date(Number(fallbackNow) - 5 * 3600 * 1000);
  let day = null;
  let month = null;
  let year = refLima.getUTCFullYear();

  // Pattern 1: YYYY-MM-DD
  let m = raw.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]) - 1;
    day = Number(m[3]);
  } else {
    // Pattern 2: DD/MM/YYYY or DD-MM-YYYY
    m = raw.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
    if (m) {
      day = Number(m[1]);
      month = Number(m[2]) - 1;
      year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    } else {
      // Pattern 3: 25 nov 2026 / 25 de noviembre 2026
      m = raw.match(/(\d{1,2})\s*(?:de\s+)?([a-záéíóú]{3,12})\.?(?:\s*(?:de\s+)?(\d{4}))?/);
      if (m && months[m[2]] !== undefined) {
        day = Number(m[1]);
        month = months[m[2]];
        if (m[3]) year = Number(m[3]);
      }
    }
  }

  // Time pattern: HH:MM (optional :SS) (optional am/pm)
  const tm = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/);
  if (!tm || day === null || month === null || month < 0 || month > 11 || day < 1 || day > 31) {
    return null;
  }

  let hour = Number(tm[1]);
  const minute = Number(tm[2]);
  const second = tm[3] ? Number(tm[3]) : 0;
  const mer = (tm[4] || '').replace(/[\s.]/g, '');
  if (mer === 'pm' && hour < 12) hour += 12;
  if (mer === 'am' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  // Convert America/Lima (UTC-5) to UTC ms
  return Date.UTC(year, month, day, hour, minute, second) + 5 * 3600 * 1000;
}

export function canPersistExpiryControl() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export const SKUS = {
  LIBRO_CAPI: {
    sku: 'LIBRO_CAPI',
    name: 'Apuntes de Inglés del Profesor Capi + 200 tarjetas',
    shortName: 'Libro + 200 tarjetas',
    amountCents: 1000,
    currency: 'PEN',
    deliveryKey: 'libroLink',
    requiresVerifiedBook: false
  },
  MAPAS_CAPI: {
    sku: 'MAPAS_CAPI',
    name: 'Mapas Mentales de Inglés Visual (301 págs)',
    shortName: 'Mapas Mentales (Promo)',
    amountCents: 600,
    originalAmountCents: 1200,
    currency: 'PEN',
    deliveryKey: 'mapasLink',
    requiresVerifiedBook: true
  }
};

export const FIXED_RECEIPT_MESSAGES = {
  LEGIBLE: 'Gracias, recibí tu comprobante. Estamos verificando el abono con calma. En cuanto quede confirmado, recibirás tu material digital por este chat.',
  LEGIBLE_MAPAS:
    '📸 Gracias, recibí tu comprobante. Estamos verificando el abono de tu compra de mapas. Cuando esté confirmado, recibirás el material por este chat.',
  FOLLOWUP_STILL_REVIEW:
    'Hola, te cuento con tranquilidad que tu comprobante sigue en revisión. En cuanto se valide el abono, te enviaré el material por este chat.',
  FOLLOWUP_STILL_REVIEW_MAPAS:
    'Hola, te cuento con tranquilidad que tu comprobante de los mapas sigue en revisión. En cuanto se valide el abono, te enviaré el PDF por este chat.',
  PAGO_TARDIO_MAPAS:
    'Recibí tu comprobante de los mapas. Como la promoción de 5 horas ya había vencido, tu pago pasó a revisión de Aula Prime para verificar la hora del abono antes de continuar.',
  SIN_CAPTURA: 'Gracias. ¿Puedes enviarme el comprobante por este chat para que podamos verificar el abono?',
  BORROSA: '¿Puedes enviarme una captura más clara donde se vea el monto, la fecha y el número de operación, si aparece?',
  NO_ES_PAGO: 'Recibí tu imagen. Si es por una compra, envíame el comprobante donde se vea el monto y la fecha de la operación.',
  REVISION: 'Tu comprobante quedó en revisión. Aula Prime verificará los datos de la operación antes de completar la entrega.',
  PENDIENTE_TRANSITO: 'Todavía estamos verificando la transferencia. Te enviaré el material cuando el abono figure confirmado.',
  DOS_ORDENES: '¿A qué pedido corresponde esta captura? Puedes indicarme el producto o el código del pedido.'
};

export const FIXED_BOOK_PAYMENT_MESSAGES = {
  QR: [
    '¡Claro! 😊 Te paso el *QR de Yape*. El total por el libro y las 200 tarjetas es *S/10*.',
    '',
    'Revisa el importe en Yape y, después de pagar, envíame tu comprobante por aquí. Te mando el material una vez confirmado el abono. 📩'
  ].join('\n'),
  NUMBER_FALLBACK: [
    '¡Claro! 😊 Si prefieres pagar por número, puedes yapear *S/10* al *934 468 688* y enviarme tu comprobante por aquí. Te mando el material una vez confirmado el abono. 📩'
  ].join('\n'),
  TWO_OPEN_ORDERS_CONFIRM:
    'Veo que tienes dos pedidos posibles (*Apuntes del Profesor Capi · S/10* y *Mapas Mentales · S/6*). ¿Cuál deseas pagar ahora para pasarte el QR con el importe correcto? 😊'
};

export const FIXED_MAPAS_MESSAGES = {
  NOT_ELIGIBLE:
    '📚 Los Mapas Mentales de Inglés están reservados para quienes ya compraron y recibieron los Apuntes del Profesor Capi. ¿Quieres que te muestre páginas del libro? 😊',
  OTHER_NUMBER_REVIEW:
    'Entiendo. Como los Mapas Mentales de Inglés están reservados para quienes ya compraron y recibieron el libro, voy a pedir al equipo de *Aula Prime* que revise tu compra realizada con otro número antes de habilitarte la promoción. Si deseas, compártenos el número con el que compraste para agilizar la revisión.',
  EXPIRED:
    '⏳ La promoción de los mapas ya terminó. Si hiciste el pago mientras estaba activa, envíame tu comprobante y revisaremos la hora del abono. 😊',
  SAMPLE_CAPTION:
    '👀 ¡Aquí tienes una página real de los *Mapas Mentales de Inglés*! Este ejemplo muestra cuándo usar *in*, *on* y *at* para hablar del tiempo. 🧠📖',
  PAYMENT_YAPE: [
    '🙌 Tu pedido de *Mapas Mentales de Inglés* cuesta *S/6*.',
    '',
    'Te paso el *QR de Yape*. Revisa el importe en Yape y, después de pagar, envíame tu comprobante por aquí. Cuando validemos el abono, recibirás el PDF. 📩'
  ].join('\n'),
  PAYMENT_YAPE_NUMBER: [
    '🙌 Tu pedido de *Mapas Mentales de Inglés* cuesta *S/6*.',
    '',
    '📲 Si prefieres pagar por número, yapea al *934 468 688* y envíame tu comprobante por aquí. Cuando validemos el abono, recibirás el PDF. 📩'
  ].join('\n'),
  AMBIGUOUS_CONFIRM:
    '😊 Para confirmar antes de abrir tu pedido: ¿quieres ver una muestra de los mapas o prefieres que te pase el QR de Yape para comprarlos por *S/6*?',
  DECLINE: '😊 ¡Gracias por tu compra del libro! Si necesitas ayuda para acceder a tus archivos, escríbeme por aquí.'
};

export function buildMapasOfferMessage(expiresAt = 0, referenceTs = Date.now()) {
  const hasRealExpiry = Number.isFinite(Number(expiresAt)) && Number(expiresAt) > 0;
  const lines = [
    '🎉 ¡Por tu compra del libro tienes acceso a una promoción del Profesor Capi!',
    '',
    '🧠 Los *Mapas Mentales de Inglés Visual* te ayudan a repasar gramática, tiempos verbales y vocabulario con esquemas y ejemplos. Son 301 páginas en PDF por *S/6*. Antes S/12.'
  ];
  if (hasRealExpiry) {
    lines.push(
      '',
      `⏳ Tu promoción dura *5 horas* y vence el *${formatPeruDateTime(expiresAt, referenceTs)}*.`
    );
  }
  lines.push(
    '',
    '¿Quieres ver una muestra o te paso los datos para comprar los mapas? 😊'
  );
  return lines.join('\n');
}

export function buildDeliveryMessage(sku, accessLink) {
  const link = String(accessLink || '').trim();
  if (sku === 'MAPAS_CAPI') {
    return [
      '✅ *¡Pago confirmado! Gracias por tu compra.* 🎉',
      '',
      '🧠 Aquí tienes tus *Mapas Mentales de Inglés Visual*.',
      '',
      '📥 *Abre o descarga tu PDF aquí:*',
      '{{ACCESO_MAPAS}}',
      '',
      'Si tienes problemas para abrirlo, escríbeme *ACCESO*. 😊'
    ]
      .join('\n')
      .replace('{{ACCESO_MAPAS}}', link);
  }
  return [
    '✅ *Pago confirmado. ¡Gracias por comprar en Aula Prime!*',
    '',
    'Aquí tienes tus *Apuntes de Inglés del Profesor Capi* (435 páginas) y las *200 tarjetas de regalo*.',
    '',
    '📥 *Abre o descarga tus dos PDF aquí:*',
    '{{ACCESO_LIBRO}}',
    '',
    'Si te aparece algún problema al abrir los archivos, escríbeme *ACCESO*.'
  ]
    .join('\n')
    .replace('{{ACCESO_LIBRO}}', link);
}

export function ensureReceiptsDir() {
  if (!fs.existsSync(RECEIPTS_DIR)) {
    fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
  }
}

export function resolveReceiptImagePath(file = '') {
  const clean = path.basename(String(file || '').trim());
  if (!clean || clean === '.' || clean === '..') return '';
  const full = path.join(RECEIPTS_DIR, clean);
  return fs.existsSync(full) ? full : '';
}

function maskPhone(phone = '', jid = '') {
  const digits = String(phone || jid || '').replace(/[^\d]/g, '');
  if (digits.length >= 6) {
    return `*** *** ${digits.slice(-4)}`;
  }
  return phone || 'Cliente';
}

function emptyStore() {
  return {
    seq: 1000,
    orders: [],
    receipts: [],
    movements: [],
    auditLog: []
  };
}

let cachedStore = null;

function persistStore(store) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${ORDERS_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, ORDERS_PATH);
}

export function loadOrdersStore() {
  if (cachedStore) return cachedStore;
  if (fs.existsSync(ORDERS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ORDERS_PATH, 'utf8'));
      cachedStore = {
        seq: Number(parsed?.seq) || 1000,
        orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
        receipts: Array.isArray(parsed?.receipts) ? parsed.receipts : [],
        movements: Array.isArray(parsed?.movements) ? parsed.movements : [],
        auditLog: Array.isArray(parsed?.auditLog) ? parsed.auditLog : []
      };
      return cachedStore;
    } catch {
      // fall through
    }
  }
  cachedStore = emptyStore();
  persistStore(cachedStore);
  return cachedStore;
}

function pushAudit(store, entry) {
  store.auditLog.unshift({
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    ...entry
  });
  if (store.auditLog.length > 500) store.auditLog = store.auditLog.slice(0, 500);
}

function addOrderTimeline(order, type, label, detail = '') {
  if (!Array.isArray(order.timeline)) order.timeline = [];
  order.timeline.push({ at: Date.now(), type, label, detail });
  order.updatedAt = Date.now();
}

export function getOrdersByJid(jid) {
  const store = loadOrdersStore();
  return store.orders.filter((o) => o.jid === jid).sort((a, b) => b.createdAt - a.createdAt);
}

export function getOrderById(orderId) {
  const store = loadOrdersStore();
  return store.orders.find((o) => o.id === orderId || o.code === orderId) || null;
}

export function findOpenOrdersByJid(jid) {
  return getOrdersByJid(jid).filter((o) => o.paymentStatus === 'PENDIENTE' || o.paymentStatus === 'EN_REVISION');
}

export function canAccessMapasOffer(jid, config = {}, now = Date.now()) {
  const orders = getOrdersByJid(jid);
  const { mapasLink } = resolvePrivateLinks(config);
  const libroOrders = orders.filter((o) => o.sku === 'LIBRO_CAPI');
  const paidLibro = libroOrders.find((o) => o.paymentStatus === 'CONFIRMADO') || null;
  const hasAnyAccessIssue = orders.some((o) => o.paymentStatus === 'CONFIRMADO' && o.hasAccessIssue);
  const deliveredLibro =
    libroOrders.find(
      (o) => o.paymentStatus === 'CONFIRMADO' && o.deliveryStatus === 'ENTREGADO' && !o.hasAccessIssue
    ) || null;

  const mapasOrders = orders.filter((o) => o.sku === 'MAPAS_CAPI');
  const paidMapas = mapasOrders.find((o) => o.paymentStatus === 'CONFIRMADO') || null;
  const openMapas = mapasOrders.find((o) => o.paymentStatus === 'PENDIENTE' || o.paymentStatus === 'EN_REVISION') || null;
  const mapasResourceReady = Boolean(mapasLink);
  const mapsOfferSentAt = Number(deliveredLibro?.mapsOfferSentAt) || 0;
  const mapsOfferScheduledAt = Number(deliveredLibro?.mapsOfferScheduledAt) || 0;
  const mapsOfferExpiresAt = Number(deliveredLibro?.mapsOfferExpiresAt) || 0;
  const mapsOfferAlreadySent = mapsOfferSentAt > 0;
  const mapsOfferExpired = Boolean(mapsOfferExpiresAt > 0 && now > mapsOfferExpiresAt);
  const mapsOfferActive = Boolean(mapsOfferExpiresAt > 0 && now <= mapsOfferExpiresAt);

  return {
    eligible: Boolean(deliveredLibro && !hasAnyAccessIssue && mapasResourceReady),
    canOfferPromoPrice: Boolean(deliveredLibro && !hasAnyAccessIssue && mapasResourceReady && !mapsOfferExpired),
    hasPaidLibro: Boolean(paidLibro),
    hasDeliveredLibro: Boolean(deliveredLibro && !hasAnyAccessIssue),
    hasAccessIssue: hasAnyAccessIssue,
    mapasResourceReady,
    alreadyBoughtMapas: Boolean(paidMapas),
    mapsOfferAlreadySent,
    mapsOfferSentAt,
    mapsOfferScheduledAt,
    mapsOfferExpiresAt,
    mapsOfferExpiresLabel: mapsOfferExpiresAt > 0 ? (deliveredLibro?.mapsOfferExpiresLabel || formatPeruDateTime(mapsOfferExpiresAt, now)) : '',
    mapsOfferExpired,
    mapsOfferActive,
    libroOrder: deliveredLibro || paidLibro || libroOrders[0] || null,
    mapasOrder: paidMapas || openMapas || mapasOrders[0] || null
  };
}

export function createOrReuseOpenOrder({
  jid,
  chatName = '',
  phone = '',
  sku = 'LIBRO_CAPI',
  paymentMethod = 'yape',
  config = {},
  now = Date.now(),
  allowAfterExpiryForReview = false
}) {
  const skuMeta = SKUS[sku];
  if (!skuMeta) return { ok: false, error: 'SKU inválido.' };

  let promoExpiresAt = 0;
  if (sku === 'MAPAS_CAPI') {
    const elig = canAccessMapasOffer(jid, config, now);
    if (!elig.hasDeliveredLibro) {
      return { ok: false, error: 'MAPAS_NOT_ELIGIBLE', message: FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE };
    }
    if (!elig.mapasResourceReady) {
      return {
        ok: false,
        error: 'MAPAS_RESOURCE_MISSING',
        message: 'El acceso privado de los Mapas Mentales está en preparación. Aula Prime te avisará en cuanto quede disponible.'
      };
    }
    if (elig.alreadyBoughtMapas) {
      return { ok: true, reused: true, alreadyPaid: true, order: elig.mapasOrder };
    }
    promoExpiresAt = elig.mapsOfferExpiresAt || 0;
    const hasOpenMapas = Boolean(
      elig.mapasOrder && (elig.mapasOrder.paymentStatus === 'PENDIENTE' || elig.mapasOrder.paymentStatus === 'EN_REVISION')
    );
    if (elig.mapsOfferExpired && !hasOpenMapas && !allowAfterExpiryForReview) {
      return { ok: false, error: 'MAPAS_PROMO_EXPIRED', message: FIXED_MAPAS_MESSAGES.EXPIRED };
    }
  }

  const store = loadOrdersStore();
  const existing = store.orders.find(
    (o) => o.jid === jid && o.sku === sku && (o.paymentStatus === 'PENDIENTE' || o.paymentStatus === 'EN_REVISION')
  );
  if (existing) {
    if (chatName) existing.chatName = chatName;
    if (phone) existing.phoneMasked = maskPhone(phone, jid);
    if (sku === 'MAPAS_CAPI' && !existing.promoExpiresAt && promoExpiresAt > 0) {
      existing.promoExpiresAt = promoExpiresAt;
    }
    existing.updatedAt = now;
    persistStore(store);
    return { ok: true, reused: true, order: existing };
  }

  store.seq = (Number(store.seq) || 1000) + 1;
  const code = `AP-${store.seq}`;
  const order = {
    id: `ord_${now}_${store.seq}`,
    code,
    jid,
    chatName: chatName || maskPhone(phone, jid),
    phoneMasked: maskPhone(phone, jid),
    sku: skuMeta.sku,
    productName: skuMeta.name,
    amountCents: skuMeta.amountCents,
    currency: skuMeta.currency,
    paymentMethod,
    paymentStatus: 'PENDIENTE', // PENDIENTE | EN_REVISION | CONFIRMADO | REVERTIDO
    deliveryStatus: 'SIN_ENVIAR', // SIN_ENVIAR | EN_COLA | ENVIADO | ENTREGADO | ERROR
    deliveryMsgId: '',
    confirmedAt: 0,
    deliveredAt: 0,
    mapsOfferScheduledAt: 0,
    mapsOfferSentAt: 0,
    mapsOfferExpiresAt: 0,
    mapsOfferExpiresLabel: '',
    mapsOfferDeliveryMsgId: '',
    promoExpiresAt,
    firstReceiptAt: 0,
    receiptFollowUpScheduledAt: 0,
    receiptFollowUpSentAt: 0,
    hasAccessIssue: false,
    receiptIds: [],
    matchedMovementId: '',
    reconciledTxRef: '',
    resendCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    timeline: [
      {
        at: Date.now(),
        type: 'order_created',
        label: `Orden ${code} creada (${skuMeta.shortName})`,
        detail: `Importe esperado: S/ ${(skuMeta.amountCents / 100).toFixed(2)}`
      }
    ]
  };

  store.orders.unshift(order);
  pushAudit(store, { type: 'order_created', orderId: order.id, code, sku, amountCents: order.amountCents });
  persistStore(store);
  return { ok: true, reused: false, order };
}

export function parseAmountToCents(importeVisible, monedaVisible) {
  if (importeVisible === null || importeVisible === undefined) return { cents: null, currencyOk: true };
  const raw = String(importeVisible).trim();
  if (!raw) return { cents: null, currencyOk: true };

  const upper = `${raw} ${monedaVisible || ''}`.toUpperCase();
  const hasUsd = /USD|\$|DOLARES|DÓLARES|EUR|€/.test(upper);
  const currencyOk = !hasUsd;

  // Match number with . or , decimal separator (e.g. "S/ 10.00", "PEN 6,00", "10.00 PEN", "S/10")
  const m = raw.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!m) return { cents: null, currencyOk };
  const normalized = m[1].replace(',', '.');
  const val = Number(normalized);
  if (!Number.isFinite(val) || val < 0) return { cents: null, currencyOk };
  return { cents: Math.round(val * 100), currencyOk };
}

export function registerOfficialMovement({
  source = 'operador',
  receiverAccount = '',
  txRef = '',
  amountCents = 0,
  currency = 'PEN',
  status = 'ABONADO',
  receivedAt = Date.now(),
  note = ''
}) {
  const store = loadOrdersStore();
  const cleanRef = String(txRef || '').trim().toUpperCase();
  const cleanAcc = String(receiverAccount || '').replace(/[^\dA-Za-z]/g, '');
  const uniqueKey = cleanRef ? `${source}|${cleanAcc}|${cleanRef}` : '';

  if (uniqueKey) {
    const dup = store.movements.find((m) => m.uniqueKey === uniqueKey);
    if (dup) {
      return { ok: false, duplicate: true, movement: dup, error: 'Este movimiento ya fue registrado.' };
    }
  }

  const movement = {
    id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    source,
    receiverAccount: cleanAcc,
    txRef: cleanRef,
    uniqueKey,
    amountCents: Math.round(Number(amountCents) || 0),
    currency: String(currency || 'PEN').toUpperCase(),
    status: status === 'REVERTIDO' ? 'REVERTIDO' : 'ABONADO',
    receivedAt: Number(receivedAt) || Date.now(),
    reconciledOrderId: '',
    note: String(note || '').trim(),
    createdAt: Date.now()
  };

  store.movements.unshift(movement);
  pushAudit(store, {
    type: 'movement_registered',
    movementId: movement.id,
    source,
    txRef: cleanRef,
    amountCents: movement.amountCents
  });
  persistStore(store);
  return { ok: true, movement };
}

export function recordReceiptAndEvaluate({
  jid,
  chatName = '',
  phone = '',
  msgId = '',
  imageBuffer = null,
  mimeType = 'image/jpeg',
  ocr = {},
  config = {},
  allowDestinationSuffixes = []
}) {
  ensureReceiptsDir();
  const store = loadOrdersStore();

  // Save screenshot privately (restricted to operator endpoints)
  let imageFile = '';
  if (imageBuffer && Buffer.isBuffer(imageBuffer) && imageBuffer.length > 0) {
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    imageFile = `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
    fs.writeFileSync(path.join(RECEIPTS_DIR, imageFile), imageBuffer);
  }

  const normalizedOcr = {
    tipo: String(ocr?.tipo || 'indeterminado').toLowerCase(),
    importe_visible: ocr?.importe_visible ?? null,
    moneda_visible: ocr?.moneda_visible ?? null,
    fecha_hora_visible: ocr?.fecha_hora_visible ?? null,
    referencia_visible: ocr?.referencia_visible ? String(ocr.referencia_visible).trim() : null,
    destino_ultimos_digitos_visibles: ocr?.destino_ultimos_digitos_visibles
      ? String(ocr.destino_ultimos_digitos_visibles).trim()
      : null,
    entidad_origen_visible: ocr?.entidad_origen_visible ?? null,
    estado_visible: ocr?.estado_visible ?? null,
    legibilidad: ['alta', 'parcial', 'baja'].includes(String(ocr?.legibilidad || '').toLowerCase())
      ? String(ocr.legibilidad).toLowerCase()
      : 'parcial',
    campos_ambiguos: Array.isArray(ocr?.campos_ambiguos) ? ocr.campos_ambiguos.map(String) : []
  };

  const { cents: ocrAmountCents, currencyOk } = parseAmountToCents(
    normalizedOcr.importe_visible,
    normalizedOcr.moneda_visible
  );

  // Determine candidate open order(s) for this chat
  let openOrders = findOpenOrdersByJid(jid);
  if (openOrders.length >= 2) {
    const rcpt = {
      id: `rcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderId: '',
      jid,
      chatName: chatName || maskPhone(phone, jid),
      msgId,
      imageFile,
      createdAt: Date.now(),
      ocr: normalizedOcr,
      ocrAmountCents,
      ocrStatus: 'DOS_ORDENES',
      reason: 'Existen dos pedidos abiertos en el mismo chat sin especificar cuál paga.',
      fixedReplyUsed: FIXED_RECEIPT_MESSAGES.DOS_ORDENES
    };
    store.receipts.unshift(rcpt);
    pushAudit(store, { type: 'receipt_ambiguous_orders', receiptId: rcpt.id, jid });
    persistStore(store);
    return {
      ok: true,
      receipt: rcpt,
      order: null,
      classification: 'DOS_ORDENES',
      autoConfirmed: false,
      replyText: FIXED_RECEIPT_MESSAGES.DOS_ORDENES
    };
  }

  const estadoStr = String(normalizedOcr.estado_visible || '').toLowerCase();
  const isNonPayment =
    (normalizedOcr.tipo === 'otro' && ocrAmountCents === null && !normalizedOcr.referencia_visible) ||
    (ocrAmountCents === null && normalizedOcr.legibilidad === 'alta' && !normalizedOcr.referencia_visible);
  const isBlurryOrCropped =
    normalizedOcr.legibilidad === 'baja' ||
    (ocrAmountCents !== null &&
      !normalizedOcr.fecha_hora_visible &&
      !normalizedOcr.referencia_visible &&
      !normalizedOcr.destino_ultimos_digitos_visibles &&
      !normalizedOcr.estado_visible);
  const isPendingTransfer = /pendiente|programad|en proceso|en transito|en tránsito|por confirmar/.test(estadoStr);

  const now = Date.now();
  const elig = canAccessMapasOffer(jid, config, now);

  // If no open order exists yet, create a separate LIBRO_CAPI order (if not paid)
  // or MAPAS_CAPI order ONLY if verified delivered book buyer sent a S/6 / post-promo receipt
  // (including receipts sent after expiry so we can check if the abono occurred inside the 5h window)
  let order = openOrders[0] || null;
  if (!order) {
    if (!elig.hasPaidLibro) {
      const created = createOrReuseOpenOrder({
        jid,
        chatName,
        phone,
        sku: 'LIBRO_CAPI',
        paymentMethod: normalizedOcr.tipo || 'yape',
        config,
        now
      });
      if (created.ok) order = created.order;
    } else if (elig.eligible && !elig.alreadyBoughtMapas && !isNonPayment && (ocrAmountCents === 600 || elig.mapsOfferAlreadySent)) {
      const created = createOrReuseOpenOrder({
        jid,
        chatName,
        phone,
        sku: 'MAPAS_CAPI',
        paymentMethod: normalizedOcr.tipo || 'yape',
        config,
        now,
        allowAfterExpiryForReview: true
      });
      if (created.ok) order = created.order;
    }
  }

  const defaultLegibleReply =
    order?.sku === 'MAPAS_CAPI' ? FIXED_RECEIPT_MESSAGES.LEGIBLE_MAPAS : FIXED_RECEIPT_MESSAGES.LEGIBLE;
  let classification = 'LEGIBLE';
  let reason = 'Captura legible. En espera de conciliación con abono receptor.';
  let replyText = defaultLegibleReply;
  let autoConfirmed = false;
  let matchedMovement = null;

  // Check Mapas promo 5-hour window for late vs on-time payment
  const mapasPromoExpiresAt =
    order?.sku === 'MAPAS_CAPI' ? (Number(order.promoExpiresAt) || Number(elig.mapsOfferExpiresAt) || 0) : 0;
  const ocrPaymentTs = parseLimaVisibleTimestamp(normalizedOcr.fecha_hora_visible, now);
  const receiptArrivedAfterExpiry = Boolean(mapasPromoExpiresAt > 0 && now > mapasPromoExpiresAt);
  const ocrClearlyLateForMapas = Boolean(
    mapasPromoExpiresAt > 0 && ocrPaymentTs !== null && ocrPaymentTs > mapasPromoExpiresAt
  );

  // Check duplicate reconciled reference across ALL movements
  const cleanRef = normalizedOcr.referencia_visible ? normalizedOcr.referencia_visible.toUpperCase() : '';
  const dupMovement = cleanRef
    ? store.movements.find((m) => m.txRef && m.txRef.toUpperCase() === cleanRef && m.reconciledOrderId)
    : null;

  // Check destination suffix mismatch ONLY if explicit digits visible & allowlist provided
  const visibleDestDigits = String(normalizedOcr.destino_ultimos_digitos_visibles || '').replace(/[^\d]/g, '');
  let destMismatch = false;
  if (visibleDestDigits.length >= 3 && allowDestinationSuffixes.length > 0) {
    destMismatch = !allowDestinationSuffixes.some((s) => {
      const cleanS = String(s || '').replace(/[^\d]/g, '');
      return cleanS && (cleanS.endsWith(visibleDestDigits) || visibleDestDigits.endsWith(cleanS));
    });
  }

  if (isNonPayment) {
    classification = 'NO_ES_PAGO';
    reason = 'La imagen no parece un comprobante de pago legible.';
    replyText = FIXED_RECEIPT_MESSAGES.NO_ES_PAGO;
  } else if (isBlurryOrCropped) {
    classification = 'BORROSA';
    reason = 'Imagen recortada o borrosa: faltan fecha, referencia y destino.';
    replyText = FIXED_RECEIPT_MESSAGES.BORROSA;
  } else if (isPendingTransfer) {
    classification = 'PENDIENTE_TRANSITO';
    reason = `Operación en estado "${normalizedOcr.estado_visible}". No se entrega material hasta abono confirmado.`;
    replyText = FIXED_RECEIPT_MESSAGES.PENDIENTE_TRANSITO;
  } else if (dupMovement) {
    classification = 'DUPLICADA';
    reason = `La referencia ${cleanRef} ya fue conciliada en la orden ${dupMovement.reconciledOrderId}.`;
    replyText = FIXED_RECEIPT_MESSAGES.REVISION;
  } else if (!currencyOk || (order && ocrAmountCents !== null && ocrAmountCents !== order.amountCents)) {
    classification = 'MONTO_DISTINTO';
    const expectedStr = order ? `S/ ${(order.amountCents / 100).toFixed(2)}` : 'S/ 10.00';
    reason = `Importe visible (${normalizedOcr.importe_visible || 'no legible'}) distinto al pedido (${expectedStr}) o moneda inválida.`;
    replyText = FIXED_RECEIPT_MESSAGES.REVISION;
  } else if (destMismatch) {
    classification = 'DESTINO_DISTINTO';
    reason = `Destino visible (${normalizedOcr.destino_ultimos_digitos_visibles}) no coincide con las cuentas registradas.`;
    replyText = FIXED_RECEIPT_MESSAGES.REVISION;
  } else if (ocrClearlyLateForMapas) {
    classification = 'PAGO_TARDIO_MAPAS';
    reason = `Abono de mapas posterior al vencimiento (${formatPeruDateTime(mapasPromoExpiresAt, now)}). Derivado a revisión humana.`;
    replyText = FIXED_RECEIPT_MESSAGES.PAGO_TARDIO_MAPAS;
  } else if (order) {
    // Attempt strict deterministic reconciliation against OFFICIAL unreconciled receiver movements
    const candidates = store.movements.filter(
      (m) =>
        !m.reconciledOrderId &&
        m.status === 'ABONADO' &&
        m.currency === 'PEN' &&
        m.amountCents === order.amountCents &&
        (!cleanRef || !m.txRef || m.txRef.toUpperCase() === cleanRef)
    );

    const exactRefMatches = cleanRef
      ? candidates.filter((m) => m.txRef && m.txRef.toUpperCase() === cleanRef)
      : candidates;

    if (exactRefMatches.length === 1) {
      const candidateMov = exactRefMatches[0];
      // For Mapas with 5h expiry: verify the official movement timestamp happened BEFORE expiry!
      if (mapasPromoExpiresAt > 0 && Number(candidateMov.receivedAt || 0) > mapasPromoExpiresAt) {
        classification = 'PAGO_TARDIO_MAPAS';
        reason = `Movimiento ${candidateMov.txRef || candidateMov.id} abonado tras el vencimiento de 5h (${formatPeruDateTime(mapasPromoExpiresAt, now)}). Derivado a revisión humana.`;
        replyText = FIXED_RECEIPT_MESSAGES.PAGO_TARDIO_MAPAS;
      } else {
        matchedMovement = candidateMov;
        matchedMovement.reconciledOrderId = order.id;
        order.paymentStatus = 'CONFIRMADO';
        order.matchedMovementId = matchedMovement.id;
        order.reconciledTxRef = matchedMovement.txRef || cleanRef;
        order.confirmedAt = now;
        order.deliveryStatus = 'EN_COLA';
        autoConfirmed = true;
        classification = 'CONCILIADO_AUTO';
        reason =
          receiptArrivedAfterExpiry && mapasPromoExpiresAt > 0
            ? `Abono realizado dentro de las 5h de vigencia (${matchedMovement.source} · ref ${matchedMovement.txRef || matchedMovement.id}); se conserva S/6.`
            : `Abono único conciliado (${matchedMovement.source} · ref ${matchedMovement.txRef || matchedMovement.id}).`;
        addOrderTimeline(order, 'payment_confirmed', 'Abono conciliado automáticamente', reason);
        pushAudit(store, {
          type: 'order_auto_reconciled',
          orderId: order.id,
          movementId: matchedMovement.id,
          txRef: matchedMovement.txRef
        });
      }
    } else if (candidates.length > 1) {
      classification = 'MULTIPLES_ABONOS';
      reason = `Existen ${candidates.length} abonos del mismo monto sin referencia única: requiere revisión humana.`;
      replyText = defaultLegibleReply;
    } else if (receiptArrivedAfterExpiry && mapasPromoExpiresAt > 0 && ocrPaymentTs === null) {
      classification = 'PAGO_TARDIO_MAPAS';
      reason = `Captura recibida fuera de la vigencia de 5h sin hora de abono legible; derivada a revisión.`;
      replyText = FIXED_RECEIPT_MESSAGES.PAGO_TARDIO_MAPAS;
    }
  }

  const rcpt = {
    id: `rcp_${now}_${Math.random().toString(36).slice(2, 6)}`,
    orderId: order?.id || '',
    jid,
    chatName: chatName || maskPhone(phone, jid),
    msgId,
    imageFile,
    createdAt: now,
    ocr: normalizedOcr,
    ocrAmountCents,
    ocrPaymentTs,
    ocrStatus: classification,
    reason,
    fixedReplyUsed: replyText
  };

  store.receipts.unshift(rcpt);
  if (order) {
    if (!Array.isArray(order.receiptIds)) order.receiptIds = [];
    order.receiptIds.push(rcpt.id);
    if (!autoConfirmed && order.paymentStatus === 'PENDIENTE') {
      order.paymentStatus = 'EN_REVISION';
    }
    // Schedule 5-10 min follow-up ONCE from the FIRST valid receipt of this order (repeated screenshots NEVER reset!)
    if (!isNonPayment && !order.firstReceiptAt) {
      order.firstReceiptAt = now;
      order.receiptFollowUpScheduledAt =
        now + randomBetweenMs(RECEIPT_FOLLOWUP_DELAY_MIN_MS, RECEIPT_FOLLOWUP_DELAY_MAX_MS);
      addOrderTimeline(
        order,
        'receipt_followup_scheduled',
        'Seguimiento de revisión programado (5–10 min desde primera captura)',
        `Programado para ${formatPeruDateTime(order.receiptFollowUpScheduledAt, now)}`
      );
    }
    addOrderTimeline(
      order,
      'receipt_received',
      `Captura procesada por OCR (${classification})`,
      `${normalizedOcr.tipo} · ${normalizedOcr.importe_visible || 'sin monto'} · ref: ${normalizedOcr.referencia_visible || '—'}`
    );
  }

  pushAudit(store, {
    type: 'receipt_ocr_processed',
    receiptId: rcpt.id,
    orderId: order?.id || '',
    classification,
    autoConfirmed
  });
  persistStore(store);

  return {
    ok: true,
    receipt: rcpt,
    order,
    classification,
    autoConfirmed,
    matchedMovement,
    replyText
  };
}

export function reconcileOrderByOperator({
  orderId,
  txRef = '',
  source = 'operador',
  receiverAccount = '',
  operatorName = 'Operador Aula Prime',
  note = ''
}) {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return { ok: false, error: 'Orden no encontrada.' };
  if (order.paymentStatus === 'CONFIRMADO') {
    return { ok: true, alreadyConfirmed: true, order };
  }

  const cleanRef = String(txRef || '').trim().toUpperCase();
  if (cleanRef) {
    const usedElsewhere = store.movements.find(
      (m) => m.txRef && m.txRef.toUpperCase() === cleanRef && m.reconciledOrderId && m.reconciledOrderId !== order.id
    );
    if (usedElsewhere) {
      return {
        ok: false,
        duplicate: true,
        error: `La referencia "${cleanRef}" ya fue utilizada en otro pedido (${usedElsewhere.reconciledOrderId}).`
      };
    }
  }

  // Match existing unreconciled movement by txRef or create operator-verified movement
  let movement = cleanRef
    ? store.movements.find((m) => m.txRef && m.txRef.toUpperCase() === cleanRef && !m.reconciledOrderId)
    : null;

  if (!movement) {
    const cleanAcc = String(receiverAccount || '934468688').replace(/[^\dA-Za-z]/g, '');
    movement = {
      id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source,
      receiverAccount: cleanAcc,
      txRef: cleanRef || `OP-${order.code}`,
      uniqueKey: `${source}|${cleanAcc}|${cleanRef || `OP-${order.code}`}`,
      amountCents: order.amountCents,
      currency: order.currency,
      status: 'ABONADO',
      receivedAt: Date.now(),
      reconciledOrderId: order.id,
      note: note || `Confirmado manualmente por ${operatorName}`,
      createdAt: Date.now()
    };
    store.movements.unshift(movement);
  } else {
    movement.reconciledOrderId = order.id;
  }

  order.paymentStatus = 'CONFIRMADO';
  order.matchedMovementId = movement.id;
  order.reconciledTxRef = movement.txRef;
  order.confirmedAt = Date.now();
  if (order.deliveryStatus === 'SIN_ENVIAR') order.deliveryStatus = 'EN_COLA';
  addOrderTimeline(
    order,
    'payment_confirmed',
    `Pago confirmado por ${operatorName}`,
    `Ref: ${movement.txRef} · S/ ${(order.amountCents / 100).toFixed(2)}`
  );
  pushAudit(store, {
    type: 'operator_reconciled',
    orderId: order.id,
    txRef: movement.txRef,
    operatorName
  });
  persistStore(store);
  return { ok: true, order, movement };
}

export function markOrderDeliverySent(orderId, msgId = '', isResend = false) {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId);
  if (!order) return null;
  if (isResend) {
    order.resendCount = (order.resendCount || 0) + 1;
    addOrderTimeline(order, 'delivery_resent', `Reenvío #${order.resendCount} enviado`, msgId ? `Msg: ${msgId}` : '');
    pushAudit(store, { type: 'delivery_resent', orderId: order.id, resendCount: order.resendCount });
  } else {
    order.deliveryStatus = 'ENVIADO';
    if (msgId) order.deliveryMsgId = msgId;
    addOrderTimeline(order, 'delivery_sent', 'Material digital enviado por WhatsApp', msgId ? `Msg: ${msgId}` : '');
    pushAudit(store, { type: 'delivery_sent', orderId: order.id, msgId });
  }
  persistStore(store);
  return order;
}

export function scheduleMapasOfferForLibroOrder(order, now = Date.now()) {
  if (!order || order.sku !== 'LIBRO_CAPI') return 0;
  if (order.mapsOfferSentAt > 0 || order.mapsOfferScheduledAt > 0) {
    return Number(order.mapsOfferScheduledAt) || 0;
  }
  const baseTs = Number(order.deliveredAt) || now;
  const scheduledAt = baseTs + randomBetweenMs(MAPAS_OFFER_DELAY_MIN_MS, MAPAS_OFFER_DELAY_MAX_MS);
  order.mapsOfferScheduledAt = scheduledAt;
  addOrderTimeline(
    order,
    'maps_offer_scheduled',
    'Promoción Mapas Mentales S/6 programada (5–10 min tras entrega)',
    `Programado para ${formatPeruDateTime(scheduledAt, baseTs)}`
  );
  return scheduledAt;
}

export function markOrderDeliveredByMsgId(msgId) {
  if (!msgId) return null;
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.deliveryMsgId === msgId && o.deliveryStatus === 'ENVIADO');
  if (!order) return null;
  const now = Date.now();
  order.deliveryStatus = 'ENTREGADO';
  order.deliveredAt = now;
  addOrderTimeline(order, 'delivery_ack', 'WhatsApp confirmó entrega (ENTREGADO)', `Msg: ${msgId}`);
  if (order.sku === 'LIBRO_CAPI' && order.paymentStatus === 'CONFIRMADO' && !order.hasAccessIssue) {
    scheduleMapasOfferForLibroOrder(order, now);
  }
  pushAudit(store, { type: 'delivery_confirmed_ack', orderId: order.id, msgId });
  persistStore(store);
  return order;
}

export function markOrderDeliveredManually(orderId, reason = 'Confirmado por operador / cliente') {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return null;
  const now = Date.now();
  order.deliveryStatus = 'ENTREGADO';
  order.deliveredAt = order.deliveredAt || now;
  order.hasAccessIssue = false;
  addOrderTimeline(order, 'delivery_confirmed', 'Entrega verificada (ENTREGADO)', reason);
  if (order.sku === 'LIBRO_CAPI' && order.paymentStatus === 'CONFIRMADO') {
    scheduleMapasOfferForLibroOrder(order, now);
  }
  pushAudit(store, { type: 'delivery_confirmed_manual', orderId: order.id, reason });
  persistStore(store);
  return order;
}

export function markOrderDeliveryError(orderId, errMsg = '') {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId);
  if (!order) return null;
  order.deliveryStatus = 'ERROR';
  addOrderTimeline(order, 'delivery_error', 'Error en envío de material (pago conservado)', errMsg);
  pushAudit(store, { type: 'delivery_error', orderId: order.id, errMsg });
  persistStore(store);
  return order;
}

export function reserveMapasOfferExpiry(orderId, now = Date.now()) {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return { canPersist: false, expiresAt: 0, alreadySet: false };
  // Never change or extend original expiry on retry/resend!
  if (Number(order.mapsOfferExpiresAt) > 0) {
    return { canPersist: true, expiresAt: Number(order.mapsOfferExpiresAt), alreadySet: true };
  }
  const canPersist = canPersistExpiryControl();
  if (!canPersist) {
    return { canPersist: false, expiresAt: 0, alreadySet: false };
  }
  return { canPersist: true, expiresAt: now + MAPAS_PROMO_VALIDITY_MS, alreadySet: false };
}

export function markOrderMapsOfferSent(orderId, { sentAt = Date.now(), expiresAt = 0, msgId = '' } = {}) {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return null;
  const alreadySent = Number(order.mapsOfferSentAt) > 0;
  // Conserve original sentAt and expiresAt on retries or resends
  if (!alreadySent) {
    order.mapsOfferSentAt = sentAt;
    const finalExpiry = Number(order.mapsOfferExpiresAt) > 0
      ? Number(order.mapsOfferExpiresAt)
      : (Number(expiresAt) > 0 ? Number(expiresAt) : sentAt + MAPAS_PROMO_VALIDITY_MS);
    order.mapsOfferExpiresAt = finalExpiry;
    order.mapsOfferExpiresLabel = formatPeruDateTime(finalExpiry, sentAt);
    if (msgId) order.mapsOfferDeliveryMsgId = msgId;
    addOrderTimeline(
      order,
      'maps_offer_sent',
      'Oferta privada Mapas Mentales S/6 enviada (vigencia 5h)',
      `Vence el ${order.mapsOfferExpiresLabel}`
    );
    pushAudit(store, {
      type: 'maps_offer_sent',
      orderId: order.id,
      jid: order.jid,
      expiresAt: order.mapsOfferExpiresAt
    });
  } else {
    if (msgId && !order.mapsOfferDeliveryMsgId) order.mapsOfferDeliveryMsgId = msgId;
    addOrderTimeline(
      order,
      'maps_offer_resent',
      'Reintento/reenvío de oferta Mapas (vencimiento original conservado)',
      order.mapsOfferExpiresLabel ? `Vence el ${order.mapsOfferExpiresLabel}` : ''
    );
  }
  persistStore(store);
  return order;
}

export function markOrderReceiptFollowUpSent(orderId, outcome = '') {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return null;
  if (!order.receiptFollowUpSentAt) {
    order.receiptFollowUpSentAt = Date.now();
    addOrderTimeline(order, 'receipt_followup_sent', 'Seguimiento de comprobante ejecutado', outcome);
    pushAudit(store, { type: 'receipt_followup_sent', orderId: order.id, outcome });
    persistStore(store);
  }
  return order;
}

export function getDueScheduledOrders(now = Date.now()) {
  const store = loadOrdersStore();
  const dueMapasOffers = store.orders.filter(
    (o) =>
      o.sku === 'LIBRO_CAPI' &&
      o.paymentStatus === 'CONFIRMADO' &&
      o.deliveryStatus === 'ENTREGADO' &&
      !o.hasAccessIssue &&
      Number(o.mapsOfferScheduledAt) > 0 &&
      !Number(o.mapsOfferSentAt) &&
      now >= Number(o.mapsOfferScheduledAt)
  );
  const dueReceiptFollowUps = store.orders.filter(
    (o) =>
      Number(o.receiptFollowUpScheduledAt) > 0 &&
      !Number(o.receiptFollowUpSentAt) &&
      now >= Number(o.receiptFollowUpScheduledAt)
  );
  return { dueMapasOffers, dueReceiptFollowUps };
}

export function markOrderAccessIssue(jid, hasIssue = true, detail = '') {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.jid === jid && o.paymentStatus === 'CONFIRMADO');
  if (!order) return null;
  order.hasAccessIssue = Boolean(hasIssue);
  addOrderTimeline(
    order,
    hasIssue ? 'access_issue' : 'access_resolved',
    hasIssue ? 'Problema de acceso reportado' : 'Problema de acceso resuelto',
    detail
  );
  pushAudit(store, { type: hasIssue ? 'access_issue' : 'access_resolved', orderId: order.id, detail });
  persistStore(store);
  return order;
}

export function revertOrderPayment(orderId, reason = 'Reverso registrado por operador') {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return null;
  order.paymentStatus = 'REVERTIDO';
  if (order.matchedMovementId) {
    const mov = store.movements.find((m) => m.id === order.matchedMovementId);
    if (mov) mov.status = 'REVERTIDO';
  }
  addOrderTimeline(order, 'payment_reverted', 'Pago marcado como REVERTIDO', reason);
  pushAudit(store, { type: 'payment_reverted', orderId: order.id, reason });
  persistStore(store);
  return order;
}

// ==================== LIMA TIMEZONE METRICS & SAFE CSV ====================

function toLimaDateKey(ts) {
  // America/Lima is fixed UTC-5 (no DST)
  const d = new Date(Number(ts) - 5 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function getLimaRangeBounds(rangeKey = 'today') {
  const nowLima = new Date(Date.now() - 5 * 3600 * 1000);
  const yyyy = nowLima.getUTCFullYear();
  const mm = nowLima.getUTCMonth();
  const dd = nowLima.getUTCDate();
  const startOfTodayUtc = Date.UTC(yyyy, mm, dd) + 5 * 3600 * 1000;
  const endOfTodayUtc = startOfTodayUtc + 86400 * 1000 - 1;

  if (rangeKey === 'yesterday') {
    return {
      label: 'Ayer (America/Lima)',
      start: startOfTodayUtc - 86400 * 1000,
      end: startOfTodayUtc - 1
    };
  }
  if (rangeKey === '7d') {
    return {
      label: 'Últimos 7 días (America/Lima)',
      start: startOfTodayUtc - 6 * 86400 * 1000,
      end: endOfTodayUtc
    };
  }
  if (rangeKey === '30d') {
    return {
      label: 'Últimos 30 días (America/Lima)',
      start: startOfTodayUtc - 29 * 86400 * 1000,
      end: endOfTodayUtc
    };
  }
  if (rangeKey === 'all') {
    return {
      label: 'Histórico completo (America/Lima)',
      start: 0,
      end: endOfTodayUtc
    };
  }
  return {
    label: 'Hoy (America/Lima)',
    start: startOfTodayUtc,
    end: endOfTodayUtc
  };
}

export function getSalesDashboardMetrics(rangeKey = 'today') {
  const store = loadOrdersStore();
  const bounds = getLimaRangeBounds(rangeKey);
  const inRange = (ts) => ts >= bounds.start && ts <= bounds.end;

  const confirmedOrders = store.orders.filter(
    (o) => o.paymentStatus === 'CONFIRMADO' && inRange(o.confirmedAt || o.createdAt)
  );
  const revertedOrders = store.orders.filter(
    (o) => o.paymentStatus === 'REVERTIDO' && inRange(o.updatedAt || o.createdAt)
  );
  const reviewOrders = store.orders.filter((o) => o.paymentStatus === 'EN_REVISION');
  const pendingDeliveryOrders = store.orders.filter(
    (o) => o.paymentStatus === 'CONFIRMADO' && ['SIN_ENVIAR', 'EN_COLA', 'ERROR'].includes(o.deliveryStatus)
  );
  const mapasSales = confirmedOrders.filter((o) => o.sku === 'MAPAS_CAPI');

  const confirmedRevenueCents = confirmedOrders.reduce((s, o) => s + (o.amountCents || 0), 0);
  const revertedAmountCents = revertedOrders.reduce((s, o) => s + (o.amountCents || 0), 0);

  // Mapas offer conversion: unique buyers who received offer in range -> % who paid Mapas
  const offeredBuyers = new Set(
    store.orders
      .filter((o) => o.sku === 'LIBRO_CAPI' && o.mapsOfferSentAt && inRange(o.mapsOfferSentAt))
      .map((o) => o.jid)
  );
  const convertedBuyers = new Set(
    store.orders
      .filter((o) => o.sku === 'MAPAS_CAPI' && o.paymentStatus === 'CONFIRMADO' && offeredBuyers.has(o.jid))
      .map((o) => o.jid)
  );
  const mapasConversionPct = offeredBuyers.size
    ? Math.round((convertedBuyers.size / offeredBuyers.size) * 100)
    : 0;

  // Daily series grouped by America/Lima date
  const dayMap = new Map();
  for (const o of confirmedOrders) {
    const key = toLimaDateKey(o.confirmedAt || o.createdAt);
    const cur = dayMap.get(key) || { date: key, count: 0, revenueCents: 0 };
    cur.count += 1;
    cur.revenueCents += o.amountCents || 0;
    dayMap.set(key, cur);
  }
  const dailySeries = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  const pendingReceipts = store.receipts
    .filter((r) => {
      const ord = store.orders.find((o) => o.id === r.orderId);
      return !ord || ord.paymentStatus !== 'CONFIRMADO';
    })
    .slice(0, 40);

  return {
    rangeKey,
    rangeLabel: bounds.label,
    countedUntilLima: new Date(Date.now() - 5 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16),
    confirmedRevenueCents,
    paidOrdersCount: confirmedOrders.length,
    reviewOrdersCount: reviewOrders.length,
    pendingDeliveryCount: pendingDeliveryOrders.length,
    mapasSalesCount: mapasSales.length,
    revertedCount: revertedOrders.length,
    revertedAmountCents,
    mapasOfferSentBuyers: offeredBuyers.size,
    mapasConvertedBuyers: convertedBuyers.size,
    mapasConversionPct,
    dailySeries,
    pendingReceiptsCount: pendingReceipts.length,
    pendingReceipts,
    orders: store.orders.slice(0, 150)
  };
}

export function exportOrdersSafeCsv() {
  const store = loadOrdersStore();
  const header = [
    'Orden',
    'Fecha_Lima',
    'Cliente',
    'Telefono_Enmascarado',
    'SKU',
    'Producto',
    'Importe_PEN',
    'Medio',
    'Estado_Pago',
    'Estado_Entrega',
    'Referencia_Conciliada'
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = store.orders.map((o) => {
    const dateLima = new Date((o.confirmedAt || o.createdAt) - 5 * 3600 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
    return [
      o.code,
      dateLima,
      o.chatName,
      o.phoneMasked,
      o.sku,
      o.productName,
      (o.amountCents / 100).toFixed(2),
      o.paymentMethod || 'yape',
      o.paymentStatus,
      o.deliveryStatus,
      o.reconciledTxRef || ''
    ]
      .map(esc)
      .join(',');
  });
  return [header.join(','), ...rows].join('\n');
}
