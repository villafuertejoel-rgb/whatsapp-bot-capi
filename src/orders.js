import './env.js';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getChatByJid, resolveAuthorizedPaymentDetails, resolvePrivateLinks } from './storage.js';
import { loadCatalog } from './knowledge.js';
import { hasActiveProspectMapsOffer } from './sales-outreach.js';
import { recordSalesEvent } from './sales-telemetry.js';

export const ORDERS_PATH = path.join(DATA_DIR, 'orders.json');
export const RECEIPTS_DIR = path.join(DATA_DIR, 'receipts');

export const WELCOME_CONTENT_MEDIA_FILE = 'Libro_Que_Incluye.jpg';
export const WELCOME_CONTENT_MEDIA_ID = 'libro_que_incluye';
export const SALES_PRICE_MEDIA_FILE = 'Libro_Precio_S10.jpg';
export const SALES_PRICE_MEDIA_ID = 'libro_precio';
export const MAPAS_PROMO_MEDIA_FILE = 'Mapas_Mentales_Oferta_Privada.jpg';
export const MAPAS_PROMO_MEDIA_ID = 'mapas_promo';
export const MAPAS_SAMPLE_MEDIA_FILE = 'Muestra_Mapas_p044_Pronombres_Personales.jpg';
export const MAPAS_SAMPLE_MEDIA_ID = 'mapas_p044';
export const YAPE_QR_MEDIA_FILE = 'Aula_Prime_QR_Yape.png';
export const YAPE_QR_MEDIA_ID = 'pago_qr_yape';
export const VIDEO_DEMO_MEDIA_FILE = 'Profesor_Capi_Demo_WhatsApp_20s.mp4';
export const VIDEO_DEMO_MEDIA_ID = 'video_capi_demo';

export const LIBRO_5_SAMPLE_FILES = [
  '01_Capi_p024_Pronombres_personales.jpg',
  '02_Capi_p048_Articulos_ilustrados.jpg',
  '03_Capi_p059_Adjetivos_ilustrados.jpg',
  '04_Capi_p122_Tabla_12_tiempos_verbales.jpg',
  '05_Capi_p296_Frases_para_pedir_comida.jpg'
];

export const TARJETAS_SAMPLE_FILES = [
  'Capi_Tarjetas_p002.jpg',
  'Capi_Tarjetas_p004.jpg'
];

export const MAPAS_INITIAL_SAMPLE_FILES = [
  'Muestra_Mapas_p044_Pronombres_Personales.jpg',
  'Muestra_Mapas_p038_Oraciones_Cortas.jpg'
];

export const MAPAS_EXTRA_SAMPLE_FILES = [
  'Muestra_Mapas_p110_Preposiciones.jpg',
  'Muestra_Mapas_p150_Preguntas_en_Pasado.jpg'
];

export const MAPAS_PROMO_VALIDITY_MS = 5 * 3600 * 1000;
export const MAPAS_OFFER_DELAY_MIN_MS = 5 * 60 * 1000;
export const MAPAS_OFFER_DELAY_MAX_MS = 10 * 60 * 1000;
export const RECEIPT_FOLLOWUP_DELAY_MIN_MS = 10 * 60 * 1000;
export const RECEIPT_FOLLOWUP_DELAY_MAX_MS = 10 * 60 * 1000;

export const PRIVATE_MEDIA_IDS = new Set([
  'PROFESOR_CAPI_MAPAS_PROMO_COMPRADORES',
  'MAPAS_MENTALES_OFERTA_PRIVADA',
  'MAPAS_PROMO',
  'CAPI_MAPAS_OFERTA',
  'CAPI_MAPAS_MUESTRA',
  'MAPAS_P038',
  'MAPAS_P044',
  'MAPAS_P110',
  'MAPAS_P150',
  'MUESTRA_MAPAS_P038_ORACIONES_CORTAS',
  'MUESTRA_MAPAS_P044_PRONOMBRES_PERSONALES',
  'MUESTRA_MAPAS_P110_PREPOSICIONES',
  'MUESTRA_MAPAS_P150_PREGUNTAS_EN_PASADO'
]);

export const BLOCKED_INTERNAL_MEDIA_IDS = new Set([
  'VIDEO_CAPI_ORIGINAL',
  'PROFESOR_CAPI_AULA_PRIME_ORIGINAL_34S',
  'REF_ARTURO_VERA',
  'ARTURO_VERA_WHATSAPP_PIZARRA_SIN_AUDIO',
  'REF_MAJO',
  'MAJO_CONSEJOS_VENTAS_WHATSAPP',
  'REF_PATITAS',
  'REFERENCIA_COMPETENCIA_PROFESOR_PATITAS'
]);

export function normalizeSkuCode(raw = 'LIBRO_CAPI') {
  const up = String(raw || '').trim().toUpperCase();
  if (up === 'CAPI_MAPAS' || up === 'MAPAS_CAPI') return 'MAPAS_CAPI';
  if (up === 'PACK_WEB' || up === 'AP-CAPI-PACK' || up === 'PACK_COMPLETO_WEB' || up === 'WEB_PACK') return 'PACK_WEB';
  return 'LIBRO_CAPI';
}

export function toCatalogSku(raw = 'LIBRO_CAPI') {
  const norm = normalizeSkuCode(raw);
  if (norm === 'MAPAS_CAPI') return 'CAPI_MAPAS';
  if (norm === 'PACK_WEB') return 'PACK_WEB';
  return 'CAPI_LIBRO';
}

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

const catalog = loadCatalog();

export const SKUS = {
  LIBRO_CAPI: {
    sku: 'LIBRO_CAPI',
    catalogSku: 'CAPI_LIBRO',
    edition: '460-vigente',
    catalogVersion: catalog.version,
    name: 'Apuntes de Inglés del Profesor Capi (435 págs + 25 solucionario) + 200 tarjetas',
    shortName: 'Libro (460 págs) + 200 tarjetas',
    amountCents: catalog.productos.CAPI_LIBRO.precio_centimos,
    currency: 'PEN',
    deliveryKey: 'libroLink',
    requiresVerifiedBook: false
  },
  MAPAS_CAPI: {
    sku: 'MAPAS_CAPI',
    catalogSku: 'CAPI_MAPAS',
    edition: '301-vigente',
    catalogVersion: catalog.version,
    name: 'Mapas Mentales de Inglés Visual (301 págs)',
    shortName: 'Mapas Mentales (Promo S/6)',
    amountCents: catalog.productos.CAPI_MAPAS.oferta_centimos,
    originalAmountCents: catalog.productos.CAPI_MAPAS.precio_anterior_centimos,
    currency: 'PEN',
    deliveryKey: 'mapasLink',
    requiresVerifiedBook: true
  },
  PACK_WEB: {
    sku: 'PACK_WEB',
    catalogSku: 'PACK_WEB',
    edition: 'pack-web-4pdf',
    catalogVersion: catalog.version,
    name: 'Pack Completo de Inglés · Aula Prime (4 PDF: Libro 460 págs + Mapas 301 págs + Guía Express 12 págs + 200 tarjetas)',
    shortName: 'Pack Web (4 PDF · S/50)',
    amountCents: 5000,
    currency: 'PEN',
    deliveryKey: 'packWebLink',
    requiresVerifiedBook: false
  }
};

