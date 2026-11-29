import { RUNTIME_DATA_DIR as DATA_DIR } from './env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'db', 'migrations');
export const CONTROL_AUDIT_PATH = path.join(DATA_DIR, 'control_audit.json');

let pool = null;
let dbReady = false;
let dbLastError = '';
let dbProvider = 'local_json';

// ==================== CRYPTO & PII PROTECTION (HMAC + AES-256-GCM) ====================

function deriveKey(envName, fallbackSalt) {
  const raw = String(process.env[envName] || '').trim();
  const seed = raw || `aula_prime_local_${fallbackSalt}_dev_key_v1`;
  return crypto.createHash('sha256').update(seed).digest();
}

export function normalizePhoneDigits(raw = '') {
  const digits = String(raw || '').split('@')[0].split(':')[0].replace(/[^\d]/g, '');
  if (digits.length === 9 && digits.startsWith('9')) return `51${digits}`;
  return digits;
}

export function extractLastFour(raw = '') {
  const digits = normalizePhoneDigits(raw);
  if (digits.length >= 4) return digits.slice(-4);
  return digits.padStart(4, '0');
}

export function maskPhonePartial(raw = '') {
  const digits = normalizePhoneDigits(raw);
  if (digits.length >= 6) return `*** *** ${digits.slice(-4)}`;
  return raw ? `*** ${extractLastFour(raw)}` : '****';
}

export function hmacPhoneBuffer(raw = '') {
  const normalized = normalizePhoneDigits(raw) || String(raw || '').trim().toLowerCase();
  const key = deriveKey('PHONE_HMAC_SECRET', 'phone_hmac');
  return crypto.createHmac('sha256', key).update(normalized).digest();
}

export function hmacOperationBuffer(txRef = '') {
  const normalized = String(txRef || '').trim().toUpperCase();
  const key = deriveKey('PHONE_HMAC_SECRET', 'op_hmac');
  return crypto.createHmac('sha256', key).update(normalized).digest();
}

export function encryptPiiBuffer(plainText = '') {
  const key = deriveKey('DATA_ENCRYPTION_KEY', 'pii_aes');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plainText || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]);
}

export function decryptPiiBuffer(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 28) return '';
  try {
    const key = deriveKey('DATA_ENCRYPTION_KEY', 'pii_aes');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

// ==================== NEON POSTGRES CONNECTION & MIGRATIONS ====================

export function isNeonConfigured() {
  const url = String(process.env.DATABASE_URL || '').trim();
  return Boolean(url && /^postgres(ql)?:\/\//i.test(url));
}

export function getDbStatus() {
  const url = String(process.env.DATABASE_URL || '').trim();
  const isNeonHost = /neon\.tech/i.test(url);
  return {
    configured: isNeonConfigured(),
    ready: dbReady,
    provider: dbReady ? (isNeonHost ? 'neon_postgres' : 'postgres') : dbProvider,
    lastError: dbLastError || ''
  };
}

export async function initDatabase({ connectionString = process.env.DATABASE_URL, migrate = true } = {}) {
  const url = String(connectionString || '').trim();
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) {
    dbReady = false;
    dbProvider = 'local_json';
    return { ok: true, connected: false, migrations: [], mode: 'local_json', message: 'DATABASE_URL no configurada; operando en modo local JSON.' };
  }

  try {
    const useSsl = !/localhost|127\.0\.0\.1/i.test(url) || /sslmode=require/i.test(url);
    pool = new Pool({
      connectionString: url,
      max: 8,
      idleTimeoutMillis: 25000,
      connectionTimeoutMillis: 10000,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {})
    });

    await pool.query('SELECT 1');
    const migrations = migrate ? (await runMigrations(pool)).applied : [];
    dbReady = true;
    dbLastError = '';
    dbProvider = /neon\.tech/i.test(url) ? 'neon_postgres' : 'postgres';
    const message = migrate ? `Conectado a ${dbProvider} y migraciones verificadas.` : `Conectado a ${dbProvider} para consulta.`;
    return { ok: true, connected: true, migrations, mode: dbProvider, message };
  } catch (err) {
    dbReady = false;
    dbLastError = err.message;
    dbProvider = 'local_json';
    console.error('⚠️ Error inicializando Postgres/Neon (continuando en respaldo local):', err.message);
    return { ok: false, connected: false, migrations: [], mode: 'local_json', error: err.message };
  }
}

