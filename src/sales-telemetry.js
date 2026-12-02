import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dbQuery } from './db.js';
import { RUNTIME_DATA_DIR as DATA_DIR } from './env.js';
const KINDS = new Set([
  'inbound', 'outbound_observed', 'queued', 'processing', 'excluded',
  'send_attempt', 'sent', 'send_failed', 'delivered', 'payment_requested',
  'receipt_received', 'payment_confirmed', 'payment_reversed', 'delivery_sent', 'connection'
]);
const ORIGINS = new Set(['customer', 'bot', 'operator', 'unknown', 'provider']);
const FIXED_ACTIONS = new Set([
  'intro', 'welcome', 'info', 'price', 'samples', 'payment', 'payment_details',
  'order_status', 'receipt_acknowledgment', 'audio', 'callback_request',
  'web_duda', 'web_yape', 'web_disambiguate'
]);
const DAY_MS = 24 * 60 * 60 * 1000;
const LIMA_OFFSET = 5 * 60 * 60 * 1000;

function identifier(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,1600}$/.test(value) ? value : null;
}

function eventLabel(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : null;
}

function timestamp(value) {
  const n = typeof value === 'number' ? value : Number(value?.toNumber?.() ?? value);
  return Number.isSafeInteger(n) && n > 0 && n < 8.64e15 ? n : null;
}

export function normalizeProviderTimestamp(value) {
  const n = timestamp(value);
  return n && n < 1e12 ? n * 1000 : n;
}

export function getAdAttribution(message) {
  for (const content of Object.values(message || {})) {
    const context = content?.contextInfo;
    const ad = context?.externalAdReply;
    if (!ad || context.isForwarded || Number(context.forwardingScore || 0) > 0) continue;
    const clickReference = identifier(ad.ctwaClid);
    const sourceType = String(ad.sourceType || '').toLowerCase();
    const explicitAd = sourceType === 'ad' || (Object.hasOwn(ad, 'adType') && ad.adType === 0);
    if (!explicitAd && !clickReference) continue;
    const adId = explicitAd && typeof ad.sourceId === 'string' && /^\d{5,30}$/.test(ad.sourceId) ? ad.sourceId : null;
    if (!adId && !clickReference) continue;
    const sourceApp = String(ad.sourceApp || '').toLowerCase();
    return {
      adId,
      clickReference,
      sourceApp: ['facebook', 'instagram', 'fb', 'ig'].includes(sourceApp) ? sourceApp : null,
      creative: ({ 1: 'image', 2: 'video' })[ad.mediaType] || null,
      greetingShown: ad.automatedGreetingMessageShown === true
    };
  }
  return null;
}

