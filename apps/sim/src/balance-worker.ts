import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { runSeason } from '@tri-tide/agents';
import type { GameMetrics } from '@tri-tide/engine';
import { FACTIONS } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import { loadPack, validatePack } from '@tri-tide/worldpacks';

export type ChunkResult = { games: GameMetrics[]; crashes: { seed: number; error: string }[]; loops: number; personalities: Record<string, { games: number; wins: number }> };

/** pack: 팩 id 또는 (생성기가 막 만든) 팩 객체. 객체도 다시 검증한다 */
export function runChunk(packOrId: string | WorldPack, seeds: number[]): ChunkResult {
  let pack: WorldPack;
  if (typeof packOrId === 'string') pack = loadPack(packOrId);
  else {
    const v = validatePack(packOrId);
    if (!v.ok) throw new Error(`invalid pack: ${v.errors.join('; ')}`);
    pack = v.pack;
  }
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
  const { pack, seeds } = workerData as { pack: string | WorldPack; seeds: number[] };
  parentPort.postMessage(runChunk(pack, seeds));
}
