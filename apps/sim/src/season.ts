import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BudgetGuard, anthropicClient, llmCandidates, llmLegacy, llmPack, mockLegacy, runLlmSeason, runSeason } from '@tri-tide/agents';
import type { FactionId, Legacy, SeasonLog } from '@tri-tide/engine';
import { FACTIONS, LegacySchema, SeasonLogSchema } from '@tri-tide/engine';
import type { Candidate, CandidateInfo, ContinuityMode, WorldPack } from '@tri-tide/worldpacks';
import { PACKS_DIR, applyLegacy, factionName, loadCandidates, proposeCandidates, tuneKnobs, validatePack } from '@tri-tide/worldpacks';
import { num, parseArgs } from './args.js';
import { runBalance } from './balance-lib.js';
import type { LlmFile } from './llm-settings.js';
import { loadLlmFile, requireApiKey } from './llm-settings.js';

/**
 * 시즌 운영 CLI (SPEC 8).
 *   npm run season:start -- [--pack archipelago-01] [--seed 1]
 *   npm run season:next                       # 후보 3개를 보여 주고 멈춘다
 *   npm run season:next -- --auto             # 1번 후보로 진행
 *   npm run season:next -- --pick 2|desert [--mode legend|descendants|parallel] [--no-play]
 * LLM은 --llm일 때만 쓴다. 시즌 명령의 --budget 상한은 $3.
 * 생성된 팩은 항상 validatePack + 300시드 밸런스(세력별 승률 0.25~0.42)를 통과해야 시즌이 시작된다. 우회 옵션은 없다.
 */

const root = resolve(import.meta.dirname, '../../..');
const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);
const runsDir = typeof args.runs === 'string' ? resolve(root, args.runs) : join(root, 'runs');
const BAND: [number, number] = [0.25, 0.42];
const BALANCE_SEEDS = 300;
const MAX_TUNES = 3;
const MAX_SEASON_BUDGET = 3;
/** 후보 풀 폴더 (기본 packages/worldpacks/candidates) */
const candDir = typeof args.candidates === 'string' ? resolve(root, args.candidates) : undefined;

const sdir = (n: number) => join(runsDir, `season-${String(n).padStart(3, '0')}`);
const readJson = <T,>(f: string) => JSON.parse(readFileSync(f, 'utf8')) as T;
const writeJson = (f: string, v: unknown, pretty = true) => writeFileSync(f, pretty ? JSON.stringify(v, null, 2) : JSON.stringify(v));

export interface SeasonRecord {
  number: number;
  id: string;
  status: 'proposed' | 'rejected' | 'ready' | 'finished';
  base?: string;
  packId?: string;
  packName?: string;
  tone?: string;
  mapTheme?: string;
  continuity?: { mode: ContinuityMode; from: number } | null;
  seed?: number;
  mode?: 'mock' | 'llm';
  createdAt: string;
  ending?: SeasonLog['ending'] & { winnerName?: string };
  eraName?: string;
  balance?: { winRate: Record<FactionId, number>; tunes: string[]; pass: boolean };
  usd?: number;
  error?: string;
}

function seasonNumbers(): number[] {
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir)
    .map((d) => /^season-(\d{3})$/.exec(d)?.[1])
    .filter((x): x is string => !!x)
    .map(Number)
    .sort((a, b) => a - b);
}

function fail(msg: string, code = 1): never {
  console.error(`\n✘ ${msg}`);
  process.exit(code);
}

// ---------- LLM 준비 (--llm일 때만) ----------
interface Llm {
  file: LlmFile;
  client: ReturnType<typeof anthropicClient>;
  budget: number;
  turns: number;
  guard: BudgetGuard;
}
function setupLlm(): Llm | null {
  if (args.llm !== true) return null;
  requireApiKey(root);
  const budget = num(args.budget, NaN);
  if (!Number.isFinite(budget) || budget <= 0) fail('--llm 시즌 명령에는 --budget <USD> 가 필요하다.', 2);
  if (budget > MAX_SEASON_BUDGET) fail(`시즌 명령의 --budget 상한은 $${MAX_SEASON_BUDGET}이다.`, 2);
  if (args['max-turns'] === undefined && args['no-play'] !== true && cmd !== 'legacy') fail('--llm 시즌 플레이에는 --max-turns 를 명시해야 한다.', 2);
  const file = loadLlmFile(root);
  const client = anthropicClient({ maxRetries: file.retries, timeoutMs: file.timeoutMs });
  return { file, client, budget, turns: num(args['max-turns'], 120), guard: new BudgetGuard(budget, 0.8, file.pricing, (m) => console.log(m)) };
}