export function createSalesTelemetry({ directory = DATA_DIR, secret, query, clock = Date.now } = {}) {
  const journal = path.join(directory, 'sales_telemetry.jsonl');
  const keyFile = path.join(directory, '.sales_telemetry_key');
  let key = secret || null;
  let warned = false;
  const pending = new Set();
  const seen = new Set();
  const earlyDelivery = new Map();

  function fingerprint(label, value) {
    if (!value) return null;
    if (!key) {
      key = process.env.PHONE_HMAC_SECRET || null;
      if (!key) {
        fs.mkdirSync(directory, { recursive: true });
        try {
          fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
        key = fs.readFileSync(keyFile, 'utf8').trim();
      }
    }
    return crypto.createHmac('sha256', key).update(label).update('\0').update(String(value)).digest('hex');
  }

  function settle(promise) {
    if (!promise) return;
    pending.add(promise);
    void promise.catch(() => {
      if (!warned) console.warn('No se pudo guardar telemetría de ventas en Postgres.');
      warned = true;
    }).finally(() => pending.delete(promise));
  }

  function record(input = {}) {
    if (!KINDS.has(input.kind)) return null;
    let event;
    try {
      const time = timestamp(input.at) || clock();
      const chat = fingerprint('chat', input.jid);
      const message = fingerprint('message', input.messageId);
      const related = fingerprint('message', input.relatedMessageId);
      const action = eventLabel(input.action);
      const reason = eventLabel(input.reason);
      const attempt = Number.isSafeInteger(input.attempt) && input.attempt > 0 ? input.attempt : null;
      const ad = input.attribution;
      const adId = typeof ad?.adId === 'string' && /^\d{5,30}$/.test(ad.adId) ? ad.adId : null;
      const click = fingerprint('click', identifier(ad?.clickReference));
      const sourceApp = ['facebook', 'instagram', 'fb', 'ig'].includes(ad?.sourceApp) ? ad.sourceApp : null;
      const args = [input.kind, chat, message, related, action, attempt, reason, message || related ? null : time];
      // Deduplicate provider redelivery and retry observations with the same identifier.
      const id = fingerprint('event', JSON.stringify(args));
      if (seen.has(id)) return null;
      event = {
        id, kind: input.kind, at: time, chat, message, related, action, reason, attempt,
        providerAt: timestamp(input.providerAt),
        origin: ORIGINS.has(input.origin) ? input.origin : null,
        sku: ['LIBRO_CAPI', 'MAPAS_CAPI', 'PACK_WEB', 'CAPI_LIBRO', 'CAPI_MAPAS'].includes(input.sku) ? input.sku : null,
        amountCents: Number.isSafeInteger(input.amountCents) && input.amountCents > 0 ? input.amountCents : null,
        attribution: adId || click ? { adId, click, sourceApp } : null
      };
    } catch {
      if (!warned) console.warn('No se pudo preparar telemetría de ventas.');
      warned = true;
      return null;
    }
    try {
      fs.mkdirSync(directory, { recursive: true });
      fs.appendFileSync(journal, `${JSON.stringify(event)}\n`, { encoding: 'utf8', mode: 0o600 });
      seen.add(event.id);
      if (seen.size > 16000) seen.delete(seen.values().next().value);
    } catch {
      if (!warned) console.warn('No se pudo guardar telemetría local de ventas.');
      warned = true;
    }
    if (query) {
      settle(Promise.resolve().then(() => query(
        'INSERT INTO aula_prime.sales_telemetry (id, event_at, event) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
        [event.id, new Date(event.at), event]
      )));
    }
    return event;
  }

  function noteDelivery({ jid, messageId, at, providerAt } = {}) {
    if (!messageId) return null;
    const observed = record({ kind: 'delivered', jid, messageId, at, providerAt, origin: 'provider' });
    if (observed) {
      earlyDelivery.set(observed.message, observed.providerAt || observed.at);
      if (earlyDelivery.size > 2000) earlyDelivery.delete(earlyDelivery.keys().next().value);
    }
    return observed;
  }

  function readJournal(from, through) {
    const events = [];
    try {
      for (const line of fs.readFileSync(journal, 'utf8').split('\n')) {
        if (!line) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.id && event.at >= from && event.at <= through) events.push(event);
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !warned) {
        console.warn('No se pudo leer telemetría local de ventas.');
        warned = true;
      }
    }
    return events;
  }

  async function syncLocal() {
    if (!query) return;
    const events = readJournal(0, clock());
    for (let i = 0; i < events.length; i += 500) {
      await query(
        `INSERT INTO aula_prime.sales_telemetry (id, event_at, event)
         SELECT item->>'id', to_timestamp((item->>'at')::double precision / 1000), item
         FROM jsonb_array_elements($1::jsonb) AS local_events(item)
         ON CONFLICT (id) DO NOTHING`,
        [JSON.stringify(events.slice(i, i + 500))]
      );
    }
  }

  async function read({ from = 0, through = clock() } = {}) {
    await Promise.allSettled([...pending]);
    const events = new Map();
    if (query) {
      try {
        const result = await query(
          'SELECT event FROM aula_prime.sales_telemetry WHERE event_at >= $1 AND event_at <= $2 ORDER BY event_at',
          [new Date(from), new Date(through)]
        );
        for (const row of result?.rows || []) events.set(row.event.id, row.event);
      } catch {
        if (!warned) console.warn('No se pudo leer telemetría de ventas de Postgres.');
        warned = true;
      }
    }
    for (const event of readJournal(from, through)) {
      if (!events.has(event.id)) events.set(event.id, event);
    }
    return [...events.values()].sort((a, b) => a.at - b.at);
  }

  return {
    record, read, syncLocal, noteDelivery,
    messageKey: (messageId) => fingerprint('message', messageId),
    deliveryAt: (messageId) => earlyDelivery.get(fingerprint('message', messageId)) || null
  };
}

