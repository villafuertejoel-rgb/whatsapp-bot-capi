/* global io */
const socket = io();

const STAGE_LABELS = {
  new: 'Nuevo',
  interested: 'Interesado',
  quoted: 'Cotizado',
  won: 'Cerrado',
  lost: 'No comercial'
};

const BOT_MODE_LABELS = {
  direct_sales: 'Ventas directas por WhatsApp',
  web_support: 'Atención desde la web'
};

const ORIGIN_LABELS = {
  directo: 'WhatsApp directo',
  anuncio_capi: 'Anuncio WhatsApp',
  mismo_video_capi: 'Anuncio video Capi',
  web_duda: 'Web · Tengo una duda',
  web_checkout: 'Web · Checkout Yape',
  web_predeterminado: 'Web (modo predeterminado)',
  importado: 'Importado'
};

const REASON_LABELS = {
  consulta_directa: 'Consulta directa',
  web_duda: 'Duda sobre el pack web',
  web_yape: 'Pago con Yape desde checkout',
  web_yape_sin_ref: 'Pago web sin referencia',
  web_yape_ref_invalida: 'Referencia web por aclarar',
  web_yape_en_revision: 'Comprobante web en revisión',
  web_yape_verificar_titular: 'Verificar titularidad de pedido',
  web_pedido_pagado: 'Pedido web pagado / soporte',
  aclarar_motivo_web: 'Aclarando duda o pago web',
  llamada_solicitada: 'Llamada solicitada'
};

const TRIGGER_LABELS = {
  objection_price: 'Ante objeción de precio',
  hesitant: 'Si el cliente duda o lo piensa',
  closing: 'Incentivo final de cierre',
  always: 'A todos los interesados',
  manual: 'Solo si el cliente pregunta'
};

const VIEW_META = {
  dashboard: ['Panel', 'Inteligencia comercial, guardia nocturna y análisis de chats'],
  chats: ['Conversaciones', 'Bandeja compartida de WhatsApp con copiloto IA y CRM'],
  pipeline: ['Embudo', 'Seguimiento visual de prospectos por etapa comercial'],
  sales: ['Ventas y Pagos', 'Órdenes, conciliación OCR de comprobantes, entregas y Mapas S/6'],
  offers: ['Ofertas y Catálogo', 'Promociones activas, generador de herramientas y productos'],
  agent: ['Agente Comercial', 'Horario nocturno, entrenamiento IA, palabras clave y simulador'],
  settings: ['Configuración', 'Motor de inteligencia artificial, WhatsApp y actividad']
};

const state = {
  wa: { status: 'connecting', statusMessage: 'Iniciando...', qrDataUrl: null, user: null },
  config: null,
  detectedModels: [],
  offers: [],
  savedToolkits: [],
  activeToolkit: null,
  schedule: null,
  scheduleStatus: null,
  training: { qaPairs: [], sources: [], doRules: [], dontRules: [] },
  trainingEdited: false,
  trainingDraftSaved: false,
  trainingBaseRevision: 0,
  keywordRules: [],
  mediaFiles: [],
  analytics: {
    totalLeads: 0,
    unreadTotal: 0,
    totalAiReplies: 0,
    needsHumanCount: 0,
    hotLeadsCount: 0,
    suspectBuyersCount: 0,
    closedRevenue: 0,
    pipelineRevenue: 0,
    stages: { new: 0, interested: 0, quoted: 0, won: 0, lost: 0 },
    priorityLeads: [],
    overnightChats: [],
    scheduleStatus: null,
    globalAnalysis: null
  },
  chats: [],
  activeJid: null,
  activeChatData: null,
  activeChatOrders: [],
  activePhoneRevealed: false,
  openChatSeq: 0,
  pendingChatAiChanges: new Set(),
  agentConfigRevision: 0,
  filter: 'all',
  dashLeadFilter: 'all',
  search: '',
  typingByJid: {},
  logs: [],
  sandboxHistory: [],
  sandboxSession: '',
  sandboxBusy: false,
  crmPanelOpen: true
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatWhatsAppText(str = '') {
  let safe = escapeHtml(str);
  safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>');
  safe = safe.replace(/_([^_\n]+)_/g, '<em>$1</em>');
  safe = safe.replace(/~([^~\n]+)~/g, '<del>$1</del>');
  return safe;
}

function getInitials(name = '?') {
  const clean = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  if (!clean) return 'WA';
  const parts = clean.split(/\s+/);
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : clean.slice(0, 2).toUpperCase();
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  return sameDay
    ? d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' });
}

function formatMoney(amount) {
  const sym = state.config?.currencySymbol || 'S/';
  const num = Number(amount) || 0;
  return `${sym} ${num.toLocaleString('es-ES')}`;
}

function scoreTier(score) {
  const n = Number(score) || 0;
  if (n >= 70) return 'high';
  if (n >= 40) return 'mid';
  return 'low';
}

function showToast(text, type = 'success') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = text;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

async function copyText(text, label = 'Copiado al portapapeles.') {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    showToast(label);
  } catch {
    showToast('No se pudo copiar automáticamente.', 'warn');
  }
}

// ==================== NAVIGATION & SUBTABS ====================
const agentFragments = {
  'agent-simulator': '#simulador',
  'agent-training': '#entrenamiento'
};

function updateAgentFragment(subtabId) {
  const current = window.location.hash;
  const next = agentFragments[subtabId] || '';
  if (current === next || (!next && !Object.values(agentFragments).includes(current))) return;
  const url = new URL(window.location.href);
  url.hash = next;
  window.history.replaceState(window.history.state, '', url);
}

function openAgentFragment() {
  const subtab = Object.keys(agentFragments).find((id) => agentFragments[id] === window.location.hash);
  if (!subtab) return;
  if (!$('view-agent').classList.contains('active')) switchView('agent', false);
  if (subtab === 'agent-simulator') setSalesMobilePane('test');
  activateSubtab('agentSubtabs', subtab);
}

function switchView(viewName, updateFragment = true) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const target = $(`view-${viewName}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-link[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  const [title, sub] = VIEW_META[viewName] || ['Business Agent', ''];
  $('topbarTitle').textContent = title;
  $('topbarSubtitle').textContent = sub;
  if (updateFragment) {
    updateAgentFragment(viewName === 'agent' ? $('agentSubtabs').querySelector('.subtab.active')?.dataset.subtab : '');
  }

  if (viewName === 'pipeline') renderKanban();
  if (viewName === 'sales') fetchSalesDashboard();
  if (viewName === 'dashboard') renderDashboard();
  if (viewName === 'agent') {
    renderSchedulePanel();
    renderTrainingHub();
    renderKeywordRulesGrid();
    fetchKnowledgeAndPractice();
  }
  if (viewName === 'settings') {
    fetchControlAuditAndDbStatus();
  }
  if (viewName === 'offers') {
    renderOffersGrid();
    populateToolkitOfferSelect();
    if (state.activeToolkit) renderToolkitResult(state.activeToolkit);
  }
}

function activateSubtab(groupId, subtabId) {
  const group = $(groupId);
  if (!group) return;
  const view = group.closest('.view');
  group.querySelectorAll('.subtab').forEach((b) => {
    b.classList.toggle('active', b.dataset.subtab === subtabId);
  });
  view.querySelectorAll('.subtab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `subtab-${subtabId}`);
  });

  // Contextual toolbar action visibility
  if (groupId === 'offersSubtabs') {
    $('btnAddOfferTop').classList.toggle('hidden', subtabId !== 'offers-list');
    $('saveCatalogPageBtn').classList.toggle('hidden', subtabId !== 'offers-catalog');
    if (subtabId === 'offers-toolkit') {
      populateToolkitOfferSelect();
      syncSelectedOfferToolkit();
    }
  } else if (groupId === 'agentSubtabs') {
    if (view.classList.contains('active')) updateAgentFragment(subtabId);
    $('saveScheduleBtn').classList.toggle('hidden', subtabId !== 'agent-schedule');
    $('btnNewKeywordRule').classList.toggle('hidden', subtabId !== 'agent-keywords');
    if (subtabId === 'agent-schedule') renderSchedulePanel();
    if (['agent-training', 'agent-simulator'].includes(subtabId)) {
      const inSimulator = subtabId === 'agent-simulator';
      $(inSimulator ? 'simulatorEditorSlot' : 'trainingEditorSlot').append($('salesScriptEditor'));
      $('tryTrainingBtn').hidden = inSimulator;
      renderTrainingHub();
      if (inSimulator) $('sandboxCanvas').scrollTop = $('sandboxCanvas').scrollHeight;
    }
    if (subtabId === 'agent-keywords') renderKeywordRulesGrid();
  } else if (groupId === 'settingsSubtabs') {
    $('saveAiBtn').classList.toggle('hidden', subtabId !== 'settings-ai');
  }
}

document.querySelectorAll('.nav-link[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.querySelectorAll('[data-go-view]').forEach((el) => {
  el.addEventListener('click', () => switchView(el.dataset.goView));
});

document.querySelectorAll('[data-go-agent]').forEach((el) => {
  el.addEventListener('click', () => {
    switchView('agent');
    activateSubtab('agentSubtabs', el.dataset.goAgent);
  });
});

document.querySelectorAll('[data-go-settings]').forEach((el) => {
  el.addEventListener('click', () => {
    switchView('settings');
    activateSubtab('settingsSubtabs', `settings-${el.dataset.goSettings}`);
  });
});

['offersSubtabs', 'agentSubtabs', 'settingsSubtabs', 'salesSubtabs'].forEach((groupId) => {
  const grp = $(groupId);
  if (!grp) return;
  grp.querySelectorAll('.subtab').forEach((btn) => {
    btn.addEventListener('click', () => activateSubtab(groupId, btn.dataset.subtab));
  });
});

// ==================== WHATSAPP STATUS & QR ====================
function renderWaStatus() {
  const { status, statusMessage, qrDataUrl, user } = state.wa;
  const sideDot = $('sidebarWaDot');
  const qrDot = $('qrStatusDot');
  const qrText = $('qrStatusText');

  if (status === 'connected') {
    sideDot.className = 'status-dot ok';
    qrDot.className = 'status-dot ok';
    qrText.textContent = `Conectado como ${user?.name || 'WhatsApp'} (${user?.phone || ''})`;

    $('sidebarAvatar').textContent = getInitials(user?.name || 'WA');
    $('sidebarAccountName').textContent = user?.name || 'WhatsApp Conectado';
    $('sidebarAccountPhone').textContent = user?.phone || 'Sesión activa';

    $('fullQrFrame').classList.add('hidden');
    $('connectedDeviceBox').classList.remove('hidden');
    $('deviceAccountName').textContent = user?.name || 'WhatsApp Conectado';
    $('deviceAccountPhone').textContent = user?.phone || '';
  } else {
    const isSuspended = status === 'suspended';
    const cls = (status === 'disconnected' || isSuspended) ? 'status-dot err' : 'status-dot warn';
    sideDot.className = cls;
    qrDot.className = cls;
    qrText.textContent = statusMessage || 'Esperando código QR...';

    $('sidebarAvatar').textContent = isSuspended ? '!' : 'QR';
    $('sidebarAccountName').textContent = isSuspended
      ? 'Cuenta restringida'
      : (status === 'qr' ? 'Esperando escaneo' : 'Sin vincular');
    $('sidebarAccountPhone').textContent = isSuspended ? 'Revisa WhatsApp en tu celular' : 'Haz clic para conectar';

    $('fullQrFrame').classList.remove('hidden');
    $('connectedDeviceBox').classList.add('hidden');

    if (qrDataUrl) {
      $('fullQrFrame').innerHTML = `<img src="${qrDataUrl}" alt="Código QR de WhatsApp" />`;
    } else if (isSuspended || status === 'disconnected') {
      $('fullQrFrame').innerHTML = `
        <div class="qr-loader" style="padding:18px;text-align:center;">
          <strong style="color:#ef4444;font-size:0.95rem;">${isSuspended ? '⚠️ Cuenta suspendida o restringida' : 'Sesión desconectada'}</strong>
          <span style="margin-top:8px;display:block;font-size:0.84rem;line-height:1.4;">${escapeHtml(statusMessage || 'Pulsa Reconectar cuando tu teléfono esté listo.')}</span>
        </div>
      `;
    } else {
      $('fullQrFrame').innerHTML = `
        <div class="qr-loader">
          <div class="spinner"></div>
          <span>${escapeHtml(statusMessage || 'Generando código QR...')}</span>
        </div>
      `;
    }
  }

  renderSetupStrip();
  renderScheduleIndicators();
  renderGuardStates();
}

function renderGuardStates() {
  $('guardChannelAgent').textContent = (state.config?.assistantName || 'Aula Prime') + ' · WhatsApp';
  $('guardWaStatus').textContent = {
    connected: 'WhatsApp conectado', disconnected: 'WhatsApp desconectado',
    qr: 'Esperando escaneo del QR', suspended: 'Cuenta restringida'
  }[state.wa.status] || 'Conectando…';
  $('guardAgentMode').textContent = state.scheduleStatus?.statusLabel || 'Cargando modo del agente…';
  const chat = state.activeChatData;
  $('guardChatControl').textContent = chat
    ? (chat.aiPaused ? chat.crm?.pauseReason || 'Pausado por asesor' : 'Agente habilitado para este chat')
    : 'Abre una conversación para revisar su control.';
}

$('tryManualReplyBtn').addEventListener('click', () => switchView('chats'));

function renderSetupStrip() {
  const waOk = state.wa.status === 'connected';
  const cfg = state.config || {};
  const envKeys = cfg.envKeys || {};
  const hasAnyKey = Boolean(
    cfg.geminiApiKey || cfg.groqApiKey || cfg.openaiApiKey || envKeys.gemini || envKeys.groq || envKeys.openai
  );
  const aiOk = Boolean(hasAnyKey && cfg.openaiModel);

  const strip = $('setupStrip');
  if (!strip) return;
  if (waOk && aiOk) {
    strip.classList.add('hidden');
  } else {
    strip.classList.remove('hidden');
    $('setupGoWaBtn').classList.toggle('hidden', waOk);
    $('setupGoAiBtn').classList.toggle('hidden', aiOk);
    $('setupStripDesc').textContent = !waOk && !aiOk
      ? 'Vincula tu cuenta de WhatsApp y verifica tu motor de IA para comenzar.'
      : !waOk
        ? 'Tu motor de IA está listo. Escanea el código QR para vincular tu WhatsApp.'
        : 'WhatsApp está conectado. Configura y verifica tu motor IA para activar el agente.';
  }
}

// ==================== DASHBOARD & GLOBAL ANALYZER ====================
function renderDashboard() {
  const a = state.analytics || {};
  const vs = a.verifiedSales || null;
  $('kpiTotalLeads').textContent = String(a.totalLeads || 0);
  $('kpiUnreadText').textContent = `${a.unreadTotal || 0} sin leer${a.supportOpenCount ? ` · ${a.supportOpenCount} soporte` : ''}`;
  $('kpiSuspects').textContent = String(a.suspectBuyersCount || 0);
  $('kpiHotText').textContent = `${a.hotLeadsCount || 0} con intención de pago / alto interés`;
  $('kpiPipelineValue').textContent = formatMoney(a.pipelineRevenue || 0);
  $('kpiActiveDeals').textContent = `${(a.stages?.interested || 0) + (a.stages?.quoted || 0)} oportunidades abiertas`;
  $('kpiWonRevenue').textContent = vs
    ? formatSolesFromCents(vs.netRevenueCents)
    : formatMoney(a.closedRevenue || 0);
  $('kpiWonDeals').textContent = vs
    ? `${vs.paidOrdersCount || 0} ped. · ${vs.uniqueBuyersCount || 0} compradora(s) · ${vs.rangeLabel || 'Histórico'}`
    : `${a.stages?.won || 0} cerradas · ${a.totalAiReplies || 0} resp. agente`;

  // Global Executive Report
  const rep = a.globalAnalysis;
  if (rep && rep.executiveSummary) {
    $('gaExecutiveText').textContent = rep.executiveSummary;
    $('lastAnalysisTime').textContent = rep.analyzedAt
      ? `Actualizado ${formatTime(rep.analyzedAt)} (${rep.totalAnalyzed || 0} chats)`
      : 'Análisis completado';

    if (rep.topObjection) {
      $('gaObjectionRow').classList.remove('hidden');
      $('gaTopObjection').textContent = rep.topObjection;
    } else {
      $('gaObjectionRow').classList.add('hidden');
    }

    if (Array.isArray(rep.recommendations) && rep.recommendations.length) {
      $('gaRecsList').innerHTML = rep.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join('');
    }
  }

  // Priority Leads Table
  renderPriorityLeadsTable();

  // Funnel distribution
  const total = Math.max(1, a.totalLeads || 0);
  const rows = ['new', 'interested', 'quoted', 'won', 'lost'];
  $('dashFunnelBars').innerHTML = rows
    .map((st) => {
      const count = a.stages?.[st] || 0;
      const pct = Math.round((count / total) * 100);
      return `
        <div class="funnel-row">
          <span>${STAGE_LABELS[st]}</span>
          <div class="funnel-track"><div class="funnel-fill ${st}" style="width:${pct}%"></div></div>
          <strong style="text-align:right;font-variant-numeric:tabular-nums">${count}</strong>
        </div>
      `;
    })
    .join('');

  renderSetupStrip();
  renderScheduleIndicators();
}

function formatIntentBadgeText(crm = {}) {
  if (!crm) return 'Sin evaluar';
  if (crm.probability !== null && crm.probability !== undefined && Number.isFinite(Number(crm.probability))) {
    return `${Math.round(Number(crm.probability))}% · ${crm.intentLabel || 'Evaluado'}`;
  }
  const map = {
    sin_evaluar: 'Sin evaluar',
    consulta: 'Consulta',
    interesado: 'Interesado',
    espera: 'A la espera',
    intencion_pago: 'Intención de pago',
    soporte: 'Soporte',
    no_comercial: 'No comercial',
    baja: 'Baja',
    cerrado: 'Cerrado'
  };
  return crm.intentLabel || map[crm.intentStatus] || 'Sin evaluar';
}

function renderPriorityLeadsTable() {
  const tbody = $('priorityLeadsBody');
  const all = Array.isArray(state.analytics?.priorityLeads) ? state.analytics.priorityLeads : [];

  const filtered = all.filter((lead) => {
    if (state.dashLeadFilter === 'suspects') {
      return lead.isSuspectBuyer || lead.intentScore >= 40 || lead.stage === 'interested' || lead.stage === 'quoted';
    }
    if (state.dashLeadFilter === 'human') {
      return lead.needsHuman || lead.supportOpen;
    }
    return true;
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="table-empty">${
      all.length === 0
        ? 'Aún no hay conversaciones registradas.'
        : 'No hay prospectos en esta categoría. Ejecuta el analizador general para clasificar tus chats.'
    }</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((lead) => {
      const intentText = formatIntentBadgeText(lead);
      const detail = lead.interest || lead.objection || lead.aiSummary || 'Pendiente de análisis';
      const subDetail = lead.objection && lead.interest ? `Objeción: ${lead.objection}` : (lead.nextAction || '');
      return `
        <tr>
          <td>
            <span class="lead-cell-name">${escapeHtml(lead.name || lead.phoneMasked || lead.phone)}</span>
            <span class="lead-cell-sub">${escapeHtml(lead.phoneMasked || lead.phone)}</span>
          </td>
          <td>
            <span class="tag-pill ${lead.supportOpen ? 'accent' : ''}">${escapeHtml(intentText)}</span>
          </td>
          <td><span class="stage-pill ${lead.stage}">${STAGE_LABELS[lead.stage] || 'Nuevo'}</span></td>
          <td>
            <div style="font-weight:500;color:var(--ink-primary);max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(detail)}</div>
            ${subDetail ? `<div class="lead-cell-sub" style="max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(subDetail)}</div>` : ''}
          </td>
          <td class="col-right">
            <button type="button" class="btn btn-secondary btn-xs" data-jump-chat="${escapeHtml(lead.jid)}">Abrir</button>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('[data-jump-chat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView('chats');
      openChat(btn.dataset.jumpChat);
    });
  });
}

document.querySelectorAll('[data-dash-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-dash-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.dashLeadFilter = btn.dataset.dashFilter;
    renderPriorityLeadsTable();
  });
});

async function runGlobalChatAnalysis(triggerBtn) {
  const originalHtml = triggerBtn ? triggerBtn.innerHTML : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    if (triggerBtn.classList.contains('btn')) triggerBtn.textContent = 'Analizando conversaciones...';
  }
  showToast('Analizando y clasificando conversaciones con IA...');

  try {
    const res = await fetch('/api/ai/analyze-all', { method: 'POST' });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo completar el análisis.');

    if (data.analytics) {
      state.analytics = data.analytics;
      renderDashboard();
    }
    if ($('view-pipeline').classList.contains('active')) renderKanban();
    showToast(
      `Análisis listo: ${data.analyzedCount} chats clasificados (${data.report?.suspectBuyersCount || 0} interesados detectados).`
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = originalHtml;
    }
  }
}

$('btnAnalyzeAllChats').addEventListener('click', () => runGlobalChatAnalysis($('btnAnalyzeAllChats')));
$('inboxAnalyzeBtn').addEventListener('click', () => runGlobalChatAnalysis($('inboxAnalyzeBtn')));
$('pipelineAnalyzeBtn').addEventListener('click', () => runGlobalChatAnalysis($('pipelineAnalyzeBtn')));

// ==================== CONFIG, AI MODEL VERIFICATION & SAVING ====================
function renderTopIndicators(summary) {
  const revision = Number(summary.revision) || 1;
  if (typeof summary.botEnabled !== 'boolean' || revision < state.agentConfigRevision) return;
  state.agentConfigRevision = revision;
  const botEnabled = summary.botEnabled;
  const hasKey = Boolean(summary.hasApiKey ?? summary.hasOpenAIKey);
  const model = summary.openaiModel || '';

  $('globalBotToggle').checked = botEnabled;
  $('masterBotText').textContent = botEnabled ? 'Agente activo' : 'Agente pausado';
  $('masterBotPill').classList.toggle('paused', !botEnabled);

  $('brandBusinessName').textContent = summary.businessName || 'Business Agent';
  $('navAlertDot').classList.toggle('hidden', hasKey && Boolean(model));

  const aiDot = $('topbarAiDot');
  const aiText = $('topbarAiText');
  if (hasKey && model) {
    aiDot.className = 'status-dot ok';
    aiText.textContent = model;
    $('simModelPill').textContent = `Motor: ${model}`;
  } else if (hasKey) {
    aiDot.className = 'status-dot warn';
    aiText.textContent = 'Seleccionar modelo';
  } else {
    aiDot.className = 'status-dot warn';
    aiText.textContent = 'Configurar motor IA';
  }

  if (summary.currencySymbol) {
    $('crmCurrencyLabel').textContent = summary.currencySymbol;
  }

  if (Array.isArray(summary.offers)) {
    state.offers = summary.offers;
    renderOffersPopover();
  }
  if (Array.isArray(summary.quickReplies)) {
    renderQuickRepliesPopover(summary.quickReplies);
  }
  if (summary.schedule) {
    state.schedule = summary.schedule;
  }
  if (summary.botMode) {
    if (state.config) state.config.botMode = summary.botMode;
    renderBotModeSelector(summary.botMode);
  }
  renderSetupStrip();
  renderScheduleIndicators(summary.scheduleStatus || null);
}

function getStoredKeyForProvider(provider) {
  const cfg = state.config || {};
  if (provider === 'groq') return cfg.groqApiKey || '';
  if (provider === 'gemini') return cfg.geminiApiKey || '';
  const open = cfg.openaiApiKey || '';
  return open.startsWith('gsk_') || open.startsWith('AIza') || open.startsWith('AQ.') ? '' : open;
}

