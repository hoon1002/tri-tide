import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { BalanceReport } from '@tri-tide/engine';
import { summarize } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import type { ChunkResult } from './balance-worker.js';
import { runChunk } from './balance-worker.js';

export interface BalanceRun {
  report: BalanceReport;
  crashes: { seed: number; error: string }[];
  seconds: number;
}

/** 몬테카를로 밸런스: 시드를 워커에 나눠 돌리고 합친다 */
export async function runBalance(pack: string | WorldPack, n: number, start = 1, workers = Math.max(1, cpus().length - 1)): Promise<BalanceRun> {
  const t0 = performance.now();
  const seeds = Array.from({ length: n }, (_, i) => start + i);
  const w = Math.max(1, Math.min(workers, 16, n));
  let parts: ChunkResult[];
  if (w === 1) parts = [runChunk(pack, seeds)];
  else {
    const chunks: number[][] = Array.from({ length: w }, () => []);
    seeds.forEach((s, i) => chunks[i % w]!.push(s));
    parts = await Promise.all(
      chunks.map(
        (chunk) =>
          new Promise<ChunkResult>((res, rej) => {
            const wk = new Worker(new URL('./balance-worker.ts', import.meta.url), { workerData: { pack, seeds: chunk }, execArgv: ['--import', 'tsx'] });
            wk.once('message', (m: ChunkResult) => (res(m), void wk.terminate()));
            wk.once('error', rej);
          }),
      ),
    );
  }
  const games = parts.flatMap((p) => p.games).sort((a, b) => a.seed - b.seed);
  const crashes = parts.flatMap((p) => p.crashes);
  const loops = parts.reduce((a, p) => a + p.loops, 0);
  const report = summarize(games, crashes.length, loops);
  const pers: Record<string, { games: number; wins: number }> = {};
  for (const p of parts)
    for (const [k, v] of Object.entries(p.personalities)) {
      pers[k] ??= { games: 0, wins: 0 };
      pers[k].games += v.games;
      pers[k].wins += v.wins;
    }
  report.winRateByPersonality = Object.fromEntries(Object.entries(pers).map(([k, v]) => [k, Math.round((v.wins / Math.max(1, v.games)) * 1000) / 1000]));
  return { report, crashes, seconds: (performance.now() - t0) / 1000 };
}