const telemetry = createSalesTelemetry({ query: dbQuery });
export const recordSalesEvent = telemetry.record;
export const readSalesEvents = telemetry.read;
export const syncLocalSalesEvents = telemetry.syncLocal;
export const recordSalesDelivery = telemetry.noteDelivery;
export const getObservedDeliveryAt = telemetry.deliveryAt;
export const getSalesOrderEventKey = telemetry.messageKey;

function limaDate(at) {
  return new Date(at - LIMA_OFFSET).toISOString().slice(0, 10);
}

function percentile95(values) {
  values.sort((a, b) => a - b);
  return values.length ? values[Math.ceil(values.length * 0.95) - 1] : null;
}

function countDuration(collection, start, end) {
  if (start != null && end != null && end >= start) collection.push(end - start);
}

export function summarizeSalesLatency(events) {
  const incoming = new Map();
  const sent = new Map();
  const delivery = new Map();
  const stages = { receipt: [], queue: [], processing: [], firstSend: [], fixedFirstSend: [], delivery: [], providerDelivery: [] };
  const exclusions = {};
  let attempts = 0;
  let failures = 0;
  for (const event of events) {
    if (event.kind === 'inbound' || event.kind === 'queued' || event.kind === 'processing') {
      if (!event.message) continue;
      const phases = incoming.get(event.message) || {};
      phases[event.kind] ??= event.at;
      if (event.kind === 'inbound') phases.providerAt ??= event.providerAt;
      incoming.set(event.message, phases);
    }
    if (event.kind === 'sent') {
      if (event.related && event.origin === 'bot' && !sent.has(event.related)) sent.set(event.related, event);
      if (event.message) {
        const pair = delivery.get(event.message) || {};
        pair.sent ??= event.at;
        delivery.set(event.message, pair);
      }
    }
    if (event.kind === 'delivered' && event.message) {
      const pair = delivery.get(event.message) || {};
      pair.delivered ??= event.at;
      pair.providerDelivered ??= event.providerAt;
      delivery.set(event.message, pair);
    }
    if (event.kind === 'send_attempt') attempts += 1;
    if (event.kind === 'send_failed') failures += 1;
    if (event.kind === 'excluded' && event.reason) exclusions[event.reason] = (exclusions[event.reason] || 0) + 1;
  }
  for (const [id, phases] of incoming) {
    countDuration(stages.receipt, phases.providerAt, phases.inbound);
    countDuration(stages.queue, phases.queued, phases.processing);
    const reply = sent.get(id);
    if (reply) {
      countDuration(stages.processing, phases.processing, reply.at);
      countDuration(stages.firstSend, phases.inbound, reply.at);
      if (FIXED_ACTIONS.has(reply.action)) countDuration(stages.fixedFirstSend, phases.inbound, reply.at);
    }
  }
  for (const { sent: sentAt, delivered, providerDelivered } of delivery.values()) {
    countDuration(stages.delivery, sentAt, delivered);
    countDuration(stages.providerDelivery, sentAt, providerDelivered);
  }
  return {
    stages: Object.fromEntries(Object.entries(stages).map(([label, values]) => [label, { count: values.length, p95Ms: percentile95(values) }])),
    exclusions,
    attempts,
    failures
  };
}