function updateProviderUi(provider, { syncKeyInput = false } = {}) {
  const norm = ['gemini', 'groq', 'openai'].includes(provider) ? provider : 'gemini';
  $('cfgAiProvider').value = norm;
  $('btnChooseGemini').classList.toggle('active', norm === 'gemini');
  if ($('btnChooseGroq')) $('btnChooseGroq').classList.toggle('active', norm === 'groq');
  $('btnChooseOpenAi').classList.toggle('active', norm === 'openai');

  if (syncKeyInput) {
    $('cfgApiKey').value = getStoredKeyForProvider(norm);
  }

  const envHasKey = Boolean(state.config?.envKeys?.[norm]);
  const envNote = envHasKey
    ? ' <strong>(✅ Clave activa en entorno privado .env / Render: puedes pulsar "Detectar y verificar" directamente o pegar otra clave).</strong>'
    : '';

  if (norm === 'gemini') {
    $('lblApiKey').textContent = 'API Key de Google Gemini';
    $('cfgApiKey').placeholder = envHasKey ? 'Cargada desde .env / Render (o pega otra AIza... / AQ....)' : 'AIza... o AQ....';
    $('apiKeyHint').innerHTML =
      `Obtén una clave gratuita en <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>.${envNote}`;
  } else if (norm === 'groq') {
    $('lblApiKey').textContent = 'API Key de Groq';
    $('cfgApiKey').placeholder = envHasKey ? 'Cargada desde .env / Render (o pega otra gsk_...)' : 'gsk_...';
    $('apiKeyHint').innerHTML =
      `Obtén tu clave ultra rápida en <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a>. Si también tienes Gemini configurado, los comprobantes siguen usando Gemini Vision OCR.${envNote}`;
  } else {
    $('lblApiKey').textContent = 'API Key de OpenAI';
    $('cfgApiKey').placeholder = envHasKey ? 'Cargada desde .env / Render (o pega otra sk-...)' : 'sk-proj-...';
    $('apiKeyHint').innerHTML =
      `Obtén tu clave en <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">platform.openai.com/api-keys</a> (requiere saldo activo).${envNote}`;
  }
}

function renderDetectedModels(models = [], selectedModel = '') {
  state.detectedModels = Array.isArray(models) ? models : [];
  const select = $('cfgModelSelect');
  const grid = $('recommendedModelsGrid');

  if (!state.detectedModels.length) {
    select.innerHTML = selectedModel
      ? `<option value="${escapeHtml(selectedModel)}">${escapeHtml(selectedModel)} (guardado)</option><option value="__custom__">Escribir ID manualmente...</option>`
      : '<option value="">Pulsa "Detectar y verificar" arriba...</option><option value="__custom__">Escribir ID manualmente...</option>';
    select.value = selectedModel || '';
    grid.innerHTML = '<div class="empty-note" style="grid-column:1/-1">Pulsa "Detectar y verificar" para comprobar qué modelos responden en vivo ahora mismo.</div>';
    return;
  }

  const optionsHtml = state.detectedModels
    .map((m) => {
      const statusSuffix = m.healthLabel ? ` — ${m.healthLabel}` : '';
      return `<option value="${escapeHtml(m.id)}">${escapeHtml(m.id + statusSuffix)}</option>`;
    })
    .join('');

  select.innerHTML = `${optionsHtml}<option value="__custom__">Otro modelo manual...</option>`;

  const target =
    selectedModel && state.detectedModels.some((m) => m.id === selectedModel)
      ? selectedModel
      : (state.detectedModels.find((m) => m.health === 'verified')?.id || state.detectedModels[0].id);
  select.value = target;
  $('customModelWrap').classList.add('hidden');

  const topPicks = state.detectedModels.slice(0, 6);
  grid.innerHTML = topPicks
    .map((m) => {
      const health = m.health || 'untested';
      const label = m.healthLabel || m.badge || 'Disponible';
      return `
        <button type="button" class="model-card ${m.id === target ? 'selected' : ''}" data-pick-model="${escapeHtml(m.id)}">
          <div class="model-card-top">
            <strong>${escapeHtml(m.id)}</strong>
          </div>
          <span class="model-health ${escapeHtml(health)}">
            <span class="status-dot ${health === 'verified' ? 'ok' : (health === 'busy' || health === 'timeout' ? 'warn' : (health === 'untested' ? '' : 'err'))}"></span>
            ${escapeHtml(label)}
          </span>
        </button>
      `;
    })
    .join('');

  grid.querySelectorAll('.model-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.pickModel;
      select.value = id;
      $('customModelWrap').classList.add('hidden');
      grid.querySelectorAll('.model-card').forEach((c) => c.classList.toggle('selected', c === card));
    });
  });
}

$('cfgModelSelect').addEventListener('change', () => {
  const val = $('cfgModelSelect').value;
  $('customModelWrap').classList.toggle('hidden', val !== '__custom__');
  document.querySelectorAll('.model-card').forEach((c) => {
    c.classList.toggle('selected', c.dataset.pickModel === val);
  });
});

$('btnChooseGemini').addEventListener('click', () => updateProviderUi('gemini', { syncKeyInput: true }));
if ($('btnChooseGroq')) {
  $('btnChooseGroq').addEventListener('click', () => updateProviderUi('groq', { syncKeyInput: true }));
}
$('btnChooseOpenAi').addEventListener('click', () => updateProviderUi('openai', { syncKeyInput: true }));

$('cfgApiKey').addEventListener('input', (e) => {
  const val = e.target.value.trim();
  if (val.startsWith('gsk_')) updateProviderUi('groq');
  else if (val.startsWith('AIza') || val.startsWith('AQ.')) updateProviderUi('gemini');
  else if (val.startsWith('sk-')) updateProviderUi('openai');
});

$('toggleKeyVisBtn').addEventListener('click', () => {
  const inp = $('cfgApiKey');
  const isPass = inp.type === 'password';
  inp.type = isPass ? 'text' : 'password';
  $('toggleKeyVisBtn').textContent = isPass ? 'Ocultar' : 'Ver';
});

$('cfgTemp').addEventListener('input', () => {
  $('cfgTempVal').textContent = $('cfgTemp').value;
});

$('discoverModelsBtn').addEventListener('click', async () => {
  const btn = $('discoverModelsBtn');
  const fb = $('discoverFeedback');
  const apiKey = $('cfgApiKey').value.trim();
  const aiProvider = $('cfgAiProvider').value;
  const baseUrl = $('cfgBaseUrl').value.trim();

  btn.disabled = true;
  btn.textContent = 'Verificando...';
  fb.classList.add('hidden');
  $('testModelFeedback').classList.add('hidden');

  try {
    const res = await fetch('/api/ai/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey, aiProvider, baseUrl, verifyLive: true })
    });
    const data = await res.json();
    fb.classList.remove('hidden', 'ok', 'error');

    if (data.ok) {
      updateProviderUi(data.provider);
      renderDetectedModels(data.models, data.activeModel || data.recommendedModel);
      fb.classList.add('ok');
      fb.textContent = data.message;
      showToast('Modelos verificados en vivo.');
    } else {
      fb.classList.add('error');
      fb.textContent = data.error;
    }
  } catch (err) {
    fb.classList.remove('hidden', 'ok');
    fb.classList.add('error');
    fb.textContent = `Error de red: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Detectar y verificar';
  }
});

$('testModelBtn').addEventListener('click', async () => {
  const btn = $('testModelBtn');
  const fb = $('testModelFeedback');
  const apiKey = $('cfgApiKey').value.trim();
  const aiProvider = $('cfgAiProvider').value;
  const baseUrl = $('cfgBaseUrl').value.trim();
  const sel = $('cfgModelSelect').value;
  const model = sel === '__custom__' ? $('cfgCustomModel').value.trim() : sel;
  const allowFailover = $('cfgAutoFailover').checked;

  btn.disabled = true;
  btn.textContent = 'Probando...';
  fb.classList.add('hidden');

  try {
    const res = await fetch('/api/openai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiProvider, apiKey, model, baseUrl, allowFailover })
    });
    const data = await res.json();
    fb.classList.remove('hidden', 'ok', 'error');
    if (data.ok) {
      fb.classList.add('ok');
      fb.textContent = data.message;
    } else {
      fb.classList.add('error');
      fb.textContent = data.error;
    }
  } catch (err) {
    fb.classList.remove('hidden', 'ok');
    fb.classList.add('error');
    fb.textContent = `Error de red: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Probar seleccionado';
  }
});

// ==================== OFFERS ENGINE & TOOLKIT BUILDER ====================
function renderOffersGrid() {
  const grid = $('offersGrid');
  if (!grid) return;

  if (!state.offers.length) {
    grid.innerHTML = '<div class="panel-card empty-note" style="grid-column:1/-1">Aún no tienes ofertas configuradas. Crea una oferta para potenciar al agente y generar herramientas de venta.</div>';
    return;
  }

  grid.innerHTML = state.offers
    .map((o) => {
      const active = o.active !== false;
      const triggerText = o.triggerNote || TRIGGER_LABELS[o.triggerCondition] || 'Disponible para el agente';
      return `
        <div class="offer-card ${active ? '' : 'inactive'}">
          <div class="offer-card-top">
            <div>
              <h3>${escapeHtml(o.name)}</h3>
              <span class="panel-sub">${escapeHtml(o.productName || 'Todo el catálogo')}</span>
            </div>
            <label class="toggle-control small" title="Activar o pausar oferta">
              <input type="checkbox" class="offer-active-toggle" data-toggle-offer="${escapeHtml(o.id)}" ${active ? 'checked' : ''} />
              <span class="toggle-track"></span>
            </label>
          </div>

          <div class="offer-meta-grid">
            <span class="tag-pill accent">${escapeHtml(o.badge || 'Oferta')}</span>
            ${o.couponCode ? `<span class="tag-pill">Cupón: ${escapeHtml(o.couponCode)}</span>` : ''}
            ${o.validUntil ? `<span class="tag-pill">${escapeHtml(o.validUntil)}</span>` : ''}
          </div>

          <div class="offer-desc">${escapeHtml(o.valueText || '')}</div>
          <div class="offer-rule"><strong>Regla del agente:</strong> ${escapeHtml(triggerText)}</div>

          <div class="offer-card-foot">
            <button type="button" class="btn btn-primary btn-xs" data-toolkit-offer="${escapeHtml(o.id)}">Generar herramientas</button>
            <div class="btn-row">
              <button type="button" class="btn btn-ghost btn-xs" data-edit-offer="${escapeHtml(o.id)}">Editar</button>
              <button type="button" class="btn btn-ghost btn-xs" data-del-offer="${escapeHtml(o.id)}">Eliminar</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-toggle-offer]').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const id = inp.dataset.toggleOffer;
      state.offers = state.offers.map((o) => (o.id === id ? { ...o, active: inp.checked } : o));
      await saveOffersOnly();
      renderOffersGrid();
    });
  });

  grid.querySelectorAll('[data-edit-offer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const offer = state.offers.find((o) => o.id === btn.dataset.editOffer);
      if (offer) openOfferModal(offer);
    });
  });

  grid.querySelectorAll('[data-del-offer]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('¿Eliminar esta oferta?')) return;
      state.offers = state.offers.filter((o) => o.id !== btn.dataset.delOffer);
      await saveOffersOnly();
      renderOffersGrid();
      populateToolkitOfferSelect();
    });
  });

  grid.querySelectorAll('[data-toolkit-offer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const offerId = btn.dataset.toolkitOffer;
      activateSubtab('offersSubtabs', 'offers-toolkit');
      populateToolkitOfferSelect(offerId);
      const existing = state.savedToolkits.find((k) => k.offerId === offerId);
      if (existing) {
        state.activeToolkit = existing;
        renderToolkitResult(existing);
      } else {
        generateToolkitForSelectedOffer();
      }
    });
  });
}

async function saveOffersOnly() {
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offers: state.offers })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Error guardando ofertas');
    state.config = data.config;
    renderOffersPopover();
    showToast('Ofertas actualizadas.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openOfferModal(offer = null) {
  $('offerModalTitle').textContent = offer ? 'Editar oferta comercial' : 'Nueva oferta comercial';
  $('offId').value = offer?.id || '';
  $('offName').value = offer?.name || '';
  $('offBadge').value = offer?.badge || '';
  $('offType').value = offer?.type || 'discount';
  $('offProduct').value = offer?.productName || '';
  $('offCoupon').value = offer?.couponCode || '';
  $('offValueText').value = offer?.valueText || '';
  $('offTrigger').value = offer?.triggerCondition || 'objection_price';
  $('offValidUntil').value = offer?.validUntil || '';
  $('offTriggerNote').value = offer?.triggerNote || '';
  $('offerModal').classList.remove('hidden');
  $('offName').focus();
}

function closeOfferModal() {
  $('offerModal').classList.add('hidden');
  $('offerForm').reset();
}

$('btnAddOfferTop').addEventListener('click', () => openOfferModal(null));
$('closeOfferModal').addEventListener('click', closeOfferModal);
$('cancelOfferModal').addEventListener('click', closeOfferModal);

$('offerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('offId').value || `offer_${Date.now()}`;
  const obj = {
    id,
    name: $('offName').value.trim(),
    badge: $('offBadge').value.trim() || 'Oferta',
    type: $('offType').value,
    productName: $('offProduct').value.trim(),
    couponCode: $('offCoupon').value.trim().toUpperCase(),
    valueText: $('offValueText').value.trim(),
    triggerCondition: $('offTrigger').value,
    validUntil: $('offValidUntil').value.trim(),
    triggerNote: $('offTriggerNote').value.trim(),
    active: true
  };

  const exists = state.offers.some((o) => o.id === id);
  state.offers = exists ? state.offers.map((o) => (o.id === id ? { ...o, ...obj } : o)) : [obj, ...state.offers];
  await saveOffersOnly();
  renderOffersGrid();
  populateToolkitOfferSelect(id);
  closeOfferModal();
});

function populateToolkitOfferSelect(selectedId = '') {
  const sel = $('toolkitOfferSelect');
  if (!sel) return;
  if (!state.offers.length) {
    sel.innerHTML = '<option value="">Crea primero una oferta en la pestaña "Ofertas activas"</option>';
    return;
  }
  const current = selectedId || sel.value || state.offers[0].id;
  sel.innerHTML = state.offers
    .map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)} (${escapeHtml(o.badge || 'Oferta')})</option>`)
    .join('');
  sel.value = state.offers.some((o) => o.id === current) ? current : state.offers[0].id;
}

function syncSelectedOfferToolkit() {
  const id = $('toolkitOfferSelect')?.value;
  const saved = state.savedToolkits.find((k) => k.offerId === id);
  if (saved) {
    state.activeToolkit = saved;
    renderToolkitResult(saved);
  } else if (state.activeToolkit && state.activeToolkit.offerId === id) {
    renderToolkitResult(state.activeToolkit);
  } else {
    $('toolkitEmptyState').classList.remove('hidden');
    $('toolkitResultArea').classList.add('hidden');
  }
}

$('toolkitOfferSelect').addEventListener('change', syncSelectedOfferToolkit);

async function generateToolkitForSelectedOffer() {
  const offerId = $('toolkitOfferSelect').value;
  if (!offerId) {
    showToast('Primero crea una oferta en "Ofertas activas".', 'warn');
    return;
  }
  const btn = $('btnGenerateToolkit');
  btn.disabled = true;
  btn.textContent = 'Generando kit...';

  try {
    const res = await fetch('/api/ai/generate-offer-tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo generar el kit');

    state.activeToolkit = data.toolkit;
    state.savedToolkits = data.savedToolkits || [data.toolkit];
    renderToolkitResult(data.toolkit);
    showToast('Kit de herramientas generado con éxito.');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generar herramientas con IA';
  }
}

$('btnGenerateToolkit').addEventListener('click', generateToolkitForSelectedOffer);

function renderToolkitResult(kit) {
  if (!kit) return;
  $('toolkitEmptyState').classList.add('hidden');
  $('toolkitResultArea').classList.remove('hidden');

  $('tkOfferTitle').textContent = kit.offerName || 'Kit de oferta';
  $('tkOfferBadge').textContent = kit.offerBadge || 'OFERTA';
  $('tkWaLinkInput').value = kit.waLink || '';
  $('tkQrImg').src = kit.qrDataUrl || '';
  $('btnDownloadQr').href = kit.qrDataUrl || '#';
  $('btnDownloadQr').download = `qr-${(kit.keywordTrigger?.keyword || 'oferta').toLowerCase()}.png`;

  $('tkKeywordText').textContent = kit.keywordTrigger?.keyword || 'OFERTA';
  $('tkTagText').textContent = kit.keywordTrigger?.tag || kit.offerName;

  $('tkOpeningPitch').value = kit.messages?.openingPitch || '';
  $('tkPriceObjection').value = kit.messages?.priceObjectionReply || '';
  $('tkUrgencyFollowUp').value = kit.messages?.urgencyFollowUp || '';

  const hooksEl = $('tkAdHooks');
  const hooks = Array.isArray(kit.adHooks) ? kit.adHooks : [];
  hooksEl.innerHTML = hooks.length
    ? hooks
        .map(
          (h, idx) => `
          <div class="ad-hook-item">
            <span>${escapeHtml(h)}</span>
            <button type="button" class="btn btn-secondary btn-xs" data-copy-hook="${idx}">Copiar</button>
          </div>
        `
        )
        .join('')
    : '<div class="empty-note">Sin textos publicitarios generados.</div>';

  hooksEl.querySelectorAll('[data-copy-hook]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(hooks[Number(btn.dataset.copyHook)], 'Copy publicitario copiado.'));
  });

  // Render compatible interested leads from the inbox
  const matchedEl = $('tkMatchedLeads');
  const candidates = state.chats
    .filter((c) => {
      if (c.isGroup) return false;
      const crm = c.crm || {};
      return crm.stage === 'interested' || crm.stage === 'quoted' || crm.isSuspectBuyer || (crm.intentScore || 0) >= 40;
    })
    .slice(0, 6);

  if (!candidates.length) {
    matchedEl.innerHTML = '<div class="empty-note">Ejecuta el Analizador general en el Panel para detectar leads interesados compatibles con esta oferta.</div>';
  } else {
    matchedEl.innerHTML = candidates
      .map((c) => {
        const firstName = (c.name || '').split(' ')[0] || 'hola';
        const draftMsg = (kit.messages?.broadcastCopy || kit.messages?.openingPitch || '').replaceAll('{nombre}', firstName);
        return `
          <div class="targeted-lead-row">
            <div class="targeted-lead-info">
              <strong>${escapeHtml(c.name || c.phone)}</strong>
              <span>${STAGE_LABELS[c.crm?.stage] || 'Nuevo'} · ${c.crm?.intentScore || 0}% intención</span>
            </div>
            <button type="button" class="btn btn-secondary btn-xs" data-send-offer-jid="${escapeHtml(c.jid)}" data-send-offer-msg="${escapeHtml(draftMsg)}">Preparar en chat</button>
          </div>
        `;
      })
      .join('');

    matchedEl.querySelectorAll('[data-send-offer-jid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const jid = btn.dataset.sendOfferJid;
        const msg = btn.dataset.sendOfferMsg;
        switchView('chats');
        await openChat(jid);
        const inp = $('chatComposerInput');
        inp.value = msg;
        autoResizeTextarea(inp);
        inp.focus();
        showToast('Mensaje de oferta cargado en el chat. Revísalo y pulsa Enviar.');
      });
    });
  }
}

$('btnCopyWaLink').addEventListener('click', () => copyText($('tkWaLinkInput').value, 'Enlace de WhatsApp copiado.'));

document.querySelectorAll('[data-copy-el]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const el = $(btn.dataset.copyEl);
    if (el) copyText(el.value, 'Mensaje copiado.');
  });
});

async function applyToolAction(action, payload, okMessage) {
  try {
    const res = await fetch('/api/tools/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo aplicar');
    populateAllSettings(data.config);
    showToast(okMessage);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('btnApplyTkKeyword').addEventListener('click', () => {
  const kit = state.activeToolkit;
  if (!kit) return;
  applyToolAction(
    'keyword',
    {
      keyword: kit.keywordTrigger?.keyword,
      tag: kit.keywordTrigger?.tag,
      response: $('tkOpeningPitch').value.trim()
    },
    `Disparador "${kit.keywordTrigger?.keyword}" activado en el bot.`
  );
});

$('btnApplyTkQuickReply').addEventListener('click', () => {
  const kit = state.activeToolkit;
  if (!kit) return;
  applyToolAction(
    'quick_reply',
    {
      title: kit.offerName,
      shortcut: `/${(kit.keywordTrigger?.keyword || 'oferta').toLowerCase()}`,
      text: $('tkOpeningPitch').value.trim()
    },
    'Mensaje guardado en Atajos rápidos del chat.'
  );
});

$('btnApplyTkObjection').addEventListener('click', () => {
  applyToolAction(
    'objection',
    {
      objection: `Objeción de precio (${state.activeToolkit?.offerName || 'Oferta'})`,
      response: $('tkPriceObjection').value.trim()
    },
    'Guión añadido a Objeciones del Agente.'
  );
});

$('btnApplyTkFollowUp').addEventListener('click', () => {
  applyToolAction(
    'followup',
    { message: $('tkUrgencyFollowUp').value.trim() },
    'Mensaje aplicado a Seguimiento automático.'
  );
});

// ==================== CATALOG & PLAYBOOK EDITORS ====================
function renderCatalogEditor(items = []) {
  const list = $('catalogList');
  if (!items.length) {
    list.innerHTML = '<div class="empty-note">Aún no hay productos. Pulsa "Añadir producto" para comenzar.</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (item, idx) => `
      <div class="editor-item" data-catalog-idx="${idx}">
        <div class="editor-item-head">
          <strong>Producto #${idx + 1}</strong>
          <button type="button" class="btn btn-ghost btn-xs" data-del-catalog="${idx}">Eliminar</button>
        </div>
        <div class="form-grid-2">
          <div class="field" style="margin:0"><label>Nombre</label><input type="text" class="cat-name" value="${escapeHtml(item.name || '')}" /></div>
          <div class="field" style="margin:0"><label>Precio</label><input type="text" class="cat-price" value="${escapeHtml(item.price || '')}" /></div>
        </div>
        <div class="field" style="margin:0"><label>Descripción</label><textarea rows="2" class="cat-desc">${escapeHtml(item.description || '')}</textarea></div>
        <div class="form-grid-2">
          <div class="field" style="margin:0"><label>Beneficios / Bonos</label><input type="text" class="cat-benefits" value="${escapeHtml(item.benefits || '')}" /></div>
          <div class="field" style="margin:0"><label>Enlace (opcional)</label><input type="text" class="cat-link" value="${escapeHtml(item.link || '')}" /></div>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-del-catalog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = readCatalogFromDom();
      cur.splice(Number(btn.dataset.delCatalog), 1);
      renderCatalogEditor(cur);
    });
  });
}

function readCatalogFromDom() {
  return [...document.querySelectorAll('#catalogList .editor-item')]
    .map((card, i) => ({
      id: `prod_${i + 1}`,
      name: card.querySelector('.cat-name')?.value.trim() || '',
      price: card.querySelector('.cat-price')?.value.trim() || '',
      description: card.querySelector('.cat-desc')?.value.trim() || '',
      benefits: card.querySelector('.cat-benefits')?.value.trim() || '',
      link: card.querySelector('.cat-link')?.value.trim() || '',
      active: true
    }))
    .filter((p) => p.name || p.description);
}