// ---------- 시즌 한 판 + 유산 ----------
async function playSeason(n: number, pack: WorldPack, seed: number, legacyIn: Legacy | null, llm: Llm | null): Promise<{ log: SeasonLog; legacy: Legacy; usd: number }> {
  const seasonId = `season-${String(n).padStart(3, '0')}`;
  const createdAt = new Date().toISOString();
  let log: SeasonLog;
  let usd = 0;
  if (!llm) {
    const turns = args.turns !== undefined ? num(args.turns, 120) : undefined;
    const r = runSeason({ pack, seed, turns, seasonId, createdAt });
    if (!r.log) throw new Error('no log');
    log = r.log;
  } else {
    const left = llm.budget - llm.guard.total.usd;
    if (left <= 0.05) fail('전환 단계에서 예산을 다 써서 시즌을 시작하지 않았다.');
    console.log(`[llm] 시즌 ${n} 플레이 · 남은 예산 $${left.toFixed(2)} · ${llm.turns}턴`);
    const r = await runLlmSeason({ pack, seed, turns: llm.turns, seasonId, createdAt, client: llm.client, settings: { roles: llm.file.roles, pricing: llm.file.pricing }, budgetUsd: left, log: (m) => console.log(m) });
    log = r.log;
    usd += r.stats.totalUsd;
  }
  log.meta.number = n;
  if (legacyIn) log.meta.legacyIn = legacyIn;

  let legacy = mockLegacy(log, pack, n);
  if (llm && llm.budget - llm.guard.total.usd - usd > 0.05) {
    const guard = new BudgetGuard(llm.budget - llm.guard.total.usd - usd, 0.9, llm.file.pricing, (m) => console.log(m));
    const r = await llmLegacy({ log, pack, season: n, client: llm.client, guard, role: llm.file.roles.chronicler });
    usd += r.call.usd;
    if (r.legacy) legacy = r.legacy;
    else console.log(`[llm] 사관 유산 검증 실패 → 템플릿 유산 사용 (${r.call.error ?? ''})`);
  }
  log.legacyOut = legacy;
  SeasonLogSchema.parse(log);
  return { log, legacy, usd };
}

function report(rec: SeasonRecord, log: SeasonLog, pack: WorldPack, legacy: Legacy, dir: string) {
  const e = log.ending;
  console.log(`\n[시즌 ${rec.number}] ${pack.name} (${pack.tone}, 지도 ${pack.visual?.theme ?? 'sea'}) · seed ${rec.seed}`);
  console.log(`결말: ${e.kind}${e.winner ? `, 승자 ${factionName(pack, e.winner)}` : ', 승자 없음'} (T${e.turn}) · 점수 ${FACTIONS.map((f) => `${factionName(pack, f)} ${e.scores[f]}`).join(' / ')}`);
  console.log(`시대 이름: 「${legacy.eraName}」`);
  console.log(`전설: ${legacy.legends.map((l) => `${l.epithet} ${l.name}`).join(', ')}`);
  console.log(`유물: ${legacy.relics.map((r) => `${r.name}${r.hook ? ` [${r.hook}→${r.holder}]` : ''}`).join(', ')}`);
  console.log(`→ ${dir}`);
}

function finish(n: number, dir: string, rec: SeasonRecord, pack: WorldPack, out: { log: SeasonLog; legacy: Legacy; usd: number }) {
  writeJson(join(dir, 'log.json'), out.log, false);
  writeJson(join(dir, 'legacy.json'), out.legacy);
  const e = out.log.ending;
  Object.assign(rec, {
    status: 'finished',
    ending: { ...e, winnerName: e.winner ? factionName(pack, e.winner) : undefined },
    eraName: out.legacy.eraName,
    ...(out.usd ? { usd: Math.round(out.usd * 10000) / 10000 } : {}),
  });
  writeJson(join(dir, 'season.json'), rec);
  report(rec, out.log, pack, out.legacy, dir);
}

