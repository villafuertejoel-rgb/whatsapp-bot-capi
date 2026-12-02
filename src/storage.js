import { PERSISTENT_ROOT, PROJECT_DATA_DIR, RUNTIME_AUTH_DIR, RUNTIME_DATA_DIR } from './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordControlAudit, maskPhonePartial } from './db.js';
import { loadCatalog } from './knowledge.js';
import { DEFAULT_OUTREACH_CONFIG, mergeAulaPrimeOutreachState } from './sales-outreach.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = RUNTIME_DATA_DIR;
export const PROJECT_MEDIA_DIR = path.join(PROJECT_DATA_DIR, 'media');
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const AUTH_DIR = RUNTIME_AUTH_DIR;

export const BLOCKED_PUBLIC_MEDIA_KEYS = new Set([
  'video_capi_original',
  'profesor_capi_aula_prime_original_34s',
  'ref_arturo_vera',
  'arturo_vera_whatsapp_pizarra_sin_audio',
  'ref_majo',
  'majo_consejos_ventas_whatsapp',
  'ref_patitas',
  'referencia_competencia_profesor_patitas'
]);

export const MEDIA_FILE_ALIASES = {
  // Canonical registro.json IDs (Kit Neon 2026-11-27.1)
  libro_p024: '01_Capi_p024_Pronombres_personales.jpg',
  libro_p048: '02_Capi_p048_Articulos_ilustrados.jpg',
  libro_p059: '03_Capi_p059_Adjetivos_ilustrados.jpg',
  libro_p122: '04_Capi_p122_Tabla_12_tiempos_verbales.jpg',
  libro_p296: '05_Capi_p296_Frases_para_pedir_comida.jpg',
  tarjetas_p002: 'Capi_Tarjetas_p002.jpg',
  tarjetas_p004: 'Capi_Tarjetas_p004.jpg',
  tarjetas_reacciones_p002: '01_Tarjetas_p002_Reacciones.jpg',
  tarjetas_trabajo_p043: '02_Tarjetas_p043_Trabajo.jpg',
  tarjetas_restaurante_p062: '03_Tarjetas_p062_Restaurante.jpg',
  mapas_p038: 'Muestra_Mapas_p038_Oraciones_Cortas.jpg',
  mapas_p044: 'Muestra_Mapas_p044_Pronombres_Personales.jpg',
  mapas_p110: 'Muestra_Mapas_p110_Preposiciones.jpg',
  mapas_p150: 'Muestra_Mapas_p150_Preguntas_en_Pasado.jpg',
  libro_que_incluye: 'Libro_Que_Incluye.jpg',
  libro_precio: 'Libro_Precio_S10.jpg',
  mapas_promo: 'Mapas_Mentales_Oferta_Privada.jpg',
  pago_qr_yape: 'Aula_Prime_QR_Yape.png',
  video_capi_demo: 'Profesor_Capi_Demo_WhatsApp_20s.mp4',
  // Legacy backward-compatible aliases
  capi_contenido: 'Libro_Que_Incluye.jpg',
  profesor_capi_que_incluye: 'Libro_Que_Incluye.jpg',
  capi_ventas: 'Libro_Precio_S10.jpg',
  profesor_capi_ventas_whatsapp: 'Libro_Precio_S10.jpg',
  capi_mapas_oferta: 'Mapas_Mentales_Oferta_Privada.jpg',
  profesor_capi_mapas_promo_compradores: 'Mapas_Mentales_Oferta_Privada.jpg',
  capi_mapas_muestra: 'Muestra_Mapas_p044_Pronombres_Personales.jpg',
  capi_p018: 'Muestra_Capi_p018_Conoce_al_Profesor_Capi.jpg',
  capi_p024: '01_Capi_p024_Pronombres_personales.jpg',
  capi_p028: 'Muestra_Capi_p028_Pronombres.jpg',
  capi_p041: 'Muestra_Capi_p041_Sustantivos_Contables.jpg',
  capi_p048: '02_Capi_p048_Articulos_ilustrados.jpg',
  capi_p059: '03_Capi_p059_Adjetivos_ilustrados.jpg',
  capi_p122: '04_Capi_p122_Tabla_12_tiempos_verbales.jpg',
  capi_p296: '05_Capi_p296_Frases_para_pedir_comida.jpg',
  aula_prime_qr_yape: 'Aula_Prime_QR_Yape.png',
  qr_yape: 'Aula_Prime_QR_Yape.png',
  capi_qr_yape: 'Aula_Prime_QR_Yape.png'
};

export function resolvePrivateLinks(config = {}) {
  const pd = config?.privateDelivery || {};
  const libroLink = String(
    pd.libroLink || pd.deliveryLink || process.env.ACCESO_LIBRO_Y_TARJETAS || process.env.ACCESO_LIBRO || ''
  ).trim();
  const mapasLink = String(pd.mapasLink || process.env.ACCESO_MAPAS || '').trim();
  const packWebLink = String(pd.packWebLink || process.env.ACCESO_PACK_WEB || libroLink || '').trim();
  return { libroLink, mapasLink, packWebLink };
}

export function resolveAuthorizedPaymentDetails(config = {}) {
  const pd = config?.privateDelivery || {};
  const catalogPayment = loadCatalog().pago;
  const digits = String(catalogPayment.yape_numero || '').replace(/\D/g, '');
  const yapeNumber = digits.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3');
  const yapeQrAsset = String(catalogPayment.qr_asset_id || '');
  const verifiedQrNumber = String(process.env.AULA_PRIME_YAPE_QR_VERIFIED_NUMBER || '').replace(/\D/g, '');
  const yapeHolder = String(pd.yapeHolder || process.env.YAPE_TITULAR_AUTORIZADO || '').trim();
  const backupTransferBank = String(pd.backupTransferBank || process.env.TRANSFERENCIA_BANCO_AUTORIZADO || '').trim();
  const backupTransferHolder = String(pd.backupTransferHolder || yapeHolder || '').trim();
  const backupTransferAccount = String(
    pd.backupTransferAccount || process.env.TRANSFERENCIA_CUENTA_AUTORIZADA || ''
  ).trim();
  const backupTransferCci = String(pd.backupTransferCci || process.env.TRANSFERENCIA_CCI_AUTORIZADO || '').trim();
  return {
    yapeNumber,
    yapeQrAsset,
    yapeQrVerified: Boolean(digits && digits === verifiedQrNumber),
    yapeHolder,
    yapeHolderConfigured: Boolean(yapeHolder),
    backupTransferBank,
    backupTransferHolder,
    backupTransferAccount,
    backupTransferCci,
    backupTransferConfigured: Boolean(backupTransferBank && backupTransferHolder && backupTransferAccount),
    transferVerified: Boolean(backupTransferBank && backupTransferHolder && backupTransferAccount)
  };
}

export function ensureMediaDir() {
  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }
}

export function resolveMediaFilePath(mediaFile = '') {
  let clean = path.basename(String(mediaFile || '').trim());
  if (!clean || clean === '.' || clean === '..') return '';
  const aliasKey = clean.toLowerCase().replace(/\.[^.]+$/, '');
  if (BLOCKED_PUBLIC_MEDIA_KEYS.has(aliasKey)) return '';
  if (MEDIA_FILE_ALIASES[aliasKey]) {
    clean = MEDIA_FILE_ALIASES[aliasKey];
  }
  // Installed catalog files take precedence over later uploads with the same name.
  const packaged = path.join(PROJECT_MEDIA_DIR, clean);
  if (fs.statSync(packaged, { throwIfNoEntry: false })?.isFile()) return packaged;
  const uploaded = path.join(MEDIA_DIR, clean);
  return fs.statSync(uploaded, { throwIfNoEntry: false })?.isFile() ? uploaded : '';
}

export function resolveMediaByIdOrFile(idOrFile = '') {
  let raw = String(idOrFile || '').trim();
  if (!raw) return null;
  const aliasKey = raw.toLowerCase().replace(/\.[^.]+$/, '');
  if (BLOCKED_PUBLIC_MEDIA_KEYS.has(aliasKey)) return null;
  if (MEDIA_FILE_ALIASES[aliasKey]) {
    raw = MEDIA_FILE_ALIASES[aliasKey];
  }
  const direct = resolveMediaFilePath(raw);
  if (direct) {
    const file = path.basename(direct);
    const isVideo = /\.mp4$/i.test(file);
    return {
      file,
      id: file.replace(/\.[^.]+$/, ''),
      absPath: direct,
      url: `/media/${encodeURIComponent(file)}`,
      mediaType: isVideo ? 'video' : 'image'
    };
  }
  const target = raw.toLowerCase().replace(/\.[^.]+$/, '');
  const found = listMediaFiles().find((m) => m.id.toLowerCase() === target || m.file.toLowerCase() === raw.toLowerCase());
  if (!found) return null;
  const absPath = resolveMediaFilePath(found.file);
  if (!absPath) return null;
  return { ...found, absPath };
}

export function listMediaFiles() {
  ensureMediaDir();
  try {
    const names = new Set([...fs.readdirSync(PROJECT_MEDIA_DIR), ...fs.readdirSync(MEDIA_DIR)]);
    return [...names]
      .filter((f) => /\.(png|jpe?g|webp|gif|mp4)$/i.test(f))
      .filter((f) => !BLOCKED_PUBLIC_MEDIA_KEYS.has(f.toLowerCase().replace(/\.[^.]+$/, '')))
      .map((f) => ({
        file: f,
        id: f.replace(/\.[^.]+$/, ''),
        url: `/media/${encodeURIComponent(f)}`,
        mediaType: /\.mp4$/i.test(f) ? 'video' : 'image'
      }));
  } catch {
    return [];
  }
}

const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const CHATS_PATH = path.join(DATA_DIR, 'chats.json');
const REPORT_PATH = path.join(DATA_DIR, 'global_analysis.json');
const MAX_MESSAGES_PER_CHAT = 250;

export const VALID_STAGES = ['new', 'interested', 'quoted', 'won', 'lost'];

export const DEFAULT_CRM = {
  stage: 'new',
  intentScore: 0,
  intentLabel: 'Sin evaluar',
  intentStatus: 'sin_evaluar', // sin_evaluar | interes_declarado | evaluando | intencion_pago | espera | rechazada | pago_por_conciliar | pagado | soporte_pendiente | baja
  intentEvidence: '',
  intentObservedAt: 0,
  isSuspectBuyer: false,
  tags: [],
  interest: '',
  objection: '',
  nextAction: '',
  recommendedOfferId: '',
  estimatedValue: 0,
  needsHuman: false,
  supportOpen: false,
  supportReason: '',
  pauseReason: '',
  manualTakeoverAt: 0,
  manualExclusion: false,
  origin: 'directo', // anuncio_capi | mismo_video_capi | directo | importado | web_duda | web_checkout | web_predeterminado
  effectiveMode: '', // '' | 'direct_sales' | 'web_support'
  conversationReason: '', // consulta_directa | web_duda | web_yape | llamada_solicitada | aclarar_motivo_web
  webOrderRef: '',
  webDisambiguationAskedAt: 0,
  callbackRequest: null,
  abVariant: '',
  lastModelUsed: '',
  lastProviderUsed: '',
  sentMapasSamples: [],
  sentTarjetasSamples: false,
  sentVideoDemoAt: 0,
  pendingSampleQueue: [],
  aiSummary: '',
  suggestedReply: '',
  lastAnalyzedAt: 0,
  lastAnalyzedCustomerMsgAt: 0,
  handledOvernightAt: 0,
  pendingMenuRuleId: '',
  pendingMenuAt: 0,
  sentRuleIds: [],
  notes: '',
  followUpSentAt: 0,
  followUpCount: 0,
  followUpOptOut: false,
  followUpScheduledAt: 0,
  followUpBlockedByEventAt: 0,
  outreach: {},
  lastIncomingEventAt: 0,
  lastSamplesSentAt: 0,
  customerGoal: '',
  priceSharedAt: 0,
  greetedAt: 0,
  firstVisualSentAt: 0,
  botDetectedAt: 0,
  twoWayConfirmedAt: 0,
  lastCustomerMsgAt: 0,
  lastIncomingMessageId: '',
  salesQuestion: null,
  salesOperation: null,
  lastReplyAt: 0
};

