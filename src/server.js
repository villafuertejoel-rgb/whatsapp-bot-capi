import { PERSISTENT_ROOT } from './env.js';
import {
  activateSalesPractice, approveSalesPractice, compareSalesPractice, importPracticeReferences, measurePracticeProvider, readSalesPractice,
  restoreSalesPractice, runSalesPractice, salesPracticeStatus, saveSalesPracticeSettings, tickSalesPractice
} from './sales-practice.js';
import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { Server as SocketIOServer } from 'socket.io';
import {
  MEDIA_DIR,
  PROJECT_MEDIA_DIR,
  DEFAULT_ANTIBAN,
  BLOCKED_PUBLIC_MEDIA_KEYS,
  ensureMediaDir,
  listMediaFiles,
  resolveMediaByIdOrFile,
  resolvePrivateLinks,
  resolveAuthorizedPaymentDetails,
  loadConfig,
  saveConfig,
  loadChats,
  loadGlobalAnalysis,
  saveGlobalAnalysis,
  getChatSummaries,
  getChatByJid,
  markChatRead,
  setChatAiPaused,
  updateChatCrm,
  clearChatMessages,
  deleteChat,
  getAnalytics,
  flushChatsSync,
  evaluateSchedule,
  evaluateAgentControlDecision,
  evaluateKeywordRules,
  normalizeKeywordRule
} from './storage.js';
import {
  buildNineBlockPromptBlueprint,
  exportToGoHighLevelFormat,
  buildAntiGhostingProtocol,
  calculatePerformanceRoi,
  researchBusinessForBot,
  generateStandaloneIphoneDemoHtml
} from './video-skills.js';
import {
  generateAIReply,
  analyzeReceiptImageWithGemini,
  analyzeChatConversation,
  generateGlobalExecutiveReport,
  generateCopilotDraft,
  generateOfferToolkit,
  scrapeUrlForTraining,
  learnTrainingFromChats,
  testAiConnection,
  listAvailableModels,
  resolveAiSettings
} from './ai.js';
import {
  SKUS,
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
  MAPAS_PROMO_VALIDITY_MS,
  PRIVATE_MEDIA_IDS,
  BLOCKED_INTERNAL_MEDIA_IDS,
  FIXED_RECEIPT_MESSAGES,
  FIXED_MAPAS_MESSAGES,
  buildMapasOfferMessage,
  resolveReceiptImagePath,
  loadOrdersStore,
  getOrderById,
  getOrdersByJid,
  getProductStageProjectionByJid,
  canAccessMapasOffer,
  createOrReuseOpenOrder,
  registerOfficialMovement,
  reconcilePendingReceiptByMovement,
  recordReceiptAndEvaluate,
  reconcileOrderByOperator,
  markOrderDeliveredManually,
  revertOrderPayment,
  getSalesDashboardMetrics,
  exportOrdersSafeCsv
} from './orders.js';
import {
  WhatsAppManager,
  detectAutomatedOrServiceSender,
  detectSupportOrAccessHelp,
  detectThirdPartyAssetRequest,
  detectVideoRequest,
  detectTarjetasSampleRequest,
  detectMapasConfusionQuestion,
  detectYapeHolderQuestion,
  detectUnverifiedClaimsQuestion,
  detectPostponementWithoutTime,
  detectSpecificTopicSample,
  detectBareGreeting,
  selectNextMapasSamples
} from './whatsapp.js';
import { initDatabase, getDbStatus, listControlAudit, closeDatabase } from './db.js';
import {
  getSalesOrderEventKey, readSalesEvents, recordSalesEvent, summarizeAdSales, summarizeSalesLatency, syncLocalSalesEvents
} from './sales-telemetry.js';
import {
  getKnowledgeStats,
  loadCatalog,
  searchProductKnowledge,
  syncKnowledgeIndexToNeon,
  loadLearningMemory,
  reviewLearningCase,
  resolveUnresolvedQuestion,
  listUnresolvedQuestionsSorted,
  addLearningCaseCandidate
} from './knowledge.js';
import {
  loadPracticeState,
  updatePracticeConfig,
  getTodayBudgetStatus,
  runEconomicalPracticeSession,
  getVideoAbMetrics
} from './practice.js';
import { resetPanelSimulation, simulatePanelTurn } from './panel-simulation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const PORT = process.env.PORT === '0' ? 0 : Number(process.env.PORT) || 3000;
const previewMode = Boolean(process.env.AULA_PRIME_SIMULATION_DATA_DIR);
const HOST = previewMode ? '127.0.0.1' : process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const panelPassword = process.env.AULA_PRIME_PANEL_PASSWORD || '';
const whatsappAutostart = !previewMode && process.env.AULA_PRIME_WA_AUTOSTART !== 'false';

if (PERSISTENT_ROOT && !['127.0.0.1', 'localhost', '::1'].includes(HOST) && !panelPassword) {
  throw new Error('Configura AULA_PRIME_PANEL_PASSWORD antes de exponer un panel con datos persistentes.');
}

function hasPanelAccess(req) {
  if (!panelPassword) return true;
  const expected = Buffer.from('Basic ' + Buffer.from('aulaprime:' + panelPassword).toString('base64'));
  const supplied = Buffer.from(req.headers.authorization || '');
  return supplied.length === expected.length && timingSafeEqual(expected, supplied);
}

const app = express();
app.use((req, res, next) => {
  if (req.path === '/health' || hasPanelAccess(req)) return next();
  res.set('WWW-Authenticate', 'Basic realm="Aula Prime", charset="UTF-8"');
  res.status(401).send('Se requiere acceso al panel de Aula Prime.');
});
app.use(express.json({ limit: '16mb' }));
ensureMediaDir();
if (PROJECT_MEDIA_DIR !== MEDIA_DIR) app.use('/media', express.static(PROJECT_MEDIA_DIR));
app.use('/media', express.static(MEDIA_DIR));
app.use(express.static(PUBLIC_DIR));

const server = http.createServer(app);
const io = new SocketIOServer(server, { allowRequest: (req, done) => done(null, hasPanelAccess(req)) });
const wa = new WhatsAppManager();

function requirePaymentOperator(req, res, next) {
  const configured = String(process.env.AULA_PRIME_PAYMENT_OPERATOR_TOKEN || '').trim();
  const loopbackHost = ['localhost', '127.0.0.1', '::1'].includes(HOST);
  const loopbackPeer = ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (!configured && loopbackHost && loopbackPeer && process.env.NODE_ENV !== 'production') {
    req.paymentOperator = 'Operador local de Aula Prime';
    return next();
  }
  if (!configured) return res.status(503).json({ ok: false, error: 'Falta configurar el acceso del asesor de pagos.' });
  const supplied = Buffer.from(req.get('x-aula-prime-payment-token') || req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1] || '');
  const expected = Buffer.from(configured);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ ok: false, code: 'PAYMENT_OPERATOR_AUTH_REQUIRED', error: 'Se requiere la clave del asesor de pagos.' });
  }
  req.paymentOperator = String(process.env.AULA_PRIME_PAYMENT_OPERATOR_NAME || 'Asesor de pagos de Aula Prime').trim();
  return next();
}

const recentLogs = [];
let lastActualAiUsage = { providerUsed: '', modelUsed: '', failoverUsed: false, at: 0 };

function pushLog(entry) {
  const item = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    level: entry.level || 'info',
    text: entry.text || ''
  };
  recentLogs.unshift(item);
  if (recentLogs.length > 80) recentLogs.pop();
  io.emit('bot:log', item);
}

function getReconciledAnalytics(range = 'all') {
  const salesMetrics = getSalesDashboardMetrics(range);
  return getAnalytics(salesMetrics, getProductStageProjectionByJid);
}

function getReconciledChatSummaries() {
  return getChatSummaries(getProductStageProjectionByJid);
}

function buildConfigSummary(config) {
  const aiSettings = resolveAiSettings(config);
  return {
    botEnabled: config.botEnabled,
    botMode: config.botMode || 'direct_sales',
    revision: config.revision || 1,
    autoFailover: config.autoFailover !== false,
    aiProvider: aiSettings.provider,
    hasApiKey: Boolean(aiSettings.apiKey),
    hasOpenAIKey: Boolean(aiSettings.apiKey),
    businessName: config.businessName,
    assistantName: config.assistantName,
    openaiModel: config.openaiModel || aiSettings.model,
    fallbackModel: config.fallbackModel || aiSettings.fallbackModel,
    lastActualAiUsage,
    currencySymbol: config.currencySymbol || 'S/',
    catalogCount: Array.isArray(config.catalog) ? config.catalog.length : 0,
    offers: Array.isArray(config.offers) ? config.offers : [],
    quickReplies: config.salesPlaybook?.quickReplies || [],
    schedule: config.schedule,
    scheduleStatus: evaluateSchedule(config)
  };
}

function broadcastChatsAndMetrics() {
  io.emit('wa:chats', getReconciledChatSummaries());
  io.emit('crm:analytics', getReconciledAnalytics('all'));
}

wa.on('status', (state) => {
  io.emit('wa:status', state);
});

wa.on('message', ({ jid, message }) => {
  io.emit('wa:message', { jid, message });
});

wa.on('message-delivered', ({ chat, message }) => {
  io.emit('wa:message-delivered', { jid: chat.jid, messageId: message.id, deliveredAt: message.deliveredAt });
});

wa.on('chats-updated', () => {
  broadcastChatsAndMetrics();
});

wa.on('typing', (payload) => {
  io.emit('wa:typing', payload);
});

wa.on('log', (entry) => {
  pushLog(entry);
});

wa.on('ai-usage', (usage) => {
  lastActualAiUsage = usage || lastActualAiUsage;
  io.emit('ai:usage', lastActualAiUsage);
});

wa.on('orders-updated', () => {
  io.emit('orders:updated', getSalesDashboardMetrics('today'));
  io.emit('crm:analytics', getReconciledAnalytics('all'));
  io.emit('wa:chats', getReconciledChatSummaries());
});

// Live schedule status heartbeat every 30s so UI reflects sleep window changes in real time
setInterval(() => {
  const config = loadConfig();
  io.emit('schedule:status', evaluateSchedule(config));
}, 30000);

// ==================== REST API: CORE & CONFIG ====================

app.get('/health', (_req, res) => {
  const deployedCommit = String(process.env.RENDER_GIT_COMMIT || '');
  if (/^[a-f0-9]{40,64}$/i.test(deployedCommit)) res.setHeader('X-Deploy-Commit', deployedCommit);
  res.status(200).send('OK');
});

app.get('/api/status', (_req, res) => {
  const config = loadConfig();
  const aiSettings = resolveAiSettings(config);
  res.json({
    whatsapp: wa.getState(),
    botEnabled: config.botEnabled,
    botMode: config.botMode || 'direct_sales',
    revision: config.revision || 1,
    autoFailover: config.autoFailover !== false,
    aiProvider: aiSettings.provider,
    hasApiKey: Boolean(aiSettings.apiKey),
    businessName: config.businessName,
    model: config.openaiModel || aiSettings.model,
    fallbackModel: config.fallbackModel || aiSettings.fallbackModel,
    lastActualAiUsage,
    schedule: config.schedule,
    scheduleStatus: evaluateSchedule(config),
    antiBan: config.antiBan || DEFAULT_ANTIBAN,
    antiBanStats: wa.getAntiBanStats(),
    db: getDbStatus(),
    knowledge: getKnowledgeStats(),
    analytics: getReconciledAnalytics('all')
  });
});