/** 팩 id → packs/<id> 또는 candidates/<id> */
function basePackById(id: string, pool: Candidate[]): { raw: Record<string, unknown>; info?: CandidateInfo } {
  const f = join(PACKS_DIR, id, 'pack.json');
  if (existsSync(f)) return { raw: readJson(f) };
  const c = pool.find((x) => x.id === id);
  if (c) return { raw: c.pack, info: c.info };
  return fail(`팩 ${id}을(를) packs/ 에도 candidates/ 에도 찾지 못했다.`);
}

function mustValidate(raw: unknown, what: string): WorldPack {
  const v = validatePack(raw);
  if (!v.ok) fail(`${what} 검증 실패 (시즌을 시작하지 않는다):\n  - ${v.errors.join('\n  - ')}`);
  return v.pack;
}

// ---------- start ----------
async function start() {
  if (seasonNumbers().length && args.force !== true) fail(`이미 시즌이 있다 (${runsDir}). 새로 시작하려면 runs/season-* 를 옮기거나 --runs <다른 폴더>를 쓴다.`);
  const llm = setupLlm();
  const pool = loadCandidates(candDir);
  const id = typeof args.pack === 'string' ? args.pack : 'archipelago-01';
  const { raw, info } = basePackById(id, pool);
  const pack = mustValidate(raw, `팩 ${id}`);
  const dir = sdir(1);
  mkdirSync(dir, { recursive: true });
  const seed = num(args.seed, 1);
  writeJson(join(dir, 'pack.json'), pack);
  const rec: SeasonRecord = { number: 1, id: 'season-001', status: 'ready', base: id, packId: pack.id, packName: pack.name, tone: pack.tone, mapTheme: pack.visual?.theme ?? info?.mapTheme ?? 'sea', continuity: null, seed, mode: llm ? 'llm' : 'mock', createdAt: new Date().toISOString() };
  writeJson(join(dir, 'season.json'), rec);
  finish(1, dir, rec, pack, await playSeason(1, pack, seed, null, llm));
}

// ---------- next ----------
type Proposal = { id: string; info: CandidateInfo; source: 'pool' | 'llm' };

