// 연재(live) 시즌 CLI. 하루에 한 화(1~2계절)씩 이어 쓴다.
//   npm run live:start -- --pack archipelago-01 --seed 1 [--id live-001] [--max-turns 120] [--per-episode 2] [--schedule "매일 20:00"]
//   npm run live:next  -- [--id live-001] [--turns 2] [--llm --budget 0.3] [--season-budget 8]
//   npm run live:status -- [--id live-001]
//   npm run live:sync                       (투표 저장소에 열린 화 다시 알리기)
//
// 비공개 상태: live-state/<id>/checkpoint.json  (다음 화를 이어 쓰는 데 필요한 전부)
// 공개 파일:   runs/live/<id>/{season,turns,episodes}.json, runs/live/index.json  (뷰어 #/live 가 읽는다)
// 미래는 계산되지 않은 채로 남는다. 공개 폴더에는 이미 일어난 계절만 들어간다.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { advanceLive, anthropicClient, buildEpisode, startLive } from '@tri-tide/agents';
import type { Episode, LiveCheckpoint, LiveSeasonFile } from '@tri-tide/agents';
import type { TurnRecord } from '@tri-tide/engine';
import { FACTIONS } from '@tri-tide/engine';
import { factionName, loadPack } from '@tri-tide/worldpacks';
import { num, parseArgs } from './args.js';
import { loadLlmFile, requireApiKey } from './llm-settings.js';
import { publishEpisodeToVoteStore } from './live-votes.js';

const root = resolve(import.meta.dirname, '../../..');
const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);

/** 한 화 LLM 예산 상한 (실수로 큰 값을 넣어도 막는다) */
const MAX_EPISODE_BUDGET = 1;
const DEFAULT_SEASON_BUDGET = 10;

