import process from 'node:process';
import fs from 'node:fs';
import { closeDatabase, initDatabase } from '../src/db.js';
import { readSalesEvents, summarizeAdSales, summarizeSalesLatency } from '../src/sales-telemetry.js';

function dateArgument(name, fallback, endOfDay = false) {
  const flag = process.argv.indexOf(name);
  if (flag < 0) return fallback;
  const date = process.argv[flag + 1] || '';
  const clock = endOfDay ? '23:59:59.999' : '00:00:00.000';
  const time = Date.parse(`${date}T${clock}-05:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time)
      || new Date(time - 5 * 3600 * 1000).toISOString().slice(0, 10) !== date) {
    throw new Error(`Fecha inválida en ${name}. Usa AAAA-MM-DD (Lima).`);
  }
  return time;
}

async function run() {
  const from = dateArgument('--desde', 0);
  const through = dateArgument('--hasta', Date.now(), true);
  if (from > through) throw new Error('La fecha inicial supera la fecha final.');
  if (process.argv.includes('--neon')) {
    const result = await initDatabase({ migrate: false });
    if (!result.connected) throw new Error('Postgres no está disponible en este entorno.');
  }
  const summary = process.argv.includes('--resumen');
  const events = await readSalesEvents({ from: summary ? 0 : from, through });
  const inPeriod = events.filter((event) => event.at >= from);
  if (summary) {
    const costFlag = process.argv.indexOf('--costos');
    const cohortCosts = costFlag === -1 ? {} : JSON.parse(fs.readFileSync(process.argv[costFlag + 1], 'utf8'));
    const result = {
      attribution: summarizeAdSales(events, { from, through, cohortCosts }),
      latency: summarizeSalesLatency(inPeriod)
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    for (const event of inPeriod) process.stdout.write(`${JSON.stringify(event)}\n`);
  }
}

try {
  await run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