export const FIXED_RECEIPT_MESSAGES = {
  LEGIBLE: 'Gracias, ya recibí tu comprobante. Estoy verificando si corresponde al pedido. Te envío el acceso por aquí en cuanto quede confirmado.',
  LEGIBLE_MAPAS:
    'Gracias, ya recibí tu comprobante de los mapas 😊 Estoy revisando el abono y, apenas quede confirmado, te paso tu acceso por aquí.',
  FOLLOWUP_STILL_REVIEW:
    'Hola 😊 Te aviso con calma que tu comprobante sigue en revisión. En cuanto se valide el abono, te mando el material digital por aquí.',
  FOLLOWUP_STILL_REVIEW_MAPAS:
    'Hola 😊 Te aviso que tu comprobante de los mapas sigue en revisión. Apenas se valide el abono, te envío el PDF por aquí.',
  PAGO_TARDIO_MAPAS:
    'Recibí tu comprobante de los mapas 😊 Como la promoción de 5 horas ya había vencido, lo pasé a revisión con Aula Prime para verificar la hora exacta del abono antes de continuar.',
  SIN_CAPTURA: 'Gracias 😊 ¿Me podrías pasar la captura del comprobante por aquí para verificar el abono?',
  BORROSA: '¿Me podrías mandar una captura un poquito más clara donde se vea el monto, la fecha y el número de operación si aparece? 😊',
  NO_ES_PAGO: 'Recibí tu imagen 😊 Si es por una compra, mándame la captura del comprobante donde se vea el monto y la fecha de la operación.',
  REVISION: 'Tu comprobante quedó en revisión con Aula Prime para verificar los datos de la operación antes de enviarte el acceso.',
  PENDIENTE_TRANSITO: 'Todavía figura en proceso la transferencia. Apenas el abono aparezca confirmado, te mando tu material por aquí 😊',
  DOS_ORDENES: 'Veo que tienes dos pedidos abiertos. ¿Me confirmas a cuál corresponde esta captura (al libro o a los mapas)? 😊'
};

export const FIXED_BOOK_PAYMENT_MESSAGES = {
  QR: [
    '¡Claro! 😊 Son *S/10* por el libro digital ilustrado (435 páginas de contenido + 25 de solucionario y extras) y las *200 tarjetas de frases*.',
    '',
    'Puedes escanear el *QR de Yape* o yapear al *934 468 688*. Cuando lo hagas, envíame el comprobante por aquí para revisar el abono y mandarte tu acceso. 📩'
  ].join('\n'),
  NUMBER_FALLBACK: [
    '¡Claro! 😊 Son *S/10* por el libro y las *200 tarjetas de frases*.',
    '',
    'Puedes yapear al *934 468 688* y, cuando lo hagas, envíame el comprobante por aquí para revisar el abono y enviarte tu material. 📩'
  ].join('\n'),
  TWO_OPEN_ORDERS_CONFIRM:
    'Veo dos pedidos abiertos (*Apuntes del Profesor Capi · S/10* y *Mapas Mentales · S/6*). ¿Cuál deseas pagar ahora para pasarte el dato correcto? 😊'
};

export const FIXED_MAPAS_MESSAGES = {
  NOT_ELIGIBLE:
    '📚 Los *Mapas Mentales de Inglés Visual* son un complemento privado reservado para quienes ya compraron y recibieron los *Apuntes del Profesor Capi*. ¿Quieres que te muestre cinco páginas del libro para que lo conozcas por dentro? 😊',
  OTHER_NUMBER_REVIEW:
    'Entiendo 😊 Como los Mapas Mentales son solo para quienes ya compraron y recibieron el libro, voy a pedir al equipo de *Aula Prime* que verifique tu compra del otro número antes de habilitarte la promoción. ¿Me compartes el número con el que compraste para revisarlo rápido?',
  EXPIRED:
    '⏳ La promoción de 5 horas para los mapas ya terminó. Si hiciste el abono antes de que venciera, envíame tu comprobante por aquí y revisamos la hora exacta. 😊',
  SAMPLE_CAPTION:
    'Son esquemas ilustrados para repasar reglas y frases de inglés de un vistazo. 🧠 Aquí tienes dos páginas reales para que veas cómo se organizan.',
  PAYMENT_YAPE: [
    '¡Genial! 🙌 Tu pedido de los *Mapas Mentales de Inglés Visual* (301 páginas) es de *S/6*.',
    '',
    'Puedes usar el *QR de Yape* o yapear al *934 468 688*. Cuando lo hagas, envíame el comprobante por aquí para verificar el abono y pasarte el acceso. 📩'
  ].join('\n'),
  PAYMENT_YAPE_NUMBER: [
    '¡Genial! 🙌 Tu pedido de los *Mapas Mentales de Inglés Visual* (301 páginas) es de *S/6*.',
    '',
    '📲 Puedes yapear al *934 468 688* y enviarme el comprobante por aquí para verificar el abono y enviarte el PDF. 📩'
  ].join('\n'),
  AMBIGUOUS_CONFIRM:
    '😊 Para ayudarte mejor: ¿quieres ver primero dos páginas de muestra de los mapas o prefieres que te pase el QR de Yape para llevarlos por *S/6*?',
  DECLINE: '¡Perfecto, no te preocupes! 😊 Disfruta muchísimo tu libro y las tarjetas; si necesitas ayuda para abrir cualquier archivo, me escribes por aquí.'
};

export function buildMapasOfferMessage(expiresAt = 0, referenceTs = Date.now()) {
  const hasRealExpiry = Number.isFinite(Number(expiresAt)) && Number(expiresAt) > 0;
  const price = (SKUS.MAPAS_CAPI.amountCents / 100).toLocaleString('es-PE');
  const lines = [
    `Por tu compra, puedes sumar los *Mapas Mentales de Inglés Visual* por *S/${price}*. Son 301 páginas de esquemas para repasar vocabulario, gramática y tiempos verbales. Es opcional.`
  ];
  if (hasRealExpiry) {
    lines.push(
      '',
      `Esta oferta está disponible hasta *${formatPeruDateTime(expiresAt, referenceTs)}*. Si quieres ver cómo se organizan, puedes pedirme una muestra. 😊`
    );
  } else {
    lines.push('', 'Si quieres ver cómo se organizan, puedes pedirme una muestra. 😊');
  }
  return lines.join('\n');
}

