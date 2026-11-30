import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

function section(from, to) {
  const start = script.indexOf(from);
  const end = script.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, 'No se encontró el bloque del panel: ' + from);
  return script.slice(start, end);
}

const activeA = { jid: 'chat-a', aiPaused: false, aiControlRevision: 1, crm: {}, messages: [] };
const pausedB = { jid: 'chat-b', aiPaused: true, aiControlRevision: 2, crm: { pauseReason: 'Pausa manual' }, messages: [] };
const deferred = () => {
  let resolve;
  const promise = new Promise((accept) => { resolve = accept; });
  return { promise, resolve };
};
const success = (data) => ({ ok: true, json: async () => data });

function browserState(fetch) {
  const events = new Map();
  const buttons = new Map();
  const state = {
    activeJid: activeA.jid, activeChatData: structuredClone(activeA), activeChatOrders: [],
    activePhoneRevealed: false, openChatSeq: 0, pendingChatAiChanges: new Set(), chats: []
  };
  const context = vm.createContext({
    state, fetch, console,
    socket: { on: (name, listener) => events.set(name, listener) },
    $: (id) => ({
      addEventListener: (name, listener) => buttons.set(id + ':' + name, listener),
      classList: { contains: () => false }
    }),
    closeAllComposerPopovers() {}, renderChatList() {}, renderActiveChat() {},
    populateExcludeContactSelect() {}, renderMessages() {}, showToast() {}
  });
  const open = script.includes('function setActiveChatSnapshot(') ? 'function setActiveChatSnapshot(' : 'async function openChat(';
  vm.runInContext(section(open, 'function renderActiveChat('), context);
  vm.runInContext(section("socket.on('wa:chats'", "socket.on('crm:analytics'"), context);
  vm.runInContext(section("socket.on('wa:message'", "socket.on('wa:typing'"), context);
  vm.runInContext(section("$('chatAiToggle').addEventListener(", "$('clearChatBtn').addEventListener("), context);
  return { state, openChat: context.openChat, events, buttons };
}

test('abrir otro chat no aplica su pausa ni sus mensajes a la ficha anterior', async () => {
  const response = deferred();
  const view = browserState(() => response.promise);
  const original = view.state.activeChatData;
  const opening = view.openChat(pausedB.jid);

  view.events.get('wa:chats')([activeA, pausedB]);
  view.events.get('wa:message')({ jid: pausedB.jid, message: { id: 'mensaje-B' } });

  assert.equal(original.aiPaused, false, 'el evento del chat B no cambia el estado del chat A');
  assert.deepEqual(original.messages, [], 'el mensaje del chat B no aparece en el chat A');

  response.resolve(success({ chat: pausedB, orders: [] }));
  await opening;
  assert.equal(view.state.activeChatData.jid, pausedB.jid);
  assert.equal(view.state.activeChatData.aiPaused, true);
});

test('recargar un chat no hace retroceder una pausa confirmada mientras estaba cargando', async () => {
  const response = deferred();
  const view = browserState(() => response.promise);
  const reload = view.openChat(activeA.jid);
  const pausedA = { ...activeA, aiPaused: true, aiControlRevision: 2, crm: { pauseReason: 'Pausa manual' } };

  view.events.get('wa:chats')([pausedA, pausedB]);
  response.resolve(success({ chat: activeA, orders: [] }));
  await reload;

  assert.equal(view.state.activeChatData.aiPaused, true);
  assert.equal(view.state.activeChatData.crm.pauseReason, 'Pausa manual');
});

test('el botón de pausa apunta al chat visible y su respuesta tardía respeta el cambio de conversación', async () => {
  const pauseResponse = deferred();
  const calls = [];
  const view = browserState((url, options) => {
    calls.push({ url, options });
    return url.endsWith('/ai-pause') ? pauseResponse.promise : success({ chat: pausedB, orders: [] });
  });
  const toggle = { checked: false };
  const pause = view.buttons.get('chatAiToggle:change')({ target: toggle, currentTarget: toggle });
  assert.deepEqual(JSON.parse(calls[0].options.body), { paused: true });
  assert.equal(calls[0].url, '/api/chats/chat-a/ai-pause');

  await view.openChat(pausedB.jid);
  pauseResponse.resolve(success({ ok: true, chat: { ...activeA, aiPaused: true, aiControlRevision: 2 } }));
  await pause;

  assert.equal(view.state.activeChatData.jid, pausedB.jid);
  assert.equal(calls.length, 2);
});