$('addProductBtn').addEventListener('click', () => {
  const cur = readCatalogFromDom();
  cur.push({ id: `prod_${Date.now()}`, name: '', price: '', description: '', benefits: '', link: '', active: true });
  renderCatalogEditor(cur);
});

function renderObjectionsEditor(items = []) {
  const list = $('objectionsList');
  if (!items.length) {
    list.innerHTML = '<div class="empty-note">Sin objeciones configuradas.</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (o, idx) => `
      <div class="editor-item">
        <div class="editor-item-head">
          <strong>Objeción #${idx + 1}</strong>
          <button type="button" class="btn btn-ghost btn-xs" data-del-obj="${idx}">Quitar</button>
        </div>
        <div class="field" style="margin:0"><label>Cuando el cliente dice</label><input type="text" class="obj-q" value="${escapeHtml(o.objection || '')}" /></div>
        <div class="field" style="margin:0"><label>Respuesta recomendada</label><textarea rows="2" class="obj-a">${escapeHtml(o.response || '')}</textarea></div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-del-obj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = readObjectionsFromDom();
      cur.splice(Number(btn.dataset.delObj), 1);
      renderObjectionsEditor(cur);
    });
  });
}

function readObjectionsFromDom() {
  return [...document.querySelectorAll('#objectionsList .editor-item')]
    .map((card, i) => ({
      id: `obj_${i + 1}`,
      objection: card.querySelector('.obj-q')?.value.trim() || '',
      response: card.querySelector('.obj-a')?.value.trim() || ''
    }))
    .filter((o) => o.objection || o.response);
}

$('addObjectionBtn').addEventListener('click', () => {
  const cur = readObjectionsFromDom();
  cur.push({ id: `obj_${Date.now()}`, objection: '', response: '' });
  renderObjectionsEditor(cur);
});

// ==================== SLEEP SCHEDULE, TRAINING HUB & SENDY PRO KEYWORD ENGINE ====================

function renderScheduleIndicators(schStatus = null) {
  const st = schStatus || state.scheduleStatus || state.analytics?.scheduleStatus;
  if (!st) return;
  state.scheduleStatus = st;

  // Topbar live pill
  const topDot = $('topbarScheduleDot');
  const topTxt = $('topbarScheduleText');
  if (topDot && topTxt) {
    topDot.className = `status-dot ${st.activeNow ? 'ok' : (st.mode === 'off' ? 'err' : 'warn')}`;
    topTxt.textContent = st.shortLabel || 'Horario';
  }

  // Dashboard Guard Strip
  const strip = $('dashGuardStrip');
  const titleEl = $('dashGuardTitle');
  const descEl = $('dashGuardDesc');
  const forceBtn = $('dashForceSleepBtn');
  if (strip && titleEl && descEl && forceBtn) {
    strip.classList.toggle('active-now', Boolean(st.activeNow));
    const overnightCount = (state.analytics?.overnightChats || []).length;
    const overnightNote =
      overnightCount > 0 ? ` · Atendió ${overnightCount} chat(s) en la última guardia.` : '';

    titleEl.textContent = st.statusLabel;
    if (st.mode === 'sleep') {
      descEl.textContent = st.activeNow
        ? `Tu agente está respondiendo mensajes automáticamente mientras descansas${overnightNote}`
        : `Durante el día tienes el control manual. El agente se activará automáticamente en tu horario (${st.windowLabel})${overnightNote}`;
      forceBtn.classList.remove('hidden');
      forceBtn.textContent = st.forceActiveNow ? 'Terminar guardia ahora' : 'Activar guardia ahora';
    } else if (st.mode === 'always') {
      descEl.textContent = `Respondiendo consultas comerciales las 24 horas${overnightNote}`;
      forceBtn.classList.add('hidden');
    } else if (st.mode === 'keywords_only') {
      descEl.textContent = 'Solo se disparan tus reglas exactas y menús de palabras clave (sin respuestas IA libres).';
      forceBtn.classList.add('hidden');
    } else {
      descEl.textContent = 'El agente está pausado. Actívalo o elige el modo "Solo mientras duermo" cuando quieras descansar.';
      forceBtn.classList.add('hidden');
    }
  }

  if ($('schLiveStatusText')) {
    $('schLiveStatusText').textContent = st.statusLabel;
  }
}

$('dashForceSleepBtn').addEventListener('click', async () => {
  const curSch = state.schedule || state.config?.schedule || {};
  const nextForce = !curSch.forceActiveNow;
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botEnabled: true,
        schedule: { ...curSch, mode: 'sleep', forceActiveNow: nextForce }
      })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo actualizar');
    state.config = data.config;
    state.schedule = data.config.schedule;
    renderScheduleIndicators(data.scheduleStatus);
    renderSchedulePanel();
    showToast(nextForce ? 'Guardia nocturna activada desde ahora.' : 'Guardia manual desactivada; volvió a tu horario programado.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function parseHHMMToPct(hhmm = '22:00') {
  const [h, m] = String(hhmm).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return ((h * 60 + m) / 1440) * 100;
}

function renderScheduleTimeline() {
  const track = $('schTimelineTrack');
  if (!track) return;
  const mode = $('schModeInput').value;
  const start = $('schStartTime').value || '22:00';
  const end = $('schEndTime').value || '08:00';
  const now = new Date();
  const nowPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;

  let segmentsHtml = '';
  if (mode === 'always') {
    segmentsHtml = '<div class="timeline-segment" style="left:0%;width:100%"></div>';
  } else if (mode === 'sleep') {
    const sPct = parseHHMMToPct(start);
    const ePct = parseHHMMToPct(end);
    if (sPct > ePct) {
      segmentsHtml = `
        <div class="timeline-segment" style="left:${sPct}%;width:${100 - sPct}%"></div>
        <div class="timeline-segment" style="left:0%;width:${ePct}%"></div>
      `;
    } else if (ePct > sPct) {
      segmentsHtml = `<div class="timeline-segment" style="left:${sPct}%;width:${ePct - sPct}%"></div>`;
    } else {
      segmentsHtml = '<div class="timeline-segment" style="left:0%;width:100%"></div>';
    }
  }

  track.innerHTML = `${segmentsHtml}<div class="timeline-now-marker" style="left:${nowPct}%" title="Hora actual"></div>`;
}

function renderBotModeSelector(explicitMode = '') {
  const mode = explicitMode || state.config?.botMode || 'direct_sales';
  const normalized = mode === 'web_support' ? 'web_support' : 'direct_sales';
  const input = $('cfgBotModeInput');
  if (input) input.value = normalized;
  document.querySelectorAll('#botModeGrid .mode-card').forEach((card) => {
    const isActive = card.dataset.botMode === normalized;
    card.classList.toggle('active', isActive);
    card.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  const pill = $('botModeActivePill');
  if (pill) {
    pill.textContent = normalized === 'web_support' ? 'Atención desde la web' : 'Ventas directas';
  }
  const guardEl = $('guardBotMode');
  if (guardEl) {
    guardEl.textContent = BOT_MODE_LABELS[normalized] || BOT_MODE_LABELS.direct_sales;
  }
}

document.querySelectorAll('#botModeGrid .mode-card').forEach((card) => {
  card.addEventListener('click', () => {
    const mode = card.dataset.botMode === 'web_support' ? 'web_support' : 'direct_sales';
    renderBotModeSelector(mode);
  });
});

if ($('saveBotModeBtn')) {
  $('saveBotModeBtn').addEventListener('click', async () => {
    const botMode = $('cfgBotModeInput')?.value === 'web_support' ? 'web_support' : 'direct_sales';
    const btn = $('saveBotModeBtn');
    btn.disabled = true;
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botMode,
          _auditReason: `Cambio de Modo del bot a ${BOT_MODE_LABELS[botMode]}`
        })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'No se pudo guardar el modo del bot');
      state.config = data.config;
      renderBotModeSelector(data.config.botMode);
      showToast(`Modo del bot guardado: ${BOT_MODE_LABELS[data.config.botMode] || data.config.botMode}.`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

function renderSchedulePanel() {
  renderGuardStates();
  renderBotModeSelector(state.config?.botMode || 'direct_sales');
  const sch = state.schedule || state.config?.schedule || {
    mode: 'sleep',
    startTime: '22:00',
    endTime: '08:00',
    days: [0, 1, 2, 3, 4, 5, 6],
    forceActiveNow: false,
    sleepInstruction: '',
    excludePersonalChats: true,
    excludedPhones: []
  };
  state.schedule = sch;

  $('schModeInput').value = sch.mode || 'sleep';
  document.querySelectorAll('#scheduleModeGrid .mode-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.schMode === sch.mode);
  });

  $('schStartTime').value = sch.startTime || '22:00';
  $('schEndTime').value = sch.endTime || '08:00';
  $('schForceNow').checked = Boolean(sch.forceActiveNow);
  $('schSleepInstruction').value = sch.sleepInstruction || '';
  $('schExcludePersonal').checked = sch.excludePersonalChats !== false;

  const activeDays = new Set(Array.isArray(sch.days) ? sch.days : [0, 1, 2, 3, 4, 5, 6]);
  document.querySelectorAll('#schDaysRow .day-pill').forEach((btn) => {
    btn.classList.toggle('active', activeDays.has(Number(btn.dataset.day)));
  });

  renderScheduleTimeline();
  renderExcludedList();
  populateExcludeContactSelect();
  renderOvernightList();
}

function renderExcludedList() {
  const wrap = $('excludedPhonesList');
  if (!wrap) return;
  const list = state.schedule?.excludedPhones || [];
  if (!list.length) {
    wrap.innerHTML = '<span style="font-size:12px;color:var(--ink-faint)">Sin contactos excluidos manualmente.</span>';
    return;
  }
  wrap.innerHTML = list
    .map((item) => `<span class="tag-pill">${escapeHtml(item)} <button type="button" data-rm-excluded="${escapeHtml(item)}">&times;</button></span>`)
    .join('');

  wrap.querySelectorAll('[data-rm-excluded]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.schedule.excludedPhones = (state.schedule.excludedPhones || []).filter((x) => x !== btn.dataset.rmExcluded);
      renderExcludedList();
    });
  });
}

function populateExcludeContactSelect() {
  const sel = $('excludeContactPick');
  if (!sel) return;
  const opts = state.chats
    .filter((c) => !c.isGroup)
    .map((c) => `<option value="${escapeHtml(c.name || c.phone)}">${escapeHtml(c.name)} (${escapeHtml(c.phone)})</option>`)
    .join('');
  sel.innerHTML = `<option value="">Elegir de tus chats actuales...</option>${opts}`;
}

function renderOvernightList() {
  const box = $('overnightList');
  if (!box) return;
  const items = state.analytics?.overnightChats || [];
  if (!items.length) {
    box.innerHTML = '<div class="empty-note">Aún no se registran atenciones en la última guardia nocturna.</div>';
    return;
  }
  box.innerHTML = items
    .map(
      (c) => `
      <div class="targeted-lead-row">
        <div class="targeted-lead-info">
          <strong>${escapeHtml(c.name || c.phone)}</strong>
          <span>${STAGE_LABELS[c.stage] || 'Nuevo'} · ${c.intentScore || 0}% intención · ${formatTime(c.handledAt)}</span>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" data-open-overnight="${escapeHtml(c.jid)}">Abrir</button>
      </div>
    `
    )
    .join('');

  box.querySelectorAll('[data-open-overnight]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView('chats');
      openChat(btn.dataset.openOvernight);
    });
  });
}

document.querySelectorAll('#scheduleModeGrid .mode-card').forEach((card) => {
  card.addEventListener('click', () => {
    const mode = card.dataset.schMode;
    $('schModeInput').value = mode;
    if (!state.schedule) state.schedule = {};
    state.schedule.mode = mode;
    document.querySelectorAll('#scheduleModeGrid .mode-card').forEach((c) => c.classList.toggle('active', c === card));
    renderScheduleTimeline();
  });
});

['schStartTime', 'schEndTime'].forEach((id) => {
  $(id).addEventListener('change', () => {
    if (!state.schedule) state.schedule = {};
    state.schedule.startTime = $('schStartTime').value;
    state.schedule.endTime = $('schEndTime').value;
    renderScheduleTimeline();
  });
});

document.querySelectorAll('#schDaysRow .day-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    btn.classList.toggle('active');
    if (!state.schedule) state.schedule = {};
    state.schedule.days = [...document.querySelectorAll('#schDaysRow .day-pill.active')].map((b) => Number(b.dataset.day));
  });
});

$('btnAddExcludedFromSelect').addEventListener('click', () => {
  const val = $('excludeContactPick').value.trim();
  if (!val) return;
  if (!state.schedule) state.schedule = { excludedPhones: [] };
  if (!Array.isArray(state.schedule.excludedPhones)) state.schedule.excludedPhones = [];
  if (!state.schedule.excludedPhones.includes(val)) {
    state.schedule.excludedPhones.push(val);
    renderExcludedList();
  }
  $('excludeContactPick').value = '';
});

$('btnAddExcludedManual').addEventListener('click', () => {
  const val = $('excludeManualInput').value.trim();
  if (!val) return;
  if (!state.schedule) state.schedule = { excludedPhones: [] };
  if (!Array.isArray(state.schedule.excludedPhones)) state.schedule.excludedPhones = [];
  if (!state.schedule.excludedPhones.includes(val)) {
    state.schedule.excludedPhones.push(val);
    renderExcludedList();
  }
  $('excludeManualInput').value = '';
});

function readScheduleFromDom() {
  const days = [...document.querySelectorAll('#schDaysRow .day-pill.active')].map((b) => Number(b.dataset.day));
  return {
    mode: $('schModeInput').value || 'sleep',
    startTime: $('schStartTime').value || '22:00',
    endTime: $('schEndTime').value || '08:00',
    days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
    forceActiveNow: $('schForceNow').checked,
    sleepInstruction: $('schSleepInstruction').value.trim(),
    excludePersonalChats: $('schExcludePersonal').checked,
    excludedPhones: state.schedule?.excludedPhones || []
  };
}

$('saveScheduleBtn').addEventListener('click', async () => {
  const schedule = readScheduleFromDom();
  const botEnabled = schedule.mode !== 'off';
  const botMode = $('cfgBotModeInput')?.value === 'web_support' ? 'web_support' : 'direct_sales';
  $('cfgBotEnabled').checked = botEnabled;
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botEnabled,
        botMode,
        schedule,
        _auditReason: `Guardado desde Agente Comercial → Configuración (${BOT_MODE_LABELS[botMode]})`
      })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo guardar');
    state.config = data.config;
    state.schedule = data.config.schedule;
    renderScheduleIndicators(data.scheduleStatus);
    renderSchedulePanel();
    showToast(`Configuración guardada (${BOT_MODE_LABELS[data.config.botMode] || 'Ventas directas'}).`);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ==================== AI TRAINING CENTER (META BUSINESS AI STYLE) ====================

function renderTrainingHub() {
  const tr = state.training || state.config?.training || { qaPairs: [], sources: [], doRules: [], dontRules: [] };
  state.training = tr;

  renderQaPairsEditor(tr.qaPairs || []);
  renderTrainingSourcesList(tr.sources || []);
  $('trTone').value = tr.tone || '';
  $('trGoal').value = tr.goal || '';
  $('trAdditionalInfo').value = tr.additionalInfo || '';
  $('trDoRules').value = (tr.doRules || []).join('\n');
  $('trDontRules').value = (tr.dontRules || []).join('\n');
  renderTrainingRevision();
}

function renderQaPairsEditor(items = []) {
  const list = $('qaPairsList');
  if (!list) return;
  if (!items.length) {
    list.innerHTML = '<div class="empty-note">Aún no hay preguntas entrenadas. Pulsa "Añadir pregunta" o "Aprender de mis chats reales".</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (q, idx) => `
      <div class="editor-item" data-qa-idx="${idx}">
        <div class="editor-item-head">
          <strong>Pregunta #${idx + 1}</strong>
          <button type="button" class="btn btn-ghost btn-xs" data-del-qa="${idx}">Eliminar</button>
        </div>
        <div class="field" style="margin:0"><label>Cuando el cliente pregunta</label><input type="text" class="qa-q" value="${escapeHtml(q.question || '')}" placeholder="Ej. ¿Tienen horarios de noche?" /></div>
        <div class="field" style="margin:0"><label>Respuesta que debe dar el agente</label><textarea rows="2" class="qa-a" placeholder="Respuesta precisa y natural...">${escapeHtml(q.answer || '')}</textarea></div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-del-qa]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = readQaPairsFromDom();
      cur.splice(Number(btn.dataset.delQa), 1);
      state.training.qaPairs = cur;
      renderQaPairsEditor(cur);
    });
  });
}

function readQaPairsFromDom() {
  return [...document.querySelectorAll('#qaPairsList .editor-item')]
    .map((card, i) => ({
      id: `qa_${i + 1}`,
      question: card.querySelector('.qa-q')?.value.trim() || '',
      answer: card.querySelector('.qa-a')?.value.trim() || '',
      enabled: true
    }))
    .filter((q) => q.question || q.answer);
}

$('btnAddQaPair').addEventListener('click', () => {
  const cur = readQaPairsFromDom();
  cur.unshift({ id: `qa_${Date.now()}`, question: '', answer: '', enabled: true });
  state.training.qaPairs = cur;
  renderQaPairsEditor(cur);
});

function renderTrainingSourcesList(sources = []) {
  const list = $('trainingSourcesList');
  if (!list) return;
  if (!sources.length) {
    list.innerHTML = '<div class="empty-note">Sin fuentes externas aún. Importa una página web o sube un documento para ampliar el conocimiento del agente.</div>';
    return;
  }
  const typeLabels = { url: 'Web', file: 'Archivo', text: 'Texto', chats: 'Chats' };
  list.innerHTML = sources
    .map(
      (s) => `
      <div class="source-card">
        <div class="source-card-top">
          <strong>${escapeHtml(s.title)}</strong>
          <div class="btn-row">
            <label class="toggle-control small">
              <input type="checkbox" data-toggle-src="${escapeHtml(s.id)}" ${s.enabled !== false ? 'checked' : ''} />
              <span class="toggle-track"></span>
            </label>
            <button type="button" class="btn btn-ghost btn-xs" data-del-src="${escapeHtml(s.id)}">Quitar</button>
          </div>
        </div>
        <div class="source-meta">
          <span class="tag-pill">${typeLabels[s.type] || 'Fuente'}</span>
          <span>${(s.content || '').length.toLocaleString('es-ES')} caracteres</span>
          ${s.url ? `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px">${escapeHtml(s.url)}</span>` : ''}
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-toggle-src]').forEach((inp) => {
    inp.addEventListener('change', () => {
      state.training.sources = (state.training.sources || []).map((s) =>
        s.id === inp.dataset.toggleSrc ? { ...s, enabled: inp.checked } : s
      );
    });
  });

  list.querySelectorAll('[data-del-src]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.training.sources = (state.training.sources || []).filter((s) => s.id !== btn.dataset.delSrc);
      renderTrainingSourcesList(state.training.sources);
    });
  });
}

$('btnScrapeUrl').addEventListener('click', async () => {
  const url = $('trUrlInput').value.trim();
  if (!url) {
    showToast('Ingresa la URL de tu página web.', 'warn');
    return;
  }
  const btn = $('btnScrapeUrl');
  btn.disabled = true;
  btn.textContent = 'Importando...';
  try {
    const res = await fetch('/api/training/scrape-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo importar la URL');
    state.training = data.training;
    $('trUrlInput').value = '';
    renderTrainingSourcesList(state.training.sources || []);
    showToast(`Página "${data.source.title}" añadida al conocimiento del agente.`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Importar web';
  }
});

$('trainingFileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const content = (await file.text()).trim();
    if (!content) throw new Error('El archivo está vacío.');
    const src = {
      id: `src_${Date.now()}`,
      title: file.name,
      type: 'file',
      url: '',
      content: content.slice(0, 12000),
      addedAt: Date.now(),
      enabled: true
    };
    state.training.sources = [src, ...(state.training.sources || [])].slice(0, 15);
    renderTrainingSourcesList(state.training.sources);
    showToast(`Documento "${file.name}" añadido. Pulsa "Guardar entrenamiento".`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    e.target.value = '';
  }
});

$('btnLearnFromChats').addEventListener('click', async () => {
  const btn = $('btnLearnFromChats');
  btn.disabled = true;
  btn.textContent = 'Analizando tus chats...';
  try {
    const res = await fetch('/api/training/learn-from-chats', { method: 'POST' });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo extraer entrenamiento');

    const { toneSummary, qaPairs } = data.learned;
    $('learnedPreviewBox').classList.remove('hidden');
    $('learnedToneText').textContent = toneSummary || '';
    const sugBox = $('learnedQaSuggestions');

    if (!qaPairs?.length) {
      sugBox.innerHTML = '<div class="empty-note">No se detectaron preguntas frecuentes nuevas.</div>';
    } else {
      sugBox.innerHTML = qaPairs
        .map(
          (q, idx) => `
          <div class="source-card">
            <div class="source-card-top">
              <strong>${escapeHtml(q.question)}</strong>
              <button type="button" class="btn btn-secondary btn-xs" data-accept-qa="${idx}">Añadir</button>
            </div>
            <div class="panel-sub" style="color:var(--ink-secondary)">${escapeHtml(q.answer)}</div>
          </div>
        `
        )
        .join('');

      sugBox.querySelectorAll('[data-accept-qa]').forEach((b) => {
        b.addEventListener('click', () => {
          const item = qaPairs[Number(b.dataset.acceptQa)];
          const cur = readQaPairsFromDom();
          cur.unshift({ ...item, id: `qa_${Date.now()}` });
          state.training.qaPairs = cur;
          renderQaPairsEditor(cur);
          b.disabled = true;
          b.textContent = 'Añadida';
          showToast('Pregunta añadida al entrenamiento. Recuerda guardar.');
        });
      });
    }
    showToast(`Se extrajeron ${qaPairs?.length || 0} preguntas frecuentes desde tus conversaciones.`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Aprender de mis chats reales';
  }
});

function readTrainingFromDom() {
  return {
    tone: $('trTone').value.trim(),
    goal: $('trGoal').value.trim(),
    additionalInfo: $('trAdditionalInfo').value.trim(),
    qaPairs: readQaPairsFromDom(),
    sources: state.training?.sources || [],
    doRules: $('trDoRules').value.split('\n').map((s) => s.trim()).filter(Boolean),
    dontRules: $('trDontRules').value.split('\n').map((s) => s.trim()).filter(Boolean)
  };
}

const trainingDraftKey = 'aula-prime.training-draft';

function readTrainingDraft() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const draft = JSON.parse(window[name].getItem(trainingDraftKey));
      if (draft?.training) return draft;
    } catch {}
  }
}

function removeTrainingDraft() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try { window[name].removeItem(trainingDraftKey); } catch {}
  }
}

function renderTrainingRevision() {
  $('trainingModelLabel').textContent = state.config?.openaiModel ? 'Modelo del agente · ' + state.config.openaiModel : '';
  const revision = state.config?.trainingRevision;
  if (!revision) return;
  const working = state.trainingEdited
    ? (state.trainingDraftSaved ? ' · Probando borrador guardado' : ' · Probando cambios del borrador')
    : '';
  $('trainingRevisionLabel').textContent = 'Revisión activa ' + revision + working;
  $('restoreTrainingBtn').hidden = !state.config.trainingPrevious;
}

function editTraining(training = readTrainingFromDom()) {
  if (!state.trainingEdited) state.trainingBaseRevision = state.config?.trainingRevision;
  state.trainingEdited = true;
  state.trainingDraftSaved = false;
  state.training = training;
  renderTrainingRevision();
}