export function summarizeAdSales(events, { from = 0, through = Infinity, cohortCosts = {}, orderReferences = [] } = {}) {
  const latest = new Map();
  const orderAttribution = new Map();
  const customerMessages = new Map();
  const providerOrders = new Map();
  const firstReplies = new Map();
  const firstReplyIds = new Map();
  const firstDeliveryByLead = new Map();
  const countedOrders = new Set();
  const countedReversals = new Set();
  const relevantCohorts = new Set();
  const cohorts = new Map();
  const unattributed = { libroOrders: 0, mapasOrders: 0, revenueCents: 0, reversedCents: 0 };
  const inRange = (at) => at >= from && at <= through;

  function cohort(touch, relevant = true) {
    const date = limaDate(touch.providerAt || touch.at);
    const key = `${touch.attribution.adId}:${date}`;
    if (relevant) relevantCohorts.add(key);
    if (!cohorts.has(key)) {
      cohorts.set(key, {
        adId: touch.attribution.adId, date, leads: new Set(),
        replied: new Set(), firstDelivered: new Set(), returned: new Set(), sampled: new Set(), requested: new Set(), delivered: new Set(),
        delayed: new Set(), manual: new Set(), failedAttachment: new Set(), buyers: new Set(),
        libroOrders: 0, mapasOrders: 0, libroRevenueCents: 0, mapasRevenueCents: 0, reversedCents: 0
      });
    }
    return { value: cohorts.get(key), key };
  }

  for (const event of events) {
    if (event.kind === 'inbound' && event.attribution && event.chat) {
      // Preserve a click-only touch. It cannot be assigned to an ad, and it
      // supersedes any earlier identifiable ad during the active conversation.
      latest.set(event.chat, event);
      if (event.attribution.adId) cohort(event, inRange(event.at)).value.leads.add(event.chat);
    }
    if (event.kind === 'inbound' && event.message) {
      const touch = latest.get(event.chat);
      if (touch && event.at - touch.at <= DAY_MS) customerMessages.set(event.message, touch);
      if (touch?.attribution.adId && inRange(event.at)) {
        const { key, value } = cohort(touch);
        const deliveredAt = firstDeliveryByLead.get(key + ':' + event.chat);
        if (deliveredAt && event.at > deliveredAt) value.returned.add(event.chat);
      }
    }
    if (event.kind === 'payment_requested' && event.message && event.related && !orderAttribution.has(event.message)) {
      const touch = customerMessages.get(event.related);
      if (touch && event.chat === touch.chat && event.at - touch.at <= DAY_MS) {
        orderAttribution.set(event.message, touch);
        if (touch.attribution.adId && inRange(event.at)) cohort(touch).value.requested.add(event.message);
      }
    }
    if (event.kind === 'sent' && event.origin === 'bot') {
      const touch = customerMessages.get(event.related);
      if (touch?.attribution.adId && inRange(event.at)) {
        const { key, value } = cohort(touch);
        const lead = key + ':' + touch.chat;
        value.replied.add(touch.chat);
        if (!firstReplies.has(lead) && event.message) {
          firstReplies.set(lead, event.message);
          firstReplyIds.set(event.message, { value, chat: touch.chat, lead });
          if (event.at - (touch.providerAt || touch.at) >= 60_000) value.delayed.add(touch.chat);
        }
        if (event.action === 'samples' || event.action === 'sample') value.sampled.add(touch.chat);
      }
      if (event.action === 'order_delivery' && event.message && event.related) {
        providerOrders.set(event.message, event.related);
      }
    }
    if (event.kind === 'delivered' && inRange(event.at)) {
      const first = firstReplyIds.get(event.message);
      if (first) {
        first.value.firstDelivered.add(first.chat);
        if (!firstDeliveryByLead.has(first.lead)) firstDeliveryByLead.set(first.lead, event.at);
      }
    }
    const directTouch = latest.get(event.chat);
    if (directTouch?.attribution.adId && inRange(event.at) && event.at - directTouch.at <= DAY_MS) {
      if (event.kind === 'sent' && event.origin === 'operator') cohort(directTouch).value.manual.add(event.chat);
      if (event.kind === 'send_failed' && ['samples', 'cards', 'follow_up_video'].includes(event.action)) {
        cohort(directTouch).value.failedAttachment.add(event.chat);
      }
    }
    const confirmed = event.kind === 'payment_confirmed';
    if ((!confirmed && event.kind !== 'payment_reversed') || !event.message || !event.amountCents || !event.sku || !inRange(event.at)) continue;
    const recorded = confirmed ? countedOrders : countedReversals;
    if (recorded.has(event.message)) continue;
    recorded.add(event.message);
    const touch = orderAttribution.get(event.message);
    if (!confirmed) {
      const totals = touch?.attribution?.adId ? cohort(touch).value : unattributed;
      totals.reversedCents += event.amountCents;
      continue;
    }
    const maps = ['MAPAS_CAPI', 'CAPI_MAPAS'].includes(event.sku);
    if (!touch?.attribution?.adId) {
      unattributed[maps ? 'mapasOrders' : 'libroOrders'] += 1;
      unattributed.revenueCents += event.amountCents;
      continue;
    }
    const { value } = cohort(touch);
    value.leads.add(touch.chat);
    value.buyers.add(touch.chat);
    value[maps ? 'mapasOrders' : 'libroOrders'] += 1;
    value[maps ? 'mapasRevenueCents' : 'libroRevenueCents'] += event.amountCents;
  }
  for (const event of events) {
    if (event.kind !== 'delivered' || !inRange(event.at)) continue;
    const order = providerOrders.get(event.message);
    const touch = orderAttribution.get(order);
    if (touch?.attribution.adId) cohort(touch).value.delivered.add(order);
  }

  return {
    ...(orderReferences.length ? {
      orderAds: Object.fromEntries(orderReferences.flatMap(([orderId, eventId]) => {
        const touch = orderAttribution.get(eventId);
        return touch?.attribution.adId ? [[orderId, touch.attribution.adId]] : [];
      }))
    } : {}),
    cohorts: [...cohorts.entries()].filter(([key]) => relevantCohorts.has(key)).map(([key, entry]) => {
      const { leads, replied, firstDelivered, returned, sampled, requested, delivered, delayed, manual, failedAttachment, buyers, ...values } = entry;
      const revenueCents = values.libroRevenueCents + values.mapasRevenueCents;
      const netRevenueCents = revenueCents - values.reversedCents;
      const costs = cohortCosts[key];
      const costsKnown = Number.isSafeInteger(costs) && costs >= 0;
      return {
        ...values, leads: leads.size, repliedLeads: replied.size, sampledLeads: sampled.size,
        firstDeliveredLeads: firstDelivered.size, returnedLeads: returned.size,
        diagnostics: {
          withoutSend: Math.max(0, leads.size - replied.size),
          withoutAck: Math.max(0, replied.size - firstDelivered.size),
          noReplyAfterAck: Math.max(0, firstDelivered.size - returned.size),
          delayed: delayed.size, manual: manual.size, failedAttachment: failedAttachment.size
        },
        requestedOrders: requested.size, deliveredOrders: delivered.size, revenueCents, netRevenueCents,
        costCents: costsKnown ? costs : null, contributionCents: costsKnown ? netRevenueCents - costs : null,
        costPerBuyerCents: costsKnown && buyers.size ? Math.round(costs / buyers.size) : null,
        returnOnSpend: costsKnown && costs > 0 && revenueCents > 0 ? netRevenueCents / costs : null
      };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.adId.localeCompare(b.adId)),
    unattributed: { ...unattributed, netRevenueCents: unattributed.revenueCents - unattributed.reversedCents }
  };
}