test('el indicador global descarta ajustes viejos e incompletos', () => {
  const elements = new Map();
  const find = (id) => {
    if (!elements.has(id)) elements.set(id, { classList: { toggle() {} } });
    return elements.get(id);
  };
  const context = vm.createContext({
    state: { agentConfigRevision: 0 },
    $: find,
    renderOffersPopover() {}, renderQuickRepliesPopover() {}, renderSetupStrip() {}, renderScheduleIndicators() {}
  });
  vm.runInContext(section('function renderTopIndicators(', 'function getStoredKeyForProvider('), context);
  context.renderTopIndicators({ botEnabled: true, revision: 4 });
  context.renderTopIndicators({ botEnabled: false, revision: 3 });
  context.renderTopIndicators({ revision: 5 });
  assert.equal(find('globalBotToggle').checked, true);
  assert.equal(find('masterBotText').textContent, 'Agente activo');
  context.renderTopIndicators({ botEnabled: false, revision: 5 });
  assert.equal(find('globalBotToggle').checked, false);
});

const serverFixture = `
  import { appendMessage, saveConfig, setChatAiPaused } from './src/storage.js';
  import { WhatsAppManager } from './src/whatsapp.js';
  WhatsAppManager.prototype.start = async () => {};
  saveConfig({ botEnabled: true, schedule: { mode: 'always' } });
  appendMessage('51900000101@s.whatsapp.net', { text: 'Chat de prueba activo' }, { name: 'Control A' });
  appendMessage('51900000102@s.whatsapp.net', { text: 'Chat de prueba manual' }, { name: 'Control B' });
  setChatAiPaused('51900000102@s.whatsapp.net', true, { actor: 'prueba', reason: 'Caso manual' });
  await import('./src/server.js');
`;

function startPanel(t) {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(tempRoot, 'aula-prime-control-'));
  const env = { ...process.env, AULA_PRIME_SIMULATION_DATA_DIR: directory, PORT: '0', HOST: '127.0.0.1' };
  for (const key of ['DATABASE_URL', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY']) delete env[key];
  const child = spawn(process.execPath, ['--input-type=module', '-e', serverFixture], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), env, windowsHide: true
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    const resolved = fs.realpathSync(directory);
    assert.equal(path.dirname(resolved), tempRoot);
    assert.match(path.basename(resolved), /^aula-prime-control-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    const timeout = setTimeout(() => reject(new Error('El panel de pruebas no inició.\n' + output + errors)), 10000);
    child.stderr.on('data', (part) => { errors += part; });
    child.stdout.on('data', (part) => {
      output += part;
      const port = output.match(/Disponible en: http:\/\/localhost:(\d+)/)?.[1];
      if (!port) return;
      clearTimeout(timeout);
      resolve('http://127.0.0.1:' + port);
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error('El panel de pruebas terminó con código ' + code + '\n' + errors));
    });
  });
}

test('las rutas reales de apertura, lectura y recarga preservan el control y la pausa manual', async (t) => {
  const origin = await startPanel(t);
  const api = async (endpoint, { method, body, status = 200 } = {}) => {
    const response = await fetch(origin + endpoint, {
      method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    assert.equal(response.status, status, method + ' ' + endpoint);
    return response.json();
  };
  const route = (number) => '/api/chats/' + encodeURIComponent(number + '@s.whatsapp.net');
  const chatA = route('51900000101');
  const chatB = route('51900000102');
  const snapshot = async () => {
    const config = await api('/api/config');
    return { botEnabled: config.botEnabled, schedule: config.schedule.mode, revision: config.revision };
  };
  const before = await snapshot();
  assert.equal(before.botEnabled, true);
  assert.equal(before.schedule, 'always');
  const auditBefore = await api('/api/control/audit');

  for (const [endpoint, paused] of [[chatA, false], [chatB, true]]) {
    const opened = (await api(endpoint)).chat;
    assert.equal(Boolean(opened.aiPaused), paused);
    assert.equal(opened.unreadCount, 1, 'abrir no marca por sí solo como leído');
    await api(endpoint + '/read', { method: 'POST' });
    const reloaded = (await api(endpoint)).chat;
    assert.equal(reloaded.unreadCount, 0);
    assert.equal(Boolean(reloaded.aiPaused), paused);
    assert.equal(reloaded.aiControlRevision, opened.aiControlRevision);
  }
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await api('/api/control/audit'), auditBefore);

  const pause = await api(chatA + '/ai-pause', { method: 'POST', body: { paused: true } });
  assert.equal(pause.chat.aiPaused, true);
  await api(chatA + '/ai-pause', { method: 'POST', body: {}, status: 400 });
  await api(chatA + '/read', { method: 'POST' });
  assert.equal((await api(chatA)).chat.aiPaused, true);
  const resume = await api(chatA + '/ai-pause', { method: 'POST', body: { paused: false } });
  assert.equal(resume.chat.aiPaused, false);
  assert.ok(resume.chat.aiControlRevision > pause.chat.aiControlRevision);
  assert.equal((await api(chatB)).chat.aiPaused, true);
  assert.deepEqual(await snapshot(), before);

  await api('/api/config', { method: 'PUT', body: { botEnabled: false } });
  const disabled = await snapshot();
  await api(chatA + '/read', { method: 'POST' });
  await api(chatA);
  assert.equal(disabled.botEnabled, false);
  assert.deepEqual(await snapshot(), disabled);
});