app.get('/api/analytics', (req, res) => {
  const range = String(req.query?.range || 'all');
  res.json(getReconciledAnalytics(range));
});

app.get('/api/db/status', (_req, res) => {
  res.json({ ok: true, db: getDbStatus(), knowledge: getKnowledgeStats() });
});

app.get('/api/control/audit', (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query?.limit) || 60));
  res.json({ ok: true, items: listControlAudit(limit) });
});

const aiKeyFields = { gemini: 'geminiApiKey', groq: 'groqApiKey', openai: 'openaiApiKey' };
const privateLinkFields = ['libroLink', 'mapasLink', 'packWebLink', 'deliveryLink'];

function clientConfig(config) {
  const response = { ...config, privateDelivery: { ...config.privateDelivery } };
  const { libroLink, mapasLink, packWebLink } = resolvePrivateLinks(config);
  response.deliveryLinksConfigured = { libro: Boolean(libroLink), mapas: Boolean(mapasLink), packWeb: Boolean(packWebLink) };
  response.envKeys = {};
  for (const [provider, field] of Object.entries(aiKeyFields)) {
    response.envKeys[provider] = Boolean(String(config[field] || process.env[provider.toUpperCase() + '_API_KEY'] || '').trim());
    delete response[field];
  }
  for (const field of privateLinkFields) delete response.privateDelivery[field];
  return response;
}

app.get('/api/config', (_req, res) => {
  const cfg = loadConfig();
  const authPay = resolveAuthorizedPaymentDetails(cfg);
  const exposed = clientConfig(cfg);
  res.json({
    ...exposed,
    privateDelivery: { ...exposed.privateDelivery, yapeNumber: authPay.yapeNumber },
    lastActualAiUsage,
    authorizedPaymentMeta: {
      yapeHolderConfigured: authPay.yapeHolderConfigured,
      backupTransferConfigured: authPay.backupTransferConfigured
    }
  });
});