export const DEFAULT_ANTIBAN = {
  enabled: true,
  aiFirstReasoning: true,
  botToBotShield: true,
  twoStepFirstContact: true,
  delayedReadReceipt: true,
  replyDelayMinMs: 8000,
  replyDelayMaxMs: 10000,
  mediaIntervalMinMs: 8000,
  mediaIntervalMaxMs: 10000,
  globalSendGapMinMs: 8000,
  globalSendGapMaxMs: 10000,
  batchBreakEvery: 12,
  batchBreakMinMs: 20000,
  batchBreakMaxMs: 35000,
  maxRepliesPerChatPer10Min: 6,
  maxMessagesPerHour: 45,
  maxNewContactsPerDay: 40,
  mediaResendCooldownMs: 30 * 60 * 1000,
  safeFollowUpTextOnly: true
};

export const DEFAULT_SCHEDULE = {
  mode: 'sleep', // 'sleep' | 'always' | 'keywords_only' | 'off'
  startTime: '22:00',
  endTime: '08:00',
  days: [0, 1, 2, 3, 4, 5, 6],
  forceActiveNow: false,
  sleepInstruction:
    'En este horario nuestro equipo humano está descansando. Atiende al cliente con total amabilidad, resuelve sus dudas con el catálogo y ofertas vigentes, y pídele su nombre o consulta para que a primera hora de la mañana le confirmemos personalmente.',
  excludePersonalChats: true,
  excludedPhones: []
};

export const DEFAULT_TRAINING = {
  tone: 'Cercano, claro y breve. Usa el trato que prefiera la persona.',
  goal: 'Responde primero lo que pregunta el cliente. Ofrece una muestra si le interesa y entrega el libro únicamente cuando se confirme el pago.',
  additionalInfo: '',
  qaPairs: [
    {
      id: 'qa_1',
      question: '¿Cómo funciona la inscripción o compra?',
      answer:
        'Es muy rápido: eliges el plan que mejor se adapta a ti, realizas el pago por Yape, Plin o transferencia y nos envías la captura por aquí para activar tu acceso de inmediato.',
      enabled: true
    },
    {
      id: 'qa_2',
      question: '¿Entregan certificado o garantía?',
      answer:
        'Sí, todos nuestros planes incluyen garantía de satisfacción de 30 días y acompañamiento directo por WhatsApp desde el primer día.',
      enabled: true
    }
  ],
  sources: [],
  doRules: [
    'Saludar con cercanía, responder en mensajes cortos de 2 a 4 líneas fáciles de leer en celular.',
    'Usar únicamente precios, planes, ofertas activas y datos de la base de conocimiento.',
    'Terminar con una pregunta simple o llamado a la acción que avance la venta.'
  ],
  dontRules: [
    'Nunca inventar precios, descuentos, fechas ni promesas que no estén entrenadas.',
    'Nunca responder mensajes personales o familiares si no son consultas comerciales.',
    'Si el cliente envía un comprobante de pago o pide un humano, no improvisar: derivar al asesor.'
  ]
};

export const DEFAULT_OFFERS = [
  {
    id: 'offer_1',
    name: 'Descuento por Inscripción Rápida',
    type: 'discount',
    badge: '15% OFF',
    productName: 'Plan Profesional',
    valueText: '15% de descuento al confirmar hoy (de S/ 149 a S/ 126)',
    couponCode: 'HOY15',
    triggerCondition: 'objection_price',
    triggerNote: 'Ofrecer cuando el cliente dude por el precio o diga que lo va a pensar.',
    validUntil: 'Válido por 48 horas',
    ctaMessage: 'Hola, quiero activar el cupón HOY15 para el Plan Profesional',
    active: true
  },
  {
    id: 'offer_2',
    name: 'Bono de Inicio Inmediato',
    type: 'bonus',
    badge: 'Bono incluido',
    productName: 'Plan Básico',
    valueText: 'Asesoría de diagnóstico inicial gratis + acceso inmediato por S/ 79',
    couponCode: 'INICIO',
    triggerCondition: 'always',
    triggerNote: 'Mencionar como incentivo de bienvenida a prospectos nuevos.',
    validUntil: 'Cupos limitados esta semana',
    ctaMessage: 'Hola, quiero información sobre el Plan Básico con el bono de inicio',
    active: true
  }
];

export const DEFAULT_KEYWORD_RULES = [
  {
    id: 'kw_1',
    name: 'Consulta de precios',
    keywords: ['precio', 'cuanto cuesta', 'costo', 'valor', 'planes', 'tarifa'],
    matchType: 'contains',
    actionType: 'ai_guide',
    when: 'schedule',
    tag: 'Pidió precio',
    stage: 'interested',
    pauseAndHandoff: false,
    response:
      'Muestra claramente los planes del catálogo con sus precios exactos, resalta el Plan Profesional como el más completo y pregunta qué objetivo desea lograr.',
    menuOptions: [],
    enabled: true
  },
  {
    id: 'kw_2',
    name: 'Menú rápido de bienvenida',
    keywords: ['menu', 'opciones', 'catalogo', 'informacion', 'info'],
    matchType: 'contains',
    actionType: 'menu',
    when: 'schedule',
    tag: 'Pidió catálogo',
    stage: 'interested',
    pauseAndHandoff: false,
    response:
      'Hola {nombre}, gracias por escribir a {negocio}. Responde con el número de lo que necesitas:\n\n1. Ver planes y precios\n2. Métodos de pago\n3. Hablar con un asesor',
    menuOptions: [
      {
        key: '1',
        label: 'Planes y precios',
        reply: 'Tenemos dos opciones principales:\n*Plan Básico:* S/ 79 (acceso inmediato + soporte)\n*Plan Profesional:* S/ 149 (asesoría 1 a 1 + certificado + garantía 30 días).\n\n¿Cuál te gustaría conocer a detalle?'
      },
      {
        key: '2',
        label: 'Métodos de pago',
        reply: 'Aceptamos {pagos}. Apenas envíes la captura de tu comprobante, confirmamos tu acceso de inmediato.'
      },
      {
        key: '3',
        label: 'Hablar con asesor',
        reply: 'Perfecto {nombre}, dejé tu consulta marcada con prioridad para que un asesor humano te escriba en nuestro horario de atención ({horario}).'
      }
    ],
    enabled: true
  },
  {
    id: 'kw_3',
    name: 'Derivar a asesor humano o pago',
    keywords: ['asesor', 'humano', 'comprobante', 'ya pague', 'yapeado', 'reclamo'],
    matchType: 'contains',
    actionType: 'exact',
    when: 'always',
    tag: 'Requiere asesor',
    stage: 'quoted',
    pauseAndHandoff: true,
    response:
      'Gracias {nombre}, recibí tu mensaje. Ya notifiqué a un asesor humano de {negocio} para atenderte personalmente a la brevedad.',
    menuOptions: [],
    enabled: true
  }
];

export const BOT_MODES = ['direct_sales', 'web_support'];

