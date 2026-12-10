import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { FACTIONS, METRIC_DEFINITIONS, checkTargets } from '@tri-tide/engine';
import { loadPack } from '@tri-tide/worldpacks';
import { num, parseArgs } from './args.js';
import { runBalance } from './balance-lib.js';

const args = parseArgs(process.argv.slice(2));
const packId = typeof args.pack === 'string' ? args.pack : 'archipelago-01';
const n = num(args.n, 1000);
const start = num(args['seed-start'], 1);
const workers = Math.max(1, Math.min(num(args.workers, Math.max(1, cpus().length - 1)), 16));
loadPack(packId); // 검증

const { report: rep, crashes, seconds: secs } = await runBalance(packId, n, start, workers);

const rows = checkTargets(rep);
console.log(`\n=== Tri-Tide balance · pack ${packId} · ${n} seeds (${start}..${start + n - 1}) · ${secs.toFixed(1)}s, ${workers} workers ===\n`);
console.table(rows.map((r) => ({ metric: r.name, value: r.value, target: r.target, ok: r.ok ? '✔' : '✘' })));
console.log('endings:', rep.endings, ' draw rate:', rep.drawRate);
console.log('length:', rep.length);
console.log('win rate by personality:', rep.winRateByPersonality);
console.log('extra drama:', { defections: rep.drama.defections, assassinations: rep.drama.assassinationsPerGame, capitalFalls: rep.drama.capitalFallsPerGame, prayers: rep.drama.prayersPerGame });
if (crashes.length) console.log('crashes (first 5):', crashes.slice(0, 5));

const root = resolve(import.meta.dirname, '../../..');
mkdirSync(join(root, 'runs'), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = join(root, 'runs', `balance-${stamp}.json`);
writeFileSync(
  file,
  JSON.stringify({ packId, n, seedStart: start, seconds: secs, report: rep, targets: rows, definitions: METRIC_DEFINITIONS, crashes, factions: FACTIONS }, null, 2),
);
console.log(`\nreport → ${file}`);