$('salesScriptEditor').addEventListener('input', (event) => {
  if (event.target.matches('textarea, input')) editTraining();
});
$('qaPairsList').addEventListener('click', (event) => {
  if (event.target.closest('button')) editTraining();
});
$('btnAddQaPair').addEventListener('click', () => editTraining());

$('saveTrainingDraftBtn').addEventListener('click', () => {
  editTraining();
  try {
    localStorage.setItem(trainingDraftKey, JSON.stringify({ training: state.training, base: state.trainingBaseRevision }));
    state.trainingDraftSaved = true;
    renderTrainingRevision();
    showToast('Borrador guardado en este navegador.');
  } catch {
    showToast('El borrador sigue abierto en esta página. El navegador no pudo guardarlo.', 'warn');
  }
});

$('restoreTrainingBtn').addEventListener('click', () => {
  const previous = state.config?.trainingPrevious;
  if (!previous) return;
  editTraining(structuredClone(previous));
  state.trainingBaseRevision = state.config.trainingRevision;
  renderTrainingHub();
  showToast('Revisión anterior lista para probar.');
});

$('scriptCatalogLink').addEventListener('click', () => {
  switchView('offers');
  activateSubtab('offersSubtabs', 'offers-catalog');
});

$('tryTrainingBtn').addEventListener('click', () => {
  activateSubtab('agentSubtabs', 'agent-simulator');
  setSalesMobilePane('test');
});

$('saveTrainingBtn').addEventListener('click', async () => {
  if (!state.config?.trainingRevision) return;
  const training = readTrainingFromDom();
  const button = $('saveTrainingBtn');
  button.disabled = true;
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        training,
        _expectedTrainingRevision: state.trainingBaseRevision || state.config.trainingRevision,
        _auditReason: 'Activación de revisión del guion de venta'
      })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Error guardando entrenamiento');
    state.config = { ...state.config, ...data.config };
    state.training = data.config.training;
    state.trainingEdited = false;
    state.trainingDraftSaved = false;
    state.trainingBaseRevision = data.config.trainingRevision;
    removeTrainingDraft();
    renderTrainingHub();
    showToast('Revisión ' + data.config.trainingRevision + ' activada.');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    button.disabled = false;
  }
});

// ==================== SENDY PRO / MANYCHAT KEYWORD RULES STUDIO ====================

const KEYWORD_PRESETS = {
  prices: {
    name: 'Consulta de precios',
    keywords: ['precio', 'cuanto cuesta', 'valor', 'costo', 'planes', 'tarifa'],
    matchType: 'contains',
    actionType: 'ai_guide',
    when: 'schedule',
    stage: 'interested',
    tag: 'Pidió precio',
    pauseAndHandoff: false,
    response: 'Presenta los planes exactos del catálogo con sus precios y beneficios principales, y pregunta cuál se ajusta mejor a su meta.',
    menuOptions: []
  },
  menu: {
    name: 'Menú rápido 1-2-3',
    keywords: ['menu', 'opciones', 'catalogo', 'info', 'informacion'],
    matchType: 'contains',
    actionType: 'menu',
    when: 'schedule',
    stage: 'interested',
    tag: 'Pidió catálogo',
    pauseAndHandoff: false,
    response: 'Hola {nombre}, bienvenido a {negocio}. Responde con el número de tu opción:\n\n1. Ver precios y planes\n2. Métodos de pago\n3. Hablar con un asesor',
    menuOptions: [
      { key: '1', label: 'Precios y planes', reply: 'Nuestros planes:\n*Plan Básico:* S/ 79\n*Plan Profesional:* S/ 149 (incluye asesoría 1 a 1 y garantía).\n\n¿Cuál te gustaría elegir?' },
      { key: '2', label: 'Métodos de pago', reply: 'Puedes pagar por {pagos}. Envía tu captura por aquí para activar tu acceso al instante.' },
      { key: '3', label: 'Hablar con asesor', reply: 'Listo {nombre}, agendé tu consulta para que un asesor te escriba personalmente en horario de atención ({horario}).' }
    ]
  },
  payment: {
    name: 'Métodos de pago',
    keywords: ['yape', 'plin', 'pagar', 'cuenta', 'transferencia', 'tarjeta'],
    matchType: 'contains',
    actionType: 'exact',
    when: 'always',
    stage: 'quoted',
    tag: 'Pidió datos de pago',
    pauseAndHandoff: false,
    response: 'Puedes realizar tu pago mediante {pagos}.\n---\nApenas realices el pago, envíanos la captura de tu comprobante por este mismo chat para confirmar tu acceso de inmediato.',
    menuOptions: []
  },
  shipping: {
    name: 'Horarios y modalidad',
    keywords: ['horario', 'donde quedan', 'ubicacion', 'direccion', 'envio', 'presencial'],
    matchType: 'contains',
    actionType: 'exact',
    when: 'schedule',
    stage: 'interested',
    tag: 'Consultó horario',
    pauseAndHandoff: false,
    response: 'Nuestro horario de atención es {horario}. Modalidad: {ubicacion}. ¿Te gustaría que te recomiende el mejor plan para ti?',
    menuOptions: []
  },
  human: {
    name: 'Derivar a asesor humano',
    keywords: ['asesor', 'humano', 'persona', 'comprobante', 'ya pague', 'reclamo'],
    matchType: 'contains',
    actionType: 'exact',
    when: 'always',
    stage: 'quoted',
    tag: 'Requiere asesor',
    pauseAndHandoff: true,
    response: 'Gracias {nombre}, recibí tu mensaje. Ya notifiqué a un asesor humano de {negocio} para atenderte personalmente cuanto antes.',
    menuOptions: []
  },
  night: {
    name: 'Bienvenida nocturna',
    keywords: ['hola', 'buenas noches', 'buenas', 'saludos'],
    matchType: 'starts_with',
    actionType: 'exact',
    when: 'schedule',
    stage: 'new',
    tag: 'Atención nocturna',
    pauseAndHandoff: false,
    response: 'Hola {nombre}, gracias por escribir a {negocio}. En este momento nuestro equipo está descansando, pero soy tu asistente automático y puedo ayudarte ahora mismo con precios, información o separar tu cupo.\n\n¿Sobre qué producto o plan deseas información?',
    menuOptions: []
  }
};

function renderKeywordRulesGrid() {
  const grid = $('keywordRulesGrid');
  if (!grid) return;
  const rules = state.keywordRules || [];

  if (!rules.length) {
    grid.innerHTML = '<div class="panel-card empty-note" style="grid-column:1/-1">Aún no tienes reglas por palabras clave. Usa una plantilla rápida arriba o pulsa "Nueva regla".</div>';
    return;
  }

  const actionLabels = {
    exact: 'Respuesta exacta · 0 tokens',
    menu: 'Menú interactivo 1-2-3',
    ai_guide: 'Guía obligatoria IA'
  };
  const matchLabels = { contains: 'Contiene', exact: 'Exacto', starts_with: 'Empieza con' };

  grid.innerHTML = rules
    .map((r) => {
      const kws = Array.isArray(r.keywords) && r.keywords.length ? r.keywords : (r.keyword ? [r.keyword] : []);
      const chips = kws.map((k) => `<span class="kw-chip">${escapeHtml(k)}</span>`).join('');
      return `
        <div class="rule-card ${r.enabled === false ? 'inactive' : ''}">
          <div class="rule-card-head">
            <div>
              <h3>${escapeHtml(r.name || 'Regla')}</h3>
              <span class="panel-sub">${matchLabels[r.matchType] || 'Contiene'} · ${r.when === 'always' ? 'Siempre (24/7)' : 'En horario del bot'}</span>
            </div>
            <label class="toggle-control small" title="Activar o pausar regla">
              <input type="checkbox" data-toggle-kwr="${escapeHtml(r.id)}" ${r.enabled !== false ? 'checked' : ''} />
              <span class="toggle-track"></span>
            </label>
          </div>

          <div class="kw-chips-wrap">${chips}</div>

          <div class="rule-badges-row">
            <span class="tag-pill accent">${actionLabels[r.actionType] || 'Regla'}</span>
            ${r.mediaFile ? `<span class="tag-pill accent">🖼️ ${escapeHtml(r.mediaId || r.mediaFile)}</span>` : ''}
            ${r.sendOncePerChat ? '<span class="tag-pill">1 vez por chat</span>' : ''}
            ${r.stage ? `<span class="stage-pill ${r.stage}">${STAGE_LABELS[r.stage] || r.stage}</span>` : ''}
            ${r.tag ? `<span class="tag-pill">${escapeHtml(r.tag)}</span>` : ''}
            ${r.pauseAndHandoff ? '<span class="human-pill">Deriva a humano</span>' : ''}
            ${r.actionType === 'menu' && r.menuOptions?.length ? `<span class="tag-pill">${r.menuOptions.length} opciones</span>` : ''}
          </div>

          ${
            r.mediaFile
              ? `<div class="rule-media-banner"><img src="/media/${encodeURIComponent(r.mediaFile)}" alt="${escapeHtml(r.mediaId || r.mediaFile)}" /><span>Imagen WhatsApp adjunta: ${escapeHtml(r.mediaId || r.mediaFile)}</span></div>`
              : ''
          }

          <div class="rule-preview">${escapeHtml(r.response || 'Sin texto configurado')}</div>

          <div class="rule-card-foot">
            <span class="panel-sub">${r.actionType === 'exact' ? 'Sin consumo de API' : r.actionType === 'menu' ? 'Responde 1, 2, 3 en automático' : 'Refuerza a la IA'}</span>
            <div class="btn-row">
              <button type="button" class="btn btn-ghost btn-xs" data-edit-kwr="${escapeHtml(r.id)}">Editar</button>
              <button type="button" class="btn btn-ghost btn-xs" data-del-kwr="${escapeHtml(r.id)}">Eliminar</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-toggle-kwr]').forEach((inp) => {
    inp.addEventListener('change', async () => {
      state.keywordRules = state.keywordRules.map((r) =>
        r.id === inp.dataset.toggleKwr ? { ...r, enabled: inp.checked } : r
      );
      await saveKeywordRulesOnly();
      renderKeywordRulesGrid();
    });
  });

  grid.querySelectorAll('[data-edit-kwr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rule = state.keywordRules.find((r) => r.id === btn.dataset.editKwr);
      if (rule) openKwRuleModal(rule);
    });
  });

  grid.querySelectorAll('[data-del-kwr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('¿Eliminar esta regla de palabra clave?')) return;
      state.keywordRules = state.keywordRules.filter((r) => r.id !== btn.dataset.delKwr);
      await saveKeywordRulesOnly();
      renderKeywordRulesGrid();
    });
  });
}

async function saveKeywordRulesOnly() {
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        salesPlaybook: {
          ...(state.config?.salesPlaybook || {}),
          keywordTriggers: state.keywordRules
        }
      })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Error guardando reglas');
    state.config = data.config;
    state.keywordRules = data.config.salesPlaybook?.keywordTriggers || [];
    showToast('Reglas de palabras clave actualizadas.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateKwModalActionUI() {
  const type = $('kwrActionType').value;
  $('kwrMenuBox').classList.toggle('hidden', type !== 'menu');
  if ($('kwrMediaBox')) $('kwrMediaBox').classList.toggle('hidden', type === 'ai_guide');
  if (type === 'ai_guide') {
    $('kwrResponseLabel').textContent = 'Instrucción obligatoria para el Agente IA cuando detecte estas palabras';
    $('kwrResponse').placeholder = 'Ej. Muestra el precio exacto del Plan Profesional y ofrece el descuento HOY15 si duda...';
  } else if (type === 'menu') {
    $('kwrResponseLabel').innerHTML = 'Mensaje inicial del menú (enumera las opciones 1, 2, 3 — soporta <code>{nombre}</code> y <code>{negocio}</code>)';
    $('kwrResponse').placeholder = 'Hola {nombre}, responde con el número:\n1. Precios\n2. Métodos de pago\n3. Hablar con asesor';
  } else {
    $('kwrResponseLabel').innerHTML = 'Mensaje exacto a enviar (usa <code>---</code> en una línea aparte para enviar varios mensajes seguidos; variables: <code>{nombre}</code> <code>{negocio}</code> <code>{pagos}</code> <code>{horario}</code>)';
    $('kwrResponse').placeholder = 'Escribe exactamente lo que responderá el bot...';
  }
}

function populateMediaSelect(selectedFile = '') {
  const sel = $('kwrMediaSelect');
  if (!sel) return;
  const items = state.mediaFiles || [];
  sel.innerHTML =
    '<option value="">Sin imagen adjunta</option>' +
    items.map((m) => `<option value="${escapeHtml(m.file)}">${escapeHtml(m.id)} (${escapeHtml(m.file)})</option>`).join('');
  sel.value = items.some((m) => m.file === selectedFile) ? selectedFile : '';
  updateKwMediaPreview();
}

function updateKwMediaPreview() {
  const file = $('kwrMediaSelect')?.value || '';
  const wrap = $('kwrMediaPreviewWrap');
  if (!wrap) return;
  if (!file) {
    wrap.classList.add('hidden');
    return;
  }
  const item = (state.mediaFiles || []).find((m) => m.file === file);
  $('kwrMediaPreviewImg').src = item?.url || `/media/${encodeURIComponent(file)}`;
  $('kwrMediaPreviewName').textContent = $('kwrMediaId')?.value.trim() || item?.id || file;
  wrap.classList.remove('hidden');
}

if ($('kwrMediaSelect')) {
  $('kwrMediaSelect').addEventListener('change', () => {
    const file = $('kwrMediaSelect').value;
    if (file && !$('kwrMediaId').value.trim()) {
      $('kwrMediaId').value = file.replace(/\.[^.]+$/, '');
    }
    updateKwMediaPreview();
  });
}

if ($('kwrMediaUpload')) {
  $('kwrMediaUpload').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const mediaId = $('kwrMediaId').value.trim() || file.name.replace(/\.[^.]+$/, '');
        const res = await fetch('/api/media/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, mediaId, dataUrl: reader.result })
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'No se pudo subir la imagen');
        state.mediaFiles = data.items || [];
        $('kwrMediaId').value = data.mediaId;
        populateMediaSelect(data.mediaFile);
        showToast(`Imagen "${data.mediaId}" lista para enviar por WhatsApp.`);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsDataURL(file);
  });
}

$('kwrActionType').addEventListener('change', updateKwModalActionUI);

function renderMenuOptionsEditor(options = []) {
  const box = $('kwrMenuOptionsList');
  if (!options.length) {
    box.innerHTML = '<div class="empty-note">Pulsa "+ Opción" para definir qué responder cuando el cliente escriba 1, 2 o 3.</div>';
    return;
  }
  box.innerHTML = options
    .map(
      (opt, idx) => `
      <div class="editor-item" data-mopt-idx="${idx}">
        <div class="editor-item-head">
          <strong>Opción #${idx + 1}</strong>
          <button type="button" class="btn btn-ghost btn-xs" data-del-mopt="${idx}">Quitar</button>
        </div>
        <div class="form-grid-2">
          <div class="field" style="margin:0"><label>Número / Tecla</label><input type="text" class="mopt-key" value="${escapeHtml(opt.key || String(idx + 1))}" /></div>
          <div class="field" style="margin:0"><label>Título corto</label><input type="text" class="mopt-label" value="${escapeHtml(opt.label || '')}" placeholder="Ej. Ver precios" /></div>
        </div>
        <div class="field" style="margin:0"><label>Respuesta automática al elegir esta opción</label><textarea rows="2" class="mopt-reply">${escapeHtml(opt.reply || '')}</textarea></div>
      </div>
    `
    )
    .join('');

  box.querySelectorAll('[data-del-mopt]').forEach((b) => {
    b.addEventListener('click', () => {
      const cur = readMenuOptionsFromDom();
      cur.splice(Number(b.dataset.delMopt), 1);
      renderMenuOptionsEditor(cur);
    });
  });
}

function readMenuOptionsFromDom() {
  return [...document.querySelectorAll('#kwrMenuOptionsList .editor-item')]
    .map((card, i) => ({
      key: card.querySelector('.mopt-key')?.value.trim() || String(i + 1),
      label: card.querySelector('.mopt-label')?.value.trim() || '',
      reply: card.querySelector('.mopt-reply')?.value.trim() || ''
    }))
    .filter((o) => o.key && (o.label || o.reply));
}

$('btnAddMenuOption').addEventListener('click', () => {
  const cur = readMenuOptionsFromDom();
  cur.push({ key: String(cur.length + 1), label: '', reply: '' });
  renderMenuOptionsEditor(cur);
});

function openKwRuleModal(rule = null) {
  $('kwRuleModalTitle').textContent = rule?.id ? 'Editar regla de palabra clave' : 'Nueva regla de palabra clave';
  $('kwrId').value = rule?.id || '';
  $('kwrName').value = rule?.name || '';
  $('kwrMatchType').value = rule?.matchType || 'contains';
  $('kwrKeywords').value = Array.isArray(rule?.keywords) ? rule.keywords.join(', ') : (rule?.keyword || '');
  $('kwrActionType').value = rule?.actionType || 'exact';
  $('kwrWhen').value = rule?.when || 'schedule';
  $('kwrResponse').value = rule?.response || '';
  $('kwrStage').value = rule?.stage || '';
  $('kwrTag').value = rule?.tag || '';
  $('kwrPauseHandoff').checked = Boolean(rule?.pauseAndHandoff);
  if ($('kwrSendOnce')) $('kwrSendOnce').checked = Boolean(rule?.sendOncePerChat);
  if ($('kwrMediaId')) $('kwrMediaId').value = rule?.mediaId || '';
  populateMediaSelect(rule?.mediaFile || '');

  const defaultOpts = [
    { key: '1', label: 'Opción 1', reply: '' },
    { key: '2', label: 'Opción 2', reply: '' }
  ];
  renderMenuOptionsEditor(rule?.menuOptions?.length ? rule.menuOptions : defaultOpts);
  updateKwModalActionUI();
  $('kwRuleModal').classList.remove('hidden');
  $('kwrName').focus();
}

function closeKwRuleModal() {
  $('kwRuleModal').classList.add('hidden');
  $('kwRuleForm').reset();
}

$('btnNewKeywordRule').addEventListener('click', () => openKwRuleModal(null));
$('closeKwRuleModal').addEventListener('click', closeKwRuleModal);
$('cancelKwRuleModal').addEventListener('click', closeKwRuleModal);

document.querySelectorAll('[data-kw-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = KEYWORD_PRESETS[btn.dataset.kwPreset];
    if (preset) openKwRuleModal({ ...preset, id: '' });
  });
});

$('kwRuleForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('kwrId').value || `kw_${Date.now()}`;
  const keywords = $('kwrKeywords')
    .value.split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!keywords.length) {
    showToast('Ingresa al menos una palabra clave.', 'warn');
    return;
  }

  const actionType = $('kwrActionType').value;
  const rule = {
    id,
    name: $('kwrName').value.trim() || `Regla: ${keywords[0]}`,
    keywords,
    keyword: keywords[0],
    matchType: $('kwrMatchType').value,
    actionType,
    when: $('kwrWhen').value,
    response: $('kwrResponse').value.trim(),
    menuOptions: actionType === 'menu' ? readMenuOptionsFromDom() : [],
    stage: $('kwrStage').value,
    tag: $('kwrTag').value.trim(),
    pauseAndHandoff: $('kwrPauseHandoff').checked,
    sendOncePerChat: Boolean($('kwrSendOnce')?.checked),
    mediaFile: $('kwrMediaSelect')?.value || '',
    mediaId: $('kwrMediaId')?.value.trim() || ($('kwrMediaSelect')?.value || '').replace(/\.[^.]+$/, ''),
    enabled: true
  };

  const exists = state.keywordRules.some((r) => r.id === id);
  state.keywordRules = exists ? state.keywordRules.map((r) => (r.id === id ? rule : r)) : [rule, ...state.keywordRules];
  await saveKeywordRulesOnly();
  renderKeywordRulesGrid();
  closeKwRuleModal();
});

$('btnRunKwTest').addEventListener('click', async () => {
  const text = $('kwTestInput').value.trim();
  const box = $('kwTestResult');
  if (!text) return;
  try {
    const res = await fetch('/api/keywords/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, simulateSleep: true, config: collectFullConfigPayload() })
    });
    const data = await res.json();
    box.classList.remove('hidden', 'ok', 'error');
    if (!data.ok) {
      box.classList.add('error');
      box.textContent = data.error;
      return;
    }
    if (data.matched) {
      box.classList.add('ok');
      const effects = data.crmEffects?.length ? ` · CRM: ${data.crmEffects.join(', ')}` : '';
      const preview = data.replies?.length
        ? `\nRespuesta: "${data.replies[0].slice(0, 180)}"`
        : data.aiGuide
          ? `\nGuía IA: "${data.aiGuide.slice(0, 180)}"`
          : '';
      box.style.whiteSpace = 'pre-wrap';
      box.textContent = `Coincidió regla "${data.ruleName}" (palabra: "${data.matchedKeyword}")${effects}${preview}`;
    } else {
      box.textContent = data.message;
    }
  } catch (err) {
    box.classList.remove('hidden', 'ok');
    box.classList.add('error');
    box.textContent = err.message;
  }
});

$('kwTestInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('btnRunKwTest').click();
  }
});

function renderQuickRepliesEditor(items = []) {
  const list = $('quickRepliesList');
  if (!items.length) {
    list.innerHTML = '<div class="empty-note">Sin atajos rápidos.</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (q, idx) => `
      <div class="editor-item">
        <div class="editor-item-head">
          <strong>Atajo #${idx + 1}</strong>
          <button type="button" class="btn btn-ghost btn-xs" data-del-qr="${idx}">Quitar</button>
        </div>
        <div class="form-grid-2">
          <div class="field" style="margin:0"><label>Nombre</label><input type="text" class="qr-title" value="${escapeHtml(q.title || '')}" /></div>
          <div class="field" style="margin:0"><label>Comando</label><input type="text" class="qr-short" value="${escapeHtml(q.shortcut || '')}" /></div>
        </div>
        <div class="field" style="margin:0"><label>Texto</label><textarea rows="2" class="qr-text">${escapeHtml(q.text || '')}</textarea></div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-del-qr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = readQuickRepliesFromDom();
      cur.splice(Number(btn.dataset.delQr), 1);
      renderQuickRepliesEditor(cur);
    });
  });
}

function readQuickRepliesFromDom() {
  return [...document.querySelectorAll('#quickRepliesList .editor-item')]
    .map((card, i) => ({
      id: `qr_${i + 1}`,
      title: card.querySelector('.qr-title')?.value.trim() || 'Atajo',
      shortcut: card.querySelector('.qr-short')?.value.trim() || '',
      text: card.querySelector('.qr-text')?.value.trim() || ''
    }))
    .filter((q) => q.text);
}

$('addQuickReplyBtn').addEventListener('click', () => {
  const cur = readQuickRepliesFromDom();
  cur.push({ id: `qr_${Date.now()}`, title: '', shortcut: '', text: '' });
  renderQuickRepliesEditor(cur);
});

$('businessFileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const content = await file.text();
    const area = $('cfgBusinessInfo');
    area.value = area.value.trim() ? `${area.value.trim()}\n\n--- ${file.name} ---\n${content}` : content;
    showToast(`Archivo "${file.name}" importado. Pulsa Guardar catálogo.`);
  } catch {
    showToast('No se pudo leer el archivo.', 'error');
  } finally {
    e.target.value = '';
  }
});