async function next() {
  const nums = seasonNumbers();
  if (!nums.length) fail('시즌이 없다. 먼저 npm run season:start');
  let prevN = nums[nums.length - 1]!;
  let prevRec = readJson<SeasonRecord>(join(sdir(prevN), 'season.json'));
  // 마지막 폴더가 아직 '후보 제안'(또는 탈락) 상태면 그 폴더가 이번 시즌이다
  let n = prevN + 1;
  if (prevRec.status === 'proposed' || prevRec.status === 'rejected') {
    n = prevN;
    prevN = nums[nums.length - 2] ?? fail('이전 시즌이 없다');
    prevRec = readJson<SeasonRecord>(join(sdir(prevN), 'season.json'));
  }
  if (prevRec.status !== 'finished') fail(`시즌 ${prevN}이(가) 아직 끝나지 않았다 (status ${prevRec.status}).`);
  const prevDir = sdir(prevN);
  const prevLog = SeasonLogSchema.parse(readJson(join(prevDir, 'log.json')));
  const prevPack = mustValidate(readJson(join(prevDir, 'pack.json')), `시즌 ${prevN} 팩`);
  const legacyFile = join(prevDir, 'legacy.json');
  const legacy = existsSync(legacyFile) ? LegacySchema.parse(readJson(legacyFile)) : mockLegacy(prevLog, prevPack, prevN);
  if (!existsSync(legacyFile)) writeJson(legacyFile, legacy);

  const llm = setupLlm();
  const pool = loadCandidates(candDir);
  const used = nums.filter((k) => k < n).map((k) => readJson<SeasonRecord>(join(sdir(k), 'season.json')));
  const dir = sdir(n);
  mkdirSync(dir, { recursive: true });

  // 1) 후보 3개 (이미 제안해 둔 것이 있으면 그대로 쓴다: 보여 준 것과 고르는 것이 같아야 한다)
  const candFile = join(dir, 'candidates.json');
  let proposals: Proposal[];
  if (existsSync(candFile)) proposals = readJson<{ candidates: Proposal[] }>(candFile).candidates;
  else {
    proposals = [];
    if (llm) {
      const r = await llmCandidates({ client: llm.client, guard: llm.guard, role: llm.file.roles.chronicler, legacy, prev: { packName: prevPack.name, mapTheme: prevPack.visual?.theme, tone: prevPack.tone, usedNames: used.map((u) => u.packName ?? '') }, season: n });
      if (r.candidates) proposals = r.candidates.map((c) => ({ id: c.id, info: c, source: 'llm' as const }));
      else console.log(`[llm] 후보 제안 실패 → 내장 풀 사용 (${r.call.error ?? ''})`);
    }
    if (!proposals.length) {
      const picks = proposeCandidates(pool, { mapTheme: prevPack.visual?.theme ?? 'sea', tone: prevPack.tone, usedBases: used.map((u) => u.base ?? '') }, n);
      proposals = picks.map((c) => ({ id: c.id, info: c.info, source: 'pool' as const }));
    }
    writeJson(candFile, { season: n, from: prevN, legacy: legacy.eraName, candidates: proposals });
  }
  const rec: SeasonRecord = { number: n, id: `season-${String(n).padStart(3, '0')}`, status: 'proposed', createdAt: new Date().toISOString() };

  const pickArg = args.auto === true ? '1' : typeof args.pick === 'string' ? args.pick : undefined;
  if (!pickArg) {
    writeJson(join(dir, 'season.json'), rec);
    console.log(`\n시즌 ${prevN} 「${legacy.eraName}」이(가) 남긴 유산으로 시즌 ${n}의 세계 후보:`);
    proposals.forEach((p, i) => {
      console.log(`\n  ${i + 1}) [${p.id}] ${p.info.concept}`);
      console.log(`     원형: 무력=${p.info.mapping.might} / 재력=${p.info.mapping.wealth} / 신망=${p.info.mapping.trust}`);
      console.log(`     환경: ${p.info.environment} · 톤 ${p.info.tone} · 지도 ${p.info.mapTheme} · 연속성 기본 ${p.info.defaultContinuity}`);
    });
    console.log(`\n고르기: npm run season:next -- --pick <번호|id> [--mode legend|descendants|parallel]   (또는 --auto)`);
    return;
  }
  // --pick은 제안된 3개 중에서, 또는 풀에 있는 id를 직접 (데모·테스트용)
  const byNum = /^\d+$/.test(pickArg) ? proposals[Number(pickArg) - 1] : proposals.find((p) => p.id === pickArg);
  const fromPool = pool.find((c) => c.id === pickArg);
  const chosen: Proposal | undefined = byNum ?? (fromPool ? { id: fromPool.id, info: fromPool.info, source: 'pool' } : undefined);
  if (!chosen) fail(`후보 ${pickArg}을(를) 찾지 못했다.`);
  const mode = (typeof args.mode === 'string' ? args.mode : chosen.info.defaultContinuity) as ContinuityMode;
  if (!['descendants', 'legend', 'parallel'].includes(mode)) fail(`--mode는 descendants|legend|parallel 중 하나`);

  // 2) 팩 만들기: 내장 풀이면 그 팩, LLM 후보면 LLM이 전체를 쓴다(실패하면 같은 지도 테마의 내장 팩)
  let baseRaw: Record<string, unknown> | null = null;
  let baseId = chosen.id;
  if (chosen.source === 'llm' && llm) {
    const example = pool.find((c) => c.info.mapTheme === chosen.info.mapTheme) ?? pool[0]!;
    const r = await llmPack({ client: llm.client, guard: llm.guard, role: llm.file.roles.chronicler, candidate: { ...chosen.info, id: chosen.id }, example, season: n });
    if (r.pack) baseRaw = r.pack as unknown as Record<string, unknown>;
    else {
      console.log(`[llm] 팩 생성이 검증을 통과하지 못함 → 내장 팩 ${example.id} 사용 (${r.call.error ?? ''})`);
      baseRaw = example.pack;
      baseId = example.id;
    }
  } else {
    const c = pool.find((x) => x.id === chosen.id);
    if (!c) fail(`내장 풀에 ${chosen.id}가 없다.`);
    baseRaw = c.pack;
  }
  const prevCharacters = prevLog.characters.map((c) => ({ name: c.name, faction: (c.faction ?? null) as FactionId | null }));
  let raw = applyLegacy(baseRaw, legacy, { season: n, mode, prevCharacters });
  let pack = mustValidate(raw, `생성된 팩 ${String(raw.id)}`);

  // 3) 300시드 밸런스, 벗어나면 손잡이 자동 조정 (최대 3번)
  const tunes: string[] = [];
  const history: { attempt: number; winRate: Record<FactionId, number>; pass: boolean; changes: string[] }[] = [];
  for (let attempt = 0; ; attempt++) {
    const b = await runBalance(pack, BALANCE_SEEDS, 1);
    if (b.crashes.length) fail(`밸런스 실행 중 크래시 ${b.crashes.length}건: ${b.crashes[0]!.error.split('\n')[0]}`);
    const wr = b.report.winRate;
    const pass = FACTIONS.every((f) => wr[f] >= BAND[0] && wr[f] <= BAND[1]);
    console.log(`[balance] 시도 ${attempt + 1}: ${FACTIONS.map((f) => `${f} ${wr[f].toFixed(3)}`).join(' · ')} → ${pass ? '통과' : '범위 밖'} (${b.seconds.toFixed(1)}s)`);
    history.push({ attempt: attempt + 1, winRate: wr, pass, changes: [] });
    if (pass) break;
    const t = attempt < MAX_TUNES ? tuneKnobs(pack.balanceKnobs as Record<string, unknown> | undefined, wr, BAND) : null;
    if (!t) {
      const out = FACTIONS.filter((f) => wr[f] < BAND[0] || wr[f] > BAND[1]).map((f) => `${f} ${wr[f]}`);
      writeJson(join(dir, 'balance.json'), { pack: pack.id, seeds: BALANCE_SEEDS, band: BAND, pass: false, history });
      Object.assign(rec, { status: 'rejected', base: baseId, packId: pack.id, packName: pack.name, error: `밸런스 실패: ${out.join(', ')}` });
      writeJson(join(dir, 'season.json'), rec);
      fail(`밸런스 실패: ${attempt >= MAX_TUNES ? `조정 ${MAX_TUNES}번 후에도` : '더 움직일 손잡이가 없어'} 범위(${BAND.join('~')}) 밖: ${out.join(', ')}. 시즌을 시작하지 않는다. (기록: ${join(dir, 'balance.json')})`);
    }
    history[history.length - 1]!.changes = t.changes;
    tunes.push(...t.changes);
    for (const c of t.changes) console.log(`  조정: ${c}`);
    raw = { ...raw, balanceKnobs: t.knobs };
    pack = mustValidate(raw, `조정된 팩 ${pack.id}`);
  }
  const final = history[history.length - 1]!;
  writeJson(join(dir, 'balance.json'), { pack: pack.id, seeds: BALANCE_SEEDS, band: BAND, pass: true, history });
  writeJson(join(dir, 'pack.json'), pack);
  const seed = num(args.seed, n);
  Object.assign(rec, { status: 'ready', base: baseId, packId: pack.id, packName: pack.name, tone: pack.tone, mapTheme: pack.visual?.theme ?? chosen.info.mapTheme, continuity: { mode, from: prevN }, seed, mode: llm ? 'llm' : 'mock', balance: { winRate: final.winRate, tunes, pass: true } });
  writeJson(join(dir, 'season.json'), rec);
  console.log(`\n새 세계: ${pack.name} · 연속성 ${mode} · modifier ${pack.modifiers?.map((m) => `${m.id}→${m.faction}`).join(', ') || '없음'}`);
  if (pack.intro) console.log(`소개: ${pack.intro}`);
  if (args['no-play'] === true) return console.log(`(--no-play) 팩만 만들었다 → ${dir}`);
  const out = await playSeason(n, pack, seed, legacy, llm);
  if (llm) out.usd += llm.guard.total.usd;
  finish(n, dir, rec, pack, out);
}

if (cmd === 'start') await start();
else if (cmd === 'next') await next();
else fail('사용법: tsx apps/sim/src/season.ts start|next [옵션]', 2);
