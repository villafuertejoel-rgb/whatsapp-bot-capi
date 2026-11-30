import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_PATH = path.resolve(__dirname, '..', '.env');
const simulationDirectory = process.env.AULA_PRIME_SIMULATION_DATA_DIR;
export const PROJECT_DATA_DIR = path.resolve(__dirname, '..', 'data');

let loaded = false;

export function loadLocalEnv() {
  if (loaded) return;
  loaded = true;
  if (simulationDirectory) return;
  if (!fs.existsSync(ENV_PATH)) return;
  try {
    const raw = fs.readFileSync(ENV_PATH, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore malformed local .env
  }
}

loadLocalEnv();

export const PERSISTENT_ROOT = !simulationDirectory && process.env.AULA_PRIME_PERSISTENT_ROOT?.trim()
  ? path.resolve(process.env.AULA_PRIME_PERSISTENT_ROOT.trim())
  : '';

if (PERSISTENT_ROOT && !fs.statSync(PERSISTENT_ROOT, { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error('AULA_PRIME_PERSISTENT_ROOT debe apuntar a un volumen montado y existente.');
}

export const RUNTIME_DATA_DIR = simulationDirectory ? path.resolve(simulationDirectory)
  : PERSISTENT_ROOT ? path.join(PERSISTENT_ROOT, 'data') : PROJECT_DATA_DIR;
export const RUNTIME_AUTH_DIR = simulationDirectory ? path.join(RUNTIME_DATA_DIR, 'auth_info_baileys')
  : path.join(PERSISTENT_ROOT || path.dirname(PROJECT_DATA_DIR), 'auth_info_baileys');
