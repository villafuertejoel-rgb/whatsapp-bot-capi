import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const temporaryRoot = fs.realpathSync(os.tmpdir());
const dataDir = fs.mkdtempSync(path.join(temporaryRoot, 'aula-prime-outreach-'));
process.env.AULA_PRIME_SIMULATION_DATA_DIR = dataDir;

const {
  appendMessage, deleteChat, flushChatsSync, getChatByJid, getOrCreateChat, loadConfig,
  markMessageDelivered, updateChatCrm
} = await import('../src/storage.js');
const {
  canSendAulaPrimeOutreach, hasActiveProspectMapsOffer, resolveAulaPrimeOutreachTurn
} = await import('../src/sales-outreach.js');
const { WhatsAppManager } = await import('../src/whatsapp.js');

after(() => {
  const resolved = fs.realpathSync(dataDir);
  assert.equal(path.dirname(resolved), temporaryRoot);
  assert.match(path.basename(resolved), /^aula-prime-outreach-/);
  fs.rmSync(resolved, { recursive: true, force: true });
});

const MIN = 60000;
const HOUR = 60 * MIN;
const NOW = Date.parse('2026-11-28T15:00:00Z');
const TRANSPORT = { allowsBusinessInitiatedMessage: () => true };
const CONFIG = {
  botEnabled: true,
  salesPlaybook: {
    outreach: {
      groupEnabled: true,
      group: {
        startsOn: '2026-12-01',
        endsOn: '2026-12-30',
        invitationUrl: 'https://chat.whatsapp.com/testfixtureExample1234'
      }
    }
  }
};

function mockManager(sendMessage) {
  const wa = new WhatsAppManager();
  clearInterval(wa.followUpTimer);
  clearInterval(wa.schedulerTimer);
  wa.status = 'connected';
  wa.testTimingOverrides = { globalSendGapMs: 0 };
  wa.sock = { ...TRANSPORT, sendMessage };
  return wa;
}

function newChat(jid, now = NOW) {
  getOrCreateChat(jid, { name: 'Prueba Aula Prime' });
  appendMessage(jid, { id: 'customer_first', text: 'Quiero información', timestamp: now - MIN, fromMe: false });
  updateChatCrm(jid, { stage: 'interested' });
  return getChatByJid(jid);
}

function recordAction(jid, action) {
  updateChatCrm(jid, action.patch);
  updateChatCrm(jid, action.onSentPatch);
  return action;
}

test('el seguimiento empieza al entregar, manda el video una vez y cancela si entra una respuesta en la cola', async () => {
  const now = Date.now();
  const jid = '51900007971@s.whatsapp.net';
  const racing = '51900007972@s.whatsapp.net';
  const videoAd = '51900007973@s.whatsapp.net';
  const send = [];
  const wa = mockManager(async (target, payload) => {
    send.push({ target, payload });
    return { key: { id: `outreach_${send.length}` } };
  });
  try {
    const config = loadConfig();
    assert.equal(config.salesPlaybook.autoFollowUp.enabled, true);
    newChat(jid, now - 70 * MIN);
    appendMessage(jid, { id: 'intro', fromMe: true, isAi: true, salesAction: 'intro', text: 'Información', timestamp: now - 69 * MIN });
    await wa.checkAutoFollowUps(now);
    assert.equal(send.length, 0, 'el acuse de envío no inicia el silencio');
    markMessageDelivered(jid, 'intro', now - 59 * MIN);
    await wa.checkAutoFollowUps(now);
    assert.equal(send.length, 0, 'todavía falta un minuto a partir de la entrega');
    await wa.checkAutoFollowUps(now + 2 * MIN);
    assert.equal(send.length, 1);
    assert.ok(send[0].payload.video?.length, 'se envía la demo propia');
    assert.equal(getChatByJid(jid).crm.followUpCount, 1);
    assert.equal(getChatByJid(jid).crm.intentStatus, 'sin_respuesta');
    await wa.checkAutoFollowUps(now + 10 * MIN);
    assert.equal(send.length, 1);

    newChat(videoAd, now - 70 * MIN);
    updateChatCrm(videoAd, { origin: 'mismo_video_capi' });
    appendMessage(videoAd, {
      id: 'intro_ad', fromMe: true, isAi: true, salesAction: 'intro', text: 'Información',
      timestamp: now - 68 * MIN, deliveredAt: now - 67 * MIN
    });
    await wa.checkAutoFollowUps(now);
    assert.equal(send.length, 2);
    assert.ok(send[1].payload.text, 'se evita repetir el mismo video del anuncio');
    assert.equal(send[1].payload.video, undefined);

    newChat(racing, now - 70 * MIN);
    appendMessage(racing, {
      id: 'racing_intro', fromMe: true, isAi: true, salesAction: 'intro', text: 'Información',
      timestamp: now - 68 * MIN, deliveredAt: now - 67 * MIN
    });
    const queue = wa.withGlobalSendSlot.bind(wa);
    wa.withGlobalSendSlot = (fn, options) => queue(() => {
      appendMessage(racing, { id: 'response_at_deadline', fromMe: false, text: 'Quiero muestra', timestamp: now });
      wa.cancelAulaPrimeFollowUp(racing, { now });
      return fn();
    }, options);
    await wa.checkAutoFollowUps(now);
    assert.equal(send.filter(({ target }) => target === racing).length, 0);
    assert.equal(getChatByJid(racing).crm.followUpCount, 0);
  } finally {
    for (const key of [jid, racing, videoAd]) deleteChat(key);
    flushChatsSync();
  }
});

