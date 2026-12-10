import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { GameMetrics } from '@tri-tide/engine';
import { FACTIONS, METRIC_DEFINITIONS, checkTargets, summarize } from '@tri-tide/engine';
import { loadPack } from '@tri-tide/worldpacks';
import { num, parseArgs } from './args.js';
import { runChunk } from './balance-worker.js';

const args = parseArgs(process.argv.slice(2));
const packId = typeof args.pack === 'string' ? args.pack : 'archipelago-01';
const n = num(args.n, 1000);
const start = num(args['seed-start'], 1);
const workers = Math.max(1, Math.min(num(args.workers, Math.max(1, cpus().length - 1)), 16));
loadPack(packId); // 검증

type ChunkResult = { games: GameMetrics[]; crashes: { seed: number; error: string }[]; loops: number; personalities: Record<string, { games: number; wins: number }> };

async function runParallel(): Promise<ChunkResult[]> {
  const seeds = Array.from({ length: n }, (_, i) => start + i);
  if (workers === 1) return [runChunk(packId, seeds)];
  const chunks: number[][] = Array.from({ length: workers }, () => []);
  seeds.forEach((s, i) => chunks[i % workers]!.push(s));
  return Promise.all(
    chunks.map(
      (chunk) =>
        new Promise<ChunkResult>((res, rej) => {
          const w = new Worker(new URL('./balance-worker.ts', import.meta.url), { workerData: { packId, seeds: chunk }, execArgv: ['--import', 'tsx'] });
          w.once('message', res);
          w.once('error', rej);
        }),
    ),
  );
}

const t0 = performance.now();
const parts = await runParallel();
const games = parts.flatMap((p) => p.games).sort((a, b) => a.seed - b.seed);
const crashes = parts.flatMap((p) => p.crashes);
const loops = parts.reduce((a, p) => a + p.loops, 0);
const rep = summarize(games, crashes.length, loops);
const pers: Record<string, { games: number; wins: number }> = {};
for (const p of parts) for (const [k, v] of Object.entries(p.personalities)) {
  pers[k] ??= { games: 0, wins: 0 };
  pers[k].games += v.games;
  pers[k].wins += v.wins;
}
rep.winRateByPersonality = Object.fromEntries(Object.entries(pers).map(([k, v]) => [k, Math.round((v.wins / Math.max(1, v.games)) * 1000) / 1000]));
const secs = (performance.now() - t0) / 1000;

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
