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

// 시즌 사슬: runs/season-NNN/ (season.json + legacy.json + pack.json) → 아카이브·유산 도감·계보도·전환 화면
const chain: unknown[] = [];
for (const name of existsSync(runs) ? readdirSync(runs).filter((d) => /^season-\d{3}$/.test(d)).sort() : []) {
  const dir = join(runs, name);
  const read = (f: string) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : null);
  try {
    const rec = read('season.json');
    if (!rec) continue;
    const pack = read('pack.json');
    const legacy = read('legacy.json');
    let finale: { headline: string; line: string; chapter?: { title: string; summary: string } } | null = null;
    if (existsSync(join(dir, 'log.json'))) {
      const log = JSON.parse(readFileSync(join(dir, 'log.json'), 'utf8')) as SeasonLog;
      const last = log.turns[log.turns.length - 1]!;
      const ch = [...log.turns].reverse().find((t) => t.chapter)?.chapter;
      finale = { headline: last.chronicle.headline, line: last.chronicle.line, ...(ch ? { chapter: { title: ch.title, summary: ch.summary } } : {}) };
    }
    chain.push({
      ...rec,
      dir: name,
      logPath: existsSync(join(dir, 'log.json')) ? `${name}/log.json` : null,
      visual: pack?.visual ?? null,
      intro: pack?.intro ?? null,
      factions: pack ? Object.fromEntries(pack.factions.map((f: { archetype: string; name: string }) => [f.archetype, { name: f.name, color: pack.palette.factions[f.archetype] }])) : null,
      modifiers: pack?.modifiers ?? [],
      legacy,
      finale,
    });
  } catch (e) {
    console.warn('skip', dir, (e as Error).message);
  }
}
writeFileSync(join(runs, 'index.json'), JSON.stringify({ seasons: entries, chain }, null, 2));
console.log(`runs/index.json: ${entries.length} logs, ${chain.length} seasons in chain`);