// ==================== FULL CONFIG HYDRATION & SAVE ====================
function populateAllSettings(cfg) {
  const isCurrentControl = (Number(cfg.revision) || 1) >= state.agentConfigRevision;
  state.config = cfg;
  state.offers = Array.isArray(cfg.offers) ? cfg.offers : [];
  state.savedToolkits = Array.isArray(cfg.savedToolkits) ? cfg.savedToolkits : [];
  if (isCurrentControl) state.schedule = cfg.schedule || state.schedule;
  if (!state.trainingEdited) {
    state.training = cfg.training || { qaPairs: [], sources: [], doRules: [], dontRules: [] };
    state.trainingBaseRevision = cfg.trainingRevision || 1;
    const draft = readTrainingDraft();
    if (draft) {
      state.training = draft.training;
      state.trainingBaseRevision = draft.base || state.trainingBaseRevision;
      state.trainingEdited = state.trainingDraftSaved = true;
    }
  }
  state.keywordRules = Array.isArray(cfg.salesPlaybook?.keywordTriggers) ? cfg.salesPlaybook.keywordTriggers : [];

  const provider = ['gemini', 'groq', 'openai'].includes(cfg.aiProvider) ? cfg.aiProvider : 'gemini';
  const key = getStoredKeyForProvider(provider);
  const envHasAny = Boolean(cfg.envKeys?.gemini || cfg.envKeys?.groq || cfg.envKeys?.openai);

  updateProviderUi(provider);
  $('cfgApiKey').value = key;
  $('cfgBaseUrl').value = cfg.openaiBaseUrl || '';
  renderDetectedModels(cfg.detectedModels || [], cfg.openaiModel || '');

  $('cfgAutoFailover').checked = cfg.autoFailover !== false;
  $('cfgTemp').value = cfg.temperature ?? 0.35;
  $('cfgTempVal').textContent = String(cfg.temperature ?? 0.35);
  $('cfgHistory').value = cfg.maxHistoryMessages ?? 16;
  $('cfgDelay').value = cfg.replyDelayMs ?? 9000;
  if (isCurrentControl) {
    $('cfgBotEnabled').checked = Boolean(cfg.botEnabled);
    $('cfgPauseOnHuman').checked = Boolean(cfg.pauseOnHumanReply);
  }
  $('cfgReplyGroups').checked = Boolean(cfg.replyInGroups);

  const ab = cfg.antiBan || {};
  if ($('cfgAiFirstReasoning')) $('cfgAiFirstReasoning').checked = ab.aiFirstReasoning !== false;
  if ($('cfgBotToBotShield')) $('cfgBotToBotShield').checked = ab.botToBotShield !== false;
  if ($('cfgTwoStepFirstContact')) $('cfgTwoStepFirstContact').checked = ab.twoStepFirstContact !== false;
  if ($('cfgSafeFollowUpTextOnly')) $('cfgSafeFollowUpTextOnly').checked = ab.safeFollowUpTextOnly !== false;
  if ($('cfgDelayMinSec')) $('cfgDelayMinSec').value = Math.round((ab.replyDelayMinMs ?? cfg.replyDelayMinMs ?? 8000) / 1000);
  if ($('cfgDelayMaxSec')) $('cfgDelayMaxSec').value = Math.round((ab.replyDelayMaxMs ?? cfg.replyDelayMaxMs ?? 10000) / 1000);
  if ($('cfgMaxMsgsPerHour')) $('cfgMaxMsgsPerHour').value = ab.maxMessagesPerHour ?? 45;
  if ($('cfgMaxNewPerDay')) $('cfgMaxNewPerDay').value = ab.maxNewContactsPerDay ?? 40;

  $('cfgBusinessName').value = cfg.businessName || '';
  $('cfgAssistantName').value = cfg.assistantName || '';
  $('cfgCurrency').value = cfg.currencySymbol || 'S/';
  $('cfgBusinessInfo').value = cfg.businessInfo || '';
  $('cfgSystemRules').value = cfg.systemRules || '';

  const pb = cfg.salesPlaybook || {};
  $('pbSchedule').value = pb.schedule || '';
  $('pbLocation').value = pb.location || '';
  $('pbPayments').value = pb.paymentMethods || '';
  $('pbSalesStyle').value = pb.salesStyle || 'consultivo';
  $('pbQualQuestions').value = pb.qualificationQuestions || '';
  $('pbCtaClosing').value = pb.ctaClosing || '';

  $('pbFollowUpEnabled').checked = Boolean(pb.autoFollowUp?.enabled);
  $('pbFollowUpDelay').value = pb.autoFollowUp?.delayMinutes ?? 120;
  $('pbFollowUpMsg').value = pb.autoFollowUp?.message || '';

  renderCatalogEditor(cfg.catalog || []);
  renderObjectionsEditor(pb.objections || []);
  renderQuickRepliesEditor(pb.quickReplies || []);
  renderSchedulePanel();
  renderTrainingHub();
  renderKeywordRulesGrid();
  renderOffersGrid();
  populateToolkitOfferSelect();
  renderOffersPopover();
  renderQuickRepliesPopover(pb.quickReplies || []);

  renderTopIndicators({
    botEnabled: cfg.botEnabled,
    botMode: cfg.botMode || 'direct_sales',
    revision: cfg.revision,
    aiProvider: provider,
    hasApiKey: Boolean(key || envHasAny),
    businessName: cfg.businessName,
    openaiModel: cfg.openaiModel,
    currencySymbol: cfg.currencySymbol,
    offers: state.offers,
    quickReplies: pb.quickReplies || [],
    schedule: cfg.schedule,
    scheduleStatus: state.analytics?.scheduleStatus || state.scheduleStatus
  });
  renderDashboard();
}

function collectFullConfigPayload() {
  const provider = ['gemini', 'groq', 'openai'].includes($('cfgAiProvider').value) ? $('cfgAiProvider').value : 'gemini';
  const keyVal = $('cfgApiKey').value.trim();
  const selModel = $('cfgModelSelect').value;
  const openaiModel = selModel === '__custom__' ? $('cfgCustomModel').value.trim() : selModel;
  const prevCfg = state.config || {};
  const prevFollow = prevCfg.salesPlaybook?.autoFollowUp || {};
  const prevAntiBan = prevCfg.antiBan || {};
  const delayMinSec = Math.max(3, Number($('cfgDelayMinSec')?.value || 8));
  const delayMaxSec = Math.max(delayMinSec, Number($('cfgDelayMaxSec')?.value || 10));

  return {
    aiProvider: provider,
    openaiApiKey: provider === 'openai' ? keyVal : (prevCfg.openaiApiKey || ''),
    geminiApiKey: provider === 'gemini' ? keyVal : (prevCfg.geminiApiKey || ''),
    groqApiKey: provider === 'groq' ? keyVal : (prevCfg.groqApiKey || ''),
    openaiModel,
    openaiBaseUrl: $('cfgBaseUrl').value.trim(),
    autoFailover: $('cfgAutoFailover').checked,
    detectedModels: state.detectedModels,
    temperature: Number($('cfgTemp').value),
    maxHistoryMessages: Number($('cfgHistory').value),
    replyDelayMs: Number($('cfgDelay').value) || Math.round(((delayMinSec + delayMaxSec) / 2) * 1000),
    replyDelayMinMs: delayMinSec * 1000,
    replyDelayMaxMs: delayMaxSec * 1000,
    mediaSequenceIntervalMs: delayMinSec * 1000,
    antiBan: {
      ...prevAntiBan,
      enabled: true,
      aiFirstReasoning: $('cfgAiFirstReasoning') ? $('cfgAiFirstReasoning').checked : true,
      botToBotShield: $('cfgBotToBotShield') ? $('cfgBotToBotShield').checked : true,
      twoStepFirstContact: $('cfgTwoStepFirstContact') ? $('cfgTwoStepFirstContact').checked : true,
      safeFollowUpTextOnly: $('cfgSafeFollowUpTextOnly') ? $('cfgSafeFollowUpTextOnly').checked : true,
      replyDelayMinMs: delayMinSec * 1000,
      replyDelayMaxMs: delayMaxSec * 1000,
      mediaIntervalMinMs: delayMinSec * 1000,
      mediaIntervalMaxMs: delayMaxSec * 1000,
      globalSendGapMinMs: delayMinSec * 1000,
      globalSendGapMaxMs: delayMaxSec * 1000,
      maxMessagesPerHour: Number($('cfgMaxMsgsPerHour')?.value || 45),
      maxNewContactsPerDay: Number($('cfgMaxNewPerDay')?.value || 40)
    },
    botEnabled: $('cfgBotEnabled').checked,
    botMode: $('cfgBotModeInput')?.value === 'web_support' ? 'web_support' : (prevCfg.botMode || 'direct_sales'),
    pauseOnHumanReply: $('cfgPauseOnHuman').checked,
    replyInGroups: $('cfgReplyGroups').checked,
    businessName: $('cfgBusinessName').value.trim() || 'Aula Prime',
    assistantName: $('cfgAssistantName').value.trim() || 'Aula Prime',
    currencySymbol: $('cfgCurrency').value.trim() || 'S/',
    businessInfo: $('cfgBusinessInfo').value,
    systemRules: $('cfgSystemRules').value,
    schedule: readScheduleFromDom(),
    catalog: readCatalogFromDom(),
    offers: state.offers,
    salesPlaybook: {
      salesStyle: $('pbSalesStyle').value,
      schedule: $('pbSchedule').value.trim(),
      location: $('pbLocation').value.trim(),
      paymentMethods: $('pbPayments').value.trim(),
      ctaClosing: $('pbCtaClosing').value.trim(),
      qualificationQuestions: $('pbQualQuestions').value,
      objections: readObjectionsFromDom(),
      keywordTriggers: state.keywordRules,
      quickReplies: readQuickRepliesFromDom(),
      autoFollowUp: {
        ...prevFollow,
        enabled: $('pbFollowUpEnabled').checked,
        delayMinutes: Number($('pbFollowUpDelay').value) || 60,
        message: $('pbFollowUpMsg').value
      }
    }
  };
}

async function saveScopedConfig(payload, auditReason = 'Actualización desde panel', okMsg = 'Cambios guardados correctamente.') {
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, _auditReason: auditReason })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo guardar');
    state.config = data.config;
    renderQuickRepliesPopover(data.config.salesPlaybook?.quickReplies || []);
    renderOffersPopover();
    renderDashboard();
    showToast(okMsg);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// Scoped save handlers: NEVER overwrite unrelated schedule/mode state when saving AI, Catalog, or Strategy!
$('saveAiBtn').addEventListener('click', () => {
  const full = collectFullConfigPayload();
  saveScopedConfig(
    {
      aiProvider: full.aiProvider,
      openaiApiKey: full.openaiApiKey,
      geminiApiKey: full.geminiApiKey,
      groqApiKey: full.groqApiKey,
      openaiModel: full.openaiModel,
      openaiBaseUrl: full.openaiBaseUrl,
      autoFailover: full.autoFailover,
      detectedModels: full.detectedModels,
      temperature: full.temperature,
      maxHistoryMessages: full.maxHistoryMessages,
      replyDelayMs: full.replyDelayMs,
      replyDelayMinMs: full.replyDelayMinMs,
      replyDelayMaxMs: full.replyDelayMaxMs,
      mediaSequenceIntervalMs: full.mediaSequenceIntervalMs,
      antiBan: full.antiBan,
      botEnabled: full.botEnabled,
      pauseOnHumanReply: full.pauseOnHumanReply,
      replyInGroups: full.replyInGroups
    },
    'Guardado desde Configuración → Motor IA y control',
    'Configuración de IA y control guardada.'
  );
});

$('saveCatalogPageBtn').addEventListener('click', () => {
  const full = collectFullConfigPayload();
  saveScopedConfig(
    {
      businessName: full.businessName,
      assistantName: full.assistantName,
      currencySymbol: full.currencySymbol,
      businessInfo: full.businessInfo,
      catalog: full.catalog,
      salesPlaybook: {
        ...(state.config?.salesPlaybook || {}),
        schedule: full.salesPlaybook.schedule,
        location: full.salesPlaybook.location,
        paymentMethods: full.salesPlaybook.paymentMethods
      }
    },
    'Guardado desde Ofertas y Catálogo',
    'Catálogo y datos del negocio guardados.'
  );
});

$('savePlaybookBtn').addEventListener('click', () => {
  const full = collectFullConfigPayload();
  saveScopedConfig(
    {
      systemRules: full.systemRules,
      salesPlaybook: {
        ...(state.config?.salesPlaybook || {}),
        salesStyle: full.salesPlaybook.salesStyle,
        ctaClosing: full.salesPlaybook.ctaClosing,
        qualificationQuestions: full.salesPlaybook.qualificationQuestions,
        objections: full.salesPlaybook.objections,
        quickReplies: full.salesPlaybook.quickReplies,
        autoFollowUp: full.salesPlaybook.autoFollowUp
      }
    },
    'Guardado desde Agente Comercial → Estrategia',
    'Estrategia comercial guardada.'
  );
});

$('globalBotToggle').addEventListener('change', async (e) => {
  const botEnabled = e.target.checked;
  $('cfgBotEnabled').checked = botEnabled;
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botEnabled,
        _auditReason: botEnabled ? 'Activación global desde barra superior' : 'Pausa global autorizada desde barra superior'
      })
    });
    const data = await res.json();
    if (data.ok) {
      state.config = data.config;
      showToast(botEnabled ? 'Agente comercial activado.' : 'Agente pausado globalmente.', botEnabled ? 'success' : 'warn');
    }
  } catch {
    showToast('Error actualizando estado del agente.', 'error');
  }
});

async function fetchConfig() {
  try {
    const [cfgRes, anRes, mediaRes] = await Promise.all([
      fetch('/api/config'),
      fetch('/api/analytics'),
      fetch('/api/media').catch(() => null)
    ]);
    if (!cfgRes.ok) throw new Error('No se pudo cargar la configuración.');
    const cfg = await cfgRes.json();
    const an = await anRes.json();
    if (mediaRes?.ok) {
      const mData = await mediaRes.json();
      state.mediaFiles = mData.items || [];
    }
    if (an && typeof an === 'object') state.analytics = an;
    populateAllSettings(cfg);
  } catch (err) {
    console.error('Error cargando configuración:', err);
  }
}

// ==================== 3-COLUMN INBOX, COPILOT & CRM ====================
function closeAllComposerPopovers() {
  $('offersPopover').classList.add('hidden');
  $('quickRepliesPopover').classList.add('hidden');
}

document.querySelectorAll('[data-close-popovers]').forEach((b) => {
  b.addEventListener('click', closeAllComposerPopovers);
});

$('btnOpenOffersPopover').addEventListener('click', () => {
  const isHidden = $('offersPopover').classList.contains('hidden');
  closeAllComposerPopovers();
  if (isHidden) {
    renderOffersPopover();
    $('offersPopover').classList.remove('hidden');
  }
});

$('btnOpenQuickPopover').addEventListener('click', () => {
  const isHidden = $('quickRepliesPopover').classList.contains('hidden');
  closeAllComposerPopovers();
  if (isHidden) {
    $('quickRepliesPopover').classList.remove('hidden');
  }
});

function renderOffersPopover() {
  const list = $('offersPopoverList');
  if (!list) return;
  const activeOffers = (state.offers || []).filter((o) => o.active !== false);
  if (!activeOffers.length) {
    list.innerHTML = '<div class="empty-note">No hay ofertas activas. Crea una en "Ofertas y Catálogo".</div>';
    return;
  }
  list.innerHTML = activeOffers
    .map(
      (o) => `
      <button type="button" class="popover-item" data-pitch-offer="${escapeHtml(o.id)}">
        <strong><span>${escapeHtml(o.name)}</span><span class="tag-pill accent">${escapeHtml(o.badge || 'Oferta')}</span></strong>
        <span>${escapeHtml(o.valueText || '')}</span>
      </button>
    `
    )
    .join('');

  list.querySelectorAll('[data-pitch-offer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeAllComposerPopovers();
      requestCopilotDraft('reply', btn.dataset.pitchOffer);
    });
  });
}