test('mañana registra intención y fecha. Un horario aceptado programa un único contacto', async () => {
  const jid = '51900007974@s.whatsapp.net';
  const sent = [];
  const wa = mockManager(async (_target, payload) => {
    sent.push(payload);
    return { key: { id: 'reminder_sent' } };
  });
  try {
    const chat = newChat(jid, NOW);
    const first = resolveAulaPrimeOutreachTurn({ chat, text: 'Mañana a las 9 am', config: CONFIG, now: NOW, transport: TRANSPORT });
    recordAction(jid, first);
    assert.equal(chat.crm.followUpScheduledAt, 0);
    assert.equal(chat.crm.outreach.reminderDate, '2026-11-29');
    assert.equal(chat.crm.intentStatus, 'espera');
    const next = NOW + MIN;
    appendMessage(jid, { id: 'accept_reminder', text: 'Sí', timestamp: next, fromMe: false });
    const agreed = resolveAulaPrimeOutreachTurn({ chat, text: 'Sí', config: CONFIG, now: next, transport: TRANSPORT });
    recordAction(jid, agreed);
    assert.equal(agreed.kind, 'reminder_agreed');
    assert.equal(chat.crm.followUpScheduledAt, NOW + 23 * HOUR);
    await wa.checkAutoFollowUps(chat.crm.followUpScheduledAt);
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /como quedamos/);
    assert.equal(chat.crm.followUpScheduledAt, 0);
    assert.equal(chat.crm.followUpCount, 1);
  } finally {
    deleteChat(jid);
    flushChatsSync();
  }
});

test('el grupo requiere enlace, fechas, canal, interés y aceptación. El alta requiere otro evento', () => {
  const jid = '51900007975@s.whatsapp.net';
  try {
    const chat = newChat(jid);
    const resolve = (text, config = CONFIG, transport = TRANSPORT) =>
      resolveAulaPrimeOutreachTurn({ chat, text, config, now: NOW, transport });
    assert.equal(resolve('Quiero curso gratis', { botEnabled: true }).kind, 'group_unavailable');
    assert.equal(resolve('Quiero curso gratis', CONFIG, { allowsBusinessInitiatedMessage: () => false }).kind, 'group_unavailable');
    assert.equal(resolve('Sí'), null);
    recordAction(jid, resolve('Quiero curso gratis'));
    assert.equal(chat.crm.outreach.pendingQuestion, 'group');
    const invitation = recordAction(jid, resolve('Sí'));
    assert.match(invitation.text, /https:\/\/chat.whatsapp.com/);
    assert.equal(chat.crm.outreach.groupMembership, 'desconocida');
    assert.equal(resolve('Sí'), null, 'la aceptación repetida no vuelve a enviar el enlace');
    const wa = mockManager(async () => {});
    assert.equal(wa.confirmAulaPrimeGroupMembership(jid, { source: 'link_abierto', now: NOW }), null);
    wa.confirmAulaPrimeGroupMembership(jid, { source: 'administrador', now: NOW });
    assert.equal(chat.crm.outreach.groupMembership, 'confirmada');
  } finally {
    deleteChat(jid);
    flushChatsSync();
  }
});

test('Mapas alternativa requiere prospecto elegido, interés explícito y ninguna compra en curso', () => {
  const jid = '51900007976@s.whatsapp.net';
  const config = {
    ...CONFIG,
    salesPlaybook: {
      outreach: { prospectMapsEnabled: true, prospectMapsEligibleJids: [jid] }
    }
  };
  try {
    const chat = newChat(jid);
    const ask = { chat, text: 'Prefiero un material de repaso', config, now: NOW, transport: TRANSPORT };
    assert.equal(resolveAulaPrimeOutreachTurn({ ...ask, config: CONFIG }), null);
    assert.equal(resolveAulaPrimeOutreachTurn({ ...ask, hasOpenPurchase: true }), null);
    assert.equal(resolveAulaPrimeOutreachTurn({ ...ask, text: 'Solo necesito audio' }), null);
    const maps = recordAction(jid, resolveAulaPrimeOutreachTurn(ask));
    assert.match(maps.text, /301 páginas por S\/6/);
    assert.doesNotMatch(maps.text, /por tu compra/i);
    assert.equal(hasActiveProspectMapsOffer(chat, config, NOW + HOUR), true);
    assert.equal(hasActiveProspectMapsOffer(chat, config, NOW + 5 * HOUR), false);
    assert.equal(resolveAulaPrimeOutreachTurn({ ...ask, text: 'Sí' }).kind, 'prospect_maps_samples');
    assert.equal(canSendAulaPrimeOutreach(chat, { purpose: 'maps', config, now: NOW, transport: TRANSPORT }), false);
    recordAction(jid, resolveAulaPrimeOutreachTurn({ ...ask, text: 'Acepto recibir ofertas de Aula Prime' }));
    assert.equal(canSendAulaPrimeOutreach(chat, { purpose: 'maps', config, now: NOW, transport: TRANSPORT }), true);
    updateChatCrm(jid, { followUpOptOut: true });
    assert.equal(canSendAulaPrimeOutreach(chat, { purpose: 'maps', config, now: NOW, transport: TRANSPORT }), false);
  } finally {
    deleteChat(jid);
    flushChatsSync();
  }
});
