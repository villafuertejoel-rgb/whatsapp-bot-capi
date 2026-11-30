import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { runMigrations } from '../src/db.js';
import {
  createSalesTelemetry, getAdAttribution, normalizeProviderTimestamp, summarizeAdSales, summarizeSalesLatency
} from '../src/sales-telemetry.js';

const day = Date.parse('2026-11-28T09:00:00-05:00');
const adId = '123456789';
const clickReference = 'fake_Click_Ref-1';
const jid = '51900000001@s.whatsapp.net';

async function withJournal(t, query) {
  const temporaryRoot = await fs.realpath(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(temporaryRoot, 'capi-telemetry-'));
  t.after(async () => {
    const resolved = await fs.realpath(directory);
    assert.equal(path.dirname(resolved), temporaryRoot);
    assert.match(path.basename(resolved), /^capi-telemetry-/);
    await fs.rm(resolved, { recursive: true, force: true });
  });
  return { directory, ...createSalesTelemetry({ directory, secret: 'testing-only', query, clock: () => day + 90000000 }) };
}

test('attribution consumes only structured Baileys click-to-ad context', () => {
  const ad = { sourceType: 'ad', sourceId: adId, ctwaClid: clickReference, sourceApp: 'facebook', mediaType: 2, automatedGreetingMessageShown: true };
  const inbound = (context) => ({ extendedTextMessage: { text: 'Abrí un enlace', contextInfo: context } });
  assert.deepEqual(getAdAttribution(inbound({ externalAdReply: ad })), {
    adId, clickReference, sourceApp: 'facebook', creative: 'video', greetingShown: true
  });
  assert.equal(getAdAttribution(inbound({ externalAdReply: ad, isForwarded: true })), null);
  assert.equal(getAdAttribution(inbound({ externalAdReply: { sourceType: 'post', sourceId: adId } })), null);
  assert.equal(getAdAttribution({ conversation: `Vengo de anuncio ${adId}` }), null);
  assert.equal(normalizeProviderTimestamp(day / 1000), day);
  assert.equal(normalizeProviderTimestamp({ toNumber: () => day / 1000 }), day);
  assert.equal(normalizeProviderTimestamp(undefined), null);
});

test('journal is redacted, survives re-open, and mirrors idempotent events', async (t) => {
  const remoteEvents = new Map();
  const telemetry = await withJournal(t, async (statement, params) => {
    if (statement.startsWith('INSERT')) remoteEvents.set(params[0], params[2]);
    if (statement.startsWith('SELECT')) return { rows: [...remoteEvents.values()].map((event) => ({ event })) };
  });
  const incoming = {
    kind: 'inbound', jid, messageId: 'private-provider-id', at: day, providerAt: day - 1000,
    origin: 'customer', text: 'https://private.example/customer-link', attribution: { adId, clickReference }
  };
  const recorded = telemetry.record(incoming);
  assert.equal(telemetry.record(incoming), null);
  telemetry.record({ kind: 'sent', jid, at: day + 30, messageId: 'outbound-id', origin: 'operator' });
  assert.equal(remoteEvents.size, 0);
  assert.deepEqual((await telemetry.read()).map((e) => e.origin), ['customer', 'operator']);
  assert.equal(remoteEvents.size, 2);
  const journal = await fs.readFile(path.join(telemetry.directory, 'sales_telemetry.jsonl'), 'utf8');
  for (const privateValue of [jid, incoming.messageId, incoming.text, clickReference]) {
    assert.equal(journal.includes(privateValue), false);
  }
  assert.equal(recorded.attribution.adId, adId);
  assert.equal(recorded.attribution.click.length, 64);
  assert.equal((await createSalesTelemetry({ directory: telemetry.directory, secret: 'testing-only', clock: () => day + 90000000 }).read()).length, 2);
});

test('Postgres migration and startup backfill preserve locally captured events once', async (t) => {
  const postgres = new PGlite();
  t.after(() => postgres.close());
  const query = (sql, params) => params?.length ? postgres.query(sql, params) : postgres.exec(sql);
  const client = { query };
  await runMigrations(client);
  await runMigrations(client);
  const local = await withJournal(t);
  local.record({ kind: 'connection', action: 'process_started', at: day });
  const connected = createSalesTelemetry({
    directory: local.directory, secret: 'testing-only', query, clock: () => day + 90000000
  });
  await connected.syncLocal();
  await connected.syncLocal();
  assert.equal((await postgres.query('SELECT id FROM aula_prime.sales_telemetry')).rows.length, 1);
  assert.equal((await connected.read())[0].action, 'process_started');
});

