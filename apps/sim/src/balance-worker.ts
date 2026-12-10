import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { runSeason } from '@tri-tide/agents';
import type { GameMetrics } from '@tri-tide/engine';
import { FACTIONS } from '@tri-tide/engine';
import { loadPack } from '@tri-tide/worldpacks';

export function runChunk(packId: string, seeds: number[]) {
  const pack = loadPack(packId);
  const games: GameMetrics[] = [];
  const crashes: { seed: number; error: string }[] = [];
  let loops = 0;
  const personalities: Record<string, { games: number; wins: number }> = {};
  for (const seed of seeds) {
    try {
      const r = runSeason({ pack, seed, collectLog: false });
      games.push(r.tracker.m);
      for (const f of FACTIONS) {
        const k = r.agents[f];
        personalities[k] ??= { games: 0, wins: 0 };
        personalities[k].games++;
        if (r.tracker.m.winner === f) personalities[k].wins++;
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('infinite loop')) loops++;
      crashes.push({ seed, error: msg + (e instanceof Error && e.stack ? '\n' + e.stack.split('\n').slice(1, 4).join('\n') : '') });
    }
  }
  return { games, crashes, loops, personalities };
}

if (!isMainThread && parentPort && workerData) {
  const { packId, seeds } = workerData as { packId: string; seeds: number[] };
  parentPort.postMessage(runChunk(packId, seeds));
}