export async function runMigrations(client = pool) {
  if (!client) return { ok: false, applied: [] };
  if (!fs.existsSync(MIGRATIONS_DIR)) return { ok: true, applied: [] };
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const applied = [];
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    await client.query(sql);
    applied.push(file);
  }
  return { ok: true, applied };
}

export async function dbQuery(sql, params = []) {
  if (!dbReady || !pool) return null;
  return pool.query(sql, params);
}

export async function closeDatabase() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
  dbReady = false;
}

// ==================== PERSISTENT CONTROL AUDIT LOG (NEON + LOCAL JSON) ====================

let cachedAudit = null;

function loadLocalControlAudit() {
  if (cachedAudit) return cachedAudit;
  try {
    if (fs.existsSync(CONTROL_AUDIT_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONTROL_AUDIT_PATH, 'utf8'));
      cachedAudit = Array.isArray(parsed) ? parsed : [];
      return cachedAudit;
    }
  } catch {
    // ignore
  }
  cachedAudit = [];
  return cachedAudit;
}

function saveLocalControlAudit(list) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${CONTROL_AUDIT_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list.slice(0, 400), null, 2), 'utf8');
    fs.renameSync(tmp, CONTROL_AUDIT_PATH);
  } catch {
    // ignore
  }
}

export function recordControlAudit({
  threadRef = '',
  actorRef = 'sistema',
  previousState = {},
  newState = {},
  reason = 'actualizacion_control'
} = {}) {
  const entry = {
    id: `ctrl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    threadRef: String(threadRef || ''),
    actorRef: String(actorRef || 'sistema'),
    previousState,
    newState,
    reason: String(reason || 'actualizacion_control'),
    changedAt: Date.now()
  };

  const list = loadLocalControlAudit();
  list.unshift(entry);
  if (list.length > 400) list.length = 400;
  saveLocalControlAudit(list);

  // Asynchronous non-blocking mirror to Neon Postgres if connected
  if (dbReady && pool) {
    pool
      .query(
        `INSERT INTO aula_prime.agent_control_audit (thread_ref, actor_ref, previous_state, new_state, reason)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)`,
        [entry.threadRef, entry.actorRef, JSON.stringify(previousState), JSON.stringify(newState), entry.reason]
      )
      .catch(() => {});
  }
  return entry;
}

export function listControlAudit(limit = 60) {
  return loadLocalControlAudit().slice(0, Math.max(1, Math.min(200, Number(limit) || 60)));
}

// ==================== NEON MIRROR HELPERS FOR ORDERS & KNOWLEDGE ====================

export async function syncContactAndThreadToNeon({ jid = '', phone = '', name = '', mode = 'auto', supportOpen = false, origin = 'directo', abVariant = null, crm = {} } = {}) {
  if (!dbReady || !pool || !jid) return null;
  try {
    const phoneSource = phone || jid;
    const phHmac = hmacPhoneBuffer(phoneSource);
    const phCipher = encryptPiiBuffer(normalizePhoneDigits(phoneSource) || phoneSource);
    const nameCipher = encryptPiiBuffer(name || '');
    const lastFour = extractLastFour(phoneSource);

    const cRes = await pool.query(
      `INSERT INTO aula_prime.contacts (phone_hmac, phone_ciphertext, display_name_ciphertext, last_four)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (phone_hmac) DO UPDATE
       SET display_name_ciphertext = EXCLUDED.display_name_ciphertext, updated_at = now()
       RETURNING id`,
      [phHmac, phCipher, nameCipher, lastFour]
    );
    const contactId = cRes.rows[0]?.id;
    if (!contactId) return null;

    const tRes = await pool.query(
      `INSERT INTO aula_prime.threads (contact_id, connector, remote_account, remote_thread, mode, support_open, origin, ab_variant, crm_json)
       VALUES ($1, 'baileys', 'primary', $2, $3, $4, $5, $6, $7::jsonb)
       ON CONFLICT (connector, remote_account, remote_thread) DO UPDATE
       SET mode = EXCLUDED.mode, support_open = EXCLUDED.support_open, origin = EXCLUDED.origin,
           ab_variant = COALESCE(aula_prime.threads.ab_variant, EXCLUDED.ab_variant),
           crm_json = EXCLUDED.crm_json, updated_at = now()
       RETURNING id`,
      [contactId, jid, mode === 'manual' ? 'manual' : 'auto', Boolean(supportOpen), origin || 'directo', abVariant, JSON.stringify(crm || {})]
    );
    return { contactId, threadId: tRes.rows[0]?.id || null };
  } catch {
    return null;
  }
}

export async function seedKnowledgeToNeon({ sources = [], pagesBySku = {} } = {}) {
  if (!dbReady || !pool) return { ok: false, reason: 'neon_not_connected', inserted: 0 };
  let inserted = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const src of sources) {
      const sRes = await client.query(
        `INSERT INTO aula_prime.knowledge_sources (sku, edition, sha256, storage_key, is_active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (sku, edition, sha256) DO UPDATE SET is_active = true
         RETURNING id`,
        [src.sku, src.edicion, src.sha256, src.ruta]
      );
      const sourceId = sRes.rows[0]?.id;
      if (!sourceId) continue;

      const pages = Array.isArray(pagesBySku[src.sku]) ? pagesBySku[src.sku] : [];
      for (const p of pages) {
        const method = ['capa_texto', 'ocr', 'revision_humana'].includes(p.metodo) ? p.metodo : 'capa_texto';
        const scope = p.approvedPreview ? 'approved_preview' : 'internal';
        await client.query(
          `INSERT INTO aula_prime.knowledge_fragments (source_id, page, part, method, access_scope, content)
           VALUES ($1, $2, 1, $3, $4, $5)
           ON CONFLICT (source_id, page, part) DO UPDATE SET content = EXCLUDED.content, access_scope = EXCLUDED.access_scope`,
          [sourceId, Number(p.pagina) || 1, method, scope, String(p.texto || '')]
        );
        inserted++;
      }
    }
    await client.query('COMMIT');
    return { ok: true, inserted };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return { ok: false, error: err.message, inserted };
  } finally {
    client.release();
  }
}

export async function searchKnowledgeInNeon({ query = '', allowedSkus = ['CAPI_LIBRO', 'CAPI_TARJETAS'], limit = 5 } = {}) {
  if (!dbReady || !pool || !String(query || '').trim()) return null;
  try {
    const res = await pool.query(
      `SELECT ks.sku, ks.edition, kf.page, kf.method, kf.access_scope, kf.content,
              ts_rank_cd(kf.searchable, plainto_tsquery('spanish', $1)) AS rank
       FROM aula_prime.knowledge_fragments kf
       JOIN aula_prime.knowledge_sources ks ON ks.id = kf.source_id
       WHERE ks.is_active = true
         AND ks.sku = ANY($2::text[])
         AND kf.searchable @@ plainto_tsquery('spanish', $1)
       ORDER BY rank DESC, kf.page ASC
       LIMIT $3`,
      [String(query).trim(), allowedSkus, Math.max(1, Math.min(8, Number(limit) || 5))]
    );
    return res.rows;
  } catch {
    return null;
  }
}
