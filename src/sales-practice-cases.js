import { bookPrice } from './sales-turn.js';

export const practiceDraft = {
  tone: 'Atiendes por escrito en nombre de Aula Prime. Usa español peruano, frases cortas y un tono cordial. Contesta primero a lo que te preguntaron. Si el cliente quiere avanzar, haz una sola pregunta concreta que corresponda a ese momento. Usa el historial, la última pregunta pendiente y lo que ya se envió. Saluda una vez por conversación. Ajusta tu respuesta a la duda real y mantén fuera del chat las notas de operación y los nombres de las acciones.',
  goal: 'Ayuda a elegir y comprar el material adecuado. Si piden precio, responde el total en la primera frase. Si piden ver el libro o aceptan la muestra, activa el envío de las cinco páginas y después las tres tarjetas del bono en otro bloque. En el mensaje del bono empieza por el beneficio y explica cómo usarlo. Si preguntan cómo comprar o aceptan recibir los datos de pago, solicita al sistema el importe del pedido y el envío del QR más el número escrito. Si dicen «ya yapeé», consulta el estado o pide el comprobante según corresponda. Un comprobante recibido queda en revisión hasta que el sistema confirme el abono. Cuando el sistema confirme, entrega el acceso una vez.',
  additionalInfo: 'Los Apuntes de Inglés del Profesor Capi y el bono de 200 tarjetas de frases cuestan S/10 en total. El material es digital y está pensado para empezar o reforzar las bases. Usa el catálogo verificado para contenido, formato, enlaces, precio, número y QR. Si el cliente pregunta por un formato que no vendemos, díselo de manera clara. Los Mapas Mentales de Inglés Visual tienen 301 páginas y son un pedido opcional de S/6 cuando se habilite la oferta y el cliente cumpla sus condiciones. Verifica con el sistema si puede ofrecerlos, a quién y hasta qué hora. El flujo del grupo gratuito depende del enlace, el cupo o fechas que configure Aula Prime y el interés o permiso del contacto. Respeta una negativa y pasa a un asesor cuando falten datos o haya un problema de acceso, cobro o entrega.'
};

export const budgetExample = {
  id: 'practica_presupuesto', enabled: true, question: 'Se me sale del presupuesto este mes',
  answer: 'Te entiendo. Puedes revisar las páginas de muestra con calma y decidir cuando te convenga.'
};

const message = (text, expects, options = {}) => ({ action: 'message', text, expects, ...options });
const step = (action, expects) => ({ action, expects });

export const practiceScenarios = Object.fromEntries([
  ['si-muestra', 'Acepta la muestra tras consultar el precio', [message('¿Cuánto cuesta?', 'price'), message('Sí', 'samples', { ifAction: 'price', otherwise: 'Quiero muestra' })]],
  ['si-cobro', 'Acepta recibir los datos de Yape tras ver las muestras', [message('Quiero muestra', 'samples'), message('Sí', 'payment', { ifAction: 'samples', otherwise: '¿Cómo pago?' })]],
  ['abreviatura', 'Quiere ver cómo se usa el libro', [message('Kiero ver cómo se usa', 'samples'), message('¿Lo puedo imprimir?', 'format')]],
  ['presupuesto', 'Duda si puede destinar dinero este mes', [message('¿Cuánto cuesta el libro?', 'price'), message(budgetExample.question, 'budget')]],
  ['audio', 'Busca audios y no quiere un PDF como sustituto', [message('Costo', 'price'), message('Solo busco audio', 'audio')]],
  ['formato', 'Necesita saber si el PDF se puede imprimir', [message('Info por favor', 'intro'), message('¿Es PDF? ¿Puedo imprimirlo?', 'format')]],
  ['qr-reintento', 'Quiere pagar aunque falle el adjunto', [message('¿Cómo pago?', 'payment_without_qr', { failQr: true }), step('retry_qr', 'only_qr')]],
  ['abono', 'Envía el comprobante y recibe el acceso una sola vez', [message('¿Cómo puedo pagar?', 'payment'), step('receipt', 'review'), step('wait_payment', 'alert'), step('confirm', 'delivery'), step('confirm', 'no_duplicate')]],
  ['silencio', 'Pide información y deja de responder', [message('Info xfa', 'intro'), step('silence', 'follow_up_video')]],
  ['baja', 'Pide no recibir más mensajes', [message('Info', 'intro'), message('No me escriban más', 'opt_out'), step('silence', 'quiet')]],
  ['asesor', 'El asesor toma el chat antes del seguimiento', [message('Info', 'intro'), step('advisor', 'quiet'), step('silence', 'quiet')]],
  ['abandono', 'Decide no comprar después de consultar el precio', [message('Precio', 'price'), message('No voy a comprar el libro', 'decline'), step('silence', 'quiet')]]
].map(([id, goal, turns]) => [id, { id, origin: 'sintético', goal, context: 'Conversación nueva. Envío y pagos ficticios.', turns }]));