app.put('/api/config', (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    if (body._expectedTrainingRevision !== undefined && Number(body._expectedTrainingRevision) !== loadConfig().trainingRevision) {
      return res.status(409).json({ ok: false, error: 'El entrenamiento activo cambió. Recarga el panel antes de activar otra revisión.' });
    }
    delete body._expectedTrainingRevision;
    const reason = String(body._auditReason || 'Actualización desde panel').slice(0, 120);
    const actor = String(body._auditActor || 'operador_panel').slice(0, 60);
    delete body._auditReason;
    delete body._auditActor;
    for (const field of Object.values(aiKeyFields)) {
      if (typeof body[field] === 'string' && !body[field].trim()) delete body[field];
    }
    if (body.privateDelivery && typeof body.privateDelivery === 'object') {
      for (const field of privateLinkFields) {
        if (typeof body.privateDelivery[field] === 'string' && !body.privateDelivery[field].trim()) delete body.privateDelivery[field];
      }
    }

    const updated = saveConfig(body, { actor, reason });
    const { apiKey, ...aiSettings } = resolveAiSettings(updated);
    io.emit('config:updated', buildConfigSummary(updated));
    io.emit('crm:analytics', getReconciledAnalytics('all'));
    pushLog({ level: 'success', text: `Configuración guardada (${reason}).` });
    res.json({ ok: true, config: clientConfig(updated), aiSettings, scheduleStatus: evaluateSchedule(updated) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== LIVE MODEL DISCOVERY + HEALTH VERIFICATION ====================

function resolveProviderRequestKey(provider, body = {}, config = {}) {
  const typedKey = String(body?.apiKey ?? body?.openaiApiKey ?? '').trim();
  if (typedKey) return { apiKey: typedKey, fromUserInput: true };
  if (provider === 'groq') {
    return {
      apiKey: String(config.groqApiKey || process.env.GROQ_API_KEY || '').trim(),
      fromUserInput: false
    };
  }
  if (provider === 'gemini') {
    return {
      apiKey: String(config.geminiApiKey || process.env.GEMINI_API_KEY || '').trim(),
      fromUserInput: false
    };
  }
  const cfgOpen = String(config.openaiApiKey || '').trim();
  const cleanOpen = cfgOpen.startsWith('gsk_') || cfgOpen.startsWith('AIza') || cfgOpen.startsWith('AQ.') ? '' : cfgOpen;
  return {
    apiKey: String(cleanOpen || process.env.OPENAI_API_KEY || '').trim(),
    fromUserInput: false
  };
}

app.post('/api/ai/models', async (req, res) => {
  const config = loadConfig();
  const provider = ['gemini', 'groq', 'openai'].includes(req.body?.aiProvider)
    ? req.body.aiProvider
    : (config.aiProvider || 'gemini');
  const { apiKey, fromUserInput } = resolveProviderRequestKey(provider, req.body, config);
  const baseUrl = req.body?.baseUrl ?? req.body?.openaiBaseUrl ?? config.openaiBaseUrl;
  const verifyLive = req.body?.verifyLive !== false;

  const result = await listAvailableModels({ apiKey, provider, baseUrl, verifyLive });
  if (result.ok) {
    const currentModelHealth = result.models.find((m) => m.id === config.openaiModel)?.health;
    const patch = {
      aiProvider: result.provider,
      detectedModels: result.models
    };
    if (fromUserInput && apiKey) {
      if (result.provider === 'gemini') patch.geminiApiKey = apiKey;
      else if (result.provider === 'groq') patch.groqApiKey = apiKey;
      else patch.openaiApiKey = apiKey;
    }
    if (
      result.recommendedModel &&
      (!config.openaiModel || !currentModelHealth || currentModelHealth !== 'verified')
    ) {
      patch.openaiModel = result.recommendedModel;
    }
    const updated = saveConfig(patch);
    io.emit('config:updated', buildConfigSummary(updated));
    pushLog({
      level: 'success',
      text: `Modelos verificados (${result.provider} · ${result.verifiedCount || 0} operativos). Activo: ${updated.openaiModel}.`
    });
    result.activeModel = updated.openaiModel;
  }
  res.json(result);
});

app.post('/api/openai/test', async (req, res) => {
  const config = loadConfig();
  const provider = ['gemini', 'groq', 'openai'].includes(req.body?.aiProvider)
    ? req.body.aiProvider
    : (config.aiProvider || 'gemini');
  const { apiKey } = resolveProviderRequestKey(provider, req.body, config);
  const model = req.body?.model ?? req.body?.openaiModel ?? config.openaiModel;
  const baseUrl = req.body?.baseUrl ?? req.body?.openaiBaseUrl ?? config.openaiBaseUrl;
  const allowFailover = Boolean(req.body?.allowFailover);

  const result = await testAiConnection({ apiKey, model, baseUrl, provider, allowFailover });
  res.json(result);
});

// ==================== AI TRAINING CENTER (URL SCRAPER + LEARN FROM CHATS) ====================

app.post('/api/training/scrape-url', async (req, res) => {
  try {
    const url = String(req.body?.url || '').trim();
    const source = await scrapeUrlForTraining(url);
    const config = loadConfig();
    const sources = [source, ...(config.training?.sources || []).filter((s) => s.url !== source.url)].slice(0, 15);
    const updated = saveConfig({
      training: {
        ...config.training,
        sources
      }
    });
    io.emit('config:updated', buildConfigSummary(updated));
    pushLog({ level: 'success', text: `Fuente web añadida al entrenamiento: "${source.title}".` });
    res.json({ ok: true, source, training: updated.training });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/training/learn-from-chats', async (_req, res) => {
  try {
    const config = loadConfig();
    const chats = Object.values(loadChats());
    const learned = await learnTrainingFromChats({ config, chats });
    pushLog({
      level: 'success',
      text: `Entrenamiento extraído de tus chats: ${learned.qaPairs.length} preguntas/respuestas sugeridas.`
    });
    res.json({ ok: true, learned });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== SENDY PRO KEYWORD RULE LIVE TESTER ====================

app.post('/api/keywords/test', (req, res) => {
  try {
    const current = loadConfig();
    const cfg = req.body?.config ? { ...current, ...req.body.config } : current;
    const text = String(req.body?.text || '').trim();
    const simulateSleep = Boolean(req.body?.simulateSleep);
    const pendingMenuRuleId = String(req.body?.pendingMenuRuleId || '');

    if (!text) {
      return res.status(400).json({ ok: false, error: 'Escribe un mensaje de prueba.' });
    }

    const schedule = evaluateSchedule(cfg);
    const scheduleActive = simulateSleep ? true : schedule.shouldRunKeywords;
    const mockChat = {
      name: 'Cliente',
      crm: {
        pendingMenuRuleId,
        pendingMenuAt: pendingMenuRuleId ? Date.now() : 0
      }
    };

    const match = evaluateKeywordRules({
      config: cfg,
      incomingText: text,
      chat: mockChat,
      scheduleActive
    });

    if (!match) {
      return res.json({
        ok: true,
        matched: false,
        scheduleStatus: schedule,
        willFallbackToAi: simulateSleep ? true : schedule.shouldReplyAi,
        message:
          simulateSleep || schedule.shouldReplyAi
            ? 'Ninguna regla exacta coincidió: respondería tu Agente IA usando tu entrenamiento y catálogo.'
            : `Ninguna regla coincidió y el bot está fuera de horario (${schedule.shortLabel}): NO respondería automáticamente.`
      });
    }

    if (match.type === 'menu_option') {
      return res.json({
        ok: true,
        matched: true,
        matchType: 'menu_option',
        ruleName: match.rule.name,
        matchedKeyword: `Opción ${match.option.key} (${match.option.label})`,
        actionType: 'menu_option',
        replies: match.replyMessages,
        crmEffects: []
      });
    }

    const r = match.rule;
    const crmEffects = [];
    if (r.tag) crmEffects.push(`Etiqueta: ${r.tag}`);
    if (r.stage) crmEffects.push(`Etapa: ${r.stage}`);
    if (r.pauseAndHandoff) crmEffects.push('Pausa bot y alerta a asesor humano');

    return res.json({
      ok: true,
      matched: true,
      matchType: 'rule',
      ruleId: r.id,
      ruleName: r.name,
      matchedKeyword: match.matchedKeyword,
      actionType: r.actionType,
      replies: match.replyMessages,
      mediaUrl: match.mediaUrl || '',
      mediaId: match.mediaId || '',
      aiGuide: r.actionType === 'ai_guide' ? r.response : '',
      crmEffects,
      nextPendingMenuRuleId: r.actionType === 'menu' ? r.id : ''
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== MEDIA LIBRARY (IMAGES FOR WHATSAPP RULES) ====================

app.get('/api/media', (_req, res) => {
  res.json({ ok: true, items: listMediaFiles() });
});

app.post('/api/media/upload', async (req, res) => {
  try {
    ensureMediaDir();
    const rawName = String(req.body?.mediaId || req.body?.filename || `IMG_${Date.now()}`).trim();
    const dataUrl = String(req.body?.dataUrl || '').trim();
    const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
    if (!m) {
      return res.status(400).json({ ok: false, error: 'Formato de imagen inválido (usa PNG, JPG o WEBP).' });
    }
    const rawExt = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    const safeBase = rawName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || `IMG_${Date.now()}`;
    const rawBuf = Buffer.from(m[2], 'base64');
    if (rawBuf.length > 10 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'La imagen supera el límite de 10 MB.' });
    }

    // Automatically compress uploaded images for WhatsApp anti-ban lightweight delivery (<150 KB target)
    let outBuf = rawBuf;
    let outExt = rawExt;
    const isQrImage = /qr|yape/i.test(safeBase);
    try {
      if (rawExt !== 'gif') {
        if (isQrImage) {
          outExt = 'png';
          outBuf = await sharp(rawBuf)
            .resize({ width: 720, withoutEnlargement: true })
            .png({ palette: true, quality: 85, compressionLevel: 9 })
            .toBuffer();
        } else {
          outExt = 'jpg';
          outBuf = await sharp(rawBuf)
            .resize({ width: 1024, height: 1280, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 78, mozjpeg: true, progressive: true })
            .toBuffer();
        }
      }
    } catch {
      outBuf = rawBuf;
      outExt = rawExt;
    }

    const filename = `${safeBase}.${outExt}`;
    fs.writeFileSync(path.join(MEDIA_DIR, filename), outBuf);
    const savedPct = rawBuf.length > 0 ? Math.max(0, Math.round((1 - outBuf.length / rawBuf.length) * 100)) : 0;
    pushLog({
      level: 'success',
      text: `Imagen "${filename}" optimizada (${Math.round(outBuf.length / 1024)} KB, -${savedPct}%) y subida a la biblioteca.`
    });
    res.json({
      ok: true,
      mediaFile: filename,
      mediaId: safeBase,
      sizeBytes: outBuf.length,
      mediaUrl: `/media/${encodeURIComponent(filename)}`,
      items: listMediaFiles()
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== SANDBOX SIMULATOR (RULES + MENU + SLEEP + AI) ====================

app.get('/api/simulator/catalog', (_req, res) => {
  const { CAPI_LIBRO: book, CAPI_TARJETAS: cards } = loadCatalog().productos;
  res.json({ title: book.titulo, priceCents: book.precio_centimos, cards: cards.tarjetas });
});

const simulatorQr = QRCode.toBuffer('Aula Prime · Simulación local sin cobro', { width: 192, margin: 2 });
app.get('/api/simulator/qr', async (_req, res) => {
  res.type('png').send(await simulatorQr);
});

app.post('/api/simulator/turn', async (req, res) => {
  try {
    res.json(await simulatePanelTurn(req.body, loadConfig()));
  } catch (error) {
    res.status(error.status || 500).json({
      ok: false,
      error: error.status ? error.message : 'No se pudo iniciar el motor de prueba. Vuelve a intentarlo.'
    });
  }
});

app.delete('/api/simulator/session/:id', async (req, res) => {
  try {
    await resetPanelSimulation(req.params.id);
    res.sendStatus(204);
  } catch {
    res.status(500).json({ ok: false, error: 'No se pudo cerrar el chat de prueba.' });
  }
});

app.post('/api/sandbox/chat', async (req, res) => {
  try {
    const current = loadConfig();
    const overrideConfig = req.body?.config ? { ...current, ...req.body.config } : current;
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const userMessage = String(req.body?.message || '').trim();
    const simulateSleep = Boolean(req.body?.simulateSleep);
    const pendingMenuRuleId = String(req.body?.pendingMenuRuleId || '');
    const sentRuleIds = Array.isArray(req.body?.sentRuleIds) ? req.body.sentRuleIds.map(String) : [];
    const simulateMapasEligible = Boolean(req.body?.simulateMapasEligible);
    const simulateMapasExpired = Boolean(req.body?.simulateMapasExpired);

    if (!userMessage) {
      return res.status(400).json({ ok: false, error: 'Escribe un mensaje para probar el agente.' });
    }

    const antiBanSim = { ...DEFAULT_ANTIBAN, ...(overrideConfig.antiBan || {}) };
    if (antiBanSim.enabled && antiBanSim.botToBotShield) {
      const botSimCheck = detectAutomatedOrServiceSender({
        senderName: String(req.body?.senderName || ''),
        text: userMessage
      });
      if (botSimCheck.isBot) {
        return res.json({
          ok: true,
          source: 'anti_bot_shield',
          matchedRuleName: `🛡️ Escudo Anti-Bot (${botSimCheck.reason})`,
          reply: '🛡️ [Chat silenciado automáticamente: detectado como bot externo, cuenta oficial de banco/Yape o mensaje automático. En WhatsApp real NO se envía ninguna respuesta ni QR.]',
          replies: [],
          mediaUrl: '',
          mediaUrls: [],
          mediaId: '',
          nextPendingMenuRuleId: '',
          nextSentRuleIds: sentRuleIds,
          crmMeta: { stage: 'lost', intentScore: 0, ignoreChat: true, isOtherBot: true, needsHuman: false },
          modelUsed: 'Escudo Anti-Bot (0 tokens)',
          latencyMs: 2
        });
      }
    }

    const normUserMsg = userMessage
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[¡!¿?.,;:"'()\[\]{}«»]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Hard block third-party / competitor internal assets in sandbox too (Scenario #41)
    if (detectThirdPartyAssetRequest(normUserMsg)) {
      const replyText = 'Ese material interno no corresponde al catálogo público de Aula Prime 😊 Con gusto te muestro páginas reales de los *Apuntes de Inglés del Profesor Capi* o nuestro video demo corto de 20 segundos.';
      return res.json({
        ok: true,
        source: 'keyword_rule',
        matchedRuleName: 'Bloqueo referencia externa (seguridad)',
        reply: replyText,
        replies: [replyText],
        mediaUrl: '',
        mediaUrls: [],
        mediaId: '',
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: { stage: 'interested', intentScore: 40, intentStatus: 'consulta', needsHuman: false },
        modelUsed: 'Bloqueo seguridad (0 tokens)',
        latencyMs: 2
      });
    }

    // Explicit video demo request in sandbox -> verified 20s demo ONLY (Scenario #40)
    if (detectVideoRequest(normUserMsg)) {
      const replyText = '¡Claro! 😊 Aquí tienes el recorrido rápido de 20 segundos por dentro de los *Apuntes de Inglés del Profesor Capi* (explicado en español y súper visual). ¿Te gustaría ver unas páginas con más calma o te paso el QR de Yape (*S/10*)?';
      return res.json({
        ok: true,
        source: 'keyword_rule',
        matchedRuleName: `Video demo verificado 20s (${VIDEO_DEMO_MEDIA_FILE})`,
        reply: replyText,
        replies: [replyText],
        mediaUrl: `/media/${encodeURIComponent(VIDEO_DEMO_MEDIA_FILE)}`,
        mediaUrls: [`/media/${encodeURIComponent(VIDEO_DEMO_MEDIA_FILE)}`],
        mediaId: VIDEO_DEMO_MEDIA_ID,
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: { stage: 'interested', intentScore: 70, intentStatus: 'interesado', needsHuman: false },
        modelUsed: 'Video verificado 20s (0 tokens)',
        latencyMs: 2
      });
    }

    // Explicit Tarjetas / Bono preview request in sandbox (Scenario #12)
    if (detectTarjetasSampleRequest(normUserMsg)) {
      const replyText = '¡Claro! 😊 Aquí tienes dos páginas reales del bono de *200 tarjetas («No lo traduzcas, dilo»)* incluido gratis con el libro de S/10.';
      const urls = TARJETAS_SAMPLE_FILES.map((f) => `/media/${encodeURIComponent(f)}`);
      return res.json({
        ok: true,
        source: 'keyword_rule',
        matchedRuleName: 'Muestras bono 200 tarjetas (tarjetas_p002, tarjetas_p004)',
        reply: replyText,
        replies: [replyText],
        mediaUrl: urls[0],
        mediaUrls: urls,
        mediaId: 'tarjetas_p002',
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: { stage: 'interested', intentScore: 70, intentStatus: 'interesado', needsHuman: false },
        modelUsed: 'Muestras tarjetas (0 tokens)',
        latencyMs: 2
      });
    }

    // Specific topic sample in sandbox (Scenario #7: e.g. comida en viaje -> solo p296!)
    const simSpecific = detectSpecificTopicSample(normUserMsg);
    if (simSpecific) {
      const u = `/media/${encodeURIComponent(simSpecific.mediaFile)}`;
      return res.json({
        ok: true,
        source: 'keyword_rule',
        matchedRuleName: `Muestra puntual (${simSpecific.ref})`,
        reply: simSpecific.replyText,
        replies: [simSpecific.replyText],
        mediaUrl: u,
        mediaUrls: [u],
        mediaId: simSpecific.mediaId,
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: { stage: 'interested', intentScore: 70, intentStatus: 'interesado', needsHuman: false },
        modelUsed: 'Página verificada (0 tokens)',
        latencyMs: 2
      });
    }

    // Server-side hard gate in Sandbox too: Mapas Mentales S/6 reserved for verified delivered buyers!
    const mentionsMapasSim = /\b(mapas|mapa mental|mapas mentales|ingles visual)\b/.test(normUserMsg);
    const mentionsOtherNumberSim =
      /\b(otro numero|otra linea|otro celular|otro telefono|otro whatsapp|numero de mi|desde otro|con otro numero|con otro cel|otro contacto)\b/.test(
        normUserMsg
      );
    const lastHistBot = [...history].reverse().find((h) => h && (h.role === 'assistant' || h.fromMe));
    const lastHistBotText = String(lastHistBot?.content || lastHistBot?.text || '').toLowerCase();
    const isInMapasCtxSim =
      lastHistBotText.includes('mapas mentales de ingles') ||
      lastHistBotText.includes('mapas mentales de inglés') ||
      lastHistBotText.includes('promoción del profesor capi') ||
      lastHistBotText.includes('comprar los mapas') ||
      lastHistBotText.includes('comprar el pdf completo por s/6') ||
      lastHistBotText.includes('ver una muestra o comprarlos por separado');

    const wantsDeclineSim =
      /^(no|no gracias|nop|nope|paso|por ahora no|ahora no|luego|despues|mas adelante|tal vez luego|solo el libro|solo queria el libro|gracias solo queria el libro)$/.test(
        normUserMsg
      ) ||
      /\b(no gracias|no quiero|no me interesa|ahora no|por ahora no|solo queria el libro|solo el libro|no los quiero|no voy a comprar)\b/.test(
        normUserMsg
      );
    const wantsSampleSim = /\b(muestra|ver una muestra|ver muestra|pagina|ejemplo|como es|por dentro)\b/.test(normUserMsg);
    const wantsBuySim =
      /\b(comprar|comprarlos|quiero comprar|lo quiero|los quiero|yape|pagar|pedido|adquirir|dame el yape|si quiero|si por favor|si los quiero|si comprarlo|si comprarlos|si me interesa)\b/.test(
        normUserMsg
      ) && !wantsDeclineSim;

    if (mentionsMapasSim || (simulateMapasEligible && isInMapasCtxSim && (wantsDeclineSim || wantsSampleSim || wantsBuySim))) {
      if (!simulateMapasEligible) {
        const replyText = mentionsOtherNumberSim
          ? FIXED_MAPAS_MESSAGES.OTHER_NUMBER_REVIEW
          : FIXED_MAPAS_MESSAGES.NOT_ELIGIBLE;
        return res.json({
          ok: true,
          source: 'keyword_rule',
          matchedRuleName: mentionsOtherNumberSim
            ? 'Revisión compra con otro número (Mapas)'
            : 'Bloqueo de servidor (Mapas solo compradores)',
          reply: replyText,
          replies: [replyText],
          mediaUrl: '',
          mediaUrls: [],
          mediaId: '',
          nextPendingMenuRuleId: '',
          nextSentRuleIds: sentRuleIds,
          crmMeta: {
            stage: 'interested',
            intentScore: 40,
            interest: mentionsOtherNumberSim ? 'Mapas (revisar otro número)' : 'Mapas (no elegible)',
            objection: '',
            needsHuman: mentionsOtherNumberSim
          },
          modelUsed: 'Bloqueo servidor (0 tokens)',
          latencyMs: 3
        });
      }
      if (simulateMapasExpired) {
        return res.json({
          ok: true,
          source: 'keyword_rule',
          matchedRuleName: 'Promoción Mapas vencida (5h cumplidas)',
          reply: FIXED_MAPAS_MESSAGES.EXPIRED,
          replies: [FIXED_MAPAS_MESSAGES.EXPIRED],
          mediaUrl: '',
          mediaUrls: [],
          mediaId: '',
          nextPendingMenuRuleId: '',
          nextSentRuleIds: sentRuleIds,
          crmMeta: { stage: 'interested', intentScore: 30, interest: 'Mapas (promo vencida)', objection: '', needsHuman: false },
          modelUsed: 'Control vigencia 5h (0 tokens)',
          latencyMs: 3
        });
      }
      if (wantsDeclineSim) {
        return res.json({
          ok: true,
          source: 'keyword_rule',
          matchedRuleName: 'Cierre cordial Mapas (no desea comprar)',
          reply: FIXED_MAPAS_MESSAGES.DECLINE,
          replies: [FIXED_MAPAS_MESSAGES.DECLINE],
          mediaUrl: '',
          mediaUrls: [],
          mediaId: '',
          nextPendingMenuRuleId: '',
          nextSentRuleIds: sentRuleIds,
          crmMeta: { stage: 'won', intentScore: 20, interest: 'Solo libro', objection: '', needsHuman: false },
          modelUsed: 'Regla privada verificada (0 tokens)',
          latencyMs: 3
        });
      }
      if (wantsSampleSim && !wantsBuySim) {
        return res.json({
          ok: true,
          source: 'keyword_rule',
          matchedRuleName: `Muestra privada Mapas (${MAPAS_SAMPLE_MEDIA_FILE})`,
          reply: FIXED_MAPAS_MESSAGES.SAMPLE_CAPTION,
          replies: [FIXED_MAPAS_MESSAGES.SAMPLE_CAPTION],
          mediaUrl: `/media/${MAPAS_SAMPLE_MEDIA_FILE}`,
          mediaUrls: [`/media/${MAPAS_SAMPLE_MEDIA_FILE}`],
          mediaId: MAPAS_SAMPLE_MEDIA_ID,
          nextPendingMenuRuleId: '',
          nextSentRuleIds: sentRuleIds,
          crmMeta: { stage: 'interested', intentScore: 70, interest: 'Mapas Mentales', objection: '', needsHuman: false },
          modelUsed: 'Regla privada verificada (0 tokens)',
          latencyMs: 3
        });
      }
      if (wantsBuySim) {
        const asksNumberSim =
          /\b(numero de yape|dame el numero|pasame el numero|por numero|no carga el qr|no puedo escanear|sin qr)\b/.test(
            normUserMsg
          );
        const replyText = asksNumberSim ? FIXED_MAPAS_MESSAGES.PAYMENT_YAPE_NUMBER : FIXED_MAPAS_MESSAGES.PAYMENT_YAPE;
        return res.json({
          ok: true,
          source: 'keyword_rule',
          matchedRuleName: asksNumberSim ? 'Orden independiente Mapas S/6 (Número)' : 'Orden independiente Mapas S/6 (QR Yape)',
          reply: replyText,
          replies: [replyText],
          mediaUrl: asksNumberSim ? '' : `/media/${YAPE_QR_MEDIA_FILE}`,
          mediaUrls: asksNumberSim ? [] : [`/media/${YAPE_QR_MEDIA_FILE}`],
          mediaId: asksNumberSim ? '' : YAPE_QR_MEDIA_ID,
          nextPendingMenuRuleId: '',
          nextSentRuleIds: sentRuleIds,
          crmMeta: { stage: 'quoted', intentScore: 90, interest: 'Mapas Mentales S/6', objection: '', needsHuman: false },
          modelUsed: 'Regla privada verificada (0 tokens)',
          latencyMs: 3
        });
      }
      const offerMsg = buildMapasOfferMessage(Date.now() + MAPAS_PROMO_VALIDITY_MS);
      return res.json({
        ok: true,
        source: 'keyword_rule',
        matchedRuleName: `Oferta privada Mapas S/6 (${MAPAS_PROMO_MEDIA_FILE} · 5h)`,
        reply: offerMsg,
        replies: [offerMsg],
        mediaUrl: `/media/${MAPAS_PROMO_MEDIA_FILE}`,
        mediaUrls: [`/media/${MAPAS_PROMO_MEDIA_FILE}`],
        mediaId: MAPAS_PROMO_MEDIA_ID,
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: { stage: 'interested', intentScore: 75, interest: 'Mapas Mentales S/6', objection: '', needsHuman: false },
        modelUsed: 'Regla privada verificada (0 tokens)',
        latencyMs: 3
      });
    }

    // Server-side hard gate: Backup bank transfer / CCI
    if (/\b(transferencia|transferir|cci|cuenta bancaria|otro banco|cuenta de banco)\b/.test(normUserMsg)) {
      const pd = overrideConfig.privateDelivery || {};
      const asksCci = /\b(cci|otro banco|interbancaria)\b/.test(normUserMsg);
      const hasBank = Boolean(String(pd.backupTransferBank || '').trim() && String(pd.backupTransferHolder || '').trim() && String(pd.backupTransferAccount || '').trim());
      const hasCci = Boolean(String(pd.backupTransferCci || '').trim());
      const replyText =
        (asksCci && !hasCci) || !hasBank
          ? 'Te ayudo a coordinar la transferencia con Aula Prime para que puedas confirmar los datos antes de pagar.'
          : `Puedes transferir a:\n🏦 *Banco:* ${pd.backupTransferBank}\n👤 *Titular:* ${pd.backupTransferHolder}\n🔢 *Cuenta:* ${pd.backupTransferAccount}${hasCci ? `\n🌐 *CCI:* ${pd.backupTransferCci}` : ''}\n\nEnvíame el comprobante por este chat para verificar el abono.`;
      return res.json({
        ok: true,
        source: 'keyword_rule',
        matchedRuleName: 'Transferencia bancaria de respaldo',
        reply: replyText,
        replies: [replyText],
        mediaUrl: '',
        mediaUrls: [],
        mediaId: '',
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: { stage: 'quoted', intentScore: 80, interest: 'Transferencia', objection: '', needsHuman: (asksCci && !hasCci) || !hasBank },
        modelUsed: 'Regla privada (0 tokens)',
        latencyMs: 3
      });
    }

    // 1. Evaluate Sendy Pro Keyword Rules & Menus first (exact parity with live WhatsApp!)
    const mockChat = {
      name: 'Cliente de Prueba',
      crm: {
        pendingMenuRuleId,
        pendingMenuAt: pendingMenuRuleId ? Date.now() : 0,
        sentRuleIds
      }
    };
    const kwMatch = evaluateKeywordRules({
      config: overrideConfig,
      incomingText: userMessage,
      chat: mockChat,
      scheduleActive: true
    });

    if (kwMatch && kwMatch.type === 'menu_option' && kwMatch.replyMessages.length > 0) {
      return res.json({
        ok: true,
        source: 'menu_option',
        matchedRuleName: `${kwMatch.rule.name} → Opción ${kwMatch.option.key}`,
        reply: kwMatch.replyMessages.join('\n\n'),
        replies: kwMatch.replyMessages,
        mediaUrl: '',
        mediaId: '',
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: {
          stage: 'interested',
          intentScore: 60,
          interest: kwMatch.option.label || kwMatch.rule.name,
          objection: '',
          needsHuman: false
        },
        modelUsed: 'Regla local (0 tokens)',
        latencyMs: 5
      });
    }

    const alreadyGreetedSim =
      sentRuleIds.includes('kw_ad_entry') ||
      history.some((h) => h && (h.role === 'assistant' || h.fromMe) && /\b(hola|bienvenid|buen[oa]s)\b/i.test(String(h.content || h.text || '')));
    const hasPriorBotReplySim = history.some((h) => h && (h.role === 'assistant' || h.fromMe));
    const hasPriorMediaSim = history.some((h) => h && (h.role === 'assistant' || h.fromMe) && Boolean(h.mediaUrl || h.mediaId));
    const isFirstBotReplySim = !hasPriorBotReplySim && !hasPriorMediaSim && !sentRuleIds.includes('kw_ad_entry');
    const twoStepActiveSim = Boolean(antiBanSim.enabled && antiBanSim.twoStepFirstContact);
    const nonVisualRulesSim = new Set(['kw_handoff', 'kw_who_are_you', 'kw_yape_number', 'kw_think_about_it']);

    let keywordGuide = '';
    let forceSendImage = '';
    let markRuleId = '';
    const aiCredsSim = resolveAiSettings(overrideConfig);
    if (kwMatch && kwMatch.type === 'rule') {
      const rule = kwMatch.rule;
      const shouldAiReasonSim =
        rule.actionType === 'ai_guide' ||
        (antiBanSim.enabled && antiBanSim.aiFirstReasoning && rule.actionType !== 'menu' && Boolean(aiCredsSim.apiKey));

      if (shouldAiReasonSim && aiCredsSim.apiKey) {
        keywordGuide = [
          `Intención detectada (${rule.name}, disparador "${kwMatch.matchedKeyword}").`,
          rule.response ? `Guía sugerida (NO copies literal, razona y adáptala al mensaje): ${rule.response}` : ''
        ]
          .filter(Boolean)
          .join('\n');
        markRuleId = rule.sendOncePerChat ? rule.id : '';
      } else {
        const nextSentRuleIds =
          rule.sendOncePerChat && !sentRuleIds.includes(rule.id)
            ? [...sentRuleIds, rule.id]
            : sentRuleIds;
        if ((rule.actionType === 'exact' || rule.actionType === 'menu') && (kwMatch.replyMessages.length > 0 || kwMatch.mediaUrl || (kwMatch.mediaUrls && kwMatch.mediaUrls.length > 0))) {
          let allowedUrls = (kwMatch.mediaUrls?.length ? kwMatch.mediaUrls : (kwMatch.mediaUrl ? [kwMatch.mediaUrl] : []))
            .filter((u) => {
              const id = decodeURIComponent(u.split('/').pop() || '').replace(/\.[^.]+$/, '').toUpperCase();
              return !PRIVATE_MEDIA_IDS.has(id) || simulateMapasEligible;
            });
          let effectiveMediaId = kwMatch.mediaId || '';
          if (twoStepActiveSim && isFirstBotReplySim) {
            allowedUrls = [];
            effectiveMediaId = '';
          } else if (isFirstBotReplySim && allowedUrls.length === 0 && !nonVisualRulesSim.has(rule.id)) {
            allowedUrls.push(`/media/${encodeURIComponent(WELCOME_CONTENT_MEDIA_FILE)}`);
            effectiveMediaId = WELCOME_CONTENT_MEDIA_ID;
          }
          const simReplies = kwMatch.replyMessages.length ? [...kwMatch.replyMessages] : [''];
          if ((rule.id === 'kw_ad_entry' || rule.id === 'kw_what_includes') && alreadyGreetedSim && simReplies[0]) {
            const stripped = simReplies[0].replace(/^\s*¡?hola[!,.]*\s*(?:[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?\s*)*/iu, '').trim();
            if (stripped) simReplies[0] = stripped.charAt(0).toUpperCase() + stripped.slice(1);
          }
          if (kwMatch.afterMediaText) simReplies.push(kwMatch.afterMediaText);
          return res.json({
            ok: true,
            source: 'keyword_rule',
            matchedRuleName: `${rule.name}${allowedUrls.length ? ` + 🖼️ ${allowedUrls.length} img` : ''} ("${kwMatch.matchedKeyword}")`,
            reply: simReplies.join('\n\n'),
            replies: simReplies,
            afterMediaText: kwMatch.afterMediaText || '',
            mediaIntervalMs: kwMatch.mediaIntervalMs || 9000,
            mediaUrl: allowedUrls[0] || '',
            mediaUrls: allowedUrls,
            mediaId: effectiveMediaId,
            nextPendingMenuRuleId: rule.actionType === 'menu' ? rule.id : '',
            nextSentRuleIds,
            crmMeta: {
              stage: rule.stage || 'interested',
              intentScore: rule.pauseAndHandoff ? 85 : 55,
              interest: rule.tag || rule.name,
              objection: '',
              needsHuman: Boolean(rule.pauseAndHandoff)
            },
            modelUsed: 'Regla local (0 tokens)',
            latencyMs: 5
          });
        }
        if (rule.actionType === 'ai_guide') {
          keywordGuide = rule.response || '';
        }
      }
    }

    // 2. Fall through to AI Agent (with Sleep context, Keyword Guide & Stage-Gated Media Actions)
    const availableMedia = listMediaFiles().filter(
      (m) => !PRIVATE_MEDIA_IDS.has(m.id.toUpperCase()) || simulateMapasEligible
    );
    const alreadySentCard = sentRuleIds.includes('kw_capi_ventas') || sentRuleIds.includes('kw_resend_image');
    const recentlySentMediaIdsSim = history
      .filter((h) => h && (h.role === 'assistant' || h.fromMe) && h.mediaId)
      .map((h) => String(h.mediaId));
    const result = await generateAIReply({
      config: overrideConfig,
      history,
      userMessage,
      senderName: String(req.body?.senderName || 'Cliente de Prueba'),
      includeCrm: true,
      isSleepMode: simulateSleep,
      keywordGuide,
      availableMedia,
      alreadySentCard,
      alreadyGreeted: alreadyGreetedSim,
      isFirstBotReply: isFirstBotReplySim,
      twoStepFirstContact: twoStepActiveSim,
      recentlySentMediaIds: recentlySentMediaIdsSim,
      mapasEligible: simulateMapasEligible,
      mapasExpired: simulateMapasExpired
    });

    if (result.crmMeta?.ignoreChat || result.crmMeta?.isOtherBot || !String(result.replyText || '').trim()) {
      return res.json({
        ok: true,
        source: 'anti_bot_shield',
        matchedRuleName: `🛡️ Razonamiento IA: bot externo o chat no comercial (${result.modelUsed})`,
        reply: '🛡️ [La IA razonó que este mensaje es otro bot o no comercial. En WhatsApp real se silencia y pausa el chat sin enviar respuesta ni QR.]',
        replies: [],
        mediaUrl: '',
        mediaUrls: [],
        mediaId: '',
        nextPendingMenuRuleId: '',
        nextSentRuleIds: sentRuleIds,
        crmMeta: result.crmMeta,
        modelUsed: result.modelUsed,
        failoverUsed: result.failoverUsed,
        latencyMs: result.latencyMs
      });
    }

    const reqIds = [
      ...(forceSendImage ? [forceSendImage] : []),
      ...(Array.isArray(result.crmMeta?.sendImages) ? result.crmMeta.sendImages : (result.crmMeta?.sendImage ? [result.crmMeta.sendImage] : []))
    ];
    let resolvedList = [...new Set(reqIds)]
      .map((id) => resolveMediaByIdOrFile(id))
      .filter((m) => m && (!PRIVATE_MEDIA_IDS.has(m.id.toUpperCase()) || simulateMapasEligible));
    if (twoStepActiveSim && isFirstBotReplySim) {
      resolvedList = [];
    } else if (!twoStepActiveSim && isFirstBotReplySim && resolvedList.length === 0 && !result.crmMeta?.followUpOptOut && !result.crmMeta?.needsHuman) {
      const normSim = userMessage.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const asksPrice = /\b(cuanto cuesta|cuanto esta|cuanto vale|precio|costo|que oferta|oferta)\b/.test(normSim);
      const fallbackMedia = resolveMediaByIdOrFile(asksPrice ? SALES_PRICE_MEDIA_FILE : WELCOME_CONTENT_MEDIA_FILE);
      if (fallbackMedia) resolvedList.push(fallbackMedia);
    }
    const nextSentRuleIds =
      resolvedList.some((m) => ['CAPI_VENTAS', 'PROFESOR_CAPI_VENTAS_WHATSAPP'].includes(m.id.toUpperCase())) &&
      !sentRuleIds.includes(markRuleId || 'kw_capi_ventas')
        ? [...sentRuleIds, markRuleId || 'kw_capi_ventas']
        : sentRuleIds;

    res.json({
      ok: true,
      source: keywordGuide ? 'ai_guide' : 'ai',
      matchedRuleName: resolvedList.length ? `Agente IA + 🖼️ ${resolvedList.map((m) => m.id).join(', ')}` : (kwMatch?.rule?.name || ''),
      reply: result.replyText,
      replies: [result.replyText],
      mediaUrl: resolvedList[0]?.url || '',
      mediaUrls: resolvedList.map((m) => m.url),
      mediaId: resolvedList[0]?.id || '',
      nextPendingMenuRuleId: '',
      nextSentRuleIds,
      crmMeta: result.crmMeta,
      modelUsed: result.modelUsed,
      failoverUsed: result.failoverUsed,
      latencyMs: result.latencyMs
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== KNOWLEDGE ENGINE (863 PAGES), LEARNING MEMORY, ECONOMICAL PRACTICE & VIDEO A/B ====================

app.get('/api/knowledge/status', (_req, res) => {
  res.json({
    ok: true,
    db: getDbStatus(),
    knowledge: getKnowledgeStats()
  });
});

app.post('/api/knowledge/search', async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    const mapasEligible = Boolean(req.body?.mapasEligible);
    const limit = Math.max(1, Math.min(12, Number(req.body?.limit) || 6));
    const result = await searchProductKnowledge({ query, mapasEligible, limit });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/knowledge/sync-neon', async (_req, res) => {
  try {
    const result = await syncKnowledgeIndexToNeon();
    if (result.synced) {
      pushLog({ level: 'success', text: `Índice de conocimiento sincronizado en Neon (${result.pagesUpserted} páginas).` });
    }
    res.json({ ok: true, ...result, db: getDbStatus() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/learning/memory', (_req, res) => {
  const mem = loadLearningMemory();
  res.json({
    ok: true,
    cases: mem.cases || [],
    unresolvedQuestions: listUnresolvedQuestionsSorted(),
    approvedWebSources: mem.approvedWebSources || []
  });
});

app.post('/api/learning/cases', (req, res) => {
  try {
    const item = addLearningCaseCandidate(req.body || {});
    res.json({ ok: true, item });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/learning/cases/:id/review', (req, res) => {
  const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
  const item = reviewLearningCase(req.params.id, {
    decision,
    reviewer: String(req.body?.reviewer || 'Operador Aula Prime'),
    editedAnswer: String(req.body?.editedAnswer || '')
  });
  if (!item) return res.status(404).json({ ok: false, error: 'Caso de aprendizaje no encontrado.' });
  pushLog({
    level: decision === 'approved' ? 'success' : 'info',
    text: `Caso de aprendizaje "${item.question.slice(0, 45)}" marcado como ${decision === 'approved' ? 'APROBADO' : 'RECHAZADO'}.`
  });
  res.json({ ok: true, item });
});

app.post('/api/learning/unresolved/:id/resolve', (req, res) => {
  const answer = String(req.body?.answer || '').trim();
  if (!answer) return res.status(400).json({ ok: false, error: 'Ingresa una respuesta verificada.' });
  const item = resolveUnresolvedQuestion(req.params.id, {
    answer,
    reviewer: String(req.body?.reviewer || 'Operador Aula Prime'),
    promoteToMemory: req.body?.promoteToMemory !== false
  });
  if (!item) return res.status(404).json({ ok: false, error: 'Pregunta no encontrada.' });
  pushLog({ level: 'success', text: `Pregunta sin respuesta resuelta y promovida a memoria aprobada.` });
  res.json({ ok: true, item });
});

function practiceOperator(req, res, next) {
  const local = HOST === '127.0.0.1' && ['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (local || panelPassword && hasPanelAccess(req)) return next();
  res.status(401).json({ ok: false, error: 'Se requiere acceso al panel de prácticas.' });
}

app.use('/api/sales-practice', practiceOperator);
app.get('/api/sales-practice', (_req, res) => res.json(salesPracticeStatus()));
app.get('/api/sales-practice/:id', (req, res) => {
  const run = readSalesPractice(req.params.id);
  if (!run) return res.status(404).json({ error: 'Tanda no encontrada.' });
  res.json(run);
});
function practiceAction(action) {
  return async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) { res.status(400).json({ ok: false, error: error.message }); }
  };
}
app.put('/api/sales-practice/settings', practiceAction((req) => saveSalesPracticeSettings(req.body)));
app.post('/api/sales-practice/run', practiceAction((req) => runSalesPractice({ draft: req.body?.draft })));
app.post('/api/sales-practice/import', practiceAction((req) => importPracticeReferences(req.body)));
app.post('/api/sales-practice/provider', practiceAction((req) => measurePracticeProvider(req.body?.provider, req.body?.id)));
app.post('/api/sales-practice/:id/resume', practiceAction((req) => {
  const run = readSalesPractice(req.params.id);
  if (!run) throw new Error('Tanda no encontrada.');
  return runSalesPractice({ id: run.id });
}));
app.post('/api/sales-practice/:id/compare', practiceAction((req) => compareSalesPractice(req.params.id, req.body?.proposal)));
app.post('/api/sales-practice/:id/approve', practiceAction((req) => approveSalesPractice(req.params.id, req.body?.proposal)));
app.post('/api/sales-practice/:id/activate', practiceAction((req) => activateSalesPractice(req.params.id, req.body?.proposal)));

function pollSalesPractice() {
  if (!panelPassword && HOST !== '127.0.0.1') return;
  Promise.resolve().then(() => tickSalesPractice({
    customerWaiting: Boolean(wa.incomingBuffers.size || wa.chatLocks.size || wa.queuedGlobalSends)
  })).catch(() => console.warn('No se pudo completar la práctica comercial. Consulta Resultados.'));
}

app.get('/api/practice/status', (_req, res) => {
  const st = loadPracticeState();
  const budget = getTodayBudgetStatus();
  const ordersStore = loadOrdersStore();
  res.json({
    ok: true,
    config: {
      enabled: Boolean(st.enabled),
      model: st.model,
      dailyCasesLimit: st.maxCasesPerDay,
      dailyCallsLimit: st.maxCallsPerDay,
      dailyUsdLimit: st.maxUsdPerDay
    },
    budget,
    runs: (st.recentRuns || []).slice(0, 20),
    videoAb: getVideoAbMetrics(ordersStore.orders || [])
  });
});

app.put('/api/practice/config', (req, res) => {
  try {
    const updated = updatePracticeConfig(req.body || {});
    pushLog({
      level: 'info',
      text: `Práctica económica 24/7 ${updated.enabled ? 'ACTIVADA' : 'PAUSADA'} (tope $${Number(updated.maxUsdPerDay || 0.1).toFixed(2)}/día · ${updated.maxCallsPerDay} llamadas).`
    });
    res.json({
      ok: true,
      config: {
        enabled: Boolean(updated.enabled),
        model: updated.model,
        dailyCasesLimit: updated.maxCasesPerDay,
        dailyCallsLimit: updated.maxCallsPerDay,
        dailyUsdLimit: updated.maxUsdPerDay
      },
      budget: getTodayBudgetStatus(),
      videoAb: getVideoAbMetrics(loadOrdersStore().orders || [])
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/practice/run', async (req, res) => {
  try {
    const config = loadConfig();
    const maxCases = Math.max(1, Math.min(4, Number(req.body?.maxCases) || 2));
    const forceEnabled = Boolean(req.body?.forceRunNow);
    if (forceEnabled) {
      updatePracticeConfig({ enabled: true });
    }
    const result = await runEconomicalPracticeSession({
      config,
      maxCases,
      liveQueueSize: wa.queuedGlobalSends || 0
    });
    if (result.ran && result.casesRun > 0) {
      pushLog({
        level: 'success',
        text: `Práctica económica completada en simulación: ${result.casesRun} caso(s), ${result.suggestionsCreated} sugerencia(s) pendientes de aprobación (0 envíos WhatsApp).`
      });
    }
    res.json({ ok: true, ...result, budget: getTodayBudgetStatus() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/experiments/video', (_req, res) => {
  const st = loadPracticeState();
  res.json({
    ok: true,
    videoExperiment: st.videoExperiment,
    metrics: getVideoAbMetrics(loadOrdersStore().orders || [])
  });
});

app.put('/api/experiments/video', (req, res) => {
  try {
    const updated = updatePracticeConfig({
      videoExperiment: req.body || {}
    });
    pushLog({
      level: 'info',
      text: `Experimento A/B Video 20s ${updated.videoExperiment.enabled ? 'ACTIVADO' : 'DESACTIVADO'}.`
    });
    res.json({
      ok: true,
      videoExperiment: updated.videoExperiment,
      metrics: getVideoAbMetrics(loadOrdersStore().orders || [])
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== AI CHAT ANALYZER (SINGLE + GLOBAL, CACHED & EVIDENCE-BASED) ====================

app.post('/api/ai/analyze-chat/:jid', async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const chat = getChatByJid(jid);
    if (!chat) return res.status(404).json({ ok: false, error: 'Conversación no encontrada.' });

    const config = loadConfig();
    const paidOrdersCount = getOrdersByJid(jid).filter((o) => o.paymentStatus === 'CONFIRMADO').length;
    const analysis = await analyzeChatConversation({
      config,
      chat,
      paidOrdersCount,
      force: Boolean(req.body?.force)
    });
    // Rule #28: Analyzing a chat NEVER modifies global or thread pause/control state!
    const updated = updateChatCrm(jid, {
      stage: analysis.stage,
      intentStatus: analysis.intentStatus,
      intentScore: analysis.intentScore,
      probability: analysis.probability,
      intentLabel: analysis.intentLabel,
      intentEvidence: analysis.intentEvidence,
      isSuspectBuyer: analysis.isSuspectBuyer,
      interest: analysis.interest,
      estimatedValue: analysis.estimatedValue || chat.crm?.estimatedValue || 0,
      objection: analysis.objection,
      nextAction: analysis.nextAction,
      recommendedOfferId: analysis.recommendedOfferId,
      aiSummary: analysis.aiSummary,
      suggestedReply: analysis.suggestedReply,
      tags: analysis.tags?.length ? analysis.tags : chat.crm?.tags || [],
      needsHuman: analysis.needsHuman,
      lastAnalyzedAt: analysis.lastAnalyzedAt || Date.now(),
      lastAnalyzedMsgAt: analysis.lastAnalyzedMsgAt || 0
    });

    broadcastChatsAndMetrics();
    pushLog({
      level: 'info',
      text: `Chat "${chat.name}" analizado: ${analysis.intentLabel}${analysis.cached ? ' (caché)' : ''}.`
    });
    res.json({ ok: true, analysis, chat: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/ai/analyze-all', async (req, res) => {
  try {
    const config = loadConfig();
    const force = Boolean(req.body?.force);
    const allChats = Object.values(loadChats())
      .filter((c) => !c.isGroup && Array.isArray(c.messages) && c.messages.length > 0)
      .sort((a, b) => (b.lastMessageTime || 0) - (a.lastMessageTime || 0))
      .slice(0, 20);

    if (allChats.length === 0) {
      return res.json({
        ok: true,
        analyzedCount: 0,
        report: loadGlobalAnalysis(),
        analytics: getReconciledAnalytics('all'),
        message: 'No hay chats con mensajes disponibles para analizar.'
      });
    }

    const updatedChats = [];
    const errors = [];

    for (let i = 0; i < allChats.length; i += 2) {
      const batch = allChats.slice(i, i + 2);
      const settled = await Promise.allSettled(
        batch.map(async (chat) => {
          const paidOrdersCount = getOrdersByJid(chat.jid).filter((o) => o.paymentStatus === 'CONFIRMADO').length;
          const analysis = await analyzeChatConversation({ config, chat, paidOrdersCount, force });
          const updated = updateChatCrm(chat.jid, {
            stage: analysis.stage,
            intentStatus: analysis.intentStatus,
            intentScore: analysis.intentScore,
            probability: analysis.probability,
            intentLabel: analysis.intentLabel,
            intentEvidence: analysis.intentEvidence,
            isSuspectBuyer: analysis.isSuspectBuyer,
            interest: analysis.interest,
            estimatedValue: analysis.estimatedValue || chat.crm?.estimatedValue || 0,
            objection: analysis.objection,
            nextAction: analysis.nextAction,
            recommendedOfferId: analysis.recommendedOfferId,
            aiSummary: analysis.aiSummary,
            suggestedReply: analysis.suggestedReply,
            tags: analysis.tags?.length ? analysis.tags : chat.crm?.tags || [],
            needsHuman: analysis.needsHuman,
            lastAnalyzedAt: analysis.lastAnalyzedAt || Date.now(),
            lastAnalyzedMsgAt: analysis.lastAnalyzedMsgAt || 0
          });
          return updated;
        })
      );

      for (const item of settled) {
        if (item.status === 'fulfilled' && item.value) {
          updatedChats.push(item.value);
        } else if (item.status === 'rejected') {
          errors.push(item.reason?.message || 'Error en análisis');
        }
      }
    }

    if (updatedChats.length === 0 && errors.length > 0) {
      return res.status(400).json({ ok: false, error: errors[0] });
    }

    const report = await generateGlobalExecutiveReport({ config, analyzedChats: updatedChats });
    saveGlobalAnalysis(report);
    broadcastChatsAndMetrics();

    pushLog({
      level: 'success',
      text: `Análisis global completado: ${updatedChats.length} chats clasificados (${report.suspectBuyersCount} interesados detectados).`
    });

    res.json({
      ok: true,
      analyzedCount: updatedChats.length,
      failedCount: errors.length,
      report,
      analytics: getReconciledAnalytics('all')
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== AI COPILOT & OFFER TOOLKIT BUILDER ====================

app.post('/api/chats/:jid/ai-copilot', async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const chat = getChatByJid(jid);
    if (!chat) return res.status(404).json({ ok: false, error: 'Chat no encontrado.' });

    const config = loadConfig();
    const offerId = req.body?.offerId || '';
    const mode = req.body?.mode || 'reply';
    const offer = offerId ? (config.offers || []).find((o) => o.id === offerId) : null;

    const result = await generateCopilotDraft({ config, chat, offer, mode });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/ai/generate-offer-tools', async (req, res) => {
  try {
    const config = loadConfig();
    let offer = req.body?.offer || null;
    if (!offer && req.body?.offerId) {
      offer = (config.offers || []).find((o) => o.id === req.body.offerId);
    }
    if (!offer || !offer.name) {
      return res.status(400).json({ ok: false, error: 'Selecciona o crea una oferta válida primero.' });
    }

    const waState = wa.getState();
    const toolkit = await generateOfferToolkit({
      config,
      offer,
      connectedPhone: waState?.user?.phone || ''
    });

    const existing = Array.isArray(config.savedToolkits) ? config.savedToolkits : [];
    const nextToolkits = [toolkit, ...existing.filter((k) => k.offerId !== toolkit.offerId)].slice(0, 12);
    const updated = saveConfig({ savedToolkits: nextToolkits });
    io.emit('config:updated', buildConfigSummary(updated));

    pushLog({ level: 'success', text: `Kit de herramientas generado para oferta "${offer.name}".` });
    res.json({ ok: true, toolkit, savedToolkits: nextToolkits });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/tools/apply', (req, res) => {
  try {
    const { action, payload } = req.body || {};
    const config = loadConfig();
    const pb = { ...config.salesPlaybook };

    if (action === 'keyword') {
      const kw = String(payload?.keyword || '').trim().toUpperCase();
      if (!kw) throw new Error('Palabra clave vacía.');
      const list = [...(pb.keywordTriggers || [])].filter(
        (k) => !(k.keywords || [k.keyword]).some((w) => String(w || '').toUpperCase() === kw)
      );
      list.unshift(
        normalizeKeywordRule({
          id: `kw_${Date.now()}`,
          name: `Oferta: ${payload?.tag || kw}`,
          keywords: [kw],
          matchType: 'contains',
          actionType: 'exact',
          when: 'always',
          tag: String(payload?.tag || kw).trim(),
          stage: 'interested',
          response: String(payload?.response || '').trim(),
          enabled: true
        })
      );
      pb.keywordTriggers = list;
    } else if (action === 'quick_reply') {
      const text = String(payload?.text || '').trim();
      if (!text) throw new Error('Texto vacío.');
      const title = String(payload?.title || 'Oferta').trim();
      const shortcut = String(payload?.shortcut || '/oferta').trim();
      const list = [...(pb.quickReplies || [])].filter((q) => q.title !== title);
      list.unshift({ id: `qr_${Date.now()}`, title, shortcut, text });
      pb.quickReplies = list;
    } else if (action === 'objection') {
      const response = String(payload?.response || '').trim();
      if (!response) throw new Error('Respuesta vacía.');
      const objection = String(payload?.objection || 'Está muy caro / Precio').trim();
      const list = [...(pb.objections || [])];
      list.unshift({ id: `obj_${Date.now()}`, objection, response });
      pb.objections = list;
    } else if (action === 'followup') {
      const message = String(payload?.message || '').trim();
      if (!message) throw new Error('Mensaje vacío.');
      pb.autoFollowUp = {
        ...pb.autoFollowUp,
        enabled: true,
        message
      };
    } else {
      throw new Error('Acción no reconocida.');
    }

    const updated = saveConfig({ salesPlaybook: pb });
    io.emit('config:updated', buildConfigSummary(updated));
    pushLog({ level: 'success', text: `Herramienta aplicada al Agente IA (${action}).` });
    res.json({ ok: true, config: clientConfig(updated) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== CHATS & CRM ====================

app.get('/api/chats', (_req, res) => {
  res.json({ chats: getReconciledChatSummaries() });
});

// Rule #28: Opening a chat is STRICTLY READ-ONLY — never alters control state or triggers disruptive broadcasts!
app.get('/api/chats/:jid', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const chat = getChatByJid(jid);
  if (!chat) {
    return res.status(404).json({ error: 'Chat no encontrado' });
  }
  const orders = getOrdersByJid(jid);
  const skuProjection = getProductStageProjectionByJid(jid);
  res.json({ chat, orders, skuProjection });
});

app.post('/api/chats/:jid/read', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const chat = markChatRead(jid);
  if (!chat) return res.status(404).json({ ok: false, error: 'Chat no encontrado' });
  io.emit('wa:chats', getReconciledChatSummaries());
  res.json({ ok: true, unreadCount: 0 });
});

app.post('/api/chats/send', async (req, res) => {
  try {
    const { jid, phone, text } = req.body || {};
    const result = await wa.sendManualMessage(jid || phone, text);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Operator-only private delivery endpoint (unified with Orders & Reconciliation engine)
app.post('/api/chats/:jid/confirm-delivery', requirePaymentOperator, async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const chat = getChatByJid(jid);
    if (!chat) return res.status(404).json({ ok: false, error: 'Chat no encontrado.' });
    const sku = req.body?.sku === 'MAPAS_CAPI' ? 'MAPAS_CAPI' : 'LIBRO_CAPI';
    const txRef = String(req.body?.txRef || '').trim();
    const config = loadConfig();
    const existingPaid = getOrdersByJid(jid).find((order) => order.sku === sku && order.paymentStatus === 'CONFIRMADO');
    if (existingPaid && (!txRef || txRef.toUpperCase() === existingPaid.reconciledTxRef)) {
      const delivery = await wa.deliverConfirmedOrder(existingPaid);
      return res.json({ ok: true, order: delivery.order, chat: delivery.chat || chat, message: delivery.message, alreadyDelivered: delivery.alreadyDelivered });
    }

    const ordRes = createOrReuseOpenOrder({
      jid,
      chatName: chat.name,
      phone: chat.phone,
      sku,
      paymentMethod: 'yape',
      config
    });
    if (!ordRes.ok) {
      return res.status(400).json({ ok: false, error: ordRes.message || ordRes.error });
    }
    const recRes = reconcileOrderByOperator({
      orderId: ordRes.order.id,
      txRef,
      source: 'operador',
      receiverAccount: resolveAuthorizedPaymentDetails(config).yapeNumber,
      operatorName: req.paymentOperator
    });
    if (!recRes.ok) {
      return res.status(400).json({ ok: false, error: recRes.error });
    }

    const delivered = await wa.deliverConfirmedOrder(recRes.order);
    broadcastChatsAndMetrics();
    res.json({ ok: true, order: delivered.order, chat: delivered.chat || chat, message: delivered.message, alreadyDelivered: delivered.alreadyDelivered });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ==================== VENTAS, CONCILIACIÓN OCR & ENTREGAS PRIVADAS ====================

function configuredAdCosts() {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(process.env.AULA_PRIME_AD_COHORT_COSTS || '{}'))
      .filter(([key, value]) => /^\d{5,30}:\d{4}-\d{2}-\d{2}$/.test(key) && Number.isSafeInteger(value) && value >= 0));
  } catch { return {}; }
}

app.get('/api/sales/dashboard', async (req, res) => {
  const range = String(req.query?.range || 'today');
  const config = loadConfig();
  const pd = config.privateDelivery || {};
  const { libroLink, mapasLink } = resolvePrivateLinks(config);
  const metrics = getSalesDashboardMetrics(range);
  let diagnostics;
  if (req.query?.includeAttribution === '1') {
    const from = Date.parse(`${metrics.rangeStartLima.replace(' ', 'T')}:00-05:00`) || 0;
    const through = Date.now();
    const events = await readSalesEvents({ through });
    const orderReferences = metrics.orders.map(({ id }) => [id, getSalesOrderEventKey(id)]);
    diagnostics = {
      attribution: summarizeAdSales(events, { from, through, orderReferences, cohortCosts: configuredAdCosts() }),
      latency: summarizeSalesLatency(events.filter((event) => event.at >= from))
    };
  }
  res.json({
    ok: true,
    ...metrics,
    ...(diagnostics ? { diagnostics } : {}),
    skus: [
      {
        ...SKUS.LIBRO_CAPI,
        resourceReady: Boolean(libroLink),
        mediaId: SALES_PRICE_MEDIA_ID
      },
      {
        ...SKUS.MAPAS_CAPI,
        resourceReady: Boolean(mapasLink),
        mediaId: MAPAS_PROMO_MEDIA_ID
      }
    ],
    privateConfigSummary: {
      yapeNumber: resolveAuthorizedPaymentDetails(config).yapeNumber,
      backupTransferAccount: pd.backupTransferAccount || '19102058676069',
      backupTransferBank: pd.backupTransferBank || '',
      backupTransferHolder: pd.backupTransferHolder || '',
      backupTransferCci: pd.backupTransferCci || '',
      libroLinkSet: Boolean(libroLink),
      mapasLinkSet: Boolean(mapasLink)
    }
  });
});

app.get('/api/sales/orders/:id', (req, res) => {
  const order = getOrderById(req.params.id);
  if (!order) return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
  const store = loadOrdersStore();
  const receipts = store.receipts.filter((r) => r.orderId === order.id || order.receiptIds?.includes(r.id));
  const movement = order.matchedMovementId ? store.movements.find((m) => m.id === order.matchedMovementId) : null;
  const elig = canAccessMapasOffer(order.jid, loadConfig());
  res.json({ ok: true, order, receipts, movement, mapasEligibility: elig });
});

app.get('/api/sales/chat-orders/:jid', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const config = loadConfig();
  res.json({
    ok: true,
    orders: getOrdersByJid(jid),
    mapasEligibility: canAccessMapasOffer(jid, config)
  });
});

app.get('/api/sales/receipt-image/:file', (req, res) => {
  const abs = resolveReceiptImagePath(req.params.file);
  if (!abs) return res.status(404).send('No encontrado');
  res.sendFile(abs);
});

app.get('/api/sales/export.csv', (_req, res) => {
  const csv = exportOrdersSafeCsv();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="aula-prime-ventas.csv"');
  res.send('\uFEFF' + csv);
});

app.post('/api/sales/movements', requirePaymentOperator, async (req, res) => {
  const config = loadConfig();
  const payment = resolveAuthorizedPaymentDetails(config);
  const account = String(req.body?.receiverAccount || payment.yapeNumber).replace(/\D/g, '');
  const approvedAccounts = [payment.yapeNumber, ...(payment.transferVerified ? [payment.backupTransferAccount, payment.backupTransferCci] : [])]
    .map((number) => String(number || '').replace(/\D/g, '')).filter(Boolean);
  if (!approvedAccounts.includes(account)) return res.status(400).json({ ok: false, error: 'Usa una cuenta receptora configurada para el negocio.' });
  const resMov = registerOfficialMovement({ ...req.body, receiverAccount: account, source: req.paymentOperator });
  if (!resMov.ok) return res.status(400).json(resMov);
  const order = reconcilePendingReceiptByMovement(resMov.movement, config);
  let delivery = null;
  if (order) {
    updateChatCrm(order.jid, { followUpScheduledAt: 0, salesQuestion: null });
    try {
      delivery = await wa.deliverConfirmedOrder(order);
    } catch (error) {
      delivery = { ok: false, error: error.message };
    }
  }
  io.emit('orders:updated', getSalesDashboardMetrics('today'));
  res.json({ ...resMov, order, delivery: delivery && { ok: delivery.ok, error: delivery.error } });
});

app.post('/api/sales/orders/:id/reconcile', requirePaymentOperator, async (req, res) => {
  try {
    const config = loadConfig();
    const recRes = reconcileOrderByOperator({
      orderId: req.params.id,
      txRef: req.body?.txRef || '',
      source: req.body?.source || 'operador',
      receiverAccount: resolveAuthorizedPaymentDetails(config).yapeNumber,
      operatorName: req.paymentOperator,
      autoDeliver: req.body?.autoDeliver !== false,
      note: req.body?.note || ''
    });
    if (!recRes.ok) return res.status(400).json(recRes);
    updateChatCrm(recRes.order.jid, { followUpScheduledAt: 0, salesQuestion: null });

    let delivery = null;
    if (req.body?.autoDeliver !== false) {
      try {
        delivery = await wa.deliverConfirmedOrder(recRes.order);
      } catch (delErr) {
        delivery = { ok: false, error: delErr.message };
      }
    }
    io.emit('orders:updated', getSalesDashboardMetrics('today'));
    res.json({ ok: true, order: delivery?.order || recRes.order, delivery });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/sales/orders/:id/deliver', requirePaymentOperator, async (req, res) => {
  try {
    const order = getOrderById(req.params.id);
    if (!order) return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
    const isResend = req.body?.isResend === true && ['ENVIADO', 'ENTREGADO'].includes(order.deliveryStatus);
    const result = await wa.deliverConfirmedOrder(order, { isResend });
    res.json({ ok: true, order: result.order });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/sales/orders/:id/mark-delivered', requirePaymentOperator, async (req, res) => {
  try {
    const order = markOrderDeliveredManually(req.params.id, req.body?.reason || 'Confirmado por operador');
    if (!order) return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
    let mapasOfferResult = null;
    if (req.body?.sendMapasOffer && order.sku === 'LIBRO_CAPI') {
      try {
        mapasOfferResult = await wa.sendPrivateMapasOffer(order.jid, order.id);
      } catch (e) {
        mapasOfferResult = { ok: false, error: e.message };
      }
    }
    io.emit('orders:updated', getSalesDashboardMetrics('today'));
    res.json({ ok: true, order, mapasOfferResult });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/sales/orders/:id/send-mapas-offer', requirePaymentOperator, async (req, res) => {
  try {
    const order = getOrderById(req.params.id);
    if (!order) return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
    const result = await wa.sendPrivateMapasOffer(order.jid, order.id);
    if (!result.ok) return res.status(409).json(result);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/sales/orders/:id/revert', requirePaymentOperator, (req, res) => {
  const order = revertOrderPayment(req.params.id, req.body?.reason || 'Reverso manual');
  if (!order) return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
  io.emit('orders:updated', getSalesDashboardMetrics('today'));
  res.json({ ok: true, order });
});

app.post('/api/sales/receipts/:id/request-clear', requirePaymentOperator, async (req, res) => {
  try {
    const store = loadOrdersStore();
    const rcpt = store.receipts.find((r) => r.id === req.params.id);
    if (!rcpt) return res.status(404).json({ ok: false, error: 'Captura no encontrada.' });
    await wa.sendManualMessage(rcpt.jid, FIXED_RECEIPT_MESSAGES.BORROSA);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/sales/test-ocr', requirePaymentOperator, async (req, res) => {
  try {
    const config = loadConfig();
    const { dataUrl, filePath, jid, sku } = req.body || {};
    let buf = null;
    let mimeType = 'image/png';
    if (filePath && fs.existsSync(filePath)) {
      buf = fs.readFileSync(filePath);
      mimeType = filePath.toLowerCase().endsWith('.jpg') || filePath.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : 'image/png';
    } else if (dataUrl) {
      const m = String(dataUrl).match(/^data:(image\/[a-z]+);base64,(.+)$/i);
      if (!m) throw new Error('dataUrl inválido');
      mimeType = m[1];
      buf = Buffer.from(m[2], 'base64');
    } else {
      throw new Error('Envía dataUrl o filePath');
    }

    const vision = await analyzeReceiptImageWithGemini({ config, imageBuffer: buf, mimeType });
    let evaluation = null;
    if (jid) {
      if (sku) {
        createOrReuseOpenOrder({ jid, chatName: 'Prueba OCR', phone: '', sku, config });
      }
      evaluation = recordReceiptAndEvaluate({
        jid,
        chatName: 'Prueba OCR',
        phone: '',
        msgId: `test_${Date.now()}`,
        imageBuffer: buf,
        mimeType,
        ocr: vision.ocr,
        config
      });
      io.emit('orders:updated', getSalesDashboardMetrics('today'));
    }
    res.json({ ok: true, modelUsed: vision.modelUsed, ocr: vision.ocr, evaluation });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.patch('/api/chats/:jid/crm', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const chat = updateChatCrm(jid, req.body || {});
  if (!chat) {
    return res.status(404).json({ ok: false, error: 'Chat no encontrado' });
  }
  broadcastChatsAndMetrics();
  res.json({ ok: true, chat });
});

app.post('/api/chats/:jid/ai-summary', async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const chat = getChatByJid(jid);
    if (!chat) return res.status(404).json({ ok: false, error: 'Chat no encontrado' });
    const analysis = await analyzeChatConversation({ config: loadConfig(), chat });
    const updated = updateChatCrm(jid, {
      stage: analysis.stage,
      intentScore: analysis.intentScore,
      intentLabel: analysis.intentLabel,
      isSuspectBuyer: analysis.isSuspectBuyer,
      interest: analysis.interest,
      objection: analysis.objection,
      nextAction: analysis.nextAction,
      aiSummary: analysis.aiSummary,
      suggestedReply: analysis.suggestedReply,
      lastAnalyzedAt: Date.now()
    });
    broadcastChatsAndMetrics();
    res.json({ ok: true, summary: analysis.aiSummary, analysis, chat: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/chats/:jid/ai-followup', async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const chat = getChatByJid(jid);
    if (!chat) return res.status(404).json({ ok: false, error: 'Chat no encontrado' });
    const result = await generateCopilotDraft({ config: loadConfig(), chat, mode: 'followup' });
    res.json({ ok: true, draft: result.draft, modelUsed: result.modelUsed });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/chats/:jid/ai-pause', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const paused = req.body?.paused;
  if (typeof paused !== 'boolean') {
    return res.status(400).json({ ok: false, error: 'Indica si quieres pausar o reactivar el agente.' });
  }
  const reason = String(
    req.body?.reason || (paused ? 'Pausado manualmente desde el panel' : 'Reactivado manualmente desde el panel')
  ).slice(0, 120);
  let chat = setChatAiPaused(jid, paused, {
    actor: 'operador_panel',
    reason,
    isManualOperator: paused
  });
  if (!chat) {
    return res.status(404).json({ ok: false, error: 'Chat no encontrado' });
  }
  if (paused) {
    wa.abortActiveSequence(chat.jid, 'pausa_manual_panel');
    wa.cancelAulaPrimeFollowUp(chat.jid, { human: true });
  }
  // When user manually reactivates the bot on a chat, also clear any previous
  // "No comercial / personal" shield so the bot immediately responds on this chat.
  if (!paused && chat.crm) {
    const cleanTags = (chat.crm.tags || []).filter(
      (t) => !['personal', 'familiar', 'no-comercial', 'no comercial', 'interno', 'equivocado', 'spam', 'bot externo', 'bot_externo'].includes(String(t).toLowerCase())
    );
    const crmFix = { needsHuman: false, manualExclusion: false };
    if (String(chat.crm.intentLabel || '').toLowerCase() === 'no comercial') crmFix.intentLabel = '';
    if (chat.crm.stage === 'lost') crmFix.stage = 'new';
    if (cleanTags.length !== (chat.crm.tags || []).length) crmFix.tags = cleanTags;
    chat = updateChatCrm(jid, crmFix) || chat;
  }
  broadcastChatsAndMetrics();
  pushLog({
    level: 'info',
    text: paused
      ? `Agente pausado en "${chat.name}" (${reason}).`
      : `Agente IA reactivado en "${chat.name}" (listo para responder automáticamente).`
  });
  res.json({ ok: true, chat });
});

app.post('/api/chats/:jid/clear', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const chat = clearChatMessages(jid);
  if (!chat) {
    return res.status(404).json({ ok: false, error: 'Chat no encontrado' });
  }
  broadcastChatsAndMetrics();
  res.json({ ok: true, chat });
});

app.delete('/api/chats/:jid', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const removed = deleteChat(jid);
  broadcastChatsAndMetrics();
  res.json({ ok: removed });
});

app.post('/api/whatsapp/reconnect', async (_req, res) => {
  if (previewMode) return res.status(409).json({ ok: false, error: 'WhatsApp está deshabilitado en la vista previa.' });
  pushLog({ level: 'info', text: 'Reiniciando conexión con WhatsApp...' });
  wa.start();
  res.json({ ok: true });
});

app.post('/api/whatsapp/logout', async (_req, res) => {
  if (previewMode) return res.status(409).json({ ok: false, error: 'WhatsApp está deshabilitado en la vista previa.' });
  pushLog({ level: 'warn', text: 'Cerrando sesión de WhatsApp y generando nuevo QR...' });
  await wa.logoutAndReset();
  res.json({ ok: true });
});

app.get('/demo-iphone', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'demo-iphone.html'));
});

app.get('/api/skills/blueprint', (_req, res) => {
  const config = loadConfig();
  res.json({
    ok: true,
    blueprint: buildNineBlockPromptBlueprint(config),
    ghl: exportToGoHighLevelFormat(config),
    antiGhosting: buildAntiGhostingProtocol(config)
  });
});

app.post('/api/skills/research-business', async (req, res) => {
  try {
    const config = loadConfig();
    const result = await researchBusinessForBot({
      url: req.body?.url || '',
      rawText: req.body?.rawText || '',
      businessName: req.body?.businessName || '',
      config
    });
    let importedFaqs = 0;
    if (req.body?.applyFaqs === true && Array.isArray(result.demoBuildSpec?.faqs) && result.demoBuildSpec.faqs.length) {
      const existing = Array.isArray(config.training?.qaPairs) ? config.training.qaPairs : [];
      const seenQ = new Set(existing.map((q) => String(q.question || '').toLowerCase().trim()));
      const additions = [];
      for (const f of result.demoBuildSpec.faqs) {
        const key = String(f.question || '').toLowerCase().trim();
        if (!key || seenQ.has(key)) continue;
        seenQ.add(key);
        additions.push({
          id: `qa_res_${Date.now()}_${additions.length}`,
          question: f.question,
          answer: f.answer,
          enabled: true
        });
      }
      if (additions.length) {
        const updated = saveConfig(
          { training: { ...config.training, qaPairs: [...existing, ...additions] } },
          { actor: 'skill_research_business', reason: `Importadas ${additions.length} FAQs desde investigación web` }
        );
        io.emit('config:updated', buildConfigSummary(updated));
        importedFaqs = additions.length;
      }
    }
    res.json({ ok: true, research: result, importedFaqs });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/skills/export-ghl', (_req, res) => {
  const config = loadConfig();
  res.json({ ok: true, ghl: exportToGoHighLevelFormat(config) });
});

app.post('/api/skills/export-demo-html', (req, res) => {
  const config = loadConfig();
  const html = generateStandaloneIphoneDemoHtml(config, {
    apiEndpoint: req.body?.apiEndpoint || ''
  });
  const slug = String(config.businessName || 'aula-prime')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'demo';
  res.json({
    ok: true,
    filename: `demo-whatsapp-iphone-${slug}.html`,
    html
  });
});

app.post('/api/skills/roi', (req, res) => {
  res.json({ ok: true, roi: calculatePerformanceRoi(req.body || {}) });
});

app.get('/api/logs', (_req, res) => {
  res.json({ logs: recentLogs });
});

// ==================== SOCKET.IO ====================

io.on('connection', (socket) => {
  const config = loadConfig();
  socket.emit('wa:status', wa.getState());
  socket.emit('wa:chats', getReconciledChatSummaries());
  socket.emit('crm:analytics', getReconciledAnalytics('all'));
  socket.emit('config:updated', buildConfigSummary(config));
  socket.emit('bot:logs-init', recentLogs);
});

process.on('SIGINT', async () => {
  flushChatsSync();
  await closeDatabase().catch(() => {});
  process.exit(0);
});

process.on('SIGTERM', async () => {
  flushChatsSync();
  await closeDatabase().catch(() => {});
  process.exit(0);
});

// Initialize optional Neon Postgres + migrations + knowledge sync without blocking local startup
initDatabase(previewMode ? { connectionString: '' } : {})
  .then(async (dbRes) => {
    if (dbRes.connected) {
      pushLog({ level: 'success', text: `Neon Postgres conectado y migraciones aplicadas (${dbRes.migrations.join(', ')}).` });
      await syncLocalSalesEvents().catch(() => {
        pushLog({ level: 'warn', text: 'No se pudo sincronizar la telemetría local con Postgres.' });
      });
      const syncRes = await syncKnowledgeIndexToNeon().catch(() => ({ synced: false }));
      if (syncRes.synced) {
        pushLog({ level: 'info', text: `Índice de conocimiento sincronizado en Neon (${syncRes.pagesUpserted} páginas).` });
      }
    }
  })
  .catch((err) => {
    console.warn('Neon DB init warning:', err.message);
  })
  .then(() => restoreSalesPractice().catch(() => {}))
  .then(() => {
    pollSalesPractice();
    setInterval(pollSalesPractice, 5000).unref();
  });

server.listen(PORT, HOST, () => {
  const url = `http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${server.address().port}`;
  const aiInfo = resolveAiSettings(loadConfig());
  const kStats = getKnowledgeStats();
  console.log('');
  console.log('======================================================');
  console.log('   WhatsApp Business Agent & CRM Suite · Aula Prime');
  console.log(`   Disponible en: ${url}`);
  console.log(`   Modelo activo: ${aiInfo.provider}/${aiInfo.model} (respaldo: ${aiInfo.fallbackModel})`);
  console.log(`   Memoria producto: ${kStats.totalPages} páginas (${kStats.catalogVersion})`);
  console.log('======================================================');
  console.log('');
  recordSalesEvent({ kind: 'connection', action: 'process_started', origin: 'provider' });
  if (whatsappAutostart) wa.start();
  else wa.statusMessage = previewMode ? 'Vista previa local · WhatsApp desconectado' : 'Listo para vincular desde Configuración → WhatsApp';
});
