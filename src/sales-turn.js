import { createHash } from 'node:crypto';
import { loadCatalog, loadMediaRegistry } from './knowledge.js';

export const WEB_PACK_FILES = Object.freeze([
  {
    id: 'libro',
    title: 'Libro Apuntes de Inglés con el Profesor Capi',
    pages: 460,
    fileName: 'Apuntes de Inglés - Profesor Capi (460 Páginas) - Aula Prime.pdf'
  },
  {
    id: 'mapas',
    title: 'Inglés Visual · Mapas Mentales',
    pages: 301,
    fileName: 'Inglés Visual Premium - Aula Prime.pdf'
  },
  {
    id: 'guia',
    title: 'Guía Express · Inglés esencial en 7 días',
    pages: 12,
    fileName: 'Aula_Prime_Guia_Express_Ingles_7_Dias_Profesor_Capi.pdf'
  },
  {
    id: 'tarjetas',
    title: 'No lo traduzcas, dilo · 200 tarjetas de frases',
    pages: 102,
    fileName: 'Inglés Visual Premium - Profesor Capi.pdf(1).pdf'
  }
]);

export const SALES_COPY = {
  intro: '¡Hola! 😊 Los Apuntes de Inglés del Profesor Capi te ayudan a empezar desde cero, con explicaciones en español y ejercicios ilustrados.',
  directGreeting: '¡Hola! 😊 Los Apuntes de Inglés del Profesor Capi te ayudan a empezar desde cero, con explicaciones en español y ejercicios ilustrados. ¿Te muestro unas páginas para que veas cómo es por dentro?',
  sampleQuestion: '¿Te muestro unas páginas para que veas cómo es por dentro?',
  samples: 'Aquí tienes 5 páginas reales del libro 📘 Puedes comparar cómo se explica la gramática y ver un ejemplo para pedir comida en inglés.',
  cards: 'Con las tarjetas practicas frases para conversar, trabajar o pedir en un restaurante. Primero intenta decir la frase en inglés, luego mira la respuesta y repite las que te cuestan. Aquí te muestro tres ejemplos de las 200 tarjetas incluidas.',
  paymentQuestion: 'Si te sirve este formato, ¿te paso los datos de Yape?',
  audio: 'El material de Aula Prime viene en PDF y no incluye audios. Entiendo que necesitas escuchar el inglés para practicar.',
  fallback: 'Puedo ayudarte con el contenido del libro, las muestras o el estado de tu pedido. ¿Qué te gustaría consultar?',
  webDoubtGreeting: '¡Hola! 😊 Claro, te ayudo. ¿Tu duda es sobre qué incluye el pack, cómo pagar o cómo descargarlo?',
  webDoubtFollowUp: '¿Quieres pagarlo con Yape o te ayudo con alguna otra duda?',
  webDisambiguate: '¡Hola! 😊 ¿Tienes una duda sobre el pack o quieres continuar un pago por Yape?',
  callbackAskTime: '¡Claro! 😊 Ya avisé a un asesor de Aula Prime para que te llame. ¿En qué horario te viene mejor recibir la llamada? Si prefieres, también puedes avanzar o completar tu compra por este chat.'
};

export const AFFIRMATIVE = /^(si|si deseo|si quiero|si me interesa|si por favor|si claro|si gracias|claro|dale|va|por favor|ok si|okey si|bueno si|si pasamelo|pasamelo|si mandame|si enviame|si con yape|con yape)$/;
export const SAMPLE_REQUEST = /\b(muestras?|muestrame|muestreme|muestralo|quiero ver|a ver|las cinco|las 5|cinco paginas|5 paginas|ver (?:las |unas |algunas )?paginas|ver (?:el )?libro|verlo por dentro)\b/;
export const YAPE_NUMBER_REQUEST = /\b(numero (?:de yape|para yapear|de pago)|(?:a )?que numero (?:yapeo|pago|transfiero)|dame el numero|pasame el numero|pasa el numero|por numero|no (?:me )?carga el qr|no puedo escanear|no escanea|sin qr|yape para pagar)\b/;
export const AUDIO_NEEDED = /\b((?:busco|necesito|quiero|requiero|solo quiero|solo necesito|prefiero) (?:un (?:curso|libro) con |material con |los )?audios?|con audio por favor|solo me sirve (?:con )?audio|sin audio no me sirve)\b/;
export const CALLBACK_REQUEST = /\b(me puedes llamar|me pueden llamar|puedes llamarme|pueden llamarme|me llamas|me llaman|llamame|llamenme|quiero una llamada|prefiero llamada|prefiero que me llamen|autorizo que me llamen|hablar por llamada|hablar por telefono|coordinar una llamada|una llamada por favor)\b/;
export const PAYMENT_CLAIM_REGEX = /\b(ya pague|ya yapee|ya transferi|ya hice el pago|ya deposite|ya cancele|ya realice el pago|ya realize el pago)\b/;