test('measure phases, retries, exclusion, and distinct provider ACK', async (t) => {
  const telemetry = await withJournal(t);
  const record = (kind, messageId, at, extra = {}) => telemetry.record({ kind, jid, messageId, at: day + at, ...extra });
  record('inbound', 'in', 2000, { providerAt: day });
  record('queued', 'in', 2200);
  record('processing', 'in', 7200);
  record('send_attempt', 'out-first', 7500, { attempt: 1, relatedMessageId: 'in' });
  record('send_failed', 'out-first', 7800, { attempt: 1, relatedMessageId: 'in', reason: 'provider_rate_limit' });
  record('send_attempt', 'out', 8100, { attempt: 2, relatedMessageId: 'in' });
  record('sent', 'out', 8400, { attempt: 2, relatedMessageId: 'in', origin: 'bot', action: 'intro' });
  telemetry.noteDelivery({ jid, messageId: 'out', at: day + 9300, providerAt: day + 9000 });
  assert.equal(telemetry.deliveryAt('out'), day + 9000);
  record('excluded', 'old', 10000, { reason: 'stale_provider_event' });
  const result = summarizeSalesLatency(await telemetry.read());
  assert.deepEqual(result.stages.receipt, { count: 1, p95Ms: 2000 });
  assert.deepEqual(result.stages.queue, { count: 1, p95Ms: 5000 });
  assert.deepEqual(result.stages.processing, { count: 1, p95Ms: 1200 });
  assert.deepEqual(result.stages.fixedFirstSend, { count: 1, p95Ms: 6400 });
  assert.deepEqual(result.stages.delivery, { count: 1, p95Ms: 900 });
  assert.deepEqual(result.stages.providerDelivery, { count: 1, p95Ms: 600 });
  assert.deepEqual(result.exclusions, { stale_provider_event: 1 });
  assert.equal(result.attempts, 2);
  assert.equal(result.failures, 1);
});

test('only a linked checkout contributes a unique verified payment per SKU and cohort', async (t) => {
  const { record, read } = await withJournal(t);
  const emit = (kind, messageId, elapsed, extra = {}) => record({ kind, jid, messageId, at: day + elapsed, ...extra });
  emit('inbound', 'first', 0, { attribution: { adId, clickReference } });
  emit('sent', 'sample_reply', 20, { action: 'samples', origin: 'bot', relatedMessageId: 'first' });
  emit('delivered', 'sample_reply', 25);
  emit('inbound', 'buyer', 30);
  emit('payment_requested', 'book', 40, { relatedMessageId: 'buyer' });
  emit('payment_confirmed', 'book', 45, { sku: 'LIBRO_CAPI', amountCents: 1000, origin: 'operator' });
  emit('payment_confirmed', 'book', 46, { sku: 'LIBRO_CAPI', amountCents: 1000, origin: 'bot' });
  emit('sent', 'book-delivery', 60, { action: 'order_delivery', origin: 'bot', relatedMessageId: 'book' });
  emit('delivered', 'book-delivery', 80);
  emit('payment_confirmed', 'maps', 90, { sku: 'MAPAS_CAPI', amountCents: 600, origin: 'operator' });
  emit('payment_reversed', 'maps', 100, { sku: 'MAPAS_CAPI', amountCents: 600, origin: 'operator' });
  const events = await read();
  const costs = { [`${adId}:2026-11-28`]: 750 };
  const result = summarizeAdSales(events, { cohortCosts: costs });
  assert.deepEqual(result.cohorts[0], {
    adId, date: '2026-11-28', libroOrders: 1, mapasOrders: 0, libroRevenueCents: 1000, mapasRevenueCents: 0,
    leads: 1, repliedLeads: 1, sampledLeads: 1, requestedOrders: 1, deliveredOrders: 1,
    firstDeliveredLeads: 1, returnedLeads: 1,
    diagnostics: { withoutSend: 0, withoutAck: 0, noReplyAfterAck: 0, delayed: 0, manual: 0, failedAttachment: 0 },
    revenueCents: 1000, reversedCents: 0, netRevenueCents: 1000, costCents: 750, contributionCents: 250,
    costPerBuyerCents: 750, returnOnSpend: 1000 / 750
  });
  assert.deepEqual(result.unattributed, { libroOrders: 0, mapasOrders: 1, revenueCents: 600, reversedCents: 600, netRevenueCents: 0 });
});