function renderQuickRepliesPopover(items = []) {
  const list = $('quickRepliesPopoverList');
  if (!list) return;
  if (!items.length) {
    list.innerHTML = '<div class="empty-note">Sin atajos guardados.</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (q) => `
      <button type="button" class="popover-item" data-qr-insert="${escapeHtml(q.text)}">
        <strong><span>${escapeHtml(q.title)}</span>${q.shortcut ? `<code>${escapeHtml(q.shortcut)}</code>` : ''}</strong>
        <span>${escapeHtml(q.text)}</span>
      </button>
    `
    )
    .join('');

  list.querySelectorAll('[data-qr-insert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = $('chatComposerInput');
      inp.value = btn.dataset.qrInsert;
      autoResizeTextarea(inp);
      inp.focus();
      closeAllComposerPopovers();
    });
  });
}

async function requestCopilotDraft(mode = 'reply', offerId = '') {
  if (!state.activeJid) return;
  const btn = $('btnCopilotReply');
  btn.disabled = true;
  showToast(offerId ? 'Redactando propuesta con oferta...' : 'Redactando sugerencia con IA...');
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(state.activeJid)}/ai-copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, offerId })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo redactar');
    const inp = $('chatComposerInput');
    inp.value = data.draft;
    autoResizeTextarea(inp);
    inp.focus();
    showToast('Borrador listo. Revísalo y pulsa Enviar.');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

$('btnCopilotReply').addEventListener('click', () => requestCopilotDraft('reply', ''));
$('btnGenFollowUp').addEventListener('click', () => requestCopilotDraft('followup', ''));

function renderChatList() {
  const listEl = $('chatList');
  const term = state.search.trim().toLowerCase();

  let totalUnread = 0;
  for (const c of state.chats) totalUnread += c.unreadCount || 0;
  const badge = $('navUnreadBadge');
  if (totalUnread > 0) {
    badge.textContent = totalUnread > 99 ? '99+' : String(totalUnread);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  const filtered = state.chats.filter((c) => {
    const crm = c.crm || {};
    if (state.filter === 'unread' && !(c.unreadCount > 0)) return false;
    if (state.filter === 'suspects') {
      const matchSuspect =
        crm.isSuspectBuyer || (crm.intentScore || 0) >= 40 || crm.stage === 'interested' || crm.stage === 'quoted';
      if (!matchSuspect) return false;
    }
    if (state.filter === 'human' && !crm.needsHuman) return false;
    if (term) {
      const hay = `${c.name} ${c.phone} ${c.lastMessageText} ${crm.interest || ''} ${crm.objection || ''}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-note">${
      state.chats.length === 0
        ? 'Aún no hay conversaciones.'
        : 'No hay conversaciones para este filtro.'
    }</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((c) => {
      const crm = c.crm || { stage: 'new', intentScore: 0 };
      const stage = crm.stage || 'new';
      const score = crm.intentScore || 0;
      const isActive = c.jid === state.activeJid;
      const scoreHtml =
        !c.isGroup && score > 0
          ? `<span class="score-pill ${scoreTier(score)}">${score}%</span>`
          : '';
      const humanHtml = crm.needsHuman ? '<span class="human-pill">Asesor</span>' : '';
      const unreadHtml = c.unreadCount > 0 ? `<span class="unread-badge">${c.unreadCount}</span>` : '';
      return `
        <div class="chat-row ${isActive ? 'active' : ''}" data-jid="${escapeHtml(c.jid)}">
          <div class="avatar ${c.isGroup ? 'group' : ''}">${escapeHtml(getInitials(c.name))}</div>
          <div class="chat-row-body">
            <div class="chat-row-top">
              <span class="chat-row-name">${escapeHtml(c.name || c.phone)}</span>
              <span class="chat-row-time">${formatTime(c.lastMessageTime)}</span>
            </div>
            <div class="chat-row-preview">${escapeHtml(c.lastMessageText || 'Sin mensajes')}</div>
            <div class="chat-row-foot">
              <div class="chat-row-badges">
                ${!c.isGroup ? `<span class="stage-pill ${stage}">${STAGE_LABELS[stage] || 'Nuevo'}</span>` : ''}
                ${scoreHtml}
                ${humanHtml}
              </div>
              ${unreadHtml}
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.chat-row').forEach((item) => {
    item.addEventListener('click', () => openChat(item.dataset.jid));
  });
}

$('chatSearchInput').addEventListener('input', (e) => {
  state.search = e.target.value;
  renderChatList();
});

document.querySelectorAll('.filter-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.filter-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    state.filter = tab.dataset.filter;
    renderChatList();
  });
});

function setActiveChatSnapshot(chat) {
  if (!chat || chat.jid !== state.activeJid) return false;
  const latest = [state.activeChatData, state.chats.find((item) => item.jid === chat.jid)].reduce((current, candidate) => {
    if (candidate?.jid === chat.jid && (candidate.aiControlRevision || 0) > (current.aiControlRevision || 0)) return candidate;
    return current;
  }, chat);
  state.activeChatData = latest === chat ? chat : {
    ...chat,
    aiPaused: latest.aiPaused,
    aiControlRevision: latest.aiControlRevision,
    crm: { ...chat.crm, pauseReason: latest.crm?.pauseReason, manualTakeoverAt: latest.crm?.manualTakeoverAt }
  };
  return true;
}

async function openChat(jid) {
  const reqSeq = ++state.openChatSeq;
  const switching = state.activeJid !== jid;
  state.activeJid = jid;
  state.activePhoneRevealed = false;
  closeAllComposerPopovers();
  if (switching) {
    state.activeChatData = null;
    state.activeChatOrders = [];
    renderActiveChat();
  }
  renderChatList();
  try {
    // Strictly read-only fetch (never changes global or thread control mode!)
    const res = await fetch(`/api/chats/${encodeURIComponent(jid)}`);
    if (!res.ok || reqSeq !== state.openChatSeq) return;
    const data = await res.json();
    if (reqSeq !== state.openChatSeq || !setActiveChatSnapshot(data.chat)) return;
    state.activeChatOrders = Array.isArray(data.orders) ? data.orders : [];
    renderActiveChat();
    if (data.chat?.unreadCount > 0) {
      fetch(`/api/chats/${encodeURIComponent(jid)}/read`, { method: 'POST' }).catch(() => {});
    }
  } catch (err) {
    console.error('Error abriendo chat:', err);
  }
}

function renderActiveChat() {
  const chat = state.activeChatData;
  if (!chat || chat.jid !== state.activeJid) {
    $('chatEmptyState').classList.remove('hidden');
    $('activeThread').classList.add('hidden');
    $('crmPanel').classList.add('hidden');
    return;
  }

  $('chatEmptyState').classList.add('hidden');
  $('activeThread').classList.remove('hidden');
  $('crmPanel').classList.toggle('hidden', !state.crmPanelOpen || chat.isGroup);

  const crm = chat.crm || { stage: 'new', intentScore: 0, tags: [] };
  const stage = crm.stage || 'new';
  const intentBadgeText = formatIntentBadgeText(crm);

  $('activeChatAvatar').textContent = getInitials(chat.name);
  $('activeChatAvatar').className = `avatar ${chat.isGroup ? 'group' : ''}`;
  $('activeChatName').textContent = chat.name || chat.phoneMasked || chat.phone;

  const maskedPhone = chat.phoneMasked || (chat.phone ? `••••${String(chat.phone).slice(-4)}` : chat.jid);
  const subParts = [chat.isGroup ? 'Grupo de WhatsApp' : (state.activePhoneRevealed ? (chat.phone || maskedPhone) : maskedPhone)];
  if (crm.lastModelUsed) subParts.push(`Modelo: ${crm.lastProviderUsed ? `${crm.lastProviderUsed}/` : ''}${crm.lastModelUsed}`);
  $('activeChatSub').textContent = subParts.join(' · ');

  const revealBtn = $('btnRevealChatPhone');
  if (revealBtn) {
    revealBtn.classList.toggle('hidden', Boolean(chat.isGroup || !chat.phone));
    revealBtn.textContent = state.activePhoneRevealed ? 'Ocultar número' : 'Ver número';
  }

  const stBadge = $('activeChatStageBadge');
  stBadge.className = `stage-pill ${stage}`;
  stBadge.textContent = STAGE_LABELS[stage] || 'Nuevo';
  stBadge.classList.toggle('hidden', Boolean(chat.isGroup));

  const scBadge = $('activeChatScoreBadge');
  if (!chat.isGroup && intentBadgeText) {
    scBadge.className = `score-pill ${crm.supportOpen ? 'mid' : scoreTier(crm.intentScore || 0)}`;
    scBadge.textContent = intentBadgeText;
    scBadge.classList.remove('hidden');
  } else {
    scBadge.classList.add('hidden');
  }

  const pauseBadge = $('activeChatPauseBadge');
  if (pauseBadge) {
    if (chat.aiPaused && crm.pauseReason) {
      pauseBadge.textContent = `⏸ ${crm.pauseReason}`;
      pauseBadge.classList.remove('hidden');
    } else if (crm.supportOpen) {
      pauseBadge.textContent = '🛟 Soporte abierto';
      pauseBadge.classList.remove('hidden');
    } else {
      pauseBadge.classList.add('hidden');
    }
  }

  const aiActive = !chat.aiPaused;
  $('chatAiToggle').checked = aiActive;
  $('chatAiToggle').disabled = state.pendingChatAiChanges.has(chat.jid);
  $('chatAiPill').classList.toggle('paused', !aiActive);
  $('chatAiPillLabel').textContent = aiActive ? 'Agente IA' : 'Manual';
  $('takeCommercialChat').classList.toggle('hidden', !aiActive || chat.isGroup);
  renderGuardStates();

  const saleContext = $('chatSaleContext');
  const orders = state.activeChatOrders;
  const currentOrder = orders.find((order) => order.paymentStatus === 'EN_REVISION')
    || orders.find((order) => order.paymentStatus === 'PENDIENTE')
    || orders.find((order) => order.paymentStatus === 'CONFIRMADO');
  const nextStep = (
    currentOrder?.paymentStatus === 'EN_REVISION' ? 'Revisar el comprobante'
      : currentOrder?.paymentStatus === 'PENDIENTE' ? 'Esperar confirmación del pago'
        : currentOrder?.paymentStatus === 'CONFIRMADO' && !['ENVIADO', 'ENTREGADO'].includes(currentOrder.deliveryStatus)
          ? 'Enviar el acceso' : crm.nextAction || ''
  );
  const clientIntent = crm.followUpOptOut ? 'No contactar'
    : { sin_respuesta: 'Sin respuesta', rechazada: 'No interesado', intencion_pago: 'Quiere pagar' }[crm.intentStatus];
  const operationalState = currentOrder?.paymentStatus === 'EN_REVISION' ? 'Comprobante pendiente'
    : currentOrder?.deliveryStatus === 'ENTREGADO' ? 'Entregado' : clientIntent || STAGE_LABELS[stage];
  const effectiveModeKey = crm.effectiveMode || state.config?.botMode || 'direct_sales';
  const originLabel = ORIGIN_LABELS[crm.origin] || crm.origin || 'WhatsApp directo';
  const reasonLabel = REASON_LABELS[crm.conversationReason] || crm.conversationReason || (crm.callbackRequest ? 'Llamada solicitada' : '');
  const modeLabel = BOT_MODE_LABELS[effectiveModeKey] || BOT_MODE_LABELS.direct_sales;
  const routeBits = [
    `Origen: ${originLabel}`,
    reasonLabel ? `Motivo: ${reasonLabel}` : '',
    `Modo: ${modeLabel}`,
    crm.webOrderRef ? `Pedido: ${crm.webOrderRef}` : ''
  ].filter(Boolean);
  saleContext.classList.toggle('hidden', chat.isGroup);
  saleContext.textContent = [...routeBits, currentOrder?.productName, operationalState, crm.intentEvidence, nextStep].filter(Boolean).join(' · ');

  // Insight bar at top of thread
  const insightBar = $('threadInsightBar');
  if (!chat.isGroup && (crm.aiSummary || crm.nextAction || crm.intentEvidence)) {
    insightBar.classList.remove('hidden');
    $('threadInsightTag').textContent = intentBadgeText;
    $('threadInsightText').textContent = crm.aiSummary || crm.intentEvidence || crm.nextAction;
    $('btnUseSuggestedReply').classList.toggle('hidden', !crm.suggestedReply);
  } else {
    insightBar.classList.add('hidden');
  }

  renderMessages($('messagesList'), $('messagesCanvas'), chat.messages || []);
  populateCrmPanel(chat);
  updateTypingIndicator();
}

if ($('btnRevealChatPhone')) {
  $('btnRevealChatPhone').addEventListener('click', () => {
    state.activePhoneRevealed = !state.activePhoneRevealed;
    renderActiveChat();
  });
}

$('btnUseSuggestedReply').addEventListener('click', () => {
  const sug = state.activeChatData?.crm?.suggestedReply;
  if (!sug) return;
  const inp = $('chatComposerInput');
  inp.value = sug;
  autoResizeTextarea(inp);
  inp.focus();
});

function populateCrmPanel(chat) {
  const crm = chat.crm || { stage: 'new', intentScore: 0, tags: [] };
  const score = crm.intentScore || 0;

  $('crmScoreText').textContent = formatIntentBadgeText(crm);
  $('crmScoreBar').style.width = `${crm.intentStatus === 'sin_evaluar' ? 0 : score}%`;
  $('crmScoreBar').style.background =
    score >= 70 ? 'var(--accent)' : score >= 40 ? '#d97706' : '#9ca3af';
  $('crmNextActionText').textContent = crm.intentEvidence || crm.nextAction || 'Pulsa "Analizar chat" para evaluar con evidencia.';

  const effModeKey = crm.effectiveMode || state.config?.botMode || 'direct_sales';
  if ($('crmOriginText')) $('crmOriginText').textContent = ORIGIN_LABELS[crm.origin] || crm.origin || 'WhatsApp directo';
  if ($('crmReasonText')) {
    $('crmReasonText').textContent =
      REASON_LABELS[crm.conversationReason] ||
      crm.conversationReason ||
      (crm.callbackRequest ? 'Llamada solicitada' : 'Consulta general');
  }
  if ($('crmEffectiveModeText')) {
    $('crmEffectiveModeText').textContent = BOT_MODE_LABELS[effModeKey] || BOT_MODE_LABELS.direct_sales;
  }
  if ($('crmWebRefRow') && $('crmWebRefText')) {
    const hasRef = Boolean(crm.webOrderRef);
    $('crmWebRefRow').classList.toggle('hidden', !hasRef);
    $('crmWebRefText').textContent = crm.webOrderRef || '—';
  }

  const ordersBox = $('crmOrdersBox');
  const ordersList = $('crmOrdersList');
  if (ordersBox && ordersList) {
    const orders = Array.isArray(state.activeChatOrders) ? state.activeChatOrders : [];
    if (orders.length > 0) {
      ordersBox.classList.remove('hidden');
      ordersList.innerHTML = orders
        .map((o) => {
          const isSuccess = o.paymentStatus === 'CONFIRMADO' && (o.deliveryStatus === 'ENVIADO' || o.deliveryStatus === 'ENTREGADO');
          const statusTxt = isSuccess ? 'Venta exitosa' : `${o.paymentStatus} · ${o.deliveryStatus}`;
          const skuLabel = o.sku === 'MAPAS_CAPI' ? 'Mapas' : o.sku === 'PACK_WEB' ? 'Pack Web (4 PDF)' : 'Libro + Tarj.';
          return `<div class="tag-pill ${isSuccess ? 'accent' : ''}" style="justify-content:space-between;width:100%;">
            <span>${escapeHtml(skuLabel)} · ${formatSolesFromCents(o.amountCents)}</span>
            <strong>${escapeHtml(statusTxt)}</strong>
          </div>`;
        })
        .join('');
    } else {
      ordersBox.classList.add('hidden');
    }
  }

  $('crmStageSelect').value = crm.stage || 'new';
  $('crmInterestInput').value = crm.interest || '';
  $('crmValueInput').value = crm.estimatedValue || '';
  $('crmObjectionInput').value = crm.objection || '';
  $('crmNeedsHumanCheck').checked = Boolean(crm.needsHuman);
  $('crmNotesInput').value = crm.notes || '';

  const summaryBox = $('crmAiSummaryBox');
  if (crm.aiSummary) {
    summaryBox.textContent = crm.aiSummary;
    summaryBox.classList.remove('hidden');
  } else {
    summaryBox.classList.add('hidden');
  }

  renderCrmTags(crm.tags || []);

  const delivBtn = $('btnConfirmDelivery');
  if (delivBtn) {
    const pd = state.config?.privateDelivery || {};
    const hasLink = Boolean(pd.libroLink || pd.deliveryLink);
    delivBtn.classList.toggle('hidden', !hasLink || Boolean(chat.isGroup));
  }
}

function renderCrmTags(tags = []) {
  const wrap = $('crmTagsList');
  if (!tags.length) {
    wrap.innerHTML = '<span style="font-size:11.5px;color:var(--ink-faint)">Sin etiquetas</span>';
    return;
  }
  wrap.innerHTML = tags
    .map((t) => `<span class="tag-pill">${escapeHtml(t)} <button type="button" data-rm-tag="${escapeHtml(t)}">&times;</button></span>`)
    .join('');

  wrap.querySelectorAll('[data-rm-tag]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state.activeChatData) return;
      const next = (state.activeChatData.crm?.tags || []).filter((t) => t !== btn.dataset.rmTag);
      await patchCrm(state.activeChatData.jid, { tags: next });
    });
  });
}

async function patchCrm(jid, patch) {
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(jid)}/crm`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    const data = await res.json();
    if (data.ok && setActiveChatSnapshot(data.chat)) renderActiveChat();
    return data;
  } catch (err) {
    showToast(err.message, 'error');
    return null;
  }
}

$('saveCrmBtn').addEventListener('click', async () => {
  if (!state.activeJid) return;
  const ok = await patchCrm(state.activeJid, {
    stage: $('crmStageSelect').value,
    interest: $('crmInterestInput').value.trim(),
    estimatedValue: Number($('crmValueInput').value) || 0,
    objection: $('crmObjectionInput').value.trim(),
    needsHuman: $('crmNeedsHumanCheck').checked,
    notes: $('crmNotesInput').value
  });
  if (ok?.ok) showToast('Ficha actualizada.');
});

let paymentOperatorToken = '';
let paymentOperatorPrompt = null;

function askPaymentOperatorToken() {
  if (paymentOperatorPrompt) return paymentOperatorPrompt;
  paymentOperatorPrompt = new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = `
      <form method="dialog">
        <label for="paymentOperatorToken">Clave del asesor de pagos</label>
        <input id="paymentOperatorToken" type="password" autocomplete="current-password" autofocus />
        <div class="btn-row">
          <button class="btn btn-secondary" value="cancel">Cancelar</button>
          <button class="btn btn-primary" value="accept">Continuar</button>
        </div>
      </form>`;
    dialog.addEventListener('close', () => {
      const token = dialog.returnValue === 'accept' ? dialog.querySelector('input').value.trim() : '';
      dialog.remove();
      resolve(token);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }).finally(() => { paymentOperatorPrompt = null; });
  return paymentOperatorPrompt;
}

async function paymentOperatorFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (paymentOperatorToken) headers.set('X-Aula-Prime-Payment-Token', paymentOperatorToken);
  const response = await fetch(url, { ...options, headers });
  if (response.status !== 401) return response;
  const challenge = await response.clone().json().catch(() => ({}));
  if (challenge.code !== 'PAYMENT_OPERATOR_AUTH_REQUIRED') return response;
  paymentOperatorToken = await askPaymentOperatorToken();
  if (!paymentOperatorToken) return response;
  headers.set('X-Aula-Prime-Payment-Token', paymentOperatorToken);
  return fetch(url, { ...options, headers });
}

if ($('btnConfirmDelivery')) {
  $('btnConfirmDelivery').addEventListener('click', async () => {
    if (!state.activeJid) return;
    const amt = state.config?.privateDelivery?.amount || 10;
    const name = state.activeChatData?.name || 'este cliente';
    if (!confirm(`¿Confirmas que ya verificaste el abono de S/ ${amt} de "${name}" en tu Yape?\n\nSe enviará automáticamente el mensaje de pago confirmado y el enlace privado de entrega a este chat.`)) {
      return;
    }
    const btn = $('btnConfirmDelivery');
    btn.disabled = true;
    btn.textContent = 'Entregando material...';
    try {
      const res = await paymentOperatorFetch(`/api/chats/${encodeURIComponent(state.activeJid)}/confirm-delivery`, {
        method: 'POST'
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'No se pudo entregar el material');
      if (setActiveChatSnapshot(data.chat)) renderActiveChat();
      showToast(data.alreadyDelivered ? 'Este pedido ya tiene un envío registrado.' : 'Pago confirmado y enlace privado enviado por WhatsApp.');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '✅ Confirmar pago y entregar material';
    }
  });
}

$('crmAddTagBtn').addEventListener('click', async () => {
  const tag = $('crmNewTagInput').value.trim();
  if (!tag || !state.activeJid) return;
  $('crmNewTagInput').value = '';
  await patchCrm(state.activeJid, { addTag: tag });
});

$('btnAnalyzeSingleChat').addEventListener('click', async () => {
  if (!state.activeJid) return;
  const btn = $('btnAnalyzeSingleChat');
  btn.disabled = true;
  btn.textContent = 'Analizando...';
  try {
    const res = await fetch(`/api/ai/analyze-chat/${encodeURIComponent(state.activeJid)}`, { method: 'POST' });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo analizar');
    if (setActiveChatSnapshot(data.chat)) renderActiveChat();
    showToast(`Clasificado: ${data.analysis.intentLabel} (${data.analysis.intentScore}%).`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Analizar chat';
  }
});

$('toggleCrmPanelBtn').addEventListener('click', () => {
  state.crmPanelOpen = !state.crmPanelOpen;
  if (state.activeChatData && !state.activeChatData.isGroup) {
    $('crmPanel').classList.toggle('hidden', !state.crmPanelOpen);
  }
});

function buildMessageBubbleHtml(m) {
  const side = m.fromMe ? 'out' : 'in';
  let author = '';
  if (m.fromMe && m.isAi) {
    author = '<div class="msg-author ai">Agente</div>';
  } else if (m.fromMe) {
    author = `<div class="msg-author">${m.author === 'operator' ? 'Asesor' : 'Origen sin identificar'}</div>`;
  } else if (!m.fromMe && m.senderName) {
    author = `<div class="msg-author">${escapeHtml(m.senderName)}</div>`;
  }
  const checks = m.fromMe
    ? (m.deliveredAt ? '<span class="msg-checks" title="Entrega confirmada">✓✓</span>' : '<span class="msg-checks" title="Envío registrado">✓</span>')
    : '';
  const isVideo = typeof m.mediaUrl === 'string' && /\.mp4($|\?)/i.test(m.mediaUrl);
  const mediaHtml = m.mediaUrl
    ? isVideo
      ? `<div class="msg-media-wrap"><video class="msg-media-img" src="${escapeHtml(m.mediaUrl)}" controls playsinline preload="metadata" style="max-width:260px;border-radius:8px;"></video></div>`
      : `<div class="msg-media-wrap"><img class="msg-media-img" src="${escapeHtml(m.mediaUrl)}" alt="${escapeHtml(m.mediaId || 'Imagen')}" /></div>`
    : '';
  return `
    <div class="msg-row ${side}">
      <div class="msg-bubble">
        ${author}
        ${mediaHtml}
        ${m.text ? `<div class="msg-body">${formatWhatsAppText(m.text)}</div>` : ''}
        <div class="msg-foot">
          <span>${formatTime(m.timestamp)}</span>
          ${checks}
        </div>
      </div>
    </div>
  `;
}

function renderMessages(listEl, canvasEl, messages) {
  if (!messages.length) {
    listEl.innerHTML = '<div class="empty-note">Sin mensajes en esta conversación.</div>';
    return;
  }
  listEl.innerHTML = messages.map(buildMessageBubbleHtml).join('');
  canvasEl.scrollTop = canvasEl.scrollHeight;
}

function updateTypingIndicator() {
  const isTyping = Boolean(state.activeJid && state.typingByJid[state.activeJid]);
  $('chatTypingIndicator').classList.toggle('hidden', !isTyping);
  if (isTyping) $('messagesCanvas').scrollTop = $('messagesCanvas').scrollHeight;
}

$('chatAiToggle').addEventListener('change', async (e) => {
  const jid = state.activeJid;
  if (!jid || state.activeChatData?.jid !== jid || state.pendingChatAiChanges.has(jid)) return;
  const toggle = e.currentTarget;
  const paused = !toggle.checked;
  state.pendingChatAiChanges.add(jid);
  toggle.disabled = true;
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(jid)}/ai-pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo actualizar el control del chat.');
    if (setActiveChatSnapshot(data.chat)) showToast(paused ? 'Agente pausado en este chat.' : 'Agente IA reactivado.');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.pendingChatAiChanges.delete(jid);
    if (state.activeJid === jid) renderActiveChat();
  }
});

$('takeCommercialChat').addEventListener('click', () => {
  if ($('chatAiToggle').checked && !$('chatAiToggle').disabled) $('chatAiToggle').click();
});

$('clearChatBtn').addEventListener('click', async () => {
  if (!state.activeJid) return;
  if (!confirm('¿Limpiar el historial local de este chat? (No borra mensajes en tu teléfono.)')) return;
  const res = await fetch(`/api/chats/${encodeURIComponent(state.activeJid)}/clear`, { method: 'POST' });
  const data = await res.json();
  if (data.ok) {
    if (setActiveChatSnapshot(data.chat)) renderActiveChat();
    showToast('Historial local limpiado.');
  }
});

function autoResizeTextarea(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
}

$('chatComposerInput').addEventListener('input', (e) => autoResizeTextarea(e.target));
$('chatComposerInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('chatComposerForm').requestSubmit();
  }
});

$('chatComposerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.activeJid) return;
  const inp = $('chatComposerInput');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  autoResizeTextarea(inp);
  closeAllComposerPopovers();

  try {
    const res = await fetch('/api/chats/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jid: state.activeJid, text })
    });
    const data = await res.json();
    if (!data.ok) {
      inp.value = text;
      showToast(data.error || 'No se pudo enviar.', 'error');
    }
  } catch (err) {
    inp.value = text;
    showToast(err.message, 'error');
  }
});