export const DEFAULT_CONFIG = {
  botEnabled: true,
  botMode: 'direct_sales', // 'direct_sales' | 'web_support'
  aiProvider: 'gemini',
  openaiApiKey: '',
  geminiApiKey: '',
  groqApiKey: '',
  openaiModel: 'gemini-3-flash-preview',
  fallbackModel: 'gemini-flash-lite-latest',
  openaiBaseUrl: '',
  autoFailover: true,
  detectedModels: [],
  temperature: 0.35,
  maxHistoryMessages: 16,
  replyDelayMs: 9000,
  replyDelayMinMs: 8000,
  replyDelayMaxMs: 10000,
  mediaSequenceIntervalMs: 9000,
  antiBan: DEFAULT_ANTIBAN,
  replyInGroups: false,
  pauseOnHumanReply: true,
  businessName: 'Aula Prime',
  assistantName: 'Aula Prime',
  currencySymbol: 'S/',
  businessInfo: [
    'Somos un equipo especializado en ofrecer soluciones de alta calidad con atención rápida y personalizada por WhatsApp.',
    'Garantía de satisfacción y acompañamiento paso a paso desde el primer día.',
    'Si deseas una cotización a medida o resolver una duda específica, consúltanos con confianza.'
  ].join('\n'),
  systemRules: [
    'Eres el agente comercial oficial de atención al cliente por WhatsApp.',
    '- Responde de forma cálida, natural, clara y concisa (mensajes cortos de 2 a 4 líneas ideales para leer en celular).',
    '- Usa únicamente los precios, planes, ofertas activas y datos del catálogo y entrenamiento.',
    '- Nunca inventes precios, descuentos ni fechas.',
    '- Avanza la venta de forma natural haciendo UNA pregunta breve o invitando al siguiente paso (reservar, pagar o elegir plan).',
    '- Si el cliente ya quiere pagar, envía comprobante o solicita hablar con una persona, confírmale que un asesor humano le atenderá enseguida.'
  ].join('\n'),
  schedule: DEFAULT_SCHEDULE,
  training: DEFAULT_TRAINING,
  catalog: [
    {
      id: 'prod_1',
      name: 'Plan Básico',
      price: 'S/ 79',
      category: 'Destacado',
      description: 'Ideal para comenzar hoy mismo con acceso inmediato y soporte por WhatsApp.',
      benefits: 'Acceso completo al contenido base, materiales descargables y soporte directo.',
      link: '',
      active: true
    },
    {
      id: 'prod_2',
      name: 'Plan Profesional',
      price: 'S/ 149',
      category: 'Más vendido',
      description: 'Nuestra opción más completa con acompañamiento personalizado y bonos exclusivos.',
      benefits: 'Todo lo del Plan Básico + asesoría 1 a 1 + certificado + garantía de 30 días.',
      link: '',
      active: true
    }
  ],
  offers: DEFAULT_OFFERS,
  savedToolkits: [],
  privateDelivery: {
    enabled: false,
    yapeNumber: '934 468 688',
    backupTransferAccount: '19102058676069',
    backupTransferBank: '',
    backupTransferHolder: '',
    backupTransferCci: '',
    productLabel: 'Apuntes de Inglés del Profesor Capi + 200 tarjetas',
    amount: 10,
    messageTemplate: '✅ *Pago confirmado. ¡Gracias por comprar en Aula Prime!*',
    deliveryLink: '',
    libroLink: '',
    mapasLink: '',
    packWebLink: ''
  },
  salesPlaybook: {
    salesStyle: 'consultivo',
    schedule: 'Lunes a Sábado de 9:00 AM a 8:00 PM',
    location: 'Atención 100% online y presencial previa coordinación',
    paymentMethods: 'Yape, Plin, transferencia bancaria (BCP / Interbank) y tarjeta de crédito/débito',
    ctaClosing: 'Cuando el cliente muestre interés claro, pídele su nombre completo y pregúntale con qué método de pago prefiere separar su cupo hoy.',
    qualificationQuestions: [
      '¿Qué objetivo principal te gustaría lograr?',
      '¿Buscas empezar esta semana o estás evaluando opciones?'
    ].join('\n'),
    objections: [
      {
        id: 'obj_1',
        objection: 'Está muy caro / No tengo presupuesto ahora',
        response: 'Valida su comentario con empatía, resalta el beneficio principal y presenta una oferta activa o la opción de empezar con el Plan Básico.'
      },
      {
        id: 'obj_2',
        objection: 'Lo voy a pensar / Después te aviso',
        response: 'Responde sin presionar, ofrece resolver cualquier duda sobre el contenido, horario o forma de pago, y recuerda si hay una oferta vigente.'
      },
      {
        id: 'obj_3',
        objection: '¿Es confiable? / ¿Tienen garantía?',
        response: 'Brinda seguridad explicando el respaldo del negocio, la atención directa por WhatsApp y el acompañamiento paso a paso.'
      },
      {
        id: 'obj_4',
        objection: '¿Cómo realizo el pago?',
        response: 'Explica los métodos de pago oficiales e indica que apenas envíe su comprobante se activa su acceso de inmediato.'
      }
    ],
    keywordTriggers: DEFAULT_KEYWORD_RULES,
    quickReplies: [
      {
        id: 'qr_llamada_aula_prime',
        title: 'Atención por llamada',
        shortcut: '/llamada',
        text: 'Hola, te atiende Aula Prime. ¿Quieres saber cómo es el libro, cuánto cuesta o necesitas ayuda con una compra?'
      },
      {
        id: 'qr_1',
        title: 'Saludo inicial',
        shortcut: '/hola',
        text: 'Hola, gracias por escribirnos. Cuéntame, ¿en qué producto o plan estás interesado hoy?'
      },
      {
        id: 'qr_2',
        title: 'Datos de pago',
        shortcut: '/pago',
        text: 'Puedes realizar tu pago mediante Yape, Plin o transferencia bancaria. Apenas nos envíes la captura del comprobante, confirmamos tu acceso de inmediato.'
      },
      {
        id: 'qr_3',
        title: 'Seguimiento cordial',
        shortcut: '/seguir',
        text: 'Hola, te escribo brevemente para saber si pudiste revisar la información o si tienes alguna duda en la que pueda ayudarte.'
      }
    ],
    outreach: DEFAULT_OUTREACH_CONFIG,
    autoFollowUp: {
      enabled: true,
      delayMinutes: 60,
      message: '¡Hola! 😊 ¿Te quedó alguna duda sobre la guía del Profesor Capi o te gustaría ver unas páginas antes de decidir?',
      samplesMessage:
        '¡Hola! 😊 ¿Te sirvieron las páginas que te mandé? Si algo no te quedó claro sobre la guía o cómo recibirla, te ayudo por aquí.\n\nSi ya te animaste a comprar, te dejo el QR de Yape. El libro y las *200 tarjetas de regalo* cuestan *S/10 en total*. 📘',
      samplesMediaFile: 'Aula_Prime_QR_Yape.png'
    }
  }
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function atomicWriteJson(filePath, data) {
  ensureDataDir();
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

let cachedConfig = null;
let cachedChats = null;
let cachedReport = null;
let chatSaveTimer = null;

// ==================== KEYWORD RULE NORMALIZATION ====================

export function normalizeKeywordRule(raw = {}, idx = 0) {
  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.map((k) => String(k).trim()).filter(Boolean)
    : String(raw.keyword || '')
        .split(/[,;\n]+/)
        .map((k) => k.trim())
        .filter(Boolean);

  const validMatch = ['contains', 'exact', 'starts_with'];
  const validAction = ['exact', 'menu', 'ai_guide'];
  const validWhen = ['schedule', 'always'];

  let actionType = validAction.includes(raw.actionType) ? raw.actionType : null;
  if (!actionType) {
    actionType = raw.response && String(raw.response).trim() ? 'exact' : 'ai_guide';
  }

  const menuOptions = Array.isArray(raw.menuOptions)
    ? raw.menuOptions
        .map((opt, i) => ({
          key: String(opt.key ?? i + 1).trim(),
          label: String(opt.label || '').trim(),
          reply: String(opt.reply || '').trim()
        }))
        .filter((o) => o.key && (o.label || o.reply))
    : [];

  return {
    id: raw.id || `kw_${Date.now()}_${idx}`,
    name: String(raw.name || (keywords[0] ? `Regla: ${keywords[0]}` : `Regla #${idx + 1}`)).trim(),
    keywords,
    keyword: keywords[0] || '',
    matchType: validMatch.includes(raw.matchType) ? raw.matchType : 'contains',
    actionType,
    when: validWhen.includes(raw.when) ? raw.when : 'schedule',
    tag: String(raw.tag || '').trim(),
    stage: VALID_STAGES.includes(raw.stage) || raw.stage === '' ? raw.stage : 'interested',
    pauseAndHandoff: Boolean(raw.pauseAndHandoff),
    sendOncePerChat: Boolean(raw.sendOncePerChat),
    mediaId: String(raw.mediaId || '').trim(),
    mediaFile: path.basename(String(raw.mediaFile || '').trim()),
    mediaFiles: Array.isArray(raw.mediaFiles)
      ? raw.mediaFiles.map((f) => path.basename(String(f || '').trim())).filter(Boolean)
      : [],
    afterMediaText: String(raw.afterMediaText || '').trim(),
    mediaIntervalMs: Number.isFinite(Number(raw.mediaIntervalMs)) && Number(raw.mediaIntervalMs) > 0
      ? Number(raw.mediaIntervalMs)
      : 9000,
    response: String(raw.response || '').trim(),
    menuOptions,
    enabled: raw.enabled !== false
  };
}

function normalizeSchedule(raw = {}) {
  const validModes = ['sleep', 'always', 'keywords_only', 'off', 'suggest'];
  const cleanTime = (val, fallback) => (/^\d{2}:\d{2}$/.test(String(val || '')) ? String(val) : fallback);
  const days = Array.isArray(raw.days)
    ? [...new Set(raw.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : [...DEFAULT_SCHEDULE.days];

  return {
    mode: validModes.includes(raw.mode) ? raw.mode : DEFAULT_SCHEDULE.mode,
    startTime: cleanTime(raw.startTime, DEFAULT_SCHEDULE.startTime),
    endTime: cleanTime(raw.endTime, DEFAULT_SCHEDULE.endTime),
    days: days.length ? days : [...DEFAULT_SCHEDULE.days],
    forceActiveNow: Boolean(raw.forceActiveNow),
    sleepInstruction:
      typeof raw.sleepInstruction === 'string' && raw.sleepInstruction.trim()
        ? raw.sleepInstruction.trim()
        : DEFAULT_SCHEDULE.sleepInstruction,
    excludePersonalChats: raw.excludePersonalChats !== undefined ? Boolean(raw.excludePersonalChats) : true,
    excludedPhones: Array.isArray(raw.excludedPhones)
      ? [...new Set(raw.excludedPhones.map((p) => String(p).trim()).filter(Boolean))]
      : []
  };
}

function normalizeTraining(raw = {}) {
  return {
    tone: String(raw.tone ?? DEFAULT_TRAINING.tone).trim().slice(0, 800),
    goal: String(raw.goal ?? DEFAULT_TRAINING.goal).trim().slice(0, 1600),
    additionalInfo: String(raw.additionalInfo ?? DEFAULT_TRAINING.additionalInfo).trim().slice(0, 1600),
    qaPairs: Array.isArray(raw.qaPairs)
      ? raw.qaPairs
          .map((q, i) => ({
            id: q.id || `qa_${i + 1}`,
            question: String(q.question || '').trim(),
            answer: String(q.answer || '').trim(),
            enabled: q.enabled !== false
          }))
          .filter((q) => q.question || q.answer)
      : DEFAULT_TRAINING.qaPairs,
    sources: Array.isArray(raw.sources)
      ? raw.sources
          .map((s, i) => ({
            id: s.id || `src_${i + 1}`,
            title: String(s.title || 'Documento').trim(),
            type: ['url', 'file', 'text', 'chats'].includes(s.type) ? s.type : 'text',
            url: String(s.url || '').trim(),
            content: String(s.content || '').trim().slice(0, 12000),
            addedAt: Number(s.addedAt) || Date.now(),
            enabled: s.enabled !== false
          }))
          .filter((s) => s.content)
      : [],
    doRules: Array.isArray(raw.doRules)
      ? raw.doRules.map((r) => String(r).trim()).filter(Boolean)
      : DEFAULT_TRAINING.doRules,
    dontRules: Array.isArray(raw.dontRules)
      ? raw.dontRules.map((r) => String(r).trim()).filter(Boolean)
      : DEFAULT_TRAINING.dontRules
  };
}

function normalizeAntiBan(raw = {}, fallbackMin = 8000, fallbackMax = 10000) {
  const minDelay = clampInt(raw.replyDelayMinMs ?? fallbackMin ?? DEFAULT_ANTIBAN.replyDelayMinMs, 3000, 30000, DEFAULT_ANTIBAN.replyDelayMinMs);
  const maxDelay = Math.max(
    minDelay,
    clampInt(raw.replyDelayMaxMs ?? fallbackMax ?? DEFAULT_ANTIBAN.replyDelayMaxMs, minDelay, 40000, Math.max(minDelay, DEFAULT_ANTIBAN.replyDelayMaxMs))
  );
  const mediaMin = clampInt(raw.mediaIntervalMinMs ?? DEFAULT_ANTIBAN.mediaIntervalMinMs, 3000, 30000, DEFAULT_ANTIBAN.mediaIntervalMinMs);
  const mediaMax = Math.max(
    mediaMin,
    clampInt(raw.mediaIntervalMaxMs ?? DEFAULT_ANTIBAN.mediaIntervalMaxMs, mediaMin, 40000, Math.max(mediaMin, DEFAULT_ANTIBAN.mediaIntervalMaxMs))
  );
  const gapMin = clampInt(raw.globalSendGapMinMs ?? DEFAULT_ANTIBAN.globalSendGapMinMs, 2000, 30000, DEFAULT_ANTIBAN.globalSendGapMinMs);
  const gapMax = Math.max(
    gapMin,
    clampInt(raw.globalSendGapMaxMs ?? DEFAULT_ANTIBAN.globalSendGapMaxMs, gapMin, 40000, Math.max(gapMin, DEFAULT_ANTIBAN.globalSendGapMaxMs))
  );
  const brkMin = clampInt(raw.batchBreakMinMs ?? DEFAULT_ANTIBAN.batchBreakMinMs, 5000, 120000, DEFAULT_ANTIBAN.batchBreakMinMs);
  const brkMax = Math.max(
    brkMin,
    clampInt(raw.batchBreakMaxMs ?? DEFAULT_ANTIBAN.batchBreakMaxMs, brkMin, 180000, Math.max(brkMin, DEFAULT_ANTIBAN.batchBreakMaxMs))
  );

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_ANTIBAN.enabled,
    aiFirstReasoning: raw.aiFirstReasoning !== undefined ? Boolean(raw.aiFirstReasoning) : DEFAULT_ANTIBAN.aiFirstReasoning,
    botToBotShield: raw.botToBotShield !== undefined ? Boolean(raw.botToBotShield) : DEFAULT_ANTIBAN.botToBotShield,
    twoStepFirstContact: raw.twoStepFirstContact !== undefined ? Boolean(raw.twoStepFirstContact) : DEFAULT_ANTIBAN.twoStepFirstContact,
    delayedReadReceipt: raw.delayedReadReceipt !== undefined ? Boolean(raw.delayedReadReceipt) : DEFAULT_ANTIBAN.delayedReadReceipt,
    replyDelayMinMs: minDelay,
    replyDelayMaxMs: maxDelay,
    mediaIntervalMinMs: mediaMin,
    mediaIntervalMaxMs: mediaMax,
    globalSendGapMinMs: gapMin,
    globalSendGapMaxMs: gapMax,
    batchBreakEvery: clampInt(raw.batchBreakEvery ?? DEFAULT_ANTIBAN.batchBreakEvery, 4, 100, DEFAULT_ANTIBAN.batchBreakEvery),
    batchBreakMinMs: brkMin,
    batchBreakMaxMs: brkMax,
    maxRepliesPerChatPer10Min: clampInt(raw.maxRepliesPerChatPer10Min ?? DEFAULT_ANTIBAN.maxRepliesPerChatPer10Min, 3, 25, DEFAULT_ANTIBAN.maxRepliesPerChatPer10Min),
    maxMessagesPerHour: clampInt(raw.maxMessagesPerHour ?? DEFAULT_ANTIBAN.maxMessagesPerHour, 10, 300, DEFAULT_ANTIBAN.maxMessagesPerHour),
    maxNewContactsPerDay: clampInt(raw.maxNewContactsPerDay ?? DEFAULT_ANTIBAN.maxNewContactsPerDay, 5, 500, DEFAULT_ANTIBAN.maxNewContactsPerDay),
    mediaResendCooldownMs: clampInt(raw.mediaResendCooldownMs ?? DEFAULT_ANTIBAN.mediaResendCooldownMs, 60000, 24 * 3600 * 1000, DEFAULT_ANTIBAN.mediaResendCooldownMs),
    safeFollowUpTextOnly: raw.safeFollowUpTextOnly !== undefined ? Boolean(raw.safeFollowUpTextOnly) : DEFAULT_ANTIBAN.safeFollowUpTextOnly
  };
}

function mergeConfigWithDefaults(parsed = {}) {
  const rawTriggers = Array.isArray(parsed.salesPlaybook?.keywordTriggers)
    ? parsed.salesPlaybook.keywordTriggers
    : DEFAULT_KEYWORD_RULES;
  const antiBan = normalizeAntiBan(parsed.antiBan || DEFAULT_ANTIBAN, parsed.replyDelayMinMs, parsed.replyDelayMaxMs);

  return {
    ...DEFAULT_CONFIG,
    ...parsed,
    botMode: BOT_MODES.includes(parsed.botMode) ? parsed.botMode : 'direct_sales',
    replyDelayMinMs: antiBan.replyDelayMinMs,
    replyDelayMaxMs: antiBan.replyDelayMaxMs,
    mediaSequenceIntervalMs: clampInt(parsed.mediaSequenceIntervalMs ?? antiBan.mediaIntervalMinMs, 3000, 30000, 9000),
    antiBan,
    autoFailover: parsed.autoFailover !== undefined ? Boolean(parsed.autoFailover) : true,
    schedule: normalizeSchedule(parsed.schedule || DEFAULT_SCHEDULE),
    training: normalizeTraining(parsed.training || DEFAULT_TRAINING),
    trainingRevision: Number(parsed.trainingRevision) || 1,
    trainingPrevious: parsed.trainingPrevious ? normalizeTraining(parsed.trainingPrevious) : null,
    catalog: Array.isArray(parsed.catalog) ? parsed.catalog : DEFAULT_CONFIG.catalog,
    offers: Array.isArray(parsed.offers) ? parsed.offers : DEFAULT_OFFERS,
    savedToolkits: Array.isArray(parsed.savedToolkits) ? parsed.savedToolkits : [],
    privateDelivery: {
      ...DEFAULT_CONFIG.privateDelivery,
      ...(parsed.privateDelivery || {})
    },
    detectedModels: Array.isArray(parsed.detectedModels) ? parsed.detectedModels : [],
    salesPlaybook: {
      ...DEFAULT_CONFIG.salesPlaybook,
      ...(parsed.salesPlaybook || {}),
      objections: Array.isArray(parsed.salesPlaybook?.objections)
        ? parsed.salesPlaybook.objections
        : DEFAULT_CONFIG.salesPlaybook.objections,
      keywordTriggers: rawTriggers.map((t, i) => normalizeKeywordRule(t, i)).filter((t) => t.keywords.length > 0),
      quickReplies: Array.isArray(parsed.salesPlaybook?.quickReplies)
        ? parsed.salesPlaybook.quickReplies
        : DEFAULT_CONFIG.salesPlaybook.quickReplies,
      outreach: { ...DEFAULT_OUTREACH_CONFIG, ...(parsed.salesPlaybook?.outreach || {}) },
      autoFollowUp: {
        ...DEFAULT_CONFIG.salesPlaybook.autoFollowUp,
        ...(parsed.salesPlaybook?.autoFollowUp || {})
      }
    }
  };
}

export function loadConfig() {
  if (cachedConfig) return cachedConfig;
  ensureDataDir();
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      cachedConfig = mergeConfigWithDefaults(parsed);
      return cachedConfig;
    } catch {
      cachedConfig = mergeConfigWithDefaults({});
      return cachedConfig;
    }
  }
  let initial = {};
  if (PERSISTENT_ROOT) {
    const packaged = path.join(PROJECT_DATA_DIR, 'config.json');
    if (fs.existsSync(packaged)) initial = JSON.parse(fs.readFileSync(packaged, 'utf8'));
  }
  cachedConfig = mergeConfigWithDefaults(initial);
  atomicWriteJson(CONFIG_PATH, cachedConfig);
  return cachedConfig;
}

export function saveConfig(partial = {}, meta = {}) {
  const current = loadConfig();
  const mergedSalesPlaybook = partial.salesPlaybook
    ? {
        ...current.salesPlaybook,
        ...partial.salesPlaybook,
        keywordTriggers: Array.isArray(partial.salesPlaybook.keywordTriggers)
          ? partial.salesPlaybook.keywordTriggers.map((t, i) => normalizeKeywordRule(t, i)).filter((t) => t.keywords.length > 0)
          : current.salesPlaybook.keywordTriggers,
        outreach: { ...current.salesPlaybook.outreach, ...(partial.salesPlaybook.outreach || {}) },
        autoFollowUp: {
          ...current.salesPlaybook.autoFollowUp,
          ...(partial.salesPlaybook.autoFollowUp || {})
        }
      }
    : current.salesPlaybook;

  const nextSchedule = partial.schedule
    ? normalizeSchedule({ ...current.schedule, ...partial.schedule })
    : current.schedule;

  const nextTraining = partial.training
    ? normalizeTraining({ ...current.training, ...partial.training })
    : current.training;
  const trainingChanged = JSON.stringify(nextTraining) !== JSON.stringify(current.training);

  const nextAntiBan = normalizeAntiBan(
    {
      ...(current.antiBan || DEFAULT_ANTIBAN),
      ...(partial.antiBan || {}),
      ...(partial.replyDelayMinMs !== undefined ? { replyDelayMinMs: partial.replyDelayMinMs } : {}),
      ...(partial.replyDelayMaxMs !== undefined ? { replyDelayMaxMs: partial.replyDelayMaxMs } : {})
    },
    partial.replyDelayMinMs ?? current.replyDelayMinMs,
    partial.replyDelayMaxMs ?? current.replyDelayMaxMs
  );

  const nextBotEnabled = partial.botEnabled !== undefined ? Boolean(partial.botEnabled) : Boolean(current.botEnabled);
  const nextBotMode =
    partial.botMode !== undefined && BOT_MODES.includes(partial.botMode)
      ? partial.botMode
      : (BOT_MODES.includes(current.botMode) ? current.botMode : 'direct_sales');
  const nextPauseOnHuman = partial.pauseOnHumanReply !== undefined ? Boolean(partial.pauseOnHumanReply) : Boolean(current.pauseOnHumanReply);
  const nextReplyInGroups = partial.replyInGroups !== undefined ? Boolean(partial.replyInGroups) : Boolean(current.replyInGroups);

  const updated = {
    ...current,
    ...partial,
    botMode: nextBotMode,
    revision: (Number(current.revision) || 1) + 1,
    antiBan: nextAntiBan,
    replyDelayMinMs: nextAntiBan.replyDelayMinMs,
    replyDelayMaxMs: nextAntiBan.replyDelayMaxMs,
    mediaSequenceIntervalMs: clampInt(
      partial.mediaSequenceIntervalMs ?? current.mediaSequenceIntervalMs ?? nextAntiBan.mediaIntervalMinMs,
      3000,
      30000,
      9000
    ),
    schedule: nextSchedule,
    training: nextTraining,
    trainingRevision: current.trainingRevision + Number(trainingChanged),
    trainingPrevious: trainingChanged ? current.training : current.trainingPrevious,
    salesPlaybook: mergedSalesPlaybook,
    catalog: Array.isArray(partial.catalog) ? partial.catalog : current.catalog,
    offers: Array.isArray(partial.offers) ? partial.offers : current.offers,
    savedToolkits: Array.isArray(partial.savedToolkits) ? partial.savedToolkits : current.savedToolkits,
    privateDelivery: partial.privateDelivery
      ? { ...DEFAULT_CONFIG.privateDelivery, ...(current.privateDelivery || {}), ...partial.privateDelivery }
      : (current.privateDelivery || DEFAULT_CONFIG.privateDelivery),
    detectedModels: Array.isArray(partial.detectedModels) ? partial.detectedModels : current.detectedModels,
    temperature: clampNumber(partial.temperature ?? current.temperature, 0, 1.5, 0.35),
    maxHistoryMessages: clampInt(partial.maxHistoryMessages ?? current.maxHistoryMessages, 2, 40, 16),
    replyDelayMs: clampInt(partial.replyDelayMs ?? current.replyDelayMs, 0, 30000, 9000),
    botEnabled: nextBotEnabled,
    autoFailover: Boolean(partial.autoFailover ?? current.autoFailover ?? true),
    replyInGroups: nextReplyInGroups,
    pauseOnHumanReply: nextPauseOnHuman
  };

  // Audit every change to global control state (Section 7.1 & 7.2)
  if (
    Boolean(current.botEnabled) !== nextBotEnabled ||
    (current.botMode || 'direct_sales') !== nextBotMode ||
    current.schedule?.mode !== nextSchedule.mode ||
    Boolean(current.pauseOnHumanReply) !== nextPauseOnHuman
  ) {
    recordControlAudit({
      threadRef: 'GLOBAL',
      actorRef: meta.actor || 'config_api',
      previousState: {
        botEnabled: Boolean(current.botEnabled),
        botMode: current.botMode || 'direct_sales',
        scheduleMode: current.schedule?.mode || 'always',
        pauseOnHumanReply: Boolean(current.pauseOnHumanReply)
      },
      newState: {
        botEnabled: nextBotEnabled,
        botMode: nextBotMode,
        scheduleMode: nextSchedule.mode,
        pauseOnHumanReply: nextPauseOnHuman
      },
      reason: meta.reason || 'actualizacion_configuracion_global'
    });
  }

  if (partial.aiProvider) {
    updated.aiProvider = ['gemini', 'groq', 'openai'].includes(partial.aiProvider)
      ? partial.aiProvider
      : 'gemini';
  }
  if (typeof updated.openaiApiKey === 'string') {
    updated.openaiApiKey = updated.openaiApiKey.trim();
  }
  if (typeof updated.geminiApiKey === 'string') {
    updated.geminiApiKey = updated.geminiApiKey.trim();
  }
  if (typeof updated.groqApiKey === 'string') {
    updated.groqApiKey = updated.groqApiKey.trim();
  }
  if (typeof updated.openaiBaseUrl === 'string') {
    updated.openaiBaseUrl = updated.openaiBaseUrl.trim();
  }
  if (typeof updated.openaiModel === 'string') {
    updated.openaiModel = updated.openaiModel.trim().replace(/^models\//, '');
  }
  if (updated.salesPlaybook?.autoFollowUp) {
    updated.salesPlaybook.autoFollowUp.enabled = Boolean(updated.salesPlaybook.autoFollowUp.enabled);
    updated.salesPlaybook.autoFollowUp.delayMinutes = clampInt(
      updated.salesPlaybook.autoFollowUp.delayMinutes,
      5,
      10080,
      60
    );
  }

  cachedConfig = updated;
  atomicWriteJson(CONFIG_PATH, updated);
  return updated;
}

// ==================== SLEEP / SCHEDULE ENGINE ====================

function parseTimeToMinutes(hhmm = '22:00') {
  const [h, m] = String(hhmm).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

export function evaluateSchedule(config = loadConfig(), now = new Date()) {
  const sch = normalizeSchedule(config.schedule || DEFAULT_SCHEDULE);
  const botEnabled = Boolean(config.botEnabled);

  if (!botEnabled || sch.mode === 'off') {
    return {
      mode: !botEnabled ? 'off' : sch.mode,
      activeNow: false,
      shouldReplyAi: false,
      shouldRunKeywords: false,
      isSleepWindow: false,
      forceActiveNow: false,
      windowLabel: `${sch.startTime} – ${sch.endTime}`,
      statusLabel: 'Agente pausado',
      shortLabel: 'Pausado'
    };
  }

  if (sch.mode === 'suggest') {
    return {
      mode: 'suggest', activeNow: false, shouldReplyAi: false, shouldRunKeywords: false,
      isSleepWindow: false, forceActiveNow: false, windowLabel: 'Solo con asesor',
      statusLabel: 'Sugerir · el asesor decide qué enviar', shortLabel: 'Sugerir'
    };
  }
  if (sch.mode === 'always') {
    return {
      mode: 'always',
      activeNow: true,
      shouldReplyAi: true,
      shouldRunKeywords: true,
      isSleepWindow: false,
      forceActiveNow: false,
      windowLabel: '24 horas',
      statusLabel: 'Siempre activo (24/7)',
      shortLabel: 'Activo 24/7'
    };
  }

  if (sch.mode === 'keywords_only') {
    return {
      mode: 'keywords_only',
      activeNow: true,
      shouldReplyAi: false,
      shouldRunKeywords: true,
      isSleepWindow: false,
      forceActiveNow: false,
      windowLabel: 'Solo reglas',
      statusLabel: 'Solo palabras clave (sin IA libre)',
      shortLabel: 'Solo palabras clave'
    };
  }

  // Mode: 'sleep' (Scheduled / Overnight Guard)
  if (sch.forceActiveNow) {
    return {
      mode: 'sleep',
      activeNow: true,
      shouldReplyAi: true,
      shouldRunKeywords: true,
      isSleepWindow: true,
      forceActiveNow: true,
      windowLabel: `${sch.startTime} – ${sch.endTime}`,
      statusLabel: `Guardia nocturna forzada ahora (horario base ${sch.startTime}–${sch.endTime})`,
      shortLabel: 'Guardia activa ahora'
    };
  }

  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const yesterday = (today + 6) % 7;
  const startMin = parseTimeToMinutes(sch.startTime);
  const endMin = parseTimeToMinutes(sch.endTime);

  let inWindow = false;
  if (startMin === endMin) {
    inWindow = sch.days.includes(today);
  } else if (startMin > endMin) {
    // Overnight window crossing midnight (e.g. 22:00 -> 08:00)
    if (nowMin >= startMin && sch.days.includes(today)) {
      inWindow = true;
    } else if (nowMin < endMin && sch.days.includes(yesterday)) {
      inWindow = true;
    }
  } else {
    // Same-day window (e.g. 13:00 -> 15:00)
    inWindow = sch.days.includes(today) && nowMin >= startMin && nowMin < endMin;
  }

  return {
    mode: 'sleep',
    activeNow: inWindow,
    shouldReplyAi: inWindow,
    shouldRunKeywords: inWindow,
    isSleepWindow: inWindow,
    forceActiveNow: false,
    windowLabel: `${sch.startTime} – ${sch.endTime}`,
    statusLabel: inWindow
      ? `Guardia nocturna activa (${sch.startTime} – ${sch.endTime})`
      : `En espera · Se activa a las ${sch.startTime} (hasta ${sch.endTime})`,
    shortLabel: inWindow ? `Guardia activa (${sch.startTime}–${sch.endTime})` : `En espera (${sch.startTime}–${sch.endTime})`
  };
}

export function isChatExcludedFromBot(config, chat, incomingText = '') {
  const sch = normalizeSchedule(config.schedule || DEFAULT_SCHEDULE);
  if (!chat) return false;

  // 1. Explicit exclusion list (matches digits, JID, or contact name)
  if (Array.isArray(sch.excludedPhones) && sch.excludedPhones.length > 0) {
    const chatDigits = String(chat.phone || '').replace(/[^\d]/g, '');
    const chatName = String(chat.name || '').toLowerCase();
    for (const entry of sch.excludedPhones) {
      const cleanEntry = String(entry || '').trim();
      if (!cleanEntry) continue;
      if (cleanEntry === chat.jid || cleanEntry === chat.altJid) return true;
      const entryDigits = cleanEntry.replace(/[^\d]/g, '');
      if (entryDigits.length >= 6 && chatDigits && (chatDigits.endsWith(entryDigits) || entryDigits.endsWith(chatDigits))) {
        return true;
      }
      if (cleanEntry.length >= 3 && chatName && chatName.includes(cleanEntry.toLowerCase())) {
        return true;
      }
    }
  }

  // 2. Protect non-commercial / personal chats if enabled
  if (sch.excludePersonalChats && !chat.isGroup) {
    // If incoming message has an explicit product or commercial inquiry, NEVER exclude!
    if (incomingText && isExplicitCustomerInquiry(incomingText)) {
      return false;
    }
    const crm = chat.crm || {};
    const label = String(crm.intentLabel || '').toLowerCase();
    const tags = Array.isArray(crm.tags) ? crm.tags.map((t) => t.toLowerCase()) : [];
    const isPersonal =
      label === 'no comercial' ||
      tags.some((t) => ['personal', 'familia', 'no-comercial', 'no comercial', 'interno'].includes(t));
    if (isPersonal && crm.stage === 'lost') {
      return true;
    }
  }

  return false;
}

export function evaluateAgentControlDecision({ config = loadConfig(), chat = null, channelConnected = true, incomingText = '', now = new Date() } = {}) {
  const schedule = evaluateSchedule(config, now);
  const res = (canAutoReply, code, label) => ({ canAutoReply, shouldReply: canAutoReply, code, label, reason: label, schedule });

  if (!channelConnected) return res(false, 'channel_disconnected', 'Canal desconectado');
  if (!config.botEnabled || schedule.mode === 'off') return res(false, 'global_paused', 'Pausado globalmente');
  if (chat?.isGroup && !config.replyInGroups) return res(false, 'group_ignored', 'Grupo ignorado');
  if (chat?.crm?.followUpOptOut && chat?.aiPaused) return res(false, 'opt_out', 'Baja voluntaria');
  if (chat && isChatExcludedFromBot(config, chat, incomingText)) return res(false, 'manually_excluded', 'Excluido manualmente');
  if (chat?.aiPaused) return res(false, 'thread_manual', chat.crm?.pauseReason || 'Pausado por asesor');
  if (!schedule.activeNow) return res(false, 'outside_schedule', 'Fuera de horario');
  return res(true, 'active', schedule.mode === 'always' ? 'Activo 24/7' : schedule.statusLabel);
}

export function isExplicitCustomerInquiry(rawText = '') {
  const norm = normalizeMatchText(rawText);
  if (!norm) return false;

  // 1. Exact short inquiry keywords
  if (/^(inf|info|informacion|detalles|precio|precios|costo|costos|libro|libros|apuntes|muestra|muestras|temario|yape)$/.test(norm)) {
    return true;
  }

  // 2. Clear inquiry / product / purchase intent expressions
  const inquiryRegexes = [
    /\b(inf|info|informacion|detalles|caracteristicas|temario|contenido|indice)\b/,
    /\b(precio|precios|costo|costos|valor|cuanto\s+cuesta|cuanto\s+vale|cuanto\s+esta|a\s+cuanto|cuanto\s+es)\b/,
    /\b(libro|libros|apuntes|profesor\s+capi|capi|tarjetas|tarjetas\s+de\s+frases|mapas|mapas\s+mentales|pdf|ingles|curso)\b/,
    /\b(comprar|adquirir|adquisicion|pago|pagar)\b/,
    /\b(muestra|muestras|ver\s+por\s+dentro|ejemplo|ejemplos|paginas)\b/,
    /\b(me\s+interesa|estoy\s+interesado|estoy\s+interesada|deseo\s+el\s+libro|quiero\s+el\s+libro|quiero\s+aprender)\b/,
    /\b(hola|buenas|buenos\s+dias|buenas\s+tardes|buenas\s+noches)\s+(inf|info|informacion|precio|costo|libro|apuntes|me\s+interesa|quisiera|quiero)\b/
  ];

  return inquiryRegexes.some((re) => re.test(norm));
}

// ==================== SENDY PRO / MANYCHAT KEYWORD ENGINE ====================

function normalizeMatchText(str = '') {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¡!¿?.,;:"'()\[\]{}«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function renderTemplateVars(text = '', { config, chatName = '' } = {}) {
  const firstName = String(chatName || '').split(' ')[0] || 'hola';
  const pb = config?.salesPlaybook || {};
  return String(text || '')
    .replaceAll('{nombre}', firstName)
    .replaceAll('{negocio}', config?.businessName || 'nuestro equipo')
    .replaceAll('{horario}', pb.schedule || 'nuestro horario de atención')
    .replaceAll('{pagos}', pb.paymentMethods || 'nuestros métodos de pago oficiales')
    .replaceAll('{ubicacion}', pb.location || '');
}

export function evaluateKeywordRules({ config, incomingText, chat = null, scheduleActive = true }) {
  const rules = Array.isArray(config.salesPlaybook?.keywordTriggers)
    ? config.salesPlaybook.keywordTriggers.map((r, i) => normalizeKeywordRule(r, i))
    : [];
  const normMsg = normalizeMatchText(incomingText);
  if (!normMsg) return null;

  // 1. Check if customer is replying to an active interactive menu (e.g., "1", "2", "3") within last 20 minutes
  if (chat?.crm?.pendingMenuRuleId && Date.now() - (chat.crm.pendingMenuAt || 0) < 20 * 60 * 1000) {
    const menuRule = rules.find((r) => r.id === chat.crm.pendingMenuRuleId && r.enabled);
    if (menuRule && menuRule.menuOptions?.length) {
      const opt = menuRule.menuOptions.find(
        (o) =>
          normalizeMatchText(o.key) === normMsg ||
          (o.label && normMsg === normalizeMatchText(o.label))
      );
      if (opt && opt.reply) {
        return {
          type: 'menu_option',
          rule: menuRule,
          option: opt,
          matchedKeyword: opt.key,
          replyMessages: renderTemplateVars(opt.reply, { config, chatName: chat?.name })
            .split(/\n---\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        };
      }
    }
  }

  // 2. Evaluate active keyword rules
  const sentRuleIds = Array.isArray(chat?.crm?.sentRuleIds) ? chat.crm.sentRuleIds : [];
  for (const rule of rules) {
    if (!rule.enabled || !rule.keywords.length) continue;
    if (rule.when === 'schedule' && !scheduleActive) continue;
    if (rule.sendOncePerChat && sentRuleIds.includes(rule.id)) continue;

    let matchedKw = '';
    for (const kwRaw of rule.keywords) {
      const kw = normalizeMatchText(kwRaw);
      if (!kw) continue;
      if (rule.matchType === 'exact' && normMsg === kw) {
        matchedKw = kwRaw;
        break;
      }
      if (rule.matchType === 'starts_with' && normMsg.startsWith(kw)) {
        matchedKw = kwRaw;
        break;
      }
      if (rule.matchType === 'contains' && normMsg.includes(kw)) {
        matchedKw = kwRaw;
        break;
      }
    }

    if (matchedKw) {
      const replyMessages =
        rule.actionType !== 'ai_guide' && rule.response
          ? renderTemplateVars(rule.response, { config, chatName: chat?.name })
              .split(/\n---\n/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const mainAbs = rule.mediaFile ? resolveMediaFilePath(rule.mediaFile) : '';
      const mainFile = mainAbs ? path.basename(mainAbs) : '';
      const extraMediaFiles = Array.isArray(rule.mediaFiles)
        ? rule.mediaFiles
            .map((f) => {
              const abs = resolveMediaFilePath(f);
              return abs ? path.basename(abs) : '';
            })
            .filter(Boolean)
        : [];
      const allMediaFiles = mainFile
        ? [mainFile, ...extraMediaFiles.filter((f) => f !== mainFile)]
        : [...new Set(extraMediaFiles)];
      const afterMediaText = rule.afterMediaText
        ? renderTemplateVars(rule.afterMediaText, { config, chatName: chat?.name }).trim()
        : '';
      return {
        type: 'rule',
        rule,
        matchedKeyword: matchedKw,
        replyMessages,
        afterMediaText,
        mediaIntervalMs: rule.mediaIntervalMs || 9000,
        mediaFile: allMediaFiles[0] || '',
        mediaFiles: allMediaFiles,
        mediaId: allMediaFiles[0] ? (rule.mediaId || allMediaFiles[0].replace(/\.[^.]+$/, '')) : '',
        mediaUrl: allMediaFiles[0] ? `/media/${encodeURIComponent(allMediaFiles[0])}` : '',
        mediaUrls: allMediaFiles.map((f) => `/media/${encodeURIComponent(f)}`)
      };
    }
  }

  return null;
}

// ==================== GLOBAL ANALYSIS & CHATS ====================

export function loadGlobalAnalysis() {
  if (cachedReport !== null) return cachedReport;
  ensureDataDir();
  if (fs.existsSync(REPORT_PATH)) {
    try {
      cachedReport = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
      return cachedReport;
    } catch {
      cachedReport = null;
    }
  }
  return null;
}

export function saveGlobalAnalysis(report) {
  cachedReport = report || null;
  if (report) {
    atomicWriteJson(REPORT_PATH, report);
  }
  return cachedReport;
}

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function formatPhoneFromJid(jid = '') {
  if (!jid) return '';
  if (jid.endsWith('@g.us')) return 'Grupo';
  const raw = jid.split('@')[0].split(':')[0];
  if (jid.endsWith('@lid')) {
    return `ID #${raw.slice(-6)}`;
  }
  if (/^\d{7,14}$/.test(raw)) {
    return `+${raw}`;
  }
  return raw;
}

function normalizeChatCrm(chat) {
  if (!chat.crm || typeof chat.crm !== 'object') {
    chat.crm = { ...DEFAULT_CRM, tags: [] };
  } else {
    chat.crm = {
      ...DEFAULT_CRM,
      ...chat.crm,
      stage: VALID_STAGES.includes(chat.crm.stage) ? chat.crm.stage : 'new',
      intentScore: clampInt(chat.crm.intentScore ?? 0, 0, 100, 0),
      isSuspectBuyer: Boolean(chat.crm.isSuspectBuyer),
      tags: Array.isArray(chat.crm.tags) ? chat.crm.tags : [],
      sentRuleIds: Array.isArray(chat.crm.sentRuleIds) ? chat.crm.sentRuleIds : [],
      estimatedValue: Number(chat.crm.estimatedValue) || 0,
      needsHuman: Boolean(chat.crm.needsHuman)
    };
  }

  if (chat.jid?.endsWith('@lid')) {
    if (chat.altJid && chat.altJid.endsWith('@s.whatsapp.net')) {
      const cleanPhone = formatPhoneFromJid(chat.altJid);
      if (chat.name === chat.phone) chat.name = cleanPhone;
      chat.phone = cleanPhone;
    } else if (/^\+\d{13,}$/.test(chat.phone || '')) {
      const cleanLid = formatPhoneFromJid(chat.jid);
      if (chat.name === chat.phone) chat.name = `Contacto ${cleanLid}`;
      chat.phone = cleanLid;
    }
  }
  return chat;
}

export function resetChatsCache() {
  cachedChats = null;
}

export function loadChats() {
  if (cachedChats) return cachedChats;
  ensureDataDir();
  if (fs.existsSync(CHATS_PATH)) {
    try {
      const raw = fs.readFileSync(CHATS_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const c of Object.values(parsed)) {
          normalizeChatCrm(c);
        }
        cachedChats = parsed;
        return cachedChats;
      }
    } catch {
      // fall through
    }
  }
  cachedChats = {};
  return cachedChats;
}

function scheduleSaveChats() {
  if (chatSaveTimer) clearTimeout(chatSaveTimer);
  chatSaveTimer = setTimeout(() => {
    chatSaveTimer = null;
    try {
      atomicWriteJson(CHATS_PATH, loadChats());
    } catch (err) {
      console.error('Error guardando chats:', err.message);
    }
  }, 250);
}

export function flushChatsSync() {
  if (chatSaveTimer) {
    clearTimeout(chatSaveTimer);
    chatSaveTimer = null;
  }
  try {
    atomicWriteJson(CHATS_PATH, loadChats());
  } catch (err) {
    console.error('Error guardando chats al cerrar:', err.message);
  }
}

export function getOrCreateChat(jid, meta = {}) {
  const chats = loadChats();
  let chat = chats[jid];

  if (!chat && meta.altJid && chats[meta.altJid]) {
    chat = chats[meta.altJid];
    if (!chat.altJid && jid !== chat.jid) {
      chat.altJid = jid;
    }
  }
  if (!chat) {
    for (const existing of Object.values(chats)) {
      if (existing.altJid && (existing.altJid === jid || (meta.altJid && existing.altJid === meta.altJid))) {
        chat = existing;
        break;
      }
    }
  }

  if (!chat) {
    const isGroup = jid.endsWith('@g.us');
    const phoneSource = jid.endsWith('@s.whatsapp.net') ? jid : (meta.altJid || jid);
    const phone = formatPhoneFromJid(phoneSource);
    chat = normalizeChatCrm({
      jid,
      altJid: meta.altJid || '',
      name: meta.name || (phone.startsWith('ID #') ? `Contacto ${phone}` : phone) || jid,
      phone,
      isGroup,
      aiPaused: false,
      unreadCount: 0,
      lastMessageText: '',
      lastMessageTime: Date.now(),
      messages: [],
      crm: { ...DEFAULT_CRM, tags: [] }
    });
    chats[jid] = chat;
  } else {
    normalizeChatCrm(chat);
    if (meta.altJid && !chat.altJid && meta.altJid !== chat.jid) {
      chat.altJid = meta.altJid;
    }
    if (meta.altJid && meta.altJid.endsWith('@s.whatsapp.net')) {
      chat.phone = formatPhoneFromJid(meta.altJid);
    }
    if (
      meta.name &&
      meta.name.trim() &&
      (chat.name === chat.phone ||
        chat.name === chat.jid ||
        chat.name.startsWith('Contacto ID #') ||
        !chat.name)
    ) {
      chat.name = meta.name.trim();
    } else if (meta.forceName && meta.name && meta.name.trim()) {
      chat.name = meta.name.trim();
    }
  }

  scheduleSaveChats();
  return chat;
}

export function appendMessage(jid, msg, meta = {}) {
  const chat = getOrCreateChat(jid, meta);
  if (msg.id && chat.messages.some((m) => m.id === msg.id)) {
    return { chat, message: null, duplicate: true };
  }

  const normalized = {
    id: msg.id || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    fromMe: Boolean(msg.fromMe),
    isAi: Boolean(msg.isAi),
    isSystemDelivery: Boolean(msg.isSystemDelivery),
    author: msg.fromMe
      ? (msg.isAi || msg.isSystemDelivery ? 'bot' : msg.author === 'operator' ? 'operator' : 'unknown')
      : 'customer',
    duringSleep: Boolean(msg.duringSleep),
    ...(msg.salesAction ? { salesAction: msg.salesAction } : {}),
    ...(msg.salesBlockId ? { salesBlockId: msg.salesBlockId } : {}),
    ...(msg.salesStepId ? { salesStepId: msg.salesStepId } : {}),
    senderName: msg.senderName || '',
    text: String(msg.text || ''),
    mediaUrl: msg.mediaUrl || '',
    mediaId: msg.mediaId || '',
    timestamp: msg.timestamp || Date.now(),
    status: msg.deliveredAt ? 'delivered' : msg.status || (msg.fromMe ? 'sent' : 'received'),
    ...(msg.deliveredAt ? { deliveredAt: msg.deliveredAt } : {}),
    ...(msg.adCreative ? { adCreative: msg.adCreative } : {}),
    ...(msg.adGreetingShown ? { adGreetingShown: true } : {})
  };

  chat.messages.push(normalized);
  if (chat.messages.length > MAX_MESSAGES_PER_CHAT) {
    chat.messages = chat.messages.slice(-MAX_MESSAGES_PER_CHAT);
  }
  chat.lastMessageText = normalized.text;
  chat.lastMessageTime = normalized.timestamp;

  if (!normalized.fromMe) {
    if (meta.adAttribution && Number(meta.adAttribution.at) >= Number(chat.crm.adAttribution?.at || 0)) {
      chat.crm.adAttribution = meta.adAttribution;
    }
    chat.unreadCount = (chat.unreadCount || 0) + 1;
    chat.crm.lastCustomerMsgAt = Math.max(normalized.timestamp, chat.crm.lastCustomerMsgAt || 0);
    chat.crm.lastIncomingEventAt = Math.max(normalized.timestamp, chat.crm.lastIncomingEventAt || 0);
  } else {
    chat.crm.lastReplyAt = normalized.timestamp;
    if (normalized.duringSleep) {
      chat.crm.handledOvernightAt = normalized.timestamp;
    }
  }

  scheduleSaveChats();
  return { chat, message: normalized, duplicate: false };
}

export function markMessageDelivered(jid, messageId, at) {
  const chat = getChatByJid(jid);
  const message = chat?.messages?.find((item) => item.fromMe && item.id === messageId);
  if (!message || message.deliveredAt) return null;
  message.deliveredAt = at;
  message.status = 'delivered';
  scheduleSaveChats();
  return { chat, message };
}

export function updateChatCrm(jid, patch = {}) {
  const chat = getChatByJid(jid);
  if (!chat) return null;
  normalizeChatCrm(chat);

  if (patch.stage && VALID_STAGES.includes(patch.stage)) {
    chat.crm.stage = patch.stage;
  }
  if (patch.intentScore !== undefined) {
    chat.crm.intentScore = clampInt(patch.intentScore, 0, 100, chat.crm.intentScore || 0);
  }
  if (typeof patch.intentLabel === 'string') {
    chat.crm.intentLabel = patch.intentLabel.trim().slice(0, 40);
  }
  if (patch.isSuspectBuyer !== undefined) {
    chat.crm.isSuspectBuyer = Boolean(patch.isSuspectBuyer);
  }
  if (Array.isArray(patch.tags)) {
    chat.crm.tags = [...new Set(patch.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 10);
  }
  if (typeof patch.addTag === 'string' && patch.addTag.trim()) {
    const t = patch.addTag.trim();
    if (!chat.crm.tags.includes(t)) {
      chat.crm.tags = [...chat.crm.tags, t].slice(0, 10);
    }
  }
  if (typeof patch.interest === 'string') {
    chat.crm.interest = patch.interest.trim().slice(0, 120);
  }
  if (typeof patch.objection === 'string') {
    chat.crm.objection = patch.objection.trim().slice(0, 140);
  }
  if (typeof patch.nextAction === 'string') {
    chat.crm.nextAction = patch.nextAction.trim().slice(0, 160);
  }
  if (typeof patch.recommendedOfferId === 'string') {
    chat.crm.recommendedOfferId = patch.recommendedOfferId.trim().slice(0, 60);
  }
  if (patch.estimatedValue !== undefined) {
    const val = Number(patch.estimatedValue);
    chat.crm.estimatedValue = Number.isFinite(val) && val >= 0 ? val : 0;
  }
  if (patch.needsHuman !== undefined) {
    chat.crm.needsHuman = Boolean(patch.needsHuman);
  }
  if (typeof patch.aiSummary === 'string') {
    chat.crm.aiSummary = patch.aiSummary.trim();
  }
  if (typeof patch.suggestedReply === 'string') {
    chat.crm.suggestedReply = patch.suggestedReply.trim();
  }
  if (patch.lastAnalyzedAt !== undefined) {
    chat.crm.lastAnalyzedAt = Number(patch.lastAnalyzedAt) || 0;
  }
  if (patch.handledOvernightAt !== undefined) {
    chat.crm.handledOvernightAt = Number(patch.handledOvernightAt) || 0;
  }
  if (typeof patch.pendingMenuRuleId === 'string') {
    chat.crm.pendingMenuRuleId = patch.pendingMenuRuleId;
  }
  if (patch.pendingMenuAt !== undefined) {
    chat.crm.pendingMenuAt = Number(patch.pendingMenuAt) || 0;
  }
  if (Array.isArray(patch.sentRuleIds)) {
    chat.crm.sentRuleIds = [...new Set(patch.sentRuleIds.map(String).filter(Boolean))];
  }
  if (typeof patch.addSentRuleId === 'string' && patch.addSentRuleId.trim()) {
    const rid = patch.addSentRuleId.trim();
    if (!Array.isArray(chat.crm.sentRuleIds)) chat.crm.sentRuleIds = [];
    if (!chat.crm.sentRuleIds.includes(rid)) {
      chat.crm.sentRuleIds = [...chat.crm.sentRuleIds, rid];
    }
  }
  if (typeof patch.notes === 'string') {
    chat.crm.notes = patch.notes;
  }
  if (patch.followUpSentAt !== undefined) {
    chat.crm.followUpSentAt = Number(patch.followUpSentAt) || 0;
  }
  if (patch.followUpCount !== undefined) {
    chat.crm.followUpCount = Math.max(0, Math.round(Number(patch.followUpCount) || 0));
  }
  if (patch.followUpOptOut !== undefined) {
    chat.crm.followUpOptOut = Boolean(patch.followUpOptOut);
  }
  if (patch.followUpScheduledAt !== undefined) {
    chat.crm.followUpScheduledAt = Number(patch.followUpScheduledAt) || 0;
  }
  if (patch.followUpBlockedByEventAt !== undefined) {
    chat.crm.followUpBlockedByEventAt = Number(patch.followUpBlockedByEventAt) || 0;
  }
  if (patch.outreach && typeof patch.outreach === 'object') {
    chat.crm.outreach = mergeAulaPrimeOutreachState(chat.crm.outreach, patch.outreach);
  }
  if (patch.lastIncomingEventAt !== undefined) {
    chat.crm.lastIncomingEventAt = Number(patch.lastIncomingEventAt) || 0;
  }
  if (patch.lastSamplesSentAt !== undefined) {
    chat.crm.lastSamplesSentAt = Number(patch.lastSamplesSentAt) || 0;
  }
  if (typeof patch.customerGoal === 'string') {
    chat.crm.customerGoal = patch.customerGoal.trim().slice(0, 60);
  }
  if (patch.priceSharedAt !== undefined) {
    chat.crm.priceSharedAt = Number(patch.priceSharedAt) || 0;
  }
  if (patch.greetedAt !== undefined) {
    chat.crm.greetedAt = Number(patch.greetedAt) || 0;
  }
  if (patch.firstVisualSentAt !== undefined) {
    chat.crm.firstVisualSentAt = Number(patch.firstVisualSentAt) || 0;
  }
  if (patch.botDetectedAt !== undefined) {
    chat.crm.botDetectedAt = Number(patch.botDetectedAt) || 0;
  }
  if (patch.twoWayConfirmedAt !== undefined) {
    chat.crm.twoWayConfirmedAt = Number(patch.twoWayConfirmedAt) || 0;
  }
  if (typeof patch.intentStatus === 'string') {
    chat.crm.intentStatus = patch.intentStatus.trim().slice(0, 40);
  }
  if (typeof patch.intentEvidence === 'string') {
    chat.crm.intentEvidence = patch.intentEvidence.trim().slice(0, 180);
  }
  if (patch.intentObservedAt !== undefined) {
    chat.crm.intentObservedAt = Number(patch.intentObservedAt) || 0;
  }
  if (patch.supportOpen !== undefined) {
    chat.crm.supportOpen = Boolean(patch.supportOpen);
  }
  if (typeof patch.supportReason === 'string') {
    chat.crm.supportReason = patch.supportReason.trim().slice(0, 180);
  }
  if (typeof patch.pauseReason === 'string') {
    chat.crm.pauseReason = patch.pauseReason.trim().slice(0, 90);
  }
  if (patch.manualTakeoverAt !== undefined) {
    chat.crm.manualTakeoverAt = Number(patch.manualTakeoverAt) || 0;
  }
  if (patch.manualExclusion !== undefined) {
    chat.crm.manualExclusion = Boolean(patch.manualExclusion);
  }
  if (typeof patch.origin === 'string' && patch.origin.trim()) {
    chat.crm.origin = patch.origin.trim().slice(0, 50);
  }
  if (typeof patch.effectiveMode === 'string' && (!patch.effectiveMode || BOT_MODES.includes(patch.effectiveMode))) {
    chat.crm.effectiveMode = patch.effectiveMode;
  }
  if (typeof patch.conversationReason === 'string') {
    chat.crm.conversationReason = patch.conversationReason.trim().slice(0, 80);
  }
  if (typeof patch.webOrderRef === 'string') {
    chat.crm.webOrderRef = patch.webOrderRef.trim().toUpperCase().slice(0, 48);
  }
  if (patch.webDisambiguationAskedAt !== undefined) {
    chat.crm.webDisambiguationAskedAt = Number(patch.webDisambiguationAskedAt) || 0;
  }
  if (patch.callbackRequest === null || (patch.callbackRequest && typeof patch.callbackRequest === 'object')) {
    chat.crm.callbackRequest = patch.callbackRequest
      ? {
          ...(chat.crm.callbackRequest || {}),
          ...patch.callbackRequest
        }
      : null;
  }
  if (typeof patch.abVariant === 'string') {
    chat.crm.abVariant = patch.abVariant.trim().slice(0, 10);
  }
  if (typeof patch.lastModelUsed === 'string') {
    chat.crm.lastModelUsed = patch.lastModelUsed.trim().slice(0, 80);
  }
  if (typeof patch.lastProviderUsed === 'string') {
    chat.crm.lastProviderUsed = patch.lastProviderUsed.trim().slice(0, 40);
  }
  if (Array.isArray(patch.sentMapasSamples)) {
    chat.crm.sentMapasSamples = [...new Set(patch.sentMapasSamples.map(String).filter(Boolean))];
  }
  if (patch.sentTarjetasSamples !== undefined) {
    chat.crm.sentTarjetasSamples = Boolean(patch.sentTarjetasSamples);
  }
  if (patch.sentVideoDemoAt !== undefined) {
    chat.crm.sentVideoDemoAt = Number(patch.sentVideoDemoAt) || 0;
  }
  if (Array.isArray(patch.pendingSampleQueue)) {
    chat.crm.pendingSampleQueue = patch.pendingSampleQueue.map(String).filter(Boolean);
  }
  if (patch.lastAnalyzedCustomerMsgAt !== undefined) {
    chat.crm.lastAnalyzedCustomerMsgAt = Number(patch.lastAnalyzedCustomerMsgAt) || 0;
  }
  if (typeof patch.lastIncomingMessageId === 'string') {
    chat.crm.lastIncomingMessageId = patch.lastIncomingMessageId;
  }
  if (
    patch.salesQuestion === null ||
    (patch.salesQuestion &&
      ['intro', 'samples', 'payment', 'callback_schedule', 'web_doubt_topic', 'web_pay_confirm', 'web_ref_clarify', 'web_disambiguate'].includes(
        patch.salesQuestion.kind
      ))
  ) {
    chat.crm.salesQuestion = patch.salesQuestion;
  }
  if (patch.salesOperation === null || patch.salesOperation?.incomingId) {
    chat.crm.salesOperation = patch.salesOperation;
  }

  scheduleSaveChats();
  return chat;
}

export function getChatSummaries(skuProjectionFn = null) {
  const chats = loadChats();
  return Object.values(chats)
    .map((c) => {
      normalizeChatCrm(c);
      const skuProjection = typeof skuProjectionFn === 'function' ? skuProjectionFn(c.jid) : null;
      return {
        jid: c.jid,
        altJid: c.altJid || '',
        name: c.name,
        phone: c.phone,
        phoneMasked: c.isGroup ? 'Grupo' : maskPhonePartial(c.phone || c.jid),
        isGroup: c.isGroup,
        aiPaused: Boolean(c.aiPaused),
        aiControlRevision: c.aiControlRevision || 0,
        pauseReason: c.crm?.pauseReason || (c.aiPaused ? 'Pausado por asesor' : ''),
        unreadCount: c.unreadCount || 0,
        lastMessageText: c.lastMessageText || '',
        lastMessageTime: c.lastMessageTime || 0,
        messageCount: c.messages?.length || 0,
        skuProjection,
        crm: { ...c.crm }
      };
    })
    .sort((a, b) => {
      // Priority sorting: open support first, then pending payment, then recent customer message!
      const prioA = a.crm?.supportOpen ? 3 : (a.crm?.intentStatus === 'pago_por_conciliar' ? 2 : (a.unreadCount > 0 ? 1 : 0));
      const prioB = b.crm?.supportOpen ? 3 : (b.crm?.intentStatus === 'pago_por_conciliar' ? 2 : (b.unreadCount > 0 ? 1 : 0));
      if (prioB !== prioA) return prioB - prioA;
      return (b.lastMessageTime || 0) - (a.lastMessageTime || 0);
    });
}

export function getAnalytics(salesMetrics = null, skuProjectionFn = null) {
  const chats = Object.values(loadChats()).filter((c) => !c.isGroup);
  const config = loadConfig();
  const stages = { new: 0, interested: 0, quoted: 0, won: 0, lost: 0 };
  let totalAiReplies = 0;
  let totalCustomerMsgs = 0;
  let needsHumanCount = 0;
  let supportOpenCount = 0;
  let hotLeadsCount = 0;
  let suspectBuyersCount = 0;
  let analyzedChatsCount = 0;
  let scoreSum = 0;
  let closedRevenueFromCrm = 0;
  let pipelineRevenue = 0;
  let unreadTotal = 0;

  const cutoff18h = Date.now() - 18 * 3600 * 1000;
  const overnightChats = [];
  const productPipelineCards = [];

  for (const c of chats) {
    normalizeChatCrm(c);
    const proj = typeof skuProjectionFn === 'function' ? skuProjectionFn(c.jid) : null;
    // Paid book order NEVER regresses below 'won' in contact stage summary
    const effectiveStage = proj?.hasPaidLibro ? 'won' : c.crm.stage;
    stages[effectiveStage] = (stages[effectiveStage] || 0) + 1;

    unreadTotal += c.unreadCount || 0;
    if (c.crm.needsHuman) needsHumanCount++;
    if (c.crm.supportOpen) supportOpenCount++;
    if (c.crm.lastAnalyzedAt > 0) {
      analyzedChatsCount++;
      scoreSum += c.crm.intentScore || 0;
    }
    const isHot =
      !proj?.hasPaidLibro &&
      ((c.crm.intentScore || 0) >= 70 ||
        c.crm.intentStatus === 'intencion_pago' ||
        c.crm.tags.some((t) => t.toLowerCase().includes('caliente') || t.toLowerCase().includes('alto interés')));
    if (isHot) hotLeadsCount++;

    const isSuspect =
      c.crm.isSuspectBuyer ||
      ['interes_declarado', 'evaluando', 'intencion_pago'].includes(c.crm.intentStatus) ||
      (c.crm.intentScore || 0) >= 45 ||
      effectiveStage === 'interested' ||
      effectiveStage === 'quoted';
    if (isSuspect && effectiveStage !== 'won' && effectiveStage !== 'lost') {
      suspectBuyersCount++;
    }

    if (effectiveStage === 'won') closedRevenueFromCrm += Number(c.crm.estimatedValue) || 0;
    // Open pipeline value excludes already paid book revenue!
    if (proj?.hasPaidLibro) {
      if (proj.CAPI_MAPAS?.status === 'cotizado' || proj.CAPI_MAPAS?.status === 'pago_por_conciliar') {
        pipelineRevenue += (proj.CAPI_MAPAS.amountCents || 600) / 100;
      }
    } else if (effectiveStage === 'interested' || effectiveStage === 'quoted') {
      pipelineRevenue += Number(c.crm.estimatedValue) || 10;
    }

    // Per-SKU Embudo projection (Section 6 & Scenarios #43 & #44: book stays closed while Mapas is quoted!)
    if (proj?.hasPaidLibro) {
      productPipelineCards.push({
        cardId: `${c.jid}::CAPI_LIBRO`,
        jid: c.jid,
        name: c.name,
        phoneMasked: maskPhonePartial(c.phone || c.jid),
        sku: 'CAPI_LIBRO',
        productLabel: 'Apuntes Profesor Capi',
        stage: 'won',
        statusLabel: proj.CAPI_LIBRO.label || 'Venta exitosa',
        amountSoles: (proj.CAPI_LIBRO.amountCents || 1000) / 100,
        orderCode: proj.CAPI_LIBRO.orderCode || '',
        lockedByPayment: true,
        intentLabel: 'Pagado',
        supportOpen: Boolean(c.crm.supportOpen),
        lastMessageText: c.lastMessageText || ''
      });
      if (proj.CAPI_MAPAS && proj.CAPI_MAPAS.status !== 'none') {
        const mStage =
          proj.CAPI_MAPAS.status === 'venta_exitosa' || proj.CAPI_MAPAS.status === 'pago_confirmado'
            ? 'won'
            : proj.CAPI_MAPAS.status === 'revertido'
              ? 'lost'
              : 'quoted';
        productPipelineCards.push({
          cardId: `${c.jid}::CAPI_MAPAS`,
          jid: c.jid,
          name: c.name,
          phoneMasked: maskPhonePartial(c.phone || c.jid),
          sku: 'CAPI_MAPAS',
          productLabel: 'Mapas Mentales (S/6)',
          stage: mStage,
          statusLabel: proj.CAPI_MAPAS.label || 'Cotizado',
          amountSoles: (proj.CAPI_MAPAS.amountCents || 600) / 100,
          orderCode: proj.CAPI_MAPAS.orderCode || '',
          lockedByPayment: mStage === 'won',
          intentLabel: mStage === 'won' ? 'Pagado' : 'Evaluando complemento',
          supportOpen: Boolean(c.crm.supportOpen),
          lastMessageText: c.lastMessageText || ''
        });
      }
    } else {
      const subCategory =
        c.crm.followUpOptOut
          ? 'Baja voluntaria'
          : (c.crm.tags || []).some((t) => String(t).toLowerCase() === 'bot externo')
            ? 'Bot externo'
            : (c.crm.tags || []).some((t) => ['personal', 'chat_personal', 'familia'].includes(String(t).toLowerCase()))
              ? 'Personal'
              : c.crm.intentStatus === 'espera'
                ? 'A la espera'
                : '';
      productPipelineCards.push({
        cardId: `${c.jid}::CAPI_LIBRO`,
        jid: c.jid,
        name: c.name,
        phoneMasked: maskPhonePartial(c.phone || c.jid),
        sku: 'CAPI_LIBRO',
        productLabel: c.crm.interest || 'Apuntes Profesor Capi',
        stage: effectiveStage,
        statusLabel: subCategory || c.crm.intentLabel || 'Sin evaluar',
        amountSoles: effectiveStage === 'lost' ? 0 : (Number(c.crm.estimatedValue) || (effectiveStage === 'quoted' ? 10 : 0)),
        orderCode: proj?.CAPI_LIBRO?.orderCode || '',
        lockedByPayment: false,
        intentLabel: c.crm.intentLabel || 'Sin evaluar',
        intentStatus: c.crm.intentStatus || 'sin_evaluar',
        intentEvidence: c.crm.intentEvidence || '',
        supportOpen: Boolean(c.crm.supportOpen),
        lastMessageText: c.lastMessageText || ''
      });
    }

    if ((c.crm.handledOvernightAt || 0) >= cutoff18h) {
      overnightChats.push({
        jid: c.jid,
        name: c.name,
        phone: c.phone,
        stage: effectiveStage,
        intentScore: c.crm.intentScore || 0,
        interest: c.crm.interest || '',
        needsHuman: Boolean(c.crm.needsHuman),
        handledAt: c.crm.handledOvernightAt
      });
    }

    for (const m of c.messages || []) {
      if (m.fromMe && m.isAi) totalAiReplies++;
      if (!m.fromMe) totalCustomerMsgs++;
    }
  }

  // Reconcile verified closed revenue directly from Orders ledger (Panel == Ventas y Pagos!)
  const verifiedClosedRevenue = salesMetrics
    ? Number((Number(salesMetrics.netRevenueCents ?? salesMetrics.confirmedRevenueCents ?? 0) / 100).toFixed(2))
    : closedRevenueFromCrm;

  // Calibration check (Section 6: require >=200 resolved & >=30 positive before showing probability %)
  const calibrationSampleResolved = salesMetrics ? (salesMetrics.paidOrdersCount || 0) + (stages.lost || 0) : 0;
  const calibrationPositive = salesMetrics ? (salesMetrics.paidOrdersCount || 0) : 0;
  const probabilityCalibrated = calibrationSampleResolved >= 200 && calibrationPositive >= 30;

  const priorityLeads = chats
    .map((c) => {
      const proj = typeof skuProjectionFn === 'function' ? skuProjectionFn(c.jid) : null;
      return {
        jid: c.jid,
        name: c.name,
        phone: c.phone,
        phoneMasked: maskPhonePartial(c.phone || c.jid),
        stage: proj?.hasPaidLibro ? 'won' : c.crm.stage,
        intentScore: c.crm.intentScore || 0,
        intentLabel: c.crm.intentLabel || 'Sin evaluar',
        intentStatus: c.crm.intentStatus || 'sin_evaluar',
        intentEvidence: c.crm.intentEvidence || '',
        intentObservedAt: c.crm.intentObservedAt || c.crm.lastCustomerMsgAt || 0,
        isSuspectBuyer: Boolean(c.crm.isSuspectBuyer),
        interest: c.crm.interest || '',
        objection: c.crm.objection || '',
        nextAction: c.crm.nextAction || '',
        aiSummary: c.crm.aiSummary || '',
        estimatedValue: proj?.verifiedTotalCents ? proj.verifiedTotalCents / 100 : (c.crm.estimatedValue || 0),
        needsHuman: Boolean(c.crm.needsHuman),
        supportOpen: Boolean(c.crm.supportOpen),
        supportReason: c.crm.supportReason || '',
        origin: c.crm.origin || 'directo',
        skuProjection: proj,
        lastMessageTime: c.lastMessageTime || 0,
        messageCount: c.messages?.length || 0
      };
    })
    .sort((a, b) => {
      if (b.supportOpen !== a.supportOpen) return (b.supportOpen ? 1 : 0) - (a.supportOpen ? 1 : 0);
      return (b.intentScore - a.intentScore) || (b.lastMessageTime - a.lastMessageTime);
    })
    .slice(0, 15);

  const activeOffersCount = Array.isArray(config.offers)
    ? config.offers.filter((o) => o.active !== false).length
    : 0;

  return {
    totalLeads: chats.length,
    unreadTotal,
    totalAiReplies,
    totalCustomerMsgs,
    needsHumanCount,
    supportOpenCount,
    hotLeadsCount,
    suspectBuyersCount,
    analyzedChatsCount,
    avgIntentScore: analyzedChatsCount > 0 ? Math.round(scoreSum / analyzedChatsCount) : 0,
    activeOffersCount,
    closedRevenue: verifiedClosedRevenue,
    pipelineRevenue: Number(pipelineRevenue.toFixed(2)),
    verifiedSales: salesMetrics
      ? {
          rangeKey: salesMetrics.rangeKey,
          rangeLabel: salesMetrics.rangeLabel,
          rangeStartLima: salesMetrics.rangeStartLima || '',
          countedUntilLima: salesMetrics.countedUntilLima || '',
          paidOrdersCount: salesMetrics.paidOrdersCount || 0,
          uniqueBuyersCount: salesMetrics.uniqueBuyersCount || 0,
          successfulSalesCount: salesMetrics.successfulSalesCount || 0,
          pendingDeliveryCount: salesMetrics.pendingDeliveryCount || 0,
          reviewOrdersCount: salesMetrics.reviewOrdersCount || 0,
          netRevenueCents: salesMetrics.netRevenueCents ?? salesMetrics.confirmedRevenueCents ?? 0,
          grossPaidRevenueCents: salesMetrics.grossPaidRevenueCents ?? salesMetrics.confirmedRevenueCents ?? 0,
          revertedCount: salesMetrics.revertedCount || 0,
          revertedAmountCents: salesMetrics.revertedAmountCents || 0,
          libroSalesCount: salesMetrics.libroSalesCount || 0,
          mapasSalesCount: salesMetrics.mapasSalesCount || 0,
          mapasDenominatorLabel: salesMetrics.mapasDenominatorLabel || '0 de 0'
        }
      : null,
    calibration: {
      probabilityCalibrated,
      resolvedCount: calibrationSampleResolved,
      positiveCount: calibrationPositive,
      note: probabilityCalibrated
        ? 'Calibrado con evidencia histórica'
        : `Etiquetas con evidencia (${calibrationSampleResolved}/200 casos resueltos para publicar %)`
    },
    stages,
    productPipelineCards,
    priorityLeads,
    overnightChats: overnightChats.sort((a, b) => b.handledAt - a.handledAt),
    scheduleStatus: evaluateSchedule(config),
    globalAnalysis: loadGlobalAnalysis()
  };
}

export function getChatByJid(jid) {
  const chats = loadChats();
  const chat = chats[jid];
  return chat ? normalizeChatCrm(chat) : null;
}

export function markChatRead(jid) {
  const chat = getChatByJid(jid);
  if (!chat) return null;
  if (!chat.unreadCount) return chat;
  chat.unreadCount = 0;
  scheduleSaveChats();
  return chat;
}

export function setChatAiPaused(jid, paused, meta = {}) {
  const chat = getChatByJid(jid);
  if (!chat) return null;
  normalizeChatCrm(chat);
  const prevPaused = Boolean(chat.aiPaused);
  const nextPaused = Boolean(paused);
  const prevReason = chat.crm.pauseReason;
  const prevTakeover = chat.crm.manualTakeoverAt;
  chat.aiPaused = nextPaused;
  if (nextPaused) {
    chat.crm.pauseReason = String(meta.reason || 'Pausado por asesor').slice(0, 90);
    if (meta.isManualOperator !== false) {
      chat.crm.manualTakeoverAt = Date.now();
    }
  } else {
    chat.crm.pauseReason = '';
    chat.crm.manualTakeoverAt = 0;
  }
  if (prevPaused !== nextPaused || prevReason !== chat.crm.pauseReason || prevTakeover !== chat.crm.manualTakeoverAt) {
    chat.aiControlRevision = (Number(chat.aiControlRevision) || 0) + 1;
  }
  if (prevPaused !== nextPaused) {
    recordControlAudit({
      threadRef: chat.jid,
      actorRef: meta.actor || 'sistema',
      previousState: { mode: prevPaused ? 'manual' : 'auto' },
      newState: { mode: nextPaused ? 'manual' : 'auto', pauseReason: chat.crm.pauseReason },
      reason: meta.reason || (nextPaused ? 'pausa_hilo' : 'reactivacion_hilo')
    });
  }
  scheduleSaveChats();
  return chat;
}

export function clearChatMessages(jid) {
  const chat = getChatByJid(jid);
  if (!chat) return null;
  chat.messages = [];
  chat.lastMessageText = '';
  chat.unreadCount = 0;
  scheduleSaveChats();
  return chat;
}

export function deleteChat(jid) {
  const chats = loadChats();
  if (!chats[jid]) return false;
  delete chats[jid];
  scheduleSaveChats();
  return true;
}