export function buildDeliveryMessage(sku, accessLink) {
  const link = String(accessLink || '').trim();
  const normalized = normalizeSkuCode(sku);
  if (normalized === 'MAPAS_CAPI') {
    return [
      '✅ *Pago confirmado.* Aquí tienes tus *Mapas Mentales de Inglés Visual* (301 páginas en PDF). 🧠',
      '',
      'Toca este enlace y abre el archivo:',
      '{{ACCESO_MAPAS}}',
      '',
      'Si te pide permiso o no carga, escríbeme por aquí y te ayudo. 😊'
    ]
      .join('\n')
      .replace('{{ACCESO_MAPAS}}', link);
  }
  if (normalized === 'PACK_WEB') {
    return [
      '✅ *Pago confirmado.* Aquí tienes el acceso a tu *Pack Completo de Inglés de Aula Prime* (4 archivos PDF):',
      '',
      '📘 *Libro Apuntes de Inglés con el Profesor Capi* (460 páginas)',
      '🧠 *Inglés Visual · Mapas Mentales* (301 páginas)',
      '⚡ *Guía Express · Inglés esencial en 7 días* (12 páginas)',
      '🗂️ *No lo traduzcas, dilo · 200 tarjetas de frases* (102 páginas)',
      '',
      'Toca este enlace para abrir o descargar tus cuatro archivos:',
      '{{ACCESO_PACK_WEB}}',
      '',
      'Si te pide permiso o necesitas ayuda para descargar algún archivo, escríbeme por aquí y te ayudo. 😊'
    ]
      .join('\n')
      .replace('{{ACCESO_PACK_WEB}}', link);
  }
  return [
    '✅ *Pago confirmado.* Aquí tienes tus *Apuntes de Inglés del Profesor Capi* (435 páginas de contenido + 25 de solucionario y extras) y las *200 tarjetas de regalo* («No lo traduzcas, dilo»). 📘',
    '',
    'Toca este enlace y abre el archivo:',
    '{{ACCESO_LIBRO}}',
    '',
    '📂 Dentro verás dos carpetas: entra a *«El libro de inglés del Profesor Capi»* para abrir tu libro, y a *«El bono “No lo traduzcas, dilo”»* para ver tus 200 tarjetas. Si te pide permiso o no carga, escríbeme por aquí y te ayudo. 😊'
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

export function resetOrdersStoreCache() {
  cachedStore = null;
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

export function findOrderByCodeOrRef(ref = '') {
  const clean = String(ref || '').trim().toUpperCase();
  if (!clean) return null;
  const store = loadOrdersStore();
  return (
    store.orders.find(
      (o) =>
        String(o.code || '').toUpperCase() === clean ||
        String(o.externalRef || '').toUpperCase() === clean
    ) || null
  );
}

let cachedSqliteMod = undefined;
function getSqliteSync() {
  if (cachedSqliteMod !== undefined) return cachedSqliteMod;
  cachedSqliteMod = null;
  return null;
}
import('node:sqlite')
  .then((mod) => {
    cachedSqliteMod = mod?.DatabaseSync || null;
  })
  .catch(() => {
    cachedSqliteMod = null;
  });

function normalizeExternalOrderStatus(rawStatus = '') {
  const st = String(rawStatus || '').trim().toLowerCase();
  if (st === 'approved' || st === 'confirmado' || st === 'paid') return 'CONFIRMADO';
  if (st === 'en_revision' || st === 'in_review') return 'EN_REVISION';
  if (st === 'draft' || st === 'pending' || st === 'pendiente') return 'PENDIENTE';
  if (st === 'rejected' || st === 'expired' || st === 'revertido') return 'CERRADO';
  return 'PENDIENTE';
}

export function lookupWebOrderReference(ref = '', { webOrderLookup = null, webDbPath = '' } = {}) {
  const cleanRef = String(ref || '').trim().toUpperCase();
  if (!cleanRef || !/^AP-[A-Z0-9-]{4,40}$/.test(cleanRef)) {
    return { found: false, invalidFormat: true, reference: cleanRef };
  }

  // 1. Injected lookup (used in deterministic local tests or custom connectors)
  if (typeof webOrderLookup === 'function') {
    const ext = webOrderLookup(cleanRef);
    if (ext && ext.found !== false) {
      return {
        found: true,
        source: ext.source || 'web_lookup',
        reference: String(ext.reference || cleanRef).toUpperCase(),
        sku: normalizeSkuCode(ext.sku || 'PACK_WEB'),
        amountCents: Number.isInteger(ext.amountCents ?? ext.totalCentimos) ? (ext.amountCents ?? ext.totalCentimos) : SKUS.PACK_WEB.amountCents,
        currency: String(ext.currency || 'PEN').toUpperCase(),
        paymentStatus: normalizeExternalOrderStatus(ext.paymentStatus || ext.status),
        deliveryStatus: ext.deliveryStatus || '',
        ownerJid: ext.ownerJid || ext.jid || ''
      };
    }
    if (ext && ext.found === false) {
      return { found: false, reference: cleanRef };
    }
  }

  // 2. Local bot orders store (matches existing bot or mirrored web order)
  const local = findOrderByCodeOrRef(cleanRef);
  if (local) {
    return {
      found: true,
      source: 'local_orders',
      reference: cleanRef,
      sku: normalizeSkuCode(local.sku),
      amountCents: Number(local.amountCents) || SKUS.PACK_WEB.amountCents,
      currency: local.currency || 'PEN',
      paymentStatus: local.paymentStatus || 'PENDIENTE',
      deliveryStatus: local.deliveryStatus || 'SIN_ENVIAR',
      ownerJid: local.jid || '',
      order: local
    };
  }

  // 3. Optional local web checkout SQLite DB (read-only, zero PII fields)
  const dbPathCandidate = String(webDbPath || process.env.AULA_WEB_DB_PATH || '').trim();
  const DatabaseSync = getSqliteSync();
  if (dbPathCandidate && DatabaseSync && fs.existsSync(dbPathCandidate)) {
    let db = null;
    try {
      db = new DatabaseSync(dbPathCandidate, { readOnly: true });
      const row = db
        .prepare('SELECT reference, sku, currency, total_centimos, status FROM orders WHERE UPPER(reference) = ?')
        .get(cleanRef);
      if (row) {
        return {
          found: true,
          source: 'web_sqlite',
          reference: String(row.reference).toUpperCase(),
          sku: normalizeSkuCode(row.sku || 'PACK_WEB'),
          amountCents: Number(row.total_centimos) || SKUS.PACK_WEB.amountCents,
          currency: String(row.currency || 'PEN').toUpperCase(),
          paymentStatus: normalizeExternalOrderStatus(row.status),
          deliveryStatus: row.status === 'approved' ? 'ENTREGADO' : 'SIN_ENVIAR',
          ownerJid: ''
        };
      }
    } catch {
      // Ignore read errors gracefully; treat as unverified
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  return { found: false, reference: cleanRef };
}

export function findOpenOrdersByJid(jid) {
  return getOrdersByJid(jid).filter((o) => o.paymentStatus === 'PENDIENTE' || o.paymentStatus === 'EN_REVISION');
}

export function findPaymentReviewByJid(jid, { sku } = {}) {
  return findOpenOrdersByJid(jid).find((order) =>
    order.firstReceiptAt > 0 && (!sku || order.sku === normalizeSkuCode(sku))
  ) || null;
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
  const prospectChat = getChatByJid(jid);
  const activeProspectOffer = hasActiveProspectMapsOffer(prospectChat, config, now);
  const mapsOfferExpiresAt = Number(deliveredLibro?.mapsOfferExpiresAt) ||
    (activeProspectOffer ? Number(prospectChat.crm.outreach.prospectMapsOfferExpiresAt) || 0 : 0);
  const mapsOfferAlreadySent = mapsOfferSentAt > 0;
  const mapsOfferExpired = Boolean(mapsOfferExpiresAt > 0 && now > mapsOfferExpiresAt);
  const mapsOfferActive = Boolean(mapsOfferExpiresAt > 0 && now <= mapsOfferExpiresAt);

  return {
    eligible: Boolean((deliveredLibro || activeProspectOffer) && !hasAnyAccessIssue && mapasResourceReady),
    canOfferPromoPrice: Boolean((deliveredLibro || activeProspectOffer) && !hasAnyAccessIssue && mapasResourceReady && !mapsOfferExpired),
    activeProspectOffer,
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
  allowAfterExpiryForReview = false,
  allowExpiredForReceiptReview = false,
  externalRef = '',
  customAmountCents = null,
  sourceChannel = ''
}) {
  const allowExpiredReview = Boolean(allowAfterExpiryForReview || allowExpiredForReceiptReview);
  sku = normalizeSkuCode(sku);
  const skuMeta = SKUS[sku];
  if (!skuMeta) return { ok: false, error: 'SKU inválido.' };
  const cleanExternalRef = String(externalRef || '').trim().toUpperCase();

  let promoExpiresAt = 0;
  if (sku === 'MAPAS_CAPI') {
    const elig = canAccessMapasOffer(jid, config, now);
    if (elig.alreadyBoughtMapas) {
      return { ok: true, reused: true, alreadyPaid: true, order: elig.mapasOrder };
    }
    const hasOpenMapas = Boolean(
      elig.mapasOrder && (elig.mapasOrder.paymentStatus === 'PENDIENTE' || elig.mapasOrder.paymentStatus === 'EN_REVISION')
    );
    if (!elig.hasDeliveredLibro && !elig.activeProspectOffer && !hasOpenMapas) {
      return { ok: false, error: 'MAPAS_NOT_ELIGIBLE', message: FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE };
    }
    if (!elig.mapasResourceReady) {
      return {
        ok: false,
        error: 'MAPAS_RESOURCE_MISSING',
        message: 'El acceso privado de los Mapas Mentales está en preparación. Aula Prime te avisará en cuanto quede disponible.'
      };
    }
    promoExpiresAt = Number(elig.mapasOrder?.promoExpiresAt) || elig.mapsOfferExpiresAt || 0;
    if (promoExpiresAt > 0 && now > promoExpiresAt && !allowExpiredReview) {
      return { ok: false, error: 'MAPAS_PROMO_EXPIRED', message: FIXED_MAPAS_MESSAGES.EXPIRED };
    }
  }

  const store = loadOrdersStore();
  if (cleanExternalRef) {
    const byRef = store.orders.find(
      (o) => String(o.code || '').toUpperCase() === cleanExternalRef || String(o.externalRef || '').toUpperCase() === cleanExternalRef
    );
    if (byRef) {
      if (byRef.jid !== jid) {
        return {
          ok: false,
          error: 'REF_OWNERSHIP_MISMATCH',
          message: 'Ese código de pedido figura asociado a otro chat. Un asesor de Aula Prime puede ayudarte a verificarlo.'
        };
      }
      if (byRef.paymentStatus === 'CONFIRMADO') {
        return { ok: true, reused: true, alreadyPaid: true, order: byRef };
      }
      if (chatName) byRef.chatName = chatName;
      if (phone) byRef.phoneMasked = maskPhone(phone, jid);
      byRef.updatedAt = now;
      persistStore(store);
      return { ok: true, reused: true, order: byRef };
    }
  }

  const existing = store.orders.find(
    (o) => o.jid === jid && o.sku === sku && (o.paymentStatus === 'PENDIENTE' || o.paymentStatus === 'EN_REVISION')
  );
  if (existing) {
    if (chatName) existing.chatName = chatName;
    if (phone) existing.phoneMasked = maskPhone(phone, jid);
    if (cleanExternalRef && !existing.externalRef) {
      existing.externalRef = cleanExternalRef;
    }
    if (sku === 'MAPAS_CAPI' && !existing.promoExpiresAt && promoExpiresAt > 0) {
      existing.promoExpiresAt = promoExpiresAt;
    }
    existing.updatedAt = now;
    persistStore(store);
    return { ok: true, reused: true, order: existing };
  }

  store.seq = (Number(store.seq) || 1000) + 1;
  const code = cleanExternalRef || `AP-${store.seq}`;
  const finalAmountCents =
    Number.isInteger(customAmountCents) && customAmountCents > 0 ? customAmountCents : skuMeta.amountCents;
  const order = {
    id: `ord_${now}_${store.seq}`,
    code,
    externalRef: cleanExternalRef,
    sourceChannel: sourceChannel || (sku === 'PACK_WEB' ? 'web' : 'whatsapp'),
    jid,
    chatName: chatName || maskPhone(phone, jid),
    phoneMasked: maskPhone(phone, jid),
    sku: skuMeta.sku,
    catalogVersion: skuMeta.catalogVersion,
    productName: skuMeta.name,
    amountCents: finalAmountCents,
    currency: skuMeta.currency,
    paymentMethod,
    paymentStatus: 'PENDIENTE', // PENDIENTE | EN_REVISION | CONFIRMADO | REVERTIDO
    deliveryStatus: 'SIN_ENVIAR', // SIN_ENVIAR | EN_COLA | ENVIADO | ENTREGADO | ERROR
    deliveryMsgId: '',
    deliveryAttemptMsgId: '',
    deliveryAttemptCount: 0,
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
    paymentAlert: null,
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
        detail: `Importe esperado: S/ ${(finalAmountCents / 100).toFixed(2)}`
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
  const cents = Number(amountCents);
  const statusCode = String(status || '').trim().toUpperCase();
  if (!Number.isInteger(cents) || cents <= 0 || !['ABONADO', 'PENDIENTE', 'REVERTIDO'].includes(statusCode)) {
    return { ok: false, error: 'Indica el importe en céntimos y un estado de movimiento válido.' };
  }
  const uniqueKey = cleanRef ? `${source}|${cleanAcc}|${cleanRef}` : '';

  if (uniqueKey) {
    const dup = store.movements.find((m) => m.uniqueKey === uniqueKey);
    if (dup) {
      if (dup.status === 'PENDIENTE' && statusCode !== 'PENDIENTE' && !dup.reconciledOrderId &&
          dup.amountCents === cents && dup.currency === String(currency || 'PEN').toUpperCase()) {
        dup.status = statusCode;
        dup.receivedAt = Number(receivedAt) || Date.now();
        pushAudit(store, { type: 'movement_status_changed', movementId: dup.id, status: statusCode });
        persistStore(store);
        return { ok: true, movement: dup };
      }
      return { ok: false, duplicate: true, movement: dup, error: 'Este movimiento ya fue registrado.' };
    }
  }

  const movement = {
    id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    source,
    receiverAccount: cleanAcc,
    txRef: cleanRef,
    uniqueKey,
    amountCents: cents,
    currency: String(currency || 'PEN').toUpperCase(),
    status: statusCode,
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

function matchesOfficialMovement(movement, order, reference, config) {
  if (!reference || !movement || !order || movement.reconciledOrderId) return false;
  const payment = resolveAuthorizedPaymentDetails(config);
  const accounts = [payment.yapeNumber, ...(payment.transferVerified ? [payment.backupTransferAccount, payment.backupTransferCci] : [])]
    .map((account) => String(account || '').replace(/[^\dA-Za-z]/g, ''))
    .filter(Boolean);
  return movement.status === 'ABONADO' && movement.txRef?.toUpperCase() === reference &&
    movement.currency === order.currency && movement.amountCents === order.amountCents &&
    accounts.includes(movement.receiverAccount);
}

function closePaymentReview(order, now) {
  order.receiptFollowUpScheduledAt = 0;
  if (order.paymentAlert && !order.paymentAlert.closedAt) order.paymentAlert.closedAt = now;
}

function confirmOrderWithMovement(store, order, movement, { actor, method, origin, now }) {
  movement.reconciledOrderId = order.id;
  order.paymentStatus = 'CONFIRMADO';
  order.matchedMovementId = movement.id;
  order.reconciledTxRef = movement.txRef;
  order.validatedBy = actor;
  order.verificationMethod = method;
  order.confirmedAt = now;
  closePaymentReview(order, now);
  for (const receipt of store.receipts) {
    if (receipt.jid !== order.jid || receipt.orderId || receipt.ocrStatus !== 'DOS_ORDENES' ||
        receipt.ocr?.referencia_visible?.toUpperCase() !== movement.txRef?.toUpperCase()) continue;
    receipt.orderId = order.id;
    order.receiptIds ||= [];
    order.receiptIds.push(receipt.id);
    if (receipt.paymentAlert) receipt.paymentAlert.closedAt = now;
  }
  if (order.deliveryStatus === 'SIN_ENVIAR') order.deliveryStatus = 'EN_COLA';
  addOrderTimeline(order, 'payment_confirmed', `Pago confirmado por ${actor}`, `Ref: ${movement.txRef} · S/ ${(order.amountCents / 100).toFixed(2)}`);
  pushAudit(store, { type: 'payment_confirmed', orderId: order.id, movementId: movement.id, actor });
  persistStore(store);
  recordSalesEvent({
    kind: 'payment_confirmed', jid: order.jid, messageId: order.id, action: method, at: now,
    sku: toCatalogSku(order.sku), amountCents: order.amountCents, origin
  });
}

export function reconcilePendingReceiptByMovement(movement, config = {}) {
  const store = loadOrdersStore();
  const reference = movement?.txRef?.toUpperCase();
  if (!reference || movement.reconciledOrderId) return null;

  const matchingOrderIds = new Set(store.receipts.filter((receipt) => {
    if (!['LEGIBLE', 'MULTIPLES_ABONOS', 'PAGO_TARDIO_MAPAS'].includes(receipt.ocrStatus)) return false;
    if (String(receipt.ocr?.referencia_visible || '').toUpperCase() !== reference) return false;
    const order = store.orders.find((item) => item.id === receipt.orderId && ['PENDIENTE', 'EN_REVISION'].includes(item.paymentStatus));
    return order && matchesOfficialMovement(movement, order, reference, config) &&
      (receipt.ocrAmountCents === null || receipt.ocrAmountCents === order.amountCents) &&
      (!order.promoExpiresAt || Number(movement.receivedAt) <= order.promoExpiresAt);
  }).map((receipt) => receipt.orderId));
  if (matchingOrderIds.size !== 1) return null;
  if (store.movements.some((entry) => entry.txRef?.toUpperCase() === reference && entry.reconciledOrderId)) return null;
  const [orderId] = matchingOrderIds;
  const order = getOrderById(orderId);
  confirmOrderWithMovement(store, order, movement, {
    actor: movement.source || 'registro receptor', method: 'registro_receptor', origin: 'bot', now: Date.now()
  });
  return order;
}

export function getReceiptByMessageId(jid, msgId) {
  if (!msgId) return null;
  return loadOrdersStore().receipts.find((receipt) => receipt.jid === jid && receipt.msgId === msgId) || null;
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
  allowDestinationSuffixes = [],
  now = Date.now()
}) {
  const store = loadOrdersStore();
  const imageHash = Buffer.isBuffer(imageBuffer) && imageBuffer.length
    ? createHash('sha256').update(imageBuffer).digest('hex')
    : '';
  const existingReceipt = getReceiptByMessageId(jid, msgId) ||
    (imageHash && store.receipts.find((receipt) => receipt.jid === jid && receipt.imageHash === imageHash));
  if (existingReceipt) {
    return {
      ok: true, duplicate: true, duplicateReceipt: true, receipt: existingReceipt,
      order: existingReceipt.orderId ? getOrderById(existingReceipt.orderId) : null,
      classification: existingReceipt.ocrStatus, autoConfirmed: false, replyText: ''
    };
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

  const cleanRef = normalizedOcr.referencia_visible?.toUpperCase() || '';
  const dupMovement = cleanRef
    ? store.movements.find((movement) => movement.txRef?.toUpperCase() === cleanRef && movement.reconciledOrderId)
    : null;
  const previousOrder = dupMovement ? getOrderById(dupMovement.reconciledOrderId) : null;
  if (previousOrder?.jid === jid) {
    return {
      ok: true, duplicate: true, duplicateReceipt: true, order: previousOrder,
      classification: 'DUPLICADA', autoConfirmed: false, replyText: ''
    };
  }

  // Store receipt images only in the operator area, never in the media library.
  let imageFile = '';
  if (imageHash) {
    ensureReceiptsDir();
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    imageFile = `rcpt_${now}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
    fs.writeFileSync(path.join(RECEIPTS_DIR, imageFile), imageBuffer);
  }

  // Determine candidate open order(s) for this chat
  const openOrders = findOpenOrdersByJid(jid);
  if (openOrders.length >= 2) {
    const rcpt = {
      id: `rcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderId: '',
      jid,
      chatName: chatName || maskPhone(phone, jid),
      msgId,
      imageFile,
      imageHash,
      createdAt: now,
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

  const elig = canAccessMapasOffer(jid, config, now);

  // If no open order exists yet, create a separate PACK_WEB / LIBRO_CAPI / MAPAS_CAPI order matching chat context
  let order = openOrders[0] || null;
  const chatForReceipt = getChatByJid(jid);
  const isWebContext = chatForReceipt?.crm?.effectiveMode === 'web_support' || Boolean(chatForReceipt?.crm?.webOrderRef);
  const hasPaidPackWeb = getOrdersByJid(jid).some((o) => normalizeSkuCode(o.sku) === 'PACK_WEB' && o.paymentStatus === 'CONFIRMADO');
  if (!order && !isNonPayment && !dupMovement) {
    if (isWebContext && !hasPaidPackWeb) {
      const created = createOrReuseOpenOrder({
        jid,
        chatName,
        phone,
        sku: 'PACK_WEB',
        paymentMethod: normalizedOcr.tipo || 'yape',
        config,
        now,
        externalRef: chatForReceipt?.crm?.webOrderRef || ''
      });
      if (created.ok) order = created.order;
    } else if (elig.eligible && !elig.alreadyBoughtMapas && (ocrAmountCents === SKUS.MAPAS_CAPI.amountCents || elig.activeProspectOffer)) {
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
    } else if (!elig.hasPaidLibro && !elig.alreadyBoughtMapas) {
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
    const candidates = store.movements.filter((movement) => matchesOfficialMovement(movement, order, cleanRef, config));
    if (candidates.length === 1) {
      const candidateMov = candidates[0];
      // For Mapas with 5h expiry: verify the official movement timestamp happened BEFORE expiry!
      if (mapasPromoExpiresAt > 0 && Number(candidateMov.receivedAt || 0) > mapasPromoExpiresAt) {
        classification = 'PAGO_TARDIO_MAPAS';
        reason = `Movimiento ${candidateMov.txRef || candidateMov.id} abonado tras el vencimiento de 5h (${formatPeruDateTime(mapasPromoExpiresAt, now)}). Derivado a revisión humana.`;
        replyText = FIXED_RECEIPT_MESSAGES.PAGO_TARDIO_MAPAS;
      } else {
        matchedMovement = candidateMov;
        confirmOrderWithMovement(store, order, matchedMovement, {
          actor: matchedMovement.source || 'registro receptor', method: 'registro_receptor', origin: 'bot', now
        });
        autoConfirmed = true;
        classification = 'CONCILIADO_AUTO';
        reason =
          receiptArrivedAfterExpiry && mapasPromoExpiresAt > 0
            ? `Abono realizado dentro de las 5h de vigencia (${matchedMovement.source} · ref ${matchedMovement.txRef || matchedMovement.id}); se conserva S/6.`
            : `Abono único conciliado (${matchedMovement.source} · ref ${matchedMovement.txRef || matchedMovement.id}).`;
      }
    } else if (candidates.length > 1) {
      classification = 'MULTIPLES_ABONOS';
      reason = `Existen ${candidates.length} movimientos con la misma referencia: requiere revisión humana.`;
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
    imageHash,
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
    if (!isNonPayment && !autoConfirmed && order.paymentStatus === 'PENDIENTE') {
      order.paymentStatus = 'EN_REVISION';
    }
    if (!isNonPayment && !order.firstReceiptAt) {
      order.firstReceiptAt = now;
      if (!autoConfirmed) {
        order.receiptFollowUpScheduledAt = now + RECEIPT_FOLLOWUP_DELAY_MIN_MS;
        addOrderTimeline(order, 'receipt_followup_scheduled', 'Alerta de pago a los 10 minutos de la primera captura',
          `Programada para ${formatPeruDateTime(order.receiptFollowUpScheduledAt, now)}`);
      }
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
  note = '',
  autoDeliver = true
}) {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return { ok: false, error: 'Orden no encontrada.' };
  if (order.paymentStatus === 'CONFIRMADO') {
    return { ok: true, alreadyConfirmed: true, order };
  }
  if (order.paymentStatus === 'REVERTIDO') return { ok: false, error: 'La orden tiene un reverso registrado.' };

  const cleanRef = String(txRef || '').trim().toUpperCase();
  const cleanAcc = String(receiverAccount || resolveAuthorizedPaymentDetails().yapeNumber).replace(/[^\dA-Za-z]/g, '');
  if (cleanRef) {
    const usedElsewhere = store.movements.find(
      (m) => m.txRef && m.txRef.toUpperCase() === cleanRef && m.reconciledOrderId && m.reconciledOrderId !== order.id
    );
    if (usedElsewhere) {
      return {
        ok: false,
        duplicate: true,
        errorCode: 'TX_REF_ALREADY_USED',
        error: `La referencia "${cleanRef}" ya fue utilizada en otro pedido (${usedElsewhere.reconciledOrderId}).`
      };
    }
  }

  // Match existing unreconciled movement by txRef or create operator-verified movement
  const candidates = cleanRef ? store.movements.filter((movement) =>
    movement.txRef?.toUpperCase() === cleanRef && !movement.reconciledOrderId
  ) : [];
  const validCandidates = candidates.filter((movement) => movement.status === 'ABONADO' &&
    movement.amountCents === order.amountCents && movement.currency === order.currency && movement.receiverAccount === cleanAcc);
  if (candidates.length && validCandidates.length !== 1) {
    return { ok: false, error: 'El movimiento registrado debe coincidir con la cuenta receptora, el importe y la moneda del pedido, y figurar abonado.' };
  }
  let movement = validCandidates[0] || null;

  if (!movement) {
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
  }

  order.deliveryOnHold = !autoDeliver;
  confirmOrderWithMovement(store, order, movement, {
    actor: operatorName, method: source || 'operador', origin: 'operator', now: Date.now()
  });
  return { ok: true, order, movement };
}

export function reserveOrderDelivery(orderId, providerId) {
  const store = loadOrdersStore();
  const order = getOrderById(orderId);
  if (!order || order.paymentStatus !== 'CONFIRMADO' || ['ENVIADO', 'ENTREGADO'].includes(order.deliveryStatus)) return null;
  order.deliveryStatus = 'EN_COLA';
  order.deliveryOnHold = false;
  order.deliveryAttemptMsgId ||= providerId;
  order.deliveryAttemptCount = (Number(order.deliveryAttemptCount) || 0) + 1;
  order.deliveryLastAttemptAt = Date.now();
  order.deliveryRetryAt = order.deliveryLastAttemptAt + 60000;
  persistStore(store);
  return order;
}

export function markOrderDeliverySent(orderId, msgId = '', isResend = false) {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId);
  if (!order || order.paymentStatus !== 'CONFIRMADO') return null;
  if (isResend) {
    order.resendCount = (order.resendCount || 0) + 1;
    addOrderTimeline(order, 'delivery_resent', `Reenvío #${order.resendCount} enviado`, msgId ? `Msg: ${msgId}` : '');
    pushAudit(store, { type: 'delivery_resent', orderId: order.id, resendCount: order.resendCount });
  } else {
    if (order.deliveryStatus === 'ENTREGADO') return order;
    order.deliveryStatus = 'ENVIADO';
    order.deliveryAcceptedAt = Date.now();
    order.deliveryRetryAt = 0;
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
  const order = store.orders.find((o) => o.paymentStatus === 'CONFIRMADO' &&
    o.deliveryStatus !== 'ENTREGADO' && (o.deliveryMsgId === msgId || o.deliveryAttemptMsgId === msgId));
  if (!order) return null;
  const now = Date.now();
  order.deliveryStatus = 'ENTREGADO';
  order.deliveryMsgId = msgId;
  order.deliveryAcceptedAt ||= now;
  order.deliveryRetryAt = 0;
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
  if (!order || order.paymentStatus !== 'CONFIRMADO') return null;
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
  if (!order || order.paymentStatus !== 'CONFIRMADO' || ['ENVIADO', 'ENTREGADO'].includes(order.deliveryStatus)) return null;
  order.deliveryStatus = 'ERROR';
  order.deliveryRetryAt = Date.now() + 60000;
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
  if (!order || !['PENDIENTE', 'EN_REVISION'].includes(order.paymentStatus)) return null;
  if (!order.receiptFollowUpSentAt) {
    order.receiptFollowUpSentAt = Date.now();
    addOrderTimeline(order, 'receipt_followup_sent', 'Seguimiento de comprobante ejecutado', outcome);
    pushAudit(store, { type: 'receipt_followup_sent', orderId: order.id, outcome });
    persistStore(store);
  }
  return order;
}

function buildPaymentAlert(receivedAt, now) {
  return {
    openedAt: now,
    assignedTo: String(process.env.AULA_PRIME_PAYMENT_QUEUE_OWNER || '').trim() || 'Aula Prime · Pagos',
    elapsedMsAtOpen: now - receivedAt,
    closedAt: 0
  };
}

export function openDuePaymentReviewAlerts(now = Date.now()) {
  const store = loadOrdersStore();
  const overdueOrders = store.orders.filter((order) => !order.paymentAlert && order.firstReceiptAt > 0 &&
    ['PENDIENTE', 'EN_REVISION'].includes(order.paymentStatus) && now >= order.firstReceiptAt + RECEIPT_FOLLOWUP_DELAY_MIN_MS);
  const ambiguousReceipts = store.receipts.filter((receipt) => receipt.ocrStatus === 'DOS_ORDENES' &&
    !receipt.orderId && !receipt.paymentAlert && now >= receipt.createdAt + RECEIPT_FOLLOWUP_DELAY_MIN_MS);
  for (const order of overdueOrders) {
    order.paymentAlert = buildPaymentAlert(order.firstReceiptAt, now);
    addOrderTimeline(order, 'payment_review_alert', 'Alerta de comprobante pendiente', order.paymentAlert.assignedTo);
    pushAudit(store, { type: 'payment_review_alert', orderId: order.id, assignedTo: order.paymentAlert.assignedTo });
  }
  for (const receipt of ambiguousReceipts) {
    receipt.paymentAlert = buildPaymentAlert(receipt.createdAt, now);
    pushAudit(store, { type: 'payment_review_alert', receiptId: receipt.id, assignedTo: receipt.paymentAlert.assignedTo });
  }
  const alertsOpened = overdueOrders.length + ambiguousReceipts.length;
  if (alertsOpened) persistStore(store);
  return alertsOpened;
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
      now >= Number(o.mapsOfferScheduledAt) &&
      now <= Number(o.deliveredAt) + MAPAS_OFFER_DELAY_MAX_MS + 15000
  );
  const dueReceiptFollowUps = store.orders.filter(
    (o) =>
      (o.paymentStatus === 'EN_REVISION' || o.paymentStatus === 'PENDIENTE') &&
      Number(o.receiptFollowUpScheduledAt) > 0 &&
      !Number(o.receiptFollowUpSentAt) &&
      now >= Math.max(Number(o.receiptFollowUpScheduledAt), Number(o.firstReceiptAt) + RECEIPT_FOLLOWUP_DELAY_MIN_MS)
  );
  const dueDeliveries = store.orders.filter((order) => order.paymentStatus === 'CONFIRMADO' && !order.deliveryOnHold &&
    ['EN_COLA', 'ERROR'].includes(order.deliveryStatus) && now >= (Number(order.deliveryRetryAt) || 0));
  return { dueMapasOffers, dueReceiptFollowUps, dueDeliveries };
}

export function markOrderPaymentInReview(orderId, reason = 'Cliente indicó que ya realizó el pago') {
  const store = loadOrdersStore();
  const order = store.orders.find((o) => o.id === orderId || o.code === orderId);
  if (!order) return null;
  if (order.paymentStatus === 'CONFIRMADO' || order.paymentStatus === 'REVERTIDO') return order;
  order.paymentStatus = 'EN_REVISION';
  addOrderTimeline(order, 'payment_review_requested', 'Pedido en revisión de abono', reason);
  pushAudit(store, { type: 'payment_review_requested', orderId: order.id, reason });
  persistStore(store);
  return order;
}

export function getProductStageProjectionByJid(jid) {
  const orders = getOrdersByJid(jid);
  const libroOrders = orders.filter((o) => normalizeSkuCode(o.sku) === 'LIBRO_CAPI');
  const mapasOrders = orders.filter((o) => normalizeSkuCode(o.sku) === 'MAPAS_CAPI');
  const packWebOrders = orders.filter((o) => normalizeSkuCode(o.sku) === 'PACK_WEB');

  const resolveSkuStatus = (list) => {
    if (!list.length) return { status: 'none', label: '', amountCents: 0, orderCode: '' };
    const paidDelivered = list.find((o) => o.paymentStatus === 'CONFIRMADO' && (o.deliveryStatus === 'ENTREGADO' || o.deliveryStatus === 'ENVIADO'));
    if (paidDelivered) {
      return {
        status: 'venta_exitosa',
        label: paidDelivered.deliveryStatus === 'ENTREGADO' ? 'Venta exitosa' : 'Pagado · Enviado',
        amountCents: paidDelivered.amountCents,
        orderCode: paidDelivered.code,
        deliveredAt: paidDelivered.deliveredAt || 0,
        paidAt: paidDelivered.confirmedAt || 0
      };
    }
    const paid = list.find((o) => o.paymentStatus === 'CONFIRMADO');
    if (paid) {
      return {
        status: 'pago_confirmado',
        label: 'Pago confirmado (entrega pend.)',
        amountCents: paid.amountCents,
        orderCode: paid.code,
        paidAt: paid.confirmedAt || 0
      };
    }
    const inRev = list.find((o) => o.paymentStatus === 'EN_REVISION');
    if (inRev) {
      return { status: 'pago_por_conciliar', label: 'Pago por conciliar', amountCents: inRev.amountCents, orderCode: inRev.code };
    }
    const pending = list.find((o) => o.paymentStatus === 'PENDIENTE');
    if (pending) {
      return { status: 'cotizado', label: 'Cotizado', amountCents: pending.amountCents, orderCode: pending.code };
    }
    const rev = list.find((o) => o.paymentStatus === 'REVERTIDO');
    if (rev) {
      return { status: 'revertido', label: 'Revertido', amountCents: rev.amountCents, orderCode: rev.code };
    }
    return { status: 'none', label: '', amountCents: 0, orderCode: '' };
  };

  const libro = resolveSkuStatus(libroOrders);
  let mapas = resolveSkuStatus(mapasOrders);
  if (mapas.status === 'none') {
    const offeredLibro = libroOrders.find(
      (o) => Number(o.mapsOfferSentAt) > 0 && (!Number(o.mapsOfferExpiresAt) || Date.now() <= Number(o.mapsOfferExpiresAt))
    );
    if (offeredLibro) {
      mapas = {
        status: 'cotizado',
        label: 'Oferta Mapas S/6 cotizada',
        amountCents: SKUS.MAPAS_CAPI.amountCents,
        orderCode: ''
      };
    }
  }
  const packWeb = resolveSkuStatus(packWebOrders);
  const verifiedTotalCents =
    (libro.status === 'venta_exitosa' || libro.status === 'pago_confirmado' ? libro.amountCents : 0) +
    (mapas.status === 'venta_exitosa' || mapas.status === 'pago_confirmado' ? mapas.amountCents : 0) +
    (packWeb.status === 'venta_exitosa' || packWeb.status === 'pago_confirmado' ? packWeb.amountCents : 0);

  return {
    CAPI_LIBRO: libro,
    CAPI_MAPAS: mapas,
    PACK_WEB: packWeb,
    hasPaidLibro: libro.status === 'venta_exitosa' || libro.status === 'pago_confirmado',
    hasPaidMapas: mapas.status === 'venta_exitosa' || mapas.status === 'pago_confirmado',
    hasPaidPackWeb: packWeb.status === 'venta_exitosa' || packWeb.status === 'pago_confirmado',
    verifiedTotalCents
  };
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
  if (!order || !['CONFIRMADO', 'REVERTIDO'].includes(order.paymentStatus)) return null;
  if (order.paymentStatus === 'REVERTIDO') return order;
  order.paymentStatus = 'REVERTIDO';
  order.revertedAt = Date.now();
  closePaymentReview(order, order.revertedAt);
  if (order.matchedMovementId) {
    const mov = store.movements.find((m) => m.id === order.matchedMovementId);
    if (mov) mov.status = 'REVERTIDO';
  }
  addOrderTimeline(order, 'payment_reverted', 'Pago marcado como REVERTIDO', reason);
  pushAudit(store, { type: 'payment_reverted', orderId: order.id, reason });
  persistStore(store);
  recordSalesEvent({
    kind: 'payment_reversed', jid: order.jid, messageId: order.id, at: order.revertedAt,
    sku: toCatalogSku(order.sku), amountCents: order.amountCents, origin: 'operator'
  });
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

  // Include every order that was ever paid in range (even if later reversed) for gross + deduct reversals cleanly in net
  const paidEvents = store.orders.filter(
    (o) => (o.paymentStatus === 'CONFIRMADO' || (o.paymentStatus === 'REVERTIDO' && o.confirmedAt > 0)) && inRange(o.confirmedAt || o.createdAt)
  );
  const confirmedOrders = store.orders.filter(
    (o) => o.paymentStatus === 'CONFIRMADO' && inRange(o.confirmedAt || o.createdAt)
  );
  const revertedOrders = store.orders.filter(
    (o) => o.paymentStatus === 'REVERTIDO' && inRange(o.revertedAt || o.updatedAt || o.createdAt)
  );
  const reviewOrders = store.orders.filter((o) => o.paymentStatus === 'EN_REVISION');
  const now = Date.now();
  const paymentAlerts = reviewOrders.filter((order) => order.paymentAlert && !order.paymentAlert.closedAt)
    .map((order) => ({
      orderId: order.id, code: order.code, sku: toCatalogSku(order.sku), assignedTo: order.paymentAlert.assignedTo,
      openedAt: order.paymentAlert.openedAt,
      elapsedMinutes: Math.floor(Math.max(now - order.firstReceiptAt, order.paymentAlert.elapsedMsAtOpen) / 60000)
    }));
  for (const receipt of store.receipts) {
    if (receipt.orderId || !receipt.paymentAlert || receipt.paymentAlert.closedAt) continue;
    const alert = receipt.paymentAlert;
    paymentAlerts.push({ receiptId: receipt.id, assignedTo: alert.assignedTo, openedAt: alert.openedAt,
      elapsedMinutes: Math.floor(Math.max(now - receipt.createdAt, alert.elapsedMsAtOpen) / 60000) });
  }
  const pendingDeliveryOrders = store.orders.filter(
    (o) => o.paymentStatus === 'CONFIRMADO' && ['SIN_ENVIAR', 'EN_COLA', 'ERROR'].includes(o.deliveryStatus)
  );
  const successfulSalesOrders = confirmedOrders.filter(
    (o) => o.deliveryStatus === 'ENTREGADO' || o.deliveryStatus === 'ENVIADO'
  );
  const libroSales = confirmedOrders.filter((o) => normalizeSkuCode(o.sku) === 'LIBRO_CAPI');
  const mapasSales = confirmedOrders.filter((o) => normalizeSkuCode(o.sku) === 'MAPAS_CAPI');

  const grossPaidRevenueCents = paidEvents.reduce((s, o) => s + (o.amountCents || 0), 0);
  const confirmedRevenueCents = confirmedOrders.reduce((s, o) => s + (o.amountCents || 0), 0);
  const revertedAmountCents = revertedOrders.reduce((s, o) => s + (o.amountCents || 0), 0);
  const netRevenueCents = Math.max(0, grossPaidRevenueCents - revertedAmountCents);
  const libroRevenueCents = libroSales.reduce((s, o) => s + (o.amountCents || 0), 0);
  const mapasRevenueCents = mapasSales.reduce((s, o) => s + (o.amountCents || 0), 0);
  const uniqueBuyersSet = new Set(confirmedOrders.map((o) => o.jid));

  // Mapas offer conversion: unique buyers who received offer in range -> % who paid Mapas (always showing denominator!)
  const offeredBuyers = new Set(
    store.orders
      .filter((o) => normalizeSkuCode(o.sku) === 'LIBRO_CAPI' && o.mapsOfferSentAt && inRange(o.mapsOfferSentAt))
      .map((o) => o.jid)
  );
  const convertedBuyers = new Set(
    store.orders
      .filter((o) => normalizeSkuCode(o.sku) === 'MAPAS_CAPI' && o.paymentStatus === 'CONFIRMADO' && (offeredBuyers.has(o.jid) || inRange(o.confirmedAt || o.createdAt)))
      .map((o) => o.jid)
  );
  const denom = Math.max(offeredBuyers.size, convertedBuyers.size);
  const mapasConversionPct = denom ? Math.round((convertedBuyers.size / denom) * 100) : 0;

  // Daily series grouped by America/Lima date
  const dayMap = new Map();
  for (const o of confirmedOrders) {
    const key = toLimaDateKey(o.confirmedAt || o.createdAt);
    const cur = dayMap.get(key) || { date: key, count: 0, revenueCents: 0, buyers: new Set() };
    cur.count += 1;
    cur.revenueCents += o.amountCents || 0;
    cur.buyers.add(o.jid);
    dayMap.set(key, cur);
  }
  const dailySeries = [...dayMap.values()]
    .map((d) => ({ date: d.date, count: d.count, revenueCents: d.revenueCents, uniqueBuyers: d.buyers.size }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // Customers & purchases rollup (1 buyer with 2 orders = 1 row with S/16 total & 2 orders)
  const buyersMap = new Map();
  for (const o of store.orders) {
    if (o.paymentStatus !== 'CONFIRMADO' && o.paymentStatus !== 'EN_REVISION' && o.paymentStatus !== 'REVERTIDO') continue;
    const cur = buyersMap.get(o.jid) || {
      jid: o.jid,
      chatName: o.chatName,
      phoneMasked: o.phoneMasked,
      paidOrdersCount: 0,
      netCents: 0,
      hasLibro: false,
      hasMapas: false,
      hasAccessIssue: false,
      lastOrderAt: 0,
      orders: []
    };
    if (o.paymentStatus === 'CONFIRMADO') {
      cur.paidOrdersCount++;
      cur.netCents += o.amountCents || 0;
      if (normalizeSkuCode(o.sku) === 'LIBRO_CAPI') cur.hasLibro = true;
      if (normalizeSkuCode(o.sku) === 'MAPAS_CAPI') cur.hasMapas = true;
    }
    if (o.hasAccessIssue) cur.hasAccessIssue = true;
    cur.lastOrderAt = Math.max(cur.lastOrderAt, o.confirmedAt || o.createdAt || 0);
    cur.orders.push({
      code: o.code,
      sku: o.sku,
      catalogSku: toCatalogSku(o.sku),
      amountCents: o.amountCents,
      paymentStatus: o.paymentStatus,
      deliveryStatus: o.deliveryStatus,
      confirmedAt: o.confirmedAt || 0,
      deliveredAt: o.deliveredAt || 0,
      validatedBy: o.validatedBy || o.verificationMethod || ''
    });
    buyersMap.set(o.jid, cur);
  }
  const customersSummary = [...buyersMap.values()].sort((a, b) => b.lastOrderAt - a.lastOrderAt);

  const pendingReceipts = store.receipts
    .filter((r) => {
      const ord = store.orders.find((o) => o.id === r.orderId);
      return !ord || ord.paymentStatus !== 'CONFIRMADO';
    })
    .slice(0, 40);

  return {
    rangeKey,
    rangeLabel: bounds.label,
    rangeStartLima: bounds.start > 0 ? new Date(bounds.start - 5 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16) : 'Inicio',
    countedUntilLima: new Date(Date.now() - 5 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16),
    grossPaidRevenueCents,
    confirmedRevenueCents,
    netRevenueCents,
    libroRevenueCents,
    mapasRevenueCents,
    paidOrdersCount: confirmedOrders.length,
    uniqueBuyersCount: uniqueBuyersSet.size,
    successfulSalesCount: successfulSalesOrders.length,
    reviewOrdersCount: reviewOrders.length,
    paymentAlerts,
    pendingDeliveryCount: pendingDeliveryOrders.length,
    libroSalesCount: libroSales.length,
    mapasSalesCount: mapasSales.length,
    revertedCount: revertedOrders.length,
    revertedAmountCents,
    mapasOfferSentBuyers: denom,
    mapasConvertedBuyers: convertedBuyers.size,
    mapasConversionPct,
    mapasDenominatorLabel: `${convertedBuyers.size} de ${denom}`,
    dailySeries,
    customersSummary,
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