// ==================== KANBAN PIPELINE (PER CONTACT AND PRODUCT SKU) ====================
function renderKanban() {
  const board = $('kanbanBoard');
  const stages = [
    { key: 'new', title: 'Nuevo' },
    { key: 'interested', title: 'Interesado' },
    { key: 'quoted', title: 'Cotizado' },
    { key: 'won', title: 'Cerrado (Verificado)' },
    { key: 'lost', title: 'No comercial / Baja' }
  ];

  // Use reconciled productPipelineCards (per contact + SKU!) so paid CAPI_LIBRO stays in Cerrado S/10 while quoted CAPI_MAPAS appears in Cotizado S/6!
  const cards =
    Array.isArray(state.analytics?.productPipelineCards) && state.analytics.productPipelineCards.length > 0
      ? state.analytics.productPipelineCards
      : state.chats
          .filter((c) => !c.isGroup)
          .map((c) => ({
            cardId: c.jid,
            jid: c.jid,
            name: c.name || c.phoneMasked || c.phone,
            sku: 'CAPI_LIBRO',
            skuLabel: c.crm?.interest || 'General',
            stage: c.crm?.stage || 'new',
            amountSoles: Number(c.crm?.estimatedValue) || 0,
            statusLabel: formatIntentBadgeText(c.crm),
            snippet: c.crm?.aiSummary || c.lastMessageText || 'Sin mensajes',
            lockedByVerifiedOrder: false
          }));

  board.innerHTML = stages
    .map((st) => {
      const items = cards.filter((c) => (c.stage || 'new') === st.key);
      const colSum = items.reduce((acc, c) => acc + (Number(c.amountSoles) || 0), 0);

      const cardsHtml = items.length
        ? items
            .map((c) => {
              const val = c.amountSoles > 0 ? `<span class="kanban-val">${formatMoney(c.amountSoles)}</span>` : '';
              return `
                <div class="kanban-card">
                  <div class="kanban-card-head">
                    <strong>${escapeHtml(c.name)}</strong>
                    ${val}
                  </div>
                  <div class="kanban-meta-row">
                    <span class="tag-pill ${(c.lockedByPayment || c.lockedByVerifiedOrder) ? 'accent' : ''}">${escapeHtml(c.productLabel || c.skuLabel || c.sku)}</span>
                    ${c.statusLabel ? `<span class="kanban-interest">${escapeHtml(c.statusLabel)}</span>` : ''}
                  </div>
                  <div class="kanban-snippet">${escapeHtml(c.snippet || c.lastMessageText || 'Sin mensajes')}</div>
                  <div class="kanban-foot">
                    ${
                      (c.lockedByPayment || c.lockedByVerifiedOrder)
                        ? '<span style="font-size:11px;color:var(--accent);font-weight:600;">🔒 Pago verificado</span>'
                        : `<select data-move-jid="${escapeHtml(c.jid)}">
                            ${stages
                              .map((opt) => `<option value="${opt.key}" ${opt.key === st.key ? 'selected' : ''}>${opt.title}</option>`)
                              .join('')}
                          </select>`
                    }
                    <button type="button" class="btn btn-secondary btn-xs" data-open-jid="${escapeHtml(c.jid)}">Abrir</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : '<div class="empty-note">Sin oportunidades</div>';

      return `
        <div class="kanban-col">
          <div class="kanban-col-head">
            <div class="kanban-col-title">
              <span class="col-dot ${st.key}"></span>
              <span>${st.title}</span>
            </div>
            <span class="kanban-col-meta">${items.length}${colSum > 0 ? ` · ${formatMoney(colSum)}` : ''}</span>
          </div>
          ${cardsHtml}
        </div>
      `;
    })
    .join('');

  board.querySelectorAll('[data-open-jid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView('chats');
      openChat(btn.dataset.openJid);
    });
  });

  board.querySelectorAll('[data-move-jid]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await patchCrm(sel.dataset.moveJid, { stage: sel.value });
      showToast(`Movido a "${STAGE_LABELS[sel.value]}".`);
    });
  });
}

// ==================== NEW CHAT MODAL ====================
const openNewChatModal = () => {
  $('newChatModal').classList.remove('hidden');
  $('newChatPhone').focus();
};
const closeNewChatModal = () => {
  $('newChatModal').classList.add('hidden');
  $('newChatForm').reset();
};

$('topNewChatBtn').addEventListener('click', openNewChatModal);
$('emptyNewChatBtn').addEventListener('click', openNewChatModal);
$('pipelineNewChatBtn').addEventListener('click', openNewChatModal);
$('closeNewChatModal').addEventListener('click', closeNewChatModal);
$('cancelNewChatBtn').addEventListener('click', closeNewChatModal);

$('newChatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const phone = $('newChatPhone').value.trim();
  const text = $('newChatText').value.trim();
  try {
    const res = await fetch('/api/chats/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, text })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'No se pudo enviar');
    closeNewChatModal();
    switchView('chats');
    if (data.chat?.jid) await openChat(data.chat.jid);
    showToast('Mensaje enviado por WhatsApp.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ==================== QR ACTIONS ====================
$('reconnectWaBtn').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/whatsapp/reconnect', { method: 'POST' });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo iniciar la conexión.');
    showToast('Conectando WhatsApp…');
  } catch (error) {
    showToast(error.message, 'warn');
  }
});

$('logoutWaBtn').addEventListener('click', async () => {
  if (!confirm('¿Cerrar la sesión de WhatsApp y generar un nuevo código QR?')) return;
  await fetch('/api/whatsapp/logout', { method: 'POST' });
  showToast('Sesión cerrada. Generando nuevo QR...', 'warn');
});

// ==================== SIMULADOR COMERCIAL ====================
const sandboxSnapshotKey = 'aula-prime.simulator';
const sandboxReasons = {
  price: 'Consulta de precio', intro: 'Información inicial', samples: 'Muestras solicitadas',
  cards: 'Tarjetas solicitadas', payment: 'Datos de Yape', payment_review: 'Pago en revisión',
  order_status: 'Estado del pedido', audio: 'Consulta sobre audio', decline: 'El cliente declinó'
};

function setSalesMobilePane(pane) {
  $('salesWorkspace').dataset.mobilePane = pane;
  document.querySelectorAll('[data-sales-pane]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.salesPane === pane));
  });
}

function salesAttachment(item, caption) {
  if (item.qr) {
    return '<div class="sales-qr-example"><img src="/api/simulator/qr" width="104" height="104" alt="QR ficticio de Yape"><span>QR de prueba · sin cobro</span></div>';
  }
  if (!item.mediaUrl?.startsWith('/media/')) return '';
  const url = escapeHtml(item.mediaUrl);
  if (/\.mp4$/i.test(item.mediaUrl)) return '<video src="' + url + '" controls playsinline preload="metadata"></video>';
  return '<a class="sales-attachment" href="' + url + '" target="_blank" rel="noopener" aria-label="Abrir ' +
    escapeHtml(caption) + '"><img src="' + url + '" alt="' + escapeHtml(caption) + '" loading="lazy"><span>' +
    escapeHtml(caption) + '</span></a>';
}

function salesBubble(item, extra = '') {
  return '<div class="sales-example-message' + (item.fromMe ? '' : ' customer') + '" aria-label="' +
    (item.fromMe ? 'Respuesta de Capi' : 'Mensaje del cliente') + '">' + formatWhatsAppText(item.text) + extra + '</div>';
}

function renderSampleBlock(block, messages) {
  const book = block === 'libro';
  const label = book ? 'Páginas del libro' : 'Tarjetas del bono';
  const attachments = messages.filter(({ mediaUrl }) => mediaUrl);
  let count = 0;
  let content = '';
  let images = '';
  for (const item of messages) {
    if (item.mediaUrl) {
      images += salesAttachment(item, (book ? 'Página ' : 'Tarjeta ') + (++count));
      if (!item.text) continue;
    }
    if (images) {
      content += '<div class="sales-attachment-grid">' + images + '</div>';
      images = '';
    }
    if (item.text) content += salesBubble(item);
  }
  if (images) content += '<div class="sales-attachment-grid">' + images + '</div>';
  return '<section class="sales-message-block" data-sample-block="' + block + '" aria-label="' + label + '"><h3>' +
    label + ' <small>' + attachments.length + (attachments.length === 1 ? ' imagen' : ' imágenes') +
    '</small></h3>' + content + '</section>';
}

function renderSandbox() {
  const history = state.sandboxHistory;
  const messages = $('sandboxMessages');
  if (!history.length) {
    messages.innerHTML = '<p class="sales-empty">Escribe un mensaje como cliente o elige un caso de prueba.</p>';
    return;
  }
  let html = '';
  let index = 0;
  while (index < history.length) {
    const item = history[index];
    if (item.block === 'libro' || item.block === 'tarjetas') {
      const start = index++;
      while (history[index]?.block === item.block) index++;
      html += renderSampleBlock(item.block, history.slice(start, index));
      continue;
    }
    html += salesBubble(item, salesAttachment(item, 'Adjunto de prueba'));
    index++;
  }
  messages.innerHTML = html;
  $('sandboxCanvas').scrollTop = $('sandboxCanvas').scrollHeight;
}

function renderSandboxOutcome(data = {}) {
  $('sbSource').textContent = sandboxReasons[data.reason] || data.reason || '—';
  $('sbStageBadge').textContent = STAGE_LABELS[data.stage] || STAGE_LABELS.new;
  const attachments = data.intendedAttachments || [];
  const sent = attachments.filter((item) => item.sent).length;
  const grouped = ['libro', 'tarjetas'].map((block) => attachments.filter((item) => item.block === block).length);
  $('sbAttachments').textContent = attachments.length
    ? grouped.some(Boolean)
      ? grouped[0] + ' páginas · ' + grouped[1] + ' tarjetas (' + sent + ' enviados)'
      : sent + ' de ' + attachments.length + ' enviados'
    : '—';
  const phases = [['receipt', 'recepción'], ['queue', 'cola'], ['processing', 'decisión y envío'], ['delivery', 'acuse']];
  const measurements = phases.filter(([key]) => data.timing?.[key]?.count)
    .map(([key, label]) => label + ' ' + data.timing[key].p95Ms + ' ms');
  $('sbLatency').textContent = data.latencyMs === undefined ? '—' : data.latencyMs + ' ms' +
    (measurements.length ? ' · ' + measurements.join(' · ') : '');
  $('sandboxRetryBtn').hidden = !data.canRetry;
  const payment = data.payment;
  $('sandboxPaymentControls').hidden = !payment;
  $('sandboxWaitPayBtn').hidden = payment?.status !== 'EN_REVISION' || payment.waitMinutes !== null;
  $('sandboxConfirmBtn').hidden = payment?.status !== 'EN_REVISION';
  $('sandboxAckBtn').hidden = payment?.delivery !== 'ENVIADO';
  const paymentLabel = {
    PENDIENTE: 'Pago pendiente', EN_REVISION: 'Comprobante en revisión', CONFIRMADO: 'Pago confirmado'
  }[payment?.status];
  const deliveryLabel = { ENVIADO: 'Enlace enviado', ENTREGADO: 'Entregado · acuse simulado' }[payment?.delivery];
  $('sandboxPaymentState').textContent = [
    paymentLabel, deliveryLabel, payment?.waitMinutes != null ? payment.waitMinutes + ' min · ' + payment.owner : ''
  ].filter(Boolean).join(' · ');
}

function restoreSandboxSnapshot() {
  try {
    const snapshot = JSON.parse(sessionStorage.getItem(sandboxSnapshotKey));
    if (!Array.isArray(snapshot?.history)) return;
    state.sandboxSession = snapshot.session;
    state.sandboxHistory = snapshot.history;
    renderSandboxOutcome(snapshot.outcome);
  } catch {}
}

async function runSandboxTurn(action, message = '') {
  const response = await fetch('/api/simulator/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action, message, session: state.sandboxSession,
      training: state.config ? readTrainingFromDom() : undefined,
      simulateSleep: $('simSleepModeCheck').checked,
      failQr: $('simFailQrCheck').checked
    })
  });
  const data = await response.json();
  if (data.session) state.sandboxSession = data.session;
  if (!response.ok || !data.ok) throw new Error(data.error || 'El chat de prueba no pudo responder.');
  state.sandboxHistory.push(...data.messages);
  renderSandbox();
  renderSandboxOutcome(data);
  const { messages, session, ...outcome } = data;
  try {
    sessionStorage.setItem(sandboxSnapshotKey, JSON.stringify({ session, history: state.sandboxHistory.slice(-200), outcome }));
  } catch {}
}

async function resetSandbox() {
  if (state.sandboxSession) {
    await fetch('/api/simulator/session/' + encodeURIComponent(state.sandboxSession), { method: 'DELETE' }).catch(() => {});
  }
  state.sandboxSession = '';
  state.sandboxHistory = [];
  try { sessionStorage.removeItem(sandboxSnapshotKey); } catch {}
  renderSandbox();
  renderSandboxOutcome();
}

async function withSandboxControls(task) {
  if (state.sandboxBusy) return;
  state.sandboxBusy = true;
  const controls = [...$('salesWorkspace').querySelectorAll('.sales-testing-pane button, .sales-workspace-heading button, #salesScriptEditor textarea, #salesScriptEditor button, #salesScriptEditor input')];
  const enabled = controls.filter((control) => !control.disabled);
  enabled.forEach((control) => { control.disabled = true; });
  $('simErrorBanner').classList.add('hidden');
  $('sandboxTyping').classList.remove('hidden');
  try {
    await task();
  } catch (error) {
    $('simErrorText').textContent = error.message;
    $('simErrorBanner').classList.remove('hidden');
  } finally {
    $('sandboxTyping').classList.add('hidden');
    enabled.forEach((control) => { control.disabled = false; });
    state.sandboxBusy = false;
  }
}

$('sandboxForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('sandboxInput');
  const message = input.value.trim();
  if (!message) return;
  withSandboxControls(async () => {
    await runSandboxTurn('message', message);
    input.value = '';
    autoResizeTextarea(input);
    input.focus();
  });
});
$('sandboxInput').addEventListener('input', (event) => autoResizeTextarea(event.target));
$('sandboxInput').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('sandboxForm').requestSubmit();
  }
});
$('resetSandboxBtn').addEventListener('click', () => withSandboxControls(resetSandbox));
document.querySelectorAll('[data-sandbox-prompt], [data-sandbox-action]').forEach((button) => {
  button.addEventListener('click', () => withSandboxControls(() =>
    runSandboxTurn(button.dataset.sandboxAction || 'message', button.dataset.sandboxPrompt)
  ));
});
document.querySelectorAll('[data-sales-pane]').forEach((button) => {
  button.addEventListener('click', () => setSalesMobilePane(button.dataset.salesPane));
});
$('sandboxExitBtn').addEventListener('click', () => activateSubtab('agentSubtabs', 'agent-schedule'));

async function contextualSample() {
  await runSandboxTurn('message', '¿Cuánto cuesta el libro?');
  await runSandboxTurn('message', 'Sí');
}

$('sandboxYesBtn').addEventListener('click', () => withSandboxControls(async () => {
  await resetSandbox();
  await contextualSample();
}));

document.querySelectorAll('[data-run-sales-demo]').forEach((button) => {
  button.addEventListener('click', () => withSandboxControls(async () => {
    setSalesMobilePane('test');
    await resetSandbox();
    await contextualSample();
    await runSandboxTurn('message', '¿Cómo pago?');
    await runSandboxTurn('receipt');
    await runSandboxTurn('wait_payment');
    await runSandboxTurn('confirm');
    await runSandboxTurn('ack');
  }));
});

async function loadScriptCatalog() {
  try {
    const response = await fetch('/api/simulator/catalog');
    if (!response.ok) throw new Error();
    const data = await response.json();
    $('scriptCatalogTitle').textContent = data.title;
    $('scriptCatalogDetails').textContent = formatSolesFromCents(data.priceCents) + ' · ' + data.cards + ' tarjetas incluidas';
  } catch {
    $('scriptCatalogDetails').textContent = 'Consulta la oferta en el catálogo.';
  }
}

// ==================== ACTIVITY LOGS ====================
function renderLogs() {
  const list = $('logsList');
  if (!state.logs.length) {
    list.innerHTML = '<div class="empty-note">Sin eventos registrados todavía.</div>';
    return;
  }
  list.innerHTML = state.logs
    .map(
      (l) => `
      <div class="log-row ${escapeHtml(l.level)}">
        <span class="log-time">${formatTime(l.timestamp)}</span>
        <span>${escapeHtml(l.text)}</span>
      </div>
    `
    )
    .join('');
}

// ==================== SOCKET.IO ====================
socket.on('wa:status', (waState) => {
  state.wa = waState;
  renderWaStatus();
});

socket.on('wa:chats', (chats) => {
  state.chats = chats || [];
  renderChatList();
  populateExcludeContactSelect();
  if ($('view-pipeline').classList.contains('active')) renderKanban();
  if (state.activeToolkit && $('subtab-offers-toolkit').classList.contains('active')) {
    renderToolkitResult(state.activeToolkit);
  }
  const active = state.activeChatData;
  if (active && active.jid === state.activeJid) {
    const match = state.chats.find((c) => c.jid === active.jid);
    if (match) {
      setActiveChatSnapshot({ ...active, aiPaused: match.aiPaused, aiControlRevision: match.aiControlRevision, crm: match.crm });
      renderActiveChat();
    }
  }
});

socket.on('crm:analytics', (analytics) => {
  state.analytics = analytics || state.analytics;
  renderDashboard();
  renderOvernightList();
});

socket.on('schedule:status', (scheduleStatus) => {
  renderScheduleIndicators(scheduleStatus);
});

socket.on('wa:message', ({ jid, message }) => {
  if (state.activeJid === jid && state.activeChatData?.jid === jid) {
    if (!state.activeChatData.messages.some((m) => m.id === message.id)) {
      state.activeChatData.messages.push(message);
      renderMessages($('messagesList'), $('messagesCanvas'), state.activeChatData.messages);
    }
  }
});

socket.on('wa:message-delivered', ({ jid, messageId, deliveredAt }) => {
  if (state.activeJid !== jid || state.activeChatData?.jid !== jid) return;
  const message = state.activeChatData?.messages?.find((item) => item.id === messageId);
  if (!message) return;
  message.status = 'delivered';
  message.deliveredAt = deliveredAt;
  renderMessages($('messagesList'), $('messagesCanvas'), state.activeChatData.messages);
});

socket.on('wa:typing', ({ jid, isTyping }) => {
  state.typingByJid[jid] = Boolean(isTyping);
  if (state.activeJid === jid) updateTypingIndicator();
});

socket.on('config:updated', (summary) => {
  renderTopIndicators(summary);
});

socket.on('bot:logs-init', (logs) => {
  state.logs = logs || [];
  renderLogs();
});

socket.on('bot:log', (entry) => {
  state.logs.unshift(entry);
  if (state.logs.length > 80) state.logs.pop();
  renderLogs();
});

socket.on('orders:updated', () => {
  fetchSalesDashboard();
});

// ==================== VENTAS, CONCILIACIÓN OCR & ENTREGAS PRIVADAS ====================
let lastSalesData = null;

function formatSolesFromCents(cents = 0) {
  return `S/ ${(Number(cents || 0) / 100).toFixed(2)}`;
}

function formatLimaTimestamp(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) - 5 * 3600 * 1000);
  return d.toISOString().replace('T', ' ').slice(5, 16);
}

function renderSalesDashboard(data) {
  if (!data) return;
  lastSalesData = data;
  const funnel = $('salesAdFunnel');
  const attribution = data.diagnostics?.attribution;
  const cohorts = attribution?.cohorts || [];
  funnel.innerHTML = cohorts.length ? cohorts.map((cohort) => {
    const loss = cohort.diagnostics || {};
    const spend = cohort.returnOnSpend == null ? '' : ' · ROAS ' + cohort.returnOnSpend.toFixed(2);
    const buyerCost = cohort.costPerBuyerCents == null ? '' : ' · Costo por comprador ' + formatSolesFromCents(cohort.costPerBuyerCents);
    return `<details class="sales-disclosure"><summary>Anuncio ${escapeHtml(cohort.adId)} · ${escapeHtml(cohort.date)}</summary>
      <p>${cohort.leads} conversaciones → ${cohort.firstDeliveredLeads} primeros mensajes entregados → ${cohort.returnedLeads} respuestas del cliente → ${cohort.sampledLeads} muestras → ${cohort.requestedOrders} pedidos con cobro → ${cohort.libroOrders + cohort.mapasOrders} pagados → ${cohort.deliveredOrders} entregas.</p>
      <p>${loss.withoutSend || 0} sin envío · ${loss.withoutAck || 0} sin acuse · ${loss.noReplyAfterAck || 0} sin nueva respuesta registrada · ${loss.delayed || 0} demoras de al menos 1 min · ${loss.manual || 0} intervenciones del asesor · ${loss.failedAttachment || 0} chats con adjuntos fallidos.</p>
      <p>Ingreso atribuido ${formatSolesFromCents(cohort.netRevenueCents)}${buyerCost}${spend}</p></details>`;
  }).join('') : '<p class="panel-sub">Aún no hay conversaciones con un anuncio confirmado en este periodo.</p>';
  if (attribution?.unattributed?.netRevenueCents) funnel.insertAdjacentHTML('beforeend',
    '<p>Abonos con anuncio desconocido · ' + formatSolesFromCents(attribution.unattributed.netRevenueCents) + '</p>');

  const badge = $('navReviewBadge');
  if (badge) {
    const rev = Number(data.reviewOrdersCount) || 0;
    badge.textContent = String(rev);
    badge.classList.toggle('hidden', rev === 0);
  }

  if ($('salesKpiRevenue')) $('salesKpiRevenue').textContent = formatSolesFromCents(data.netRevenueCents ?? data.confirmedRevenueCents);
  if ($('salesKpiPeriod')) $('salesKpiPeriod').textContent = `${data.rangeLabel || 'Hoy'} · ${data.uniqueBuyersCount || 0} compradora(s)`;
  if ($('salesKpiPaid')) $('salesKpiPaid').textContent = String(data.paidOrdersCount || 0);
  if ($('salesKpiReverted')) $('salesKpiReverted').textContent = `Exitosas: ${data.successfulSalesCount || 0} · Reversos: ${data.revertedCount || 0}`;
  if ($('salesKpiReview')) $('salesKpiReview').textContent = String(data.reviewOrdersCount || 0);
  if ($('salesKpiPendingDel')) $('salesKpiPendingDel').textContent = String(data.pendingDeliveryCount || 0);
  if ($('salesKpiMapas')) $('salesKpiMapas').textContent = String(data.mapasSalesCount || 0);
  if ($('salesKpiMapasConv')) {
    $('salesKpiMapasConv').textContent = data.mapasDenominatorLabel
      ? `Compradoras: ${data.mapasDenominatorLabel} (${data.mapasConversionPct || 0}%)`
      : `Conversión oferta: ${data.mapasConversionPct || 0}% (${data.mapasConvertedBuyers || 0}/${data.mapasOfferSentBuyers || 0})`;
  }
  if ($('salesCountedUntil')) {
    $('salesCountedUntil').textContent = `${data.rangeLabel} · Contado hasta ${data.countedUntilLima || '—'} (America/Lima). Neto verificado: ${formatSolesFromCents(data.netRevenueCents ?? data.confirmedRevenueCents)}.`;
  }

  // Customers consolidated table (Clientes y compras)
  const custBody = $('salesCustomersTbody');
  if (custBody) {
    const custs = Array.isArray(data.customersSummary) ? data.customersSummary : [];
    if (!custs.length) {
      custBody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--ink-muted);padding:20px;">Aún no hay compradoras confirmadas en este periodo.</td></tr>';
    } else {
      custBody.innerHTML = custs
        .map(
          (c) => `
          <tr>
            <td><strong>${escapeHtml(c.chatName)}</strong><div style="font-size:11px;color:var(--ink-muted)">${escapeHtml(c.phoneMasked || '')}</div></td>
            <td><strong>${c.paidOrdersCount}</strong></td>
            <td>${c.deliveredCount} / ${c.paidOrdersCount}</td>
            <td>${(c.skus || []).map((s) => `<span class="tag-pill accent">${escapeHtml(s)}</span>`).join(' ')}</td>
            <td><strong>${formatSolesFromCents(c.netRevenueCents)}</strong></td>
            <td>${formatLimaTimestamp(c.lastConfirmedAt)}</td>
          </tr>
        `
        )
        .join('');
    }
  }

  // Daily bar chart
  const chart = $('salesDailyChart');
  if (chart) {
    const series = Array.isArray(data.dailySeries) ? data.dailySeries : [];
    if (!series.length) {
      chart.innerHTML = '<div class="empty-note">Sin ingresos confirmados en este periodo todavía.</div>';
    } else {
      const maxRev = Math.max(100, ...series.map((d) => d.revenueCents || 0));
      chart.innerHTML = series
        .map((d) => {
          const pct = Math.max(6, Math.round(((d.revenueCents || 0) / maxRev) * 100));
          return `
            <div class="sales-bar-row">
              <span>${escapeHtml(d.date)}</span>
              <div class="sales-bar-track"><div class="sales-bar-fill" style="width:${pct}%"></div></div>
              <strong>${d.count} ped. · ${formatSolesFromCents(d.revenueCents)}</strong>
            </div>
          `;
        })
        .join('');
    }
  }

  // Orders table
  renderSalesOrdersTable(data.orders || []);

  // Reconciliation OCR queue
  renderSalesReceiptsQueue(data.pendingReceipts || [], data.orders || [], data.paymentAlerts || []);

  // SKUs & Private delivery form
  const skuBox = $('salesSkuCards');
  if (skuBox && Array.isArray(data.skus)) {
    skuBox.innerHTML = data.skus
      .map(
        (s) => `
        <div class="source-card">
          <div class="source-card-top">
            <strong>${escapeHtml(s.shortName || s.name)} (${escapeHtml(s.sku)})</strong>
            <span class="status-badge ${s.resourceReady ? 'ok' : 'warn'}">${s.resourceReady ? 'Recurso listo' : 'Falta enlace privado'}</span>
          </div>
          <div class="source-meta" style="margin-top:6px;">
            <span class="tag-pill accent">${formatSolesFromCents(s.amountCents)}${s.originalAmountCents ? ` (antes ${formatSolesFromCents(s.originalAmountCents)})` : ''}</span>
            <span class="tag-pill">Imagen: ${escapeHtml(s.mediaId || '—')}</span>
            ${s.requiresVerifiedBook ? '<span class="tag-pill">Solo compradores verificados del libro</span>' : '<span class="tag-pill">Venta abierta</span>'}
          </div>
        </div>
      `
      )
      .join('');
  }

  const pd = state.config?.privateDelivery || {};
  if ($('privYapeNum')) $('privYapeNum').value = pd.yapeNumber || '934 468 688';
  if ($('privYapeHolder')) $('privYapeHolder').value = pd.yapeHolder || '';
  if ($('privLibroLink')) $('privLibroLink').placeholder = data.privateConfigSummary?.libroLinkSet ? 'Configurado · escribe uno nuevo para reemplazarlo' : 'https://drive.google.com/…';
  if ($('privMapasLink')) $('privMapasLink').placeholder = data.privateConfigSummary?.mapasLinkSet ? 'Configurado · escribe uno nuevo para reemplazarlo' : 'https://drive.google.com/…';
  if ($('privBankName')) $('privBankName').value = pd.backupTransferBank || '';
  if ($('privBankHolder')) $('privBankHolder').value = pd.backupTransferHolder || '';
  if ($('privBankAccount')) $('privBankAccount').value = pd.backupTransferAccount || '19102058676069';
  if ($('privBankCci')) $('privBankCci').value = pd.backupTransferCci || '';
}

function renderSalesOrdersTable(orders = []) {
  const tbody = $('salesOrdersTbody');
  if (!tbody) return;
  const q = ($('salesOrderSearch')?.value || '').trim().toLowerCase();
  const filtered = q
    ? orders.filter((o) =>
        `${o.code} ${o.chatName} ${o.sku} ${o.reconciledTxRef || ''}`.toLowerCase().includes(q)
      )
    : orders;

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--ink-muted);padding:24px;">Aún no hay pedidos registrados.</td></tr>';
    return;
  }

  const payClass = (s) => (s === 'CONFIRMADO' ? 'ok' : s === 'REVERTIDO' ? 'err' : 'warn');
  const delClass = (s) => (s === 'ENTREGADO' ? 'ok' : s === 'ENVIADO' ? 'info' : s === 'ERROR' ? 'err' : 'warn');
  const paymentLabel = { CONFIRMADO: 'Pago confirmado', EN_REVISION: 'En revisión', PENDIENTE: 'Pago pendiente', REVERTIDO: 'Pago revertido' };
  const deliveryLabel = (order) => {
    if (order.deliveryStatus === 'ENTREGADO') {
      if (order.timeline?.some((event) => event.type === 'delivery_ack')) return 'Entregado · acuse de WhatsApp';
      if (order.timeline?.some((event) => event.type === 'delivery_confirmed')) return 'Entrega verificada por asesor';
      return 'Entrega registrada';
    }
    return { ENVIADO: 'Enlace enviado', EN_COLA: 'En cola', SIN_ENVIAR: 'Pendiente de envío', ERROR: 'Error de envío' }[order.deliveryStatus] || '—';
  };
  const orderAds = lastSalesData?.diagnostics?.attribution?.orderAds || {};

  tbody.innerHTML = filtered
    .map(
      (o) => `
      <tr>
        <td><strong>${escapeHtml(o.code)}</strong><div style="font-size:11px;color:var(--ink-muted)">${escapeHtml(o.reconciledTxRef || 'Sin ref.')}</div></td>
        <td>${formatLimaTimestamp(o.confirmedAt || o.createdAt)}</td>
        <td>${escapeHtml(o.chatName)}<div style="font-size:11px;color:var(--ink-muted)">${escapeHtml(o.phoneMasked || '')}</div></td>
        <td>${escapeHtml(o.sku === 'MAPAS_CAPI' ? 'Mapas Visuales (301p)' : 'Libro Capi + 200 tarj.')}
          ${orderAds[o.id] ? `<div class="panel-sub">Anuncio ${escapeHtml(orderAds[o.id])}</div>` : ''}</td>
        <td><strong>${formatSolesFromCents(o.amountCents)}</strong></td>
        <td><span class="status-badge ${payClass(o.paymentStatus)}">${escapeHtml(paymentLabel[o.paymentStatus] || '—')}</span></td>
        <td><span class="status-badge ${delClass(o.deliveryStatus)}">${escapeHtml(deliveryLabel(o))}</span></td>
        <td>
          <div class="btn-row">
            ${
              o.paymentStatus !== 'CONFIRMADO'
                ? `<button type="button" class="btn btn-delivery btn-xs" data-rec-ord="${escapeHtml(o.id)}">Confirmar y entregar</button>`
                : o.deliveryStatus !== 'ENTREGADO'
                  ? `<button type="button" class="btn btn-secondary btn-xs" data-mark-del="${escapeHtml(o.id)}">Marcar entregado</button>`
                  : o.sku === 'LIBRO_CAPI' && !o.mapsOfferSentAt
                    ? `<button type="button" class="btn btn-primary btn-xs" data-send-mapas="${escapeHtml(o.id)}">Enviar promo Mapas S/6</button>`
                    : ''
            }
            ${
              o.paymentStatus === 'CONFIRMADO'
                ? `<button type="button" class="btn btn-ghost btn-xs" data-resend-ord="${escapeHtml(o.id)}">Reenviar</button>`
                : ''
            }
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('[data-rec-ord]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const txRef = prompt('Ingresa el número de operación / referencia oficial verificado en tu Yape o banco (opcional):', '');
      if (txRef === null) return;
      const res = await paymentOperatorFetch(`/api/sales/orders/${encodeURIComponent(btn.dataset.recOrd)}/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txRef, autoDeliver: true })
      });
      const d = await res.json();
      if (!d.ok) return showToast(d.error || 'No se pudo conciliar', 'error');
      showToast(d.delivery?.ok === false ? `Pago confirmado. Entrega pendiente: ${d.delivery.error}` : 'Pago confirmado y material enviado por WhatsApp.');
      fetchSalesDashboard();
    });
  });

  tbody.querySelectorAll('[data-mark-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await paymentOperatorFetch(`/api/sales/orders/${encodeURIComponent(btn.dataset.markDel)}/mark-delivered`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Verificado por operador' })
      });
      const d = await res.json();
      if (!d.ok) return showToast(d.error || 'Error', 'error');
      showToast('Entrega marcada como ENTREGADO.');
      fetchSalesDashboard();
    });
  });

  tbody.querySelectorAll('[data-send-mapas]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await paymentOperatorFetch(`/api/sales/orders/${encodeURIComponent(btn.dataset.sendMapas)}/send-mapas-offer`, { method: 'POST' });
      const d = await res.json();
      if (!d.ok) return showToast(d.error || 'Error', 'error');
      showToast('Promoción privada Mapas S/6 enviada al comprador.');
      fetchSalesDashboard();
    });
  });

  tbody.querySelectorAll('[data-resend-ord]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('¿Reenviar el acceso del material digital a este comprador? (Quedará auditado como reenvío, no como venta nueva)')) return;
      const res = await paymentOperatorFetch(`/api/sales/orders/${encodeURIComponent(btn.dataset.resendOrd)}/deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isResend: true })
      });
      const d = await res.json();
      if (!d.ok) return showToast(d.error || 'Error', 'error');
      showToast('Acceso reenviado correctamente.');
      fetchSalesDashboard();
    });
  });
}