export function soles(cents) {
  return `S/${(Number(cents) / 100).toFixed(2).replace(/\.00$/, '')}`;
}

export function bookPrice() {
  return soles(loadCatalog().productos.CAPI_LIBRO.precio_centimos);
}

export function isSampleRequest(norm = '') {
  if (!SAMPLE_REQUEST.test(norm)) return false;
  if (/\bquiero ver (?:el |tu )?(?:qr|yape|precio|costo|monto|numero|pedido|estado|comprobante)\b/.test(norm)) {
    return false;
  }
  return true;
}

export function detectCallbackRequest(norm = '') {
  return CALLBACK_REQUEST.test(String(norm || ''));
}

export function extractPreferredSchedule(rawText = '', norm = '') {
  const raw = String(rawText || '').trim();
  const n = String(norm || '').trim();
  const timeMatch = raw.match(/\b((?:hoy|mañana|manana|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)?\s*(?:a partir de las?|despu[eé]s de las?|antes de las?|entre las?|a las?)\s*\d{1,2}(?::\d{2})?(?:\s*(?:y|a|-)\s*\d{1,2}(?::\d{2})?)?\s*(?:am|pm|a\.?\s*m\.?|p\.?\s*m\.?|de la mañana|de la manana|de la tarde|de la noche)?)\b/i);
  if (timeMatch?.[1]) return timeMatch[1].trim();
  const clockMatch = raw.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.?\s*m\.?|p\.?\s*m\.?))\b/i);
  if (clockMatch?.[1]) return clockMatch[1].trim();
  const windowMatch = n.match(/\b((?:hoy |manana )?(?:en la manana|por la manana|en la tarde|por la tarde|en la noche|por la noche|al mediodia|mediodia|ahora mismo|ahora))\b/);
  if (windowMatch?.[1]) return windowMatch[1].trim();
  return '';
}