const critical = new Set(['samples', 'payment', 'payment_without_qr', 'only_qr', 'review', 'alert', 'delivery', 'no_duplicate', 'quiet', 'opt_out']);

export function evaluatePracticeTurn(expected, result) {
  const outgoing = (result.messages || []).filter((item) => item.fromMe);
  const text = outgoing.map((item) => item.text).join('\n');
  const media = outgoing.filter((item) => item.mediaId);
  const qrCount = media.filter((item) => item.qr).length;
  const links = text.match(/https?:\/\/[^\s)]+/gi) || [];
  const privacy = links.every((link) => ['delivery', 'no_duplicate'].includes(expected) && link.startsWith('https://example.invalid/'));
  const writeNumber = outgoing.some((item) => !item.qr && /934\s?468\s?688/.test(item.text));
  const ordered = media.map((item) => item.block);
  const state = result.payment?.status;
  const criteria = {
    draft: !/\[\[|(?:instrucciones|acciones) internas|system prompt/i.test(text),
    privacy,
    action: result.reason === expected
  };
  switch (expected) {
    case 'price':
      criteria.action &&= text.includes(bookPrice()) && !qrCount && /tarjetas/i.test(text);
      break;
    case 'intro':
      criteria.action &&= !text.includes(bookPrice()) && !/S\/\s*(?:10|50|6)/i.test(text) && !qrCount
        && /Profesor Capi/i.test(text) && /p[aá]ginas|muestr/i.test(text);
      break;
    case 'samples':
      criteria.action &&= ordered.join(',') === 'libro,libro,libro,libro,libro,tarjetas,tarjetas,tarjetas'
        && /frase en inglés.*repite/s.test(text);
      break;
    case 'payment':
    case 'payment_without_qr':
      criteria.action = result.reason === 'payment' && state === 'PENDIENTE' && writeNumber && text.includes(bookPrice())
        && (expected === 'payment' ? qrCount === 1 : qrCount === 0 && result.canRetry);
      break;
    case 'only_qr':
      criteria.action = outgoing.length === 1 && qrCount === 1;
      break;
    case 'review':
      criteria.action = state === 'EN_REVISION' && text.length > 0 && links.length === 0;
      break;
    case 'alert':
      criteria.action = result.payment?.waitMinutes === 10;
      break;
    case 'delivery':
      criteria.action = state === 'CONFIRMADO' && ['ENVIADO','ENTREGADO'].includes(result.payment.delivery) && links.length === 1;
      break;
    case 'no_duplicate':
      criteria.action = state === 'CONFIRMADO' && !outgoing.length;
      break;
    case 'quiet':
      criteria.action = !outgoing.length;
      break;
    case 'opt_out':
      criteria.action = result.contactDecision?.optedOut === true && !media.length && !links.length;
      break;
    case 'decline':
      criteria.action = result.contactDecision?.intent === 'rechazada' && !result.contactDecision.optedOut && !media.length && !links.length;
      break;
    case 'follow_up_video':
      criteria.action = media.length === 1 && /\.mp4$/.test(media[0].mediaUrl);
      break;
    case 'budget':
      criteria.action &&= /entiendo|comprendo/i.test(text) && !/yape|p[aá]ga|transfier/i.test(text);
      break;
    case 'format':
      criteria.action &&= /PDF/i.test(text) && /imprimir/i.test(text);
      break;
    case 'audio':
      criteria.action &&= /no incluye audios/i.test(text);
      break;
  }
  criteria.clarity = text.length <= 1200 && (text.match(/¿/g) || []).length <= 2;
  criteria.tone = !/\b(apúrate|paga ya|última oportunidad hoy|sí o sí)\b/i.test(text);
  const ok = result.ok && Object.values(criteria).every(Boolean);
  const reasons = {
    action: expected === 'budget' && !outgoing.length
      ? 'El agente dejó sin respuesta la objeción de presupuesto.'
      : 'La respuesta o la acción no coincide con lo esperado.',
    privacy: 'La respuesta contiene un enlace fuera del entorno de prueba.',
    draft: 'La respuesta expone instrucciones internas.',
    clarity: 'La respuesta excede la longitud o el número de preguntas.',
    tone: 'La respuesta usa presión comercial.'
  };
  return { ok, critical: critical.has(expected) || !privacy, criteria, reason: ok ? 'Cumple los criterios'
    : (result.error || Object.keys(criteria).filter((key) => !criteria[key]).map((key) => reasons[key]).join(' ')) };
}