function renderSalesReceiptsQueue(receipts = [], orders = [], alerts = []) {
  const box = $('salesReceiptsQueue');
  if (!box) return;
  if (!receipts.length) {
    box.innerHTML = '<div class="empty-note">Sin comprobantes pendientes de conciliación. Cuando un cliente envíe una captura de Yape o transferencia, Gemini Vision extraerá los datos aquí automáticamente.</div>';
    return;
  }

  const alertFor = (receipt) => alerts.find((item) => item.receiptId === receipt.id || (receipt.orderId && item.orderId === receipt.orderId));
  box.innerHTML = [...receipts]
    .sort((a, b) => Number(Boolean(alertFor(b))) - Number(Boolean(alertFor(a))) || a.createdAt - b.createdAt)
    .map((r) => {
      const ord = orders.find((o) => o.id === r.orderId);
      const alert = alertFor(r);
      const age = alert?.elapsedMinutes ?? Math.max(0, Math.floor((Date.now() - Number(r.createdAt || Date.now())) / 60000));
      const o = r.ocr || {};
      const imgHtml = r.imageFile
        ? `<img src="/api/sales/receipt-image/${encodeURIComponent(r.imageFile)}" alt="Captura" />`
        : '<div style="width:160px;height:140px;display:flex;align-items:center;justify-content:center;background:#fff;border:1px solid var(--border);border-radius:8px;font-size:12px;color:var(--ink-muted);">Sin imagen</div>';
      return `
        <div class="reconcile-card">
          ${imgHtml}
          <div>
            <div class="source-card-top">
              <strong>${escapeHtml(r.chatName)} ${ord ? `· Orden ${escapeHtml(ord.code)} (${formatSolesFromCents(ord.amountCents)})` : ''}</strong>
              <span class="status-badge ${r.ocrStatus === 'LEGIBLE' ? 'info' : 'warn'}">${escapeHtml(r.ocrStatus)}</span>
            </div>
            <div class="panel-sub" style="margin-top:4px;">${escapeHtml(r.reason || '')}</div>
            <p class="status-badge ${alert ? 'warn' : 'info'}">${age} min · ${escapeHtml(alert?.assignedTo || 'Por asignar')}</p>
            <div class="ocr-kv-grid">
              <div class="ocr-kv-item"><span>Tipo</span><strong>${escapeHtml(o.tipo || '—')}</strong></div>
              <div class="ocr-kv-item"><span>Importe OCR</span><strong>${escapeHtml(o.importe_visible || 'No legible')}</strong></div>
              <div class="ocr-kv-item"><span>Fecha / Hora</span><strong>${escapeHtml(o.fecha_hora_visible || 'No visible')}</strong></div>
              <div class="ocr-kv-item"><span>Referencia</span><strong>${escapeHtml(o.referencia_visible || 'No visible')}</strong></div>
              <div class="ocr-kv-item"><span>Destino visible</span><strong>${escapeHtml(o.destino_ultimos_digitos_visibles || 'No visible')}</strong></div>
              <div class="ocr-kv-item"><span>Estado / Legibilidad</span><strong>${escapeHtml(o.estado_visible || '—')} (${escapeHtml(o.legibilidad || '—')})</strong></div>
            </div>
            <div class="btn-row">
              ${
                ord
                  ? `<button type="button" class="btn btn-delivery btn-xs" data-rcpt-confirm="${escapeHtml(ord.id)}" data-rcpt-ref="${escapeHtml(o.referencia_visible || '')}">✅ Confirmar abono y entregar</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-xs" data-rcpt-clear="${escapeHtml(r.id)}">Pedir captura más clara</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('[data-rcpt-confirm]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const defRef = btn.dataset.rcptRef || '';
      const txRef = prompt('Verifica este pago en tu app de Yape/Banco e ingresa la referencia oficial:', defRef);
      if (txRef === null) return;
      const res = await paymentOperatorFetch(`/api/sales/orders/${encodeURIComponent(btn.dataset.rcptConfirm)}/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txRef, autoDeliver: true })
      });
      const d = await res.json();
      if (!d.ok) return showToast(d.error || 'No se pudo confirmar', 'error');
      showToast(d.delivery?.ok === false ? `Pago conciliado. Entrega pendiente: ${d.delivery.error}` : 'Pago conciliado y material enviado por WhatsApp.');
      fetchSalesDashboard();
    });
  });

  box.querySelectorAll('[data-rcpt-clear]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await paymentOperatorFetch(`/api/sales/receipts/${encodeURIComponent(btn.dataset.rcptClear)}/request-clear`, { method: 'POST' });
      const d = await res.json();
      if (!d.ok) return showToast(d.error || 'Error', 'error');
      showToast('Solicitud de captura clara enviada al cliente.');
    });
  });
}

async function fetchSalesDashboard() {
  try {
    const range = $('salesRangeSelect')?.value || 'today';
    const res = await fetch(`/api/sales/dashboard?range=${encodeURIComponent(range)}&includeAttribution=1`);
    const data = await res.json();
    if (data.ok) renderSalesDashboard(data);
  } catch (err) {
    console.error('Error cargando ventas:', err);
  }
}

if ($('salesRangeSelect')) $('salesRangeSelect').addEventListener('change', fetchSalesDashboard);
if ($('btnRefreshSales')) $('btnRefreshSales').addEventListener('click', fetchSalesDashboard);
if ($('salesOrderSearch')) {
  $('salesOrderSearch').addEventListener('input', () => {
    if (lastSalesData) renderSalesOrdersTable(lastSalesData.orders || []);
  });
}
if ($('btnSavePrivateDelivery')) {
  $('btnSavePrivateDelivery').addEventListener('click', async () => {
    const libroLink = $('privLibroLink').value.trim();
    const privateDelivery = {
      enabled: Boolean(libroLink),
      yapeHolder: $('privYapeHolder')?.value.trim() || '',
      libroLink,
      deliveryLink: libroLink,
      mapasLink: $('privMapasLink').value.trim(),
      backupTransferBank: $('privBankName').value.trim(),
      backupTransferHolder: $('privBankHolder').value.trim(),
      backupTransferAccount: $('privBankAccount').value.trim(),
      backupTransferCci: $('privBankCci').value.trim(),
      amount: 10
    };
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ privateDelivery, _auditReason: 'Actualización de datos privados de pago/entrega' })
    });
    const d = await res.json();
    if (!d.ok) return showToast(d.error || 'Error guardando datos privados', 'error');
    state.config = d.config;
    showToast('Configuración privada de entregas guardada.');
    fetchSalesDashboard();
  });
}

// ==================== MEMORIA 863 PÁGS, APRENDIZAJE, PRÁCTICA 24/7, VIDEO A/B & AUDITORÍA ====================

async function fetchKnowledgeAndPractice() {
  try {
    const [knRes, memRes, prRes] = await Promise.all([
      fetch('/api/knowledge/status').then((r) => r.json()).catch(() => null),
      fetch('/api/learning/memory').then((r) => r.json()).catch(() => null),
      fetch('/api/practice/status').then((r) => r.json()).catch(() => null)
    ]);

    if (knRes?.ok && $('knStatusSubtitle')) {
      const k = knRes.knowledge || {};
      const db = knRes.db || {};
      $('knStatusSubtitle').textContent =
        `${k.totalPages || 0} páginas indexadas (Libro ${k.bySku?.CAPI_LIBRO || 0}p · Tarjetas ${k.bySku?.CAPI_TARJETAS || 0}p · Mapas ${k.bySku?.CAPI_MAPAS || 0}p) · BD: ${db.connected ? 'Neon Postgres conectado' : 'Modo local JSON'}`;
    }

    if (memRes?.ok) {
      renderLearningMemory(memRes.cases || [], memRes.unresolvedQuestions || []);
    }

    if (prRes?.ok) {
      renderPracticeAndVideoAb(prRes);
    }
  } catch (err) {
    console.error('Error cargando memoria/práctica:', err);
  }
}

function renderLearningMemory(cases = [], unresolved = []) {
  const casesBox = $('learningCasesList');
  if (casesBox) {
    if (!cases.length) {
      casesBox.innerHTML = '<div class="empty-note">Sin casos de aprendizaje en cola todavía. Ejecuta una sesión de práctica económica o guarda criterios aprobados.</div>';
    } else {
      casesBox.innerHTML = cases
        .slice(0, 12)
        .map(
          (c) => `
          <div class="source-card">
            <div class="source-card-top">
              <strong>${escapeHtml(c.question)}</strong>
              <span class="status-badge ${c.status === 'approved' ? 'ok' : c.status === 'rejected' ? 'err' : 'warn'}">${escapeHtml(c.status)}</span>
            </div>
            <div class="panel-sub" style="margin-top:4px;color:var(--ink-primary);">${escapeHtml(c.approvedAnswer || c.proposedAnswer || '')}</div>
            ${
              c.status === 'pending'
                ? `<div class="btn-row" style="margin-top:8px;">
                    <button type="button" class="btn btn-primary btn-xs" data-review-case="${escapeHtml(c.id)}" data-decision="approved">Aprobar</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-review-case="${escapeHtml(c.id)}" data-decision="rejected">Rechazar</button>
                  </div>`
                : ''
            }
          </div>
        `
        )
        .join('');

      casesBox.querySelectorAll('[data-review-case]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const res = await fetch(`/api/learning/cases/${encodeURIComponent(btn.dataset.reviewCase)}/review`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision: btn.dataset.decision })
          });
          const d = await res.json();
          if (d.ok) {
            showToast(btn.dataset.decision === 'approved' ? 'Caso aprobado en memoria.' : 'Caso rechazado.');
            fetchKnowledgeAndPractice();
          }
        });
      });
    }
  }

  const unresBox = $('unresolvedQuestionsList');
  if (unresBox) {
    const openOnly = unresolved.filter((u) => u.status !== 'resolved');
    if (!openOnly.length) {
      unresBox.innerHTML = '<div class="empty-note">Sin preguntas pendientes sin fuente verificada.</div>';
    } else {
      unresBox.innerHTML = openOnly
        .slice(0, 10)
        .map(
          (u) => `
          <div class="source-card">
            <div class="source-card-top">
              <strong>${escapeHtml(u.question)}</strong>
              <span class="tag-pill">${escapeHtml(u.riskLevel)} · ${u.frequency || 1}x</span>
            </div>
            <div class="btn-row" style="margin-top:6px;">
              <button type="button" class="btn btn-secondary btn-xs" data-resolve-unres="${escapeHtml(u.id)}">Responder y aprobar</button>
            </div>
          </div>
        `
        )
        .join('');

      unresBox.querySelectorAll('[data-resolve-unres]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const answer = prompt('Escribe la respuesta oficial verificada para esta pregunta:');
          if (!answer || !answer.trim()) return;
          const res = await fetch(`/api/learning/unresolved/${encodeURIComponent(btn.dataset.resolveUnres)}/resolve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ answer: answer.trim(), promoteToMemory: true })
          });
          const d = await res.json();
          if (d.ok) {
            showToast('Pregunta resuelta y promovida a memoria aprobada.');
            fetchKnowledgeAndPractice();
          }
        });
      });
    }
  }
}

function renderPracticeAndVideoAb(prData) {
  const cfg = prData.config || {};
  const b = prData.budget || {};
  const ab = prData.videoAb || {};
  if ($('practiceEnabledToggle')) $('practiceEnabledToggle').checked = Boolean(cfg.enabled);
  if ($('prSpentToday')) $('prSpentToday').textContent = `$${Number(b.spentUsd || 0).toFixed(4)} / $${Number(b.dailyUsdLimit || 0.1).toFixed(2)}`;
  if ($('prCountsToday')) $('prCountsToday').textContent = `${b.casesRun || 0}/${b.dailyCasesLimit || 10} · ${b.callsMade || 0}/${b.dailyCallsLimit || 12}`;
  if ($('prModelName')) $('prModelName').textContent = cfg.model || 'gemini-flash-lite-latest';
  if ($('practiceLastRunNote')) {
    const last = Array.isArray(prData.runs) && prData.runs[0] ? prData.runs[0] : null;
    $('practiceLastRunNote').textContent = last
      ? `Última práctica: ${last.casesRun} caso(s), ${last.suggestionsCreated} sugerencia(s) pendientes · modelo ${last.model} (0 envíos WhatsApp).`
      : (cfg.enabled ? 'Práctica económica habilitada y respetando topes diarios.' : 'Práctica pausada por defecto hasta que decidas activarla.');
  }
  if ($('videoAbEnabledToggle')) $('videoAbEnabledToggle').checked = Boolean(ab.enabled);
  if ($('abArmAStats')) $('abArmAStats').textContent = `${ab.armA?.paid || 0} de ${ab.armA?.assigned || 0} pagados`;
  if ($('abArmBStats')) $('abArmBStats').textContent = `${ab.armB?.paid || 0} de ${ab.armB?.assigned || 0} pagados`;
}

async function fetchControlAuditAndDbStatus() {
  try {
    const [dbRes, audRes, stRes] = await Promise.all([
      fetch('/api/db/status').then((r) => r.json()).catch(() => null),
      fetch('/api/control/audit?limit=30').then((r) => r.json()).catch(() => null),
      fetch('/api/status').then((r) => r.json()).catch(() => null)
    ]);

    if ($('cfgNeonDbStatus') && dbRes?.db) {
      $('cfgNeonDbStatus').textContent = dbRes.db.connected
        ? `Conectado (${(dbRes.db.migrationsApplied || []).length} migr.)`
        : (dbRes.db.configured ? 'Error conexión (respaldo local)' : 'Local JSON (sin DATABASE_URL)');
    }
    if ($('cfgLastActualModel') && stRes?.lastActualAiUsage) {
      const u = stRes.lastActualAiUsage;
      $('cfgLastActualModel').textContent = u.modelUsed
        ? `${u.providerUsed || 'ai'}/${u.modelUsed}${u.failoverUsed ? ' (respaldo)' : ''}`
        : 'Sin ejecuciones en esta sesión';
    }
    const list = $('controlAuditList');
    if (list && audRes?.ok) {
      const items = audRes.items || [];
      list.innerHTML = items.length
        ? items
            .map(
              (a) => `
              <div class="log-row info" style="font-size:12px;">
                <span class="log-time">${formatTime(a.at)}</span>
                <span><strong>${escapeHtml(a.scope)}</strong> (${escapeHtml(a.actor)}): ${escapeHtml(a.previousValue)} → <strong>${escapeHtml(a.newValue)}</strong> · ${escapeHtml(a.reason || '')}</span>
              </div>
            `
            )
            .join('')
        : '<div class="empty-note">Sin cambios de control registrados aún.</div>';
    }
  } catch (err) {
    console.error('Error cargando auditoría/DB:', err);
  }
}

if ($('btnSearchKnowledge')) {
  $('btnSearchKnowledge').addEventListener('click', async () => {
    const query = $('knSearchInput')?.value.trim() || '';
    const box = $('knSearchResults');
    if (!query || !box) return;
    box.innerHTML = '<div class="empty-note">Buscando en las 863 páginas verificadas...</div>';
    const res = await fetch('/api/knowledge/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, mapasEligible: true, limit: 5 })
    });
    const d = await res.json();
    if (!d.ok || !d.hits?.length) {
      box.innerHTML = '<div class="empty-note">Sin coincidencias exactas para esa búsqueda.</div>';
      return;
    }
    box.innerHTML = d.hits
      .map(
        (h) => `
        <div class="source-card">
          <div class="source-card-top">
            <strong>${escapeHtml(h.sku)} · pág. ${h.pageNumber} ${h.title ? `— ${escapeHtml(h.title)}` : ''}</strong>
            <span class="tag-pill">${escapeHtml(h.source === 'neon_fts' ? 'Neon FTS' : 'Índice local')}</span>
          </div>
          <div class="panel-sub" style="margin-top:4px;">${escapeHtml(h.excerpt || '')}</div>
        </div>
      `
      )
      .join('');
  });
}

if ($('btnSyncKnowledgeNeon')) {
  $('btnSyncKnowledgeNeon').addEventListener('click', async () => {
    const res = await fetch('/api/knowledge/sync-neon', { method: 'POST' });
    const d = await res.json();
    if (d.synced) showToast(`Sincronizado en Neon: ${d.pagesUpserted} páginas.`);
    else showToast('DATABASE_URL no configurado: funcionando en modo local JSON.', 'warn');
    fetchKnowledgeAndPractice();
  });
}

if ($('btnRefreshLearning')) $('btnRefreshLearning').addEventListener('click', fetchKnowledgeAndPractice);
if ($('btnRefreshControlAudit')) $('btnRefreshControlAudit').addEventListener('click', fetchControlAuditAndDbStatus);

if ($('practiceEnabledToggle')) {
  $('practiceEnabledToggle').addEventListener('change', async (e) => {
    const res = await fetch('/api/practice/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: e.target.checked })
    });
    const d = await res.json();
    if (d.ok) {
      showToast(e.target.checked ? 'Práctica económica 24/7 activada (tope $0.10/día).' : 'Práctica económica pausada.');
      fetchKnowledgeAndPractice();
    }
  });
}

if ($('btnRunPracticeNow')) {
  $('btnRunPracticeNow').addEventListener('click', async () => {
    const btn = $('btnRunPracticeNow');
    btn.disabled = true;
    btn.textContent = 'Practicando en simulación...';
    try {
      const res = await fetch('/api/practice/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxCases: 2, forceRunNow: true })
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'No se pudo ejecutar práctica');
      showToast(d.ran ? `Práctica completada: ${d.casesRun} caso(s), ${d.suggestionsCreated} sugerencia(s) pendientes.` : `Práctica omitida (${d.reason}).`);
      fetchKnowledgeAndPractice();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ejecutar sesión de práctica (2 casos)';
    }
  });
}

if ($('videoAbEnabledToggle')) {
  $('videoAbEnabledToggle').addEventListener('change', async (e) => {
    const res = await fetch('/api/experiments/video', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: e.target.checked })
    });
    const d = await res.json();
    if (d.ok) {
      showToast(e.target.checked ? 'Experimento A/B Video 20s activado.' : 'Experimento A/B Video 20s desactivado.');
      fetchKnowledgeAndPractice();
    }
  });
}

socket.on('ai:usage', (usage) => {
  if ($('cfgLastActualModel') && usage?.modelUsed) {
    $('cfgLastActualModel').textContent = `${usage.providerUsed || 'ai'}/${usage.modelUsed}${usage.failoverUsed ? ' (respaldo)' : ''}`;
  }
});

// Bootstrap
restoreSandboxSnapshot();
renderSandbox();
window.addEventListener('hashchange', openAgentFragment);
openAgentFragment();
fetchConfig();
fetchSalesDashboard();
fetchKnowledgeAndPractice();
fetchControlAuditAndDbStatus();
loadScriptCatalog();
