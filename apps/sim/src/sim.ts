import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runSeason } from '@tri-tide/agents';
import type { AgentKind } from '@tri-tide/agents';
import { FACTIONS, SeasonLogSchema } from '@tri-tide/engine';
import { factionName, loadPack } from '@tri-tide/worldpacks';
import { num, parseArgs } from './args.js';

const args = parseArgs(process.argv.slice(2));
if (args.llm) {
  console.error('--llm 은 M3에서 구현된다. 지금은 --mock 만 지원한다.');
  process.exit(1);
}
const packId = typeof args.pack === 'string' ? args.pack : 'archipelago-01';
const seed = num(args.seed, 1);
const turns = num(args.turns ?? args['max-turns'], 120);
const pack = loadPack(packId);
const agents: Partial<Record<(typeof FACTIONS)[number], AgentKind>> = {};
if (typeof args.agents === 'string') {
  // 예: --agents aggressive,schemer,random  (might,wealth,trust 순)
  args.agents.split(',').forEach((k, i) => (agents[FACTIONS[i]!] = k as AgentKind));
}
const seasonId = typeof args.season === 'string' ? args.season : `${packId}-seed${seed}`;
const { log } = runSeason({ pack, seed, turns, agents, seasonId, createdAt: new Date().toISOString() });
if (!log) throw new Error('no log');
SeasonLogSchema.parse(log);
const root = resolve(import.meta.dirname, '../../..');
const outDir = typeof args.out === 'string' ? resolve(root, args.out) : join(root, 'runs', seasonId);
mkdirSync(outDir, { recursive: true });
const file = join(outDir, 'log.json');
writeFileSync(file, JSON.stringify(log));
const e = log.ending;
const hl = log.turns.filter((t) => t.chronicle.highlight >= 7).length;
console.log(`[${pack.name}] seed ${seed} → ${e.kind}${e.winner ? `, 승자 ${factionName(pack, e.winner)}` : ', 승자 없음'} (T${e.turn})`);
console.log(`성향: ${FACTIONS.map((f) => `${factionName(pack, f)}=${log.meta.personalities?.[f]}`).join(', ')}`);
console.log(`점수: ${FACTIONS.map((f) => `${factionName(pack, f)} ${e.scores[f]}`).join(' / ')}`);
console.log(`명장면(highlight>=7): ${hl}개 · 로그 ${(JSON.stringify(log).length / 1024).toFixed(0)} KB → ${file}`);
