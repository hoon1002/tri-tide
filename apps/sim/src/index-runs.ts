// runs/ 아래 log.json 목록을 runs/index.json 으로 정리한다 (뷰어의 로그 선택/시즌 아카이브용)
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { SeasonLog } from '@tri-tide/engine';

const root = resolve(import.meta.dirname, '../../..');
const runs = join(root, 'runs');
const entries: unknown[] = [];
function walk(dir: string, depth: number) {
  if (depth > 3 || !existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, depth + 1);
    else if (name === 'log.json') {
      try {
        const log = JSON.parse(readFileSync(p, 'utf8')) as SeasonLog;
        const highlights = log.turns
          .filter((t) => t.chronicle.highlight >= 7)
          .sort((a, b) => b.chronicle.highlight - a.chronicle.highlight || a.turn - b.turn)
          .slice(0, 3)
          .map((t) => ({ turn: t.turn, headline: t.chronicle.headline }));
        entries.push({
          path: relative(runs, p).split('\\').join('/'),
          seasonId: log.meta.seasonId,
          number: log.meta.number,
          packId: log.meta.packId,
          packName: log.meta.skin?.packName ?? log.meta.packId,
          seed: log.meta.seed,
          mode: log.meta.mode,
          createdAt: log.meta.createdAt,
          turns: log.turns.length,
          ending: log.ending,
          winnerName: log.ending.winner ? (log.meta.skin?.factions[log.ending.winner].name ?? log.ending.winner) : null,
          highlights,
        });
      } catch (e) {
        console.warn('skip', p, (e as Error).message);
      }
    }
  }
}
walk(runs, 0);
writeFileSync(join(runs, 'index.json'), JSON.stringify({ seasons: entries }, null, 2));
console.log(`runs/index.json: ${entries.length} logs`);
