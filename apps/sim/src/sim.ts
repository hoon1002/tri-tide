import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { anthropicClient, resolveApiKey, runLlmSeason, runSeason } from '@tri-tide/agents';
import type { AgentKind, LlmRunStats, LlmSettings, RoleSettings } from '@tri-tide/agents';
import { FACTIONS, SeasonLogSchema } from '@tri-tide/engine';
import type { SeasonLog } from '@tri-tide/engine';
import { factionName, loadPack } from '@tri-tide/worldpacks';
import { num, parseArgs } from './args.js';

const root = resolve(import.meta.dirname, '../../..');
const args = parseArgs(process.argv.slice(2));
const packId = typeof args.pack === 'string' ? args.pack : 'archipelago-01';
const seed = num(args.seed, 1);
const turns = num(args.turns ?? args['max-turns'], 120);
const pack = loadPack(packId);
const llm = args.llm === true;

let log: SeasonLog;
let stats: LlmRunStats | null = null;
const seasonId = typeof args.season === 'string' ? args.season : `${packId}-seed${seed}${llm ? '-llm' : ''}`;

if (!llm) {
  // 기본은 mock: 절대 LLM을 호출하지 않는다
  const agents: Partial<Record<(typeof FACTIONS)[number], AgentKind>> = {};
  if (typeof args.agents === 'string') args.agents.split(',').forEach((k, i) => (agents[FACTIONS[i]!] = k as AgentKind));
  const r = runSeason({ pack, seed, turns, agents, seasonId, createdAt: new Date().toISOString() });
  if (!r.log) throw new Error('no log');
  log = r.log;
} else {
  // .env(gitignore)가 있으면 읽는다. 키 값은 어디에도 출력하지 않는다.
  const envFile = join(root, '.env');
  if (existsSync(envFile)) loadEnvFile(envFile);
  if (!resolveApiKey()) {
    console.error(
      [
        'ANTHROPIC_API_KEY(또는 TRITIDE_API_KEY)가 설정되어 있지 않아 LLM 실행을 하지 않았다.',
        '설정 방법(둘 중 하나):',
        '  1) 저장소 루트에 .env 파일을 만들고 한 줄: ANTHROPIC_API_KEY=sk-ant-...   (.env는 gitignore 되어 있다)',
        '  2) 셸에서 export ANTHROPIC_API_KEY=sk-ant-...',
        '키는 https://console.anthropic.com 의 API Keys에서 만든다.',
      ].join('\n'),
    );
    process.exit(2);
  }
  if (args['max-turns'] === undefined && args.turns === undefined) {
    console.error('--llm 실행에는 --max-turns 를 명시해야 한다 (첫 실행은 --max-turns 30 --budget 2).');
    process.exit(2);
  }
  const budget = num(args.budget, NaN);
  if (!Number.isFinite(budget) || budget <= 0) {
    console.error('--llm 실행에는 --budget <USD> 를 명시해야 한다.');
    process.exit(2);
  }
  const file = JSON.parse(readFileSync(join(root, 'config/llm.json'), 'utf8')) as {
    roles: Record<'lord' | 'advisor' | 'chronicler', RoleSettings>;
    pricing: LlmSettings['pricing'];
    retries: number;
    timeoutMs: number;
  };
  const roles = structuredClone(file.roles);
  if (process.env.LORD_MODEL) roles.lord.model = process.env.LORD_MODEL;
  if (process.env.ADVISOR_MODEL) roles.advisor.model = process.env.ADVISOR_MODEL;
  if (process.env.CHRONICLER_MODEL) roles.chronicler.model = process.env.CHRONICLER_MODEL;
  for (const r of Object.values(roles)) if (!file.pricing[r.model]) throw new Error(`config/llm.json 가격표에 ${r.model}이 없다`);
  console.log(`[llm] 군주 ${roles.lord.model} · 모사 ${roles.advisor.model} · 사관 ${roles.chronicler.model} · 예산 $${budget} · ${turns}턴`);
  const r = await runLlmSeason({
    pack,
    seed,
    turns,
    seasonId,
    createdAt: new Date().toISOString(),
    client: anthropicClient({ maxRetries: file.retries, timeoutMs: file.timeoutMs }),
    settings: { roles, pricing: file.pricing },
    budgetUsd: budget,
    log: (m) => console.log(m),
  });
  log = r.log;
  stats = r.stats;
}

SeasonLogSchema.parse(log);
const outDir = typeof args.out === 'string' ? resolve(root, args.out) : join(root, 'runs', seasonId);
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'log.json');
writeFileSync(out, JSON.stringify(log));
const e = log.ending;
const hl = log.turns.filter((t) => t.chronicle.highlight >= 7).length;
console.log(`[${pack.name}] seed ${seed} → ${e.kind}${e.winner ? `, 승자 ${factionName(pack, e.winner)}` : ', 승자 없음'} (T${e.turn}) · mode ${log.meta.mode}`);
console.log(`성향: ${FACTIONS.map((f) => `${factionName(pack, f)}=${log.meta.personalities?.[f]}`).join(', ')}`);
console.log(`점수: ${FACTIONS.map((f) => `${factionName(pack, f)} ${e.scores[f]}`).join(' / ')}`);
console.log(`명장면(highlight>=7): ${hl}개 · 로그 ${(JSON.stringify(log).length / 1024).toFixed(0)} KB → ${out}`);
if (stats) {
  const s = stats;
  console.log(`\n[llm 사용량] 총 $${s.totalUsd.toFixed(4)} · 턴당 $${(s.totalUsd / log.turns.length).toFixed(4)} · API 호출 ${s.apiCalls}회`);
  console.log(`토큰: 입력 ${s.tokensIn} (캐시 읽기 ${s.cacheRead}, 캐시 쓰기 ${s.cacheWrite}) · 출력 ${s.tokensOut}`);
  console.log('역할      호출  첫시도유효  재시도  폴백  평균지연(s)  비용($)');
  for (const [k, r] of Object.entries(s.roles)) {
    if (!r.calls) continue;
    console.log(`${k.padEnd(10)}${String(r.calls).padStart(4)}  ${((r.firstTryValid / r.calls) * 100).toFixed(1).padStart(9)}%  ${String(r.retried).padStart(6)}  ${String(r.fallbacks).padStart(4)}  ${(r.latencyMs / r.calls / 1000).toFixed(2).padStart(10)}  ${r.usd.toFixed(4).padStart(7)}`);
  }
  if (s.budgetSkipped) console.log(`예산 소진으로 휴리스틱이 대신한 호출: ${s.budgetSkipped}`);
  writeFileSync(join(outDir, 'llm-stats.json'), JSON.stringify(s, null, 2));
}
