import { createHash } from 'node:crypto';
import { loadCatalog, loadMediaRegistry } from './knowledge.js';

export const SALES_COPY = {
  intro: '¡Hola! 😊 Soy de Aula Prime. Los Apuntes del Profesor Capi te ayudan a empezar inglés desde cero con explicaciones en español y ejercicios ilustrados.',
  sampleQuestion: '¿Quieres ver las páginas de muestra?',
  samples: 'Aquí tienes 5 páginas reales del libro 📘 Puedes comparar cómo se explica la gramática y ver un ejemplo para pedir comida en inglés.',
  cards: 'Con las tarjetas practicas frases para conversar, trabajar o pedir en un restaurante. Primero intenta decir la frase en inglés, luego mira la respuesta y repite las que te cuestan. Aquí te muestro tres ejemplos de las 200 tarjetas incluidas.',
  paymentQuestion: 'Si te sirve este formato, ¿te paso los datos de Yape?',
  audio: 'El material de Aula Prime viene en PDF y no incluye audios. Entiendo que necesitas escuchar el inglés para practicar.',
  fallback: 'Puedo ayudarte con el contenido del libro, las muestras o el estado de tu pedido. ¿Qué te gustaría consultar?'
};

export const AFFIRMATIVE = /^(si|si deseo|si quiero|si me interesa|si por favor|si claro|si gracias|claro|dale|va|por favor|ok si|okey si|bueno si|si pasamelo|pasamelo|si mandame|si enviame)$/;
export const SAMPLE_REQUEST = /\b(muestras?|muestrame|muestreme|muestralo|a ver|las cinco|las 5|cinco paginas|5 paginas|ver (?:las |unas |algunas )?paginas|ver (?:el )?libro|verlo por dentro)\b/;
export const YAPE_NUMBER_REQUEST = /\b(numero (?:de yape|para yapear|de pago)|(?:a )?que numero (?:yapeo|pago|transfiero)|dame el numero|pasame el numero|pasa el numero|por numero|no (?:me )?carga el qr|no puedo escanear|no escanea|sin qr|yape para pagar)\b/;
export const AUDIO_NEEDED = /\b((?:busco|necesito|quiero|requiero|solo quiero|solo necesito|prefiero) (?:un (?:curso|libro) con |material con |los )?audios?|con audio por favor|solo me sirve (?:con )?audio|sin audio no me sirve)\b/;

export function soles(cents) {
  return `S/${(Number(cents) / 100).toFixed(2).replace(/\.00$/, '')}`;
}

export function bookPrice() {
  return soles(loadCatalog().productos.CAPI_LIBRO.precio_centimos);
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