const publicRoot = join(root, 'runs', 'live');
const stateRoot = join(root, 'live-state');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
/** 임시 파일에 쓰고 이름을 바꿔, 중간에 죽어도 반쯤 쓴 파일이 남지 않게 한다 */
function writeJson(p: string, v: unknown, pretty = false) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.tmp`, JSON.stringify(v, null, pretty ? 2 : undefined));
  renameSync(`${p}.tmp`, p);
}

interface LiveIndex {
  current: string | null;
  seasons: { id: string; packName: string; status: string; episodes: number; turns: number; winner?: string | null }[];
}
const indexPath = join(publicRoot, 'index.json');
const readIndex = (): LiveIndex => (existsSync(indexPath) ? readJson<LiveIndex>(indexPath) : { current: null, seasons: [] });

function paths(id: string) {
  const pub = join(publicRoot, id);
  return { pub, season: join(pub, 'season.json'), turns: join(pub, 'turns.json'), episodes: join(pub, 'episodes.json'), checkpoint: join(stateRoot, id, 'checkpoint.json') };
}

function resolveId(): string {
  if (typeof args.id === 'string') return args.id;
  const cur = readIndex().current;
  if (!cur) {
    console.error('진행 중인 연재가 없다. 먼저 npm run live:start');
    process.exit(2);
  }
  return cur;
}

function updateIndex(id: string, season: LiveSeasonFile, episodes: Episode[], turns: number) {
  const idx = readIndex();
  const last = episodes[episodes.length - 1]!;
  const entry = {
    id,
    packName: season.meta.skin.packName,
    status: season.live.status,
    episodes: episodes.length - 1,
    turns,
    ...(last.ending ? { winner: last.ending.winner ?? null } : {}),
  };
  idx.seasons = [...idx.seasons.filter((s) => s.id !== id), entry];
  idx.current = id;
  writeJson(indexPath, idx, true);
}

async function start() {
  const packId = typeof args.pack === 'string' ? args.pack : 'archipelago-01';
  const seed = num(args.seed, 1);
  const id = typeof args.id === 'string' ? args.id : `live-${String(readIndex().seasons.length + 1).padStart(3, '0')}`;
  const p = paths(id);
  if (existsSync(p.checkpoint) && args.force !== true) {
    console.error(`${id} 는 이미 있다. 덮어쓰려면 --force`);
    process.exit(2);
  }
  const pack = loadPack(packId);
  const now = new Date().toISOString();
  const r = startLive({
    pack,
    seed,
    liveId: id,
    ...(args['max-turns'] !== undefined ? { maxTurns: num(args['max-turns'], 120) } : {}),
    turnsPerEpisode: num(args['per-episode'], 2),
    ...(typeof args.schedule === 'string' ? { schedule: args.schedule } : {}),
    createdAt: now,
  });
  writeJson(p.checkpoint, r.checkpoint);
  writeJson(p.season, r.season);
  writeJson(p.turns, []);
  writeJson(p.episodes, [r.prologue], true);
  updateIndex(id, r.season, [r.prologue], 0);
  await publishEpisodeToVoteStore(id, r.prologue);
  console.log(`[live] ${id} 시작 · ${pack.name} · seed ${seed} · 최대 ${r.checkpoint.config.maxTurns}계절 · 한 화 ${r.season.live.turnsPerEpisode}계절`);
  console.log(`프롤로그 공개 → ${p.pub}`);
}

async function next() {
  const id = resolveId();
  const p = paths(id);
  if (!existsSync(p.checkpoint)) {
    console.error(`${id} 의 체크포인트가 없다: ${p.checkpoint}`);
    process.exit(2);
  }
  const cp = readJson<LiveCheckpoint>(p.checkpoint);
  const season = readJson<LiveSeasonFile>(p.season);
  const history = readJson<TurnRecord[]>(p.turns);
  const episodes = readJson<Episode[]>(p.episodes);
  if (season.live.status === 'ended') {
    console.log(`[live] ${id} 는 이미 끝났다 (제${episodes.length - 1}화).`);
    return;
  }
  // 체크포인트와 공개 기록이 어긋나면 (지난 실행이 중간에 죽은 경우) 멈춘다
  if (history.length !== cp.state.turn) {
    console.error(`체크포인트(T${cp.state.turn})와 공개 기록(${history.length}계절)이 어긋난다. 직접 확인할 것.`);
    process.exit(3);
  }
  const pack = loadPack(cp.packId);
  const turns = num(args.turns, season.live.turnsPerEpisode);
  if (turns < 1 || turns > 10) {
    console.error('--turns 는 1~10');
    process.exit(2);
  }

  let llm: Parameters<typeof advanceLive>[0]['llm'];
  if (args.llm === true) {
    const budget = num(args.budget, NaN);
    if (!Number.isFinite(budget) || budget <= 0) {
      console.error('--llm 에는 이번 화 예산 --budget <USD> 가 필요하다 (예: 0.3).');
      process.exit(2);
    }
    if (budget > MAX_EPISODE_BUDGET) {
      console.error(`한 화 예산은 최대 $${MAX_EPISODE_BUDGET}.`);
      process.exit(2);
    }
    const seasonBudget = num(args['season-budget'], DEFAULT_SEASON_BUDGET);
    if (cp.usdTotal + budget > seasonBudget) {
      console.error(`시즌 누적 $${cp.usdTotal.toFixed(2)} + 이번 화 $${budget} 가 시즌 상한 $${seasonBudget} 를 넘는다. --season-budget 으로 올리거나 mock 으로 진행.`);
      process.exit(4);
    }
    requireApiKey(root);
    const file = loadLlmFile(root);
    llm = { client: anthropicClient({ maxRetries: file.retries, timeoutMs: file.timeoutMs }), settings: { roles: file.roles, pricing: file.pricing }, budgetUsd: budget, log: (m) => console.log(m) };
  }

  const r = await advanceLive({ pack, checkpoint: cp, history, turns, ...(llm ? { llm } : {}) });
  const n = episodes.length;
  const publishedAt = typeof args['publish-at'] === 'string' ? args['publish-at'] : new Date().toISOString();
  const ep = buildEpisode({ n, pack, state: r.checkpoint.state, records: r.records, prev: episodes, mode: r.mode, usd: r.usd, publishedAt });
  if (r.ended) season.live = { ...season.live, status: 'ended', ending: r.checkpoint.state.ending };

  // 공개 기록을 먼저, 체크포인트를 마지막에 쓴다: 중간에 죽으면 위의 어긋남 검사가 잡는다
  writeJson(p.turns, [...history, ...r.records]);
  writeJson(p.episodes, [...episodes, ep], true);
  writeJson(p.season, season);
  updateIndex(id, season, [...episodes, ep], history.length + r.records.length);
  writeJson(p.checkpoint, r.checkpoint);
  await publishEpisodeToVoteStore(id, ep);

  console.log(`[live] ${id} 제${n}화 「${ep.title}」 T${ep.fromTurn}–T${ep.toTurn} · ${r.mode}${r.usd ? ` · $${r.usd.toFixed(4)} (시즌 누적 $${r.checkpoint.usdTotal.toFixed(4)})` : ''}`);
  for (const h of ep.highlights) console.log(`  ★${h.highlight} T${h.turn} ${h.headline}`);
  for (const t of ep.teaser) console.log(`  예고) ${t}`);
  console.log(`  순위: ${ep.standings.slice().sort((a, b) => b.score - a.score).map((s) => `${factionName(pack, s.faction)} ${s.score}`).join(' / ')}`);
  if (ep.ending) console.log(`  시즌 끝: ${ep.ending.kind}${ep.ending.winner ? `, 승자 ${factionName(pack, ep.ending.winner)}` : ''}`);
}

function status() {
  const id = resolveId();
  const p = paths(id);
  const cp = readJson<LiveCheckpoint>(p.checkpoint);
  const season = readJson<LiveSeasonFile>(p.season);
  const episodes = readJson<Episode[]>(p.episodes);
  const last = episodes[episodes.length - 1]!;
  const pack = loadPack(cp.packId);
  console.log(`[live] ${id} · ${season.meta.skin.packName} · ${season.live.status} · 제${episodes.length - 1}화 · T${cp.state.turn}/${cp.config.maxTurns} · LLM 누적 $${cp.usdTotal.toFixed(4)}`);
  console.log(`  최근: 「${last.title}」 ${last.publishedAt}`);
  console.log(`  순위: ${FACTIONS.map((f) => `${factionName(pack, f)} ${last.standings.find((s) => s.faction === f)?.score ?? 0}`).join(' / ')}`);
}

/** 투표 저장소에 지금 열린 화를 다시 알린다 (Supabase를 나중에 연결했을 때. 여러 번 해도 같다) */
async function sync() {
  if (!readIndex().current) return console.log('[live] 연재가 없다. 건너뛴다.');
  const id = resolveId();
  const episodes = readJson<Episode[]>(paths(id).episodes);
  await publishEpisodeToVoteStore(id, episodes[episodes.length - 1]!);
}

if (cmd === 'start') await start();
else if (cmd === 'sync') await sync();
else if (cmd === 'next') await next();
else if (cmd === 'status') status();
else {
  console.error('사용법: live.ts start|next|status');
  process.exit(2);
}