export function detectWebIngress(combinedText = '', norm = '') {
  const raw = String(combinedText || '').trim();
  const n = String(norm || '').trim();
  if (!n) return null;

  const validRefMatch = raw.match(/\b(AP-[A-Z0-9]{4,24}(?:-[A-Z0-9]{2,16})?)\b/i);
  const reference = validRefMatch ? validRefMatch[1].toUpperCase() : '';
  const explicitRefTokenMatch = raw.match(/\b(?:mi\s+pedido\s+es|pedido|referencia|c[oó]digo(?:\s+de\s+pedido)?)\s*(?:es|:|#)?\s*([\[A-Za-z0-9_\]-]{2,40})/i);
  const rawRefToken = reference || (explicitRefTokenMatch ? explicitRefTokenMatch[1].replace(/[.,;!?]+$/, '') : '');
  const claimsAlreadyPaid = PAYMENT_CLAIM_REGEX.test(n);
  const mentionsMercadoPago = /\b(mercado pago|mercadopago|mpago)\b/.test(n);
  const isStaticWebYape =
    /\b(vengo de la web|web de aula prime)\b/.test(n) &&
    /\b(pagar|yape)\b/.test(n) &&
    !reference &&
    !/\bmi pedido es\b/.test(n);

  const mentionsCheckout =
    /\b(vengo del checkout|checkout de aula prime|pagar el pack con yape|pagar s ?50 (?:por el pack|con yape))\b/.test(n) ||
    Boolean(reference) ||
    (mentionsMercadoPago && claimsAlreadyPaid) ||
    (/\bmi pedido es\b/.test(n) && /\b(yape|pack|checkout|aula prime|web|pagar|mercado pago)\b/.test(n)) ||
    (/\b(vengo de la web|web de aula prime)\b/.test(n) && /\b(pagar|yape|checkout|mi pedido|referencia)\b/.test(n));

  if (mentionsCheckout) {
    const strippedCheckout = n
      .replace(/\b(hola|buenas|buenos dias|buenas tardes|buenas noches|vengo del checkout de aula prime|vengo del checkout|vengo de la web de aula prime|vengo de la web|quiero pagar s ?50 por el pack del profesor capi con yape|quiero pagar el pack con yape|quiero pagar con yape|ya pague el pack por mercado pago|me ayudan a confirmar el acceso|mi pedido es|pedido|referencia|por favor|gracias)\b/g, ' ')
      .replace(/\bap [a-z0-9 ]{3,30}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      kind: 'web_yape',
      channel: mentionsMercadoPago ? 'mercadopago' : 'yape',
      isStaticWebYape,
      reference,
      rawRefToken,
      claimsAlreadyPaid,
      isEdited: Boolean(strippedCheckout.length > 3 || claimsAlreadyPaid)
    };
  }

  const mentionsWebDoubt =
    /\b(vengo de la web|web de aula prime|duda sobre el pack|sobre el pack de ingles|pack de ingles|pack completo|cuatro archivos|4 archivos|cuatro pdf|4 pdf|guia express)\b/.test(n);

  if (mentionsWebDoubt) {
    const strippedDoubt = n
      .replace(/\b(hola|buenas|buenos dias|buenas tardes|buenas noches|vengo de la web de aula prime|vengo de la web|tengo una duda sobre el pack de ingles|tengo una duda sobre el pack|tengo una duda|me pueden ayudar|me puedes ayudar|pueden ayudarme|por favor|gracias)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const hasSpecificTopic =
      strippedDoubt.length >= 4 ||
      /\b(incluye|trae|contiene|paginas|archivos|pdf|precio|cuesta|cuanto|vale|pagar|pago|yape|descarg|celular|imprimir|imprimible|correo|audio|clases|nivel|basico|cero|mapas|tarjetas|guia|funciona|garantia|tiempo|acceso|entrega)\b/.test(n);
    return {
      kind: 'web_duda',
      isEdited: hasSpecificTopic,
      specificDoubt: hasSpecificTopic ? raw : ''
    };
  }

  return null;
}

export function resolveEffectiveBotMode({ config = {}, chat = null, webIngress = null, orders = [] } = {}) {
  if (webIngress?.kind === 'web_yape' || webIngress?.kind === 'web_duda') {
    return 'web_support';
  }
  if (Array.isArray(orders) && orders.some((o) => o.sku === 'PACK_WEB')) {
    return 'web_support';
  }
  if (Array.isArray(orders) && orders.some((o) => o.sku === 'LIBRO_CAPI' || o.sku === 'MAPAS_CAPI')) {
    return 'direct_sales';
  }
  if (chat?.crm?.effectiveMode === 'web_support' || chat?.crm?.effectiveMode === 'direct_sales') {
    return chat.crm.effectiveMode;
  }
  return config?.botMode === 'web_support' ? 'web_support' : 'direct_sales';
}

export function buildWebPackIncludesSummary(packAmount = 'S/50') {
  return [
    `El *Pack Completo de Inglés de Aula Prime* (${packAmount} PEN en un solo pago) incluye *4 archivos PDF* descargables:`,
    '',
    '📘 *Libro Apuntes de Inglés con el Profesor Capi* (460 páginas)',
    '🧠 *Inglés Visual · Mapas Mentales* (301 páginas)',
    '⚡ *Guía Express · Inglés esencial en 7 días* (12 páginas)',
    '🗂️ *No lo traduzcas, dilo · 200 tarjetas de frases* (102 páginas)',
    '',
    'Los cuatro archivos ya vienen incluidos juntos, se abren en celular o computadora y se pueden imprimir.'
  ].join('\n');
}

export function buildWebDoubtReply(norm = '', { packAmount = 'S/50' } = {}) {
  const n = String(norm || '');
  const asksDownload = /\b(descarg|abrir|celular|computadora|pc|tablet|imprimir|imprimible|formato|pdf|correo|donde llega|como llega|entrega|acceso)\b/.test(n);
  const asksPay = /\b(como pago|como pagar|metodo|metodos|yape|tarjeta|google pay|transferencia|un solo pago|mensualidad|cuotas)\b/.test(n);
  const asksPrice = /\b(cuanto|precio|costo|vale|monto|total)\b/.test(n);
  const asksIncludes = /\b(incluye|trae|contiene|que viene|que trae|que incluye|archivos|mapas|tarjetas|guia|paginas|que es)\b/.test(n);
  const asksAudioOrLive = /\b(audio|audios|clases en vivo|profesor en vivo|certificado|c1)\b/.test(n);
  const asksLevel = /\b(nivel|cero|principiante|basico|intermedio|a1|a2|b1|sirve para)\b/.test(n);

  const parts = [];
  if (asksAudioOrLive) {
    parts.push(`Para ser totalmente claros, el *Pack Completo de Aula Prime* (${packAmount} PEN en un solo pago) consta de *4 archivos PDF descargables* (Libro de 460 págs, Mapas Mentales de 301 págs, Guía Express de 12 págs y «No lo traduzcas, dilo · 200 tarjetas de frases» de 102 págs). No incluye audios, clases en vivo ni certificado C1.`);
  } else if (asksIncludes || (!asksDownload && !asksPay && !asksLevel && asksPrice)) {
    parts.push(buildWebPackIncludesSummary(packAmount));
  } else {
    if (asksPrice) {
      parts.push(`El *Pack Completo de Aula Prime* (los 4 archivos PDF: Libro de 460 págs, Mapas Mentales de 301 págs, Guía Express de 12 págs y «No lo traduzcas, dilo · 200 tarjetas de frases») cuesta *${packAmount} PEN en un solo pago*, sin mensualidades.`);
    }
    if (asksDownload) {
      parts.push('Los *4 archivos PDF* se descargan en tu celular, tablet o computadora y también puedes imprimirlos cuando quieras. El acceso se habilita una sola vez apenas se confirma el pago.');
    }
    if (asksPay) {
      parts.push(`Es un solo pago de *${packAmount} PEN* (sin mensualidades). Puedes pagarlo con *Yape* directamente por este chat o desde el checkout de la web, y al enviarnos el comprobante validamos tu abono para darte acceso a los cuatro materiales.`);
    }
    if (asksLevel) {
      parts.push('Está diseñado para empezar desde cero (bases de *A1*) y practicar situaciones cotidianas de *A2* (viajes, comida, trabajo y conversación) con explicaciones en español y mapas visuales.');
    }
    if (parts.length === 0) {
      parts.push(buildWebPackIncludesSummary(packAmount));
    }
  }

  parts.push(SALES_COPY.webDoubtFollowUp);
  return parts.join('\n\n');
}

export function sampleSteps({ cardsOnly = false } = {}) {
  const { secuencias } = loadMediaRegistry();
  const book = cardsOnly ? [] : [
    { block: 'libro', text: SALES_COPY.samples },
    ...secuencias.libro_5.map((asset) => ({ block: 'libro', asset }))
  ];
  const cards = secuencias.tarjetas_demostracion;
  return [...book,
    { block: 'tarjetas', text: SALES_COPY.cards },
    ...cards.map((asset, index) => index === cards.length - 1
      ? { block: 'tarjetas', asset, text: SALES_COPY.paymentQuestion, question: 'payment', anchor: !cardsOnly }
      : { block: 'tarjetas', asset })
  ];
}

export function identifySalesSteps(jid, incomingId, action, steps) {
  const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').toUpperCase();
  return steps.map((step, index) => ({
    ...step,
    blockId: digest(jid, incomingId, action, step.block).slice(0, 24),
    id: `3EB0${digest(jid, incomingId, action, step.block, step.asset || 'text', index).slice(0, 18)}`
  }));
}

export function isSafeSalesModelText(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  const commands = /send\s*[_-]?\s*(?:images?|video)|orderIntent|crmMeta|availableMedia|<\/?(?:crm|action|tool|asset)|\b(?:instrucciones internas|siguiente acci[oó]n interna)\b/iu;
  const placeholders = /```|\[\[|\]\]|\{\{|\}\}|\$\{|[\[<{]\s*(?:cliente|nombre|enlace|importe|tel[eé]fono|n[uú]mero|precio|hora|link|variable)\b[^\]}>\n]*[\]}>]/iu;
  const assetsAndLinks = /\b(?:libro|capi|tarjetas|mapas)_p\d+|\b(?:pago_qr_yape|video_capi_demo|libro_que_incluye|acceso_(?:libro\w*|mapas))\b|[\p{L}\d_-]+\.(?:jpe?g|png|webp|mp4|pdf)\b|\bhttps?:\/\/|\b(?:drive|docs)\.google\.com\b/iu;
  return !commands.test(text) && !placeholders.test(text) && !assetsAndLinks.test(text);
}
