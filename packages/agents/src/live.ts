// 연재(live) 모드: 시즌을 한 번에 끝까지 돌리지 않고, 저장된 상태에서 N계절씩 이어 간다.
// 한 번 이어 간 묶음 = 한 화(episode). 미래는 아직 계산되지 않았으므로 스포일러가 존재하지 않는다.
import type { Config, FactionId, GameState, TurnRecord } from '@tri-tide/engine';
import { FACTIONS, Rng, createGame, hashSeed, islandsOf, score } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import { factionName, skinNames } from '@tri-tide/worldpacks';
import type { Personality } from './heuristic.js';
import { assignPersonalities, buildConfig, mockTurn, packSkin } from './runner.js';
import type { LordCarry } from './prompts.js';
import { chroniclerSystem } from './prompts.js';
import type { LlmClient } from './llm.js';
import type { LlmRunStats, LlmSettings } from './llm-runner.js';
import { llmTurn } from './llm-runner.js';
import { BudgetGuard } from './budget.js';
import { josa } from './josa.js';

export type EpisodeMode = 'mock' | 'llm' | 'mixed';

/** 비공개 체크포인트: 다음 화를 이어 쓰는 데 필요한 전부. JSON으로 저장된다. */
export interface LiveCheckpoint {
  version: 1;
  liveId: string;
  packId: string;
  seed: number;
  config: Config;
  personalities: Record<FactionId, Personality>;
  state: GameState;
  carry: Partial<Record<FactionId, LordCarry>>;
  /** 지금까지 이 시즌에 쓴 LLM 비용(USD) */
  usdTotal: number;
  episodes: number;
}

/** 공개 시즌 정보: 로그의 meta/map/characters와 같은 모양(뷰어 재사용) + 연재 정보 */
export interface LiveSeasonFile {
  meta: Record<string, unknown> & { seasonId: string; number: number; packId: string; seed: number; mode: string; skin: ReturnType<typeof packSkin> };
  map: { islands: GameState['islands']; routes: GameState['routes']; capitals: Record<FactionId, number> };
  characters: GameState['characters'];
  live: { status: 'running' | 'ended'; turnsPerEpisode: number; maxTurns: number; schedule?: string; ending?: GameState['ending'] };
}

export interface Standing {
  faction: FactionId;
  score: number;
  islands: number;
  alive: boolean;
}

export interface Episode {
  n: number;
  title: string;
  fromTurn: number;
  toTurn: number;
  /** 화면에 보일 날짜 (ISO). 결정론과 무관하게 CLI가 채운다 */
  publishedAt: string;
  mode: EpisodeMode;
  usd?: number;
  /** 지난 이야기: 이전 화의 핵심 몇 줄 */
  recap: string[];
  /** 이번 화의 명장면 */
  highlights: { turn: number; headline: string; line: string; highlight: number }[];
  /** 다음 화 예고 (클리프행어) */
  teaser: string[];
  standings: Standing[];
  /** 시즌이 이번 화로 끝났으면 결말 */
  ending?: NonNullable<GameState['ending']>;
}

export function startLive(opts: { pack: WorldPack; seed: number; liveId: string; maxTurns?: number; turnsPerEpisode?: number; schedule?: string; createdAt?: string }): {
  checkpoint: LiveCheckpoint;
  season: LiveSeasonFile;
  prologue: Episode;
} {
  const { pack, seed } = opts;
  const config = buildConfig(pack, opts.maxTurns);
  const personalities = assignPersonalities(seed);
  const s = createGame(seed, config, skinNames(pack));
  const checkpoint: LiveCheckpoint = { version: 1, liveId: opts.liveId, packId: pack.id, seed, config, personalities, state: s, carry: {}, usdTotal: 0, episodes: 0 };
  const season: LiveSeasonFile = {
    meta: {
      seasonId: opts.liveId,
      number: 1,
      packId: pack.id,
      seed,
      createdAt: opts.createdAt ?? new Date(0).toISOString(),
      config: config as unknown as Record<string, unknown>,
      mode: 'live',
      personalities,
      skin: packSkin(pack),
    },
    map: {
      islands: s.islands.map((i) => ({ ...i, buildings: i.buildings.slice() })),
      routes: s.routes.map((r) => ({ ...r })),
      capitals: Object.fromEntries(FACTIONS.map((f) => [f, s.factions[f].capital])) as Record<FactionId, number>,
    },
    characters: s.characters.map((c) => structuredClone(c)),
    live: { status: 'running', turnsPerEpisode: opts.turnsPerEpisode ?? 2, maxTurns: config.maxTurns, ...(opts.schedule ? { schedule: opts.schedule } : {}) },
  };
  const names = (f: FactionId) => factionName(pack, f);
  const prologue: Episode = {
    n: 0,
    title: '프롤로그 · 세 개의 조류',
    fromTurn: 0,
    toTurn: 0,
    publishedAt: opts.createdAt ?? new Date(0).toISOString(),
    mode: 'mock',
    recap: [],
    highlights: [],
    teaser: [
      pack.intro ?? `${pack.name}. 세 세력이 서로를 노려본다.`,
      josa(`${names('might')}, ${names('wealth')}, ${names('trust')}. 셋 중 누가 이 시대의 주인이 될까?`),
      '첫 화가 열리기 전에 승자를 예측해 두면, 일찍 맞힌 만큼 점수가 크다.',
    ],
    standings: standings(s),
  };
  return { checkpoint, season, prologue };
}

export interface AdvanceOptions {
  pack: WorldPack;
  checkpoint: LiveCheckpoint;
  /** 이미 공개된 계절 기록 (사관 맥락·장 요약용) */
  history: TurnRecord[];
  /** 이번 화에 진행할 계절 수 */
  turns: number;
  /** 없으면 mock(휴리스틱). 있으면 LLM, 이번 화 예산 budgetUsd를 넘지 않는다 */
  llm?: { client: LlmClient; settings: LlmSettings; budgetUsd: number; log?: (m: string) => void };
}

export interface AdvanceResult {
  checkpoint: LiveCheckpoint;
  records: TurnRecord[];
  mode: EpisodeMode;
  usd: number;
  stats: LlmRunStats | null;
  ended: boolean;
}

/** 체크포인트에서 이어서 최대 turns 계절을 진행한다. 입력 체크포인트는 바꾸지 않는다. */
export async function advanceLive(opts: AdvanceOptions): Promise<AdvanceResult> {
  const { pack } = opts;
  const cp = structuredClone(opts.checkpoint);
  const { config, seed, personalities } = cp;
  const names = Object.fromEntries(FACTIONS.map((f) => [f, factionName(pack, f)])) as Record<FactionId, string>;
  const records: TurnRecord[] = [];
  let s = cp.state;
  if (s.ending) return { checkpoint: cp, records, mode: 'mock', usd: 0, stats: null, ended: true };

  let mode: EpisodeMode = 'mock';
  let stats: LlmRunStats | null = null;
  let guard: BudgetGuard | null = null;
  if (opts.llm) {
    const say = opts.llm.log ?? (() => {});
    guard = new BudgetGuard(opts.llm.budgetUsd, config.budget.warnAt, opts.llm.settings.pricing, say);
    const empty = () => ({ calls: 0, firstTryValid: 0, retried: 0, fallbacks: 0, latencyMs: 0, usd: 0, errors: [] as string[] });
    stats = { roles: { lord: empty(), advisor: empty(), chronicler: empty(), chapter: empty() }, budgetSkipped: 0, totalUsd: 0, tokensIn: 0, tokensOut: 0, cacheRead: 0, cacheWrite: 0, apiCalls: 0 };
    mode = 'llm';
    const ctx = { pack, seed, config, client: opts.llm.client, settings: opts.llm.settings, guard, stats, personalities, names, chronSystem: chroniclerSystem(pack, config), carry: cp.carry, say };
    for (let k = 0; k < opts.turns && !s.ending; k++) {
      if (guard.exhausted) mode = 'mixed';
      const r = await llmTurn(ctx, s, [...opts.history, ...records]);
      s = r.state;
      records.push(r.record);
    }
    Object.assign(stats, { totalUsd: guard.total.usd, tokensIn: guard.total.tokensIn, tokensOut: guard.total.tokensOut, cacheRead: guard.total.cacheRead, cacheWrite: guard.total.cacheWrite, apiCalls: guard.total.calls });
  } else {
    const ctx = { pack, seed, config, agents: personalities, names };
    for (let k = 0; k < opts.turns && !s.ending; k++) {
      const r = mockTurn(ctx, s);
      s = r.state;
      records.push(r.record!);
    }
  }
  const usd = guard ? guard.total.usd : 0;
  cp.state = s;
  cp.usdTotal = Math.round((cp.usdTotal + usd) * 10000) / 10000;
  cp.episodes += 1;
  return { checkpoint: cp, records, mode, usd, stats, ended: !!s.ending };
}

export function standings(s: GameState): Standing[] {
  return FACTIONS.map((f) => ({ faction: f, score: score(s, f), islands: islandsOf(s, f).length, alive: s.factions[f].alive }));
}

/** 한 화의 공개 요약: 제목·지난 이야기·명장면·다음 화 예고 */
export function buildEpisode(opts: { n: number; pack: WorldPack; state: GameState; records: TurnRecord[]; prev: Episode[]; mode: EpisodeMode; usd?: number; publishedAt: string }): Episode {
  const { n, pack, state: s, records } = opts;
  const ranked = records.slice().sort((a, b) => b.chronicle.highlight - a.chronicle.highlight || a.turn - b.turn);
  const best = ranked[0];
  const last = opts.prev[opts.prev.length - 1];
  const recap = last ? last.highlights.slice(0, 2).map((h) => h.line || h.headline) : [];
  const ep: Episode = {
    n,
    title: best ? best.chronicle.headline : `제${n}화`,
    fromTurn: records[0]?.turn ?? s.turn,
    toTurn: records[records.length - 1]?.turn ?? s.turn,
    publishedAt: opts.publishedAt,
    mode: opts.mode,
    ...(opts.usd ? { usd: Math.round(opts.usd * 10000) / 10000 } : {}),
    recap,
    highlights: ranked.slice(0, 3).map((r) => ({ turn: r.turn, headline: r.chronicle.headline, line: r.chronicle.line, highlight: r.chronicle.highlight })),
    teaser: s.ending ? endingLines(pack, s) : teaser(pack, s, new Rng(hashSeed(s.seed, s.turn, 'teaser')), last?.teaser ?? []),
    standings: standings(s),
    ...(s.ending ? { ending: s.ending } : {}),
  };
  return ep;
}

function endingLines(pack: WorldPack, s: GameState): string[] {
  const e = s.ending!;
  const w = e.winner ? factionName(pack, e.winner) : null;
  return [w ? josa(`시대가 끝났다. ${w}의 시대다.`) : '시대가 끝났다. 누구의 시대도 아니었다.', '예측을 맞힌 사람들의 이름이 순위표에 오른다.'];
}

/**
 * 다음 화 예고. 이미 움직이고 있는 것(항로 위 함대, 흔들리는 장수, 깨지기 쉬운 맹약, 벼랑 끝 세력)에서
 * 고른다. 확정된 미래를 말하지 않고, 걸려 있는 질문만 던진다.
 */
export function teaser(pack: WorldPack, s: GameState, rng: Rng, prevTeaser: string[] = []): string[] {
  const fname = (f: FactionId) => factionName(pack, f);
  const island = (id: number) => s.islands[id]?.name ?? `#${id}`;
  const fleetWord = pack.glossary.fleet ?? '함대';
  const hooks: { p: number; text: string }[] = [];

  for (const fl of s.fleets) {
    if (!fl.transit) continue;
    const to = s.islands[fl.transit.to];
    if (!to) continue;
    const big = fl.strength >= 40;
    if (fl.transit.mode === 'attack' && to.owner && to.owner !== fl.owner) {
      const cap = s.factions[to.owner].capital === to.id;
      hooks.push({
        p: (cap ? 10 : 6) + (big ? 2 : 0) + (fl.transit.eta <= 1 ? 1 : 0),
        text: josa(`${fname(fl.owner)}의 ${fleetWord}${fl.fireships ? '와 불배' : ''}이(가) ${to.name}${cap ? '(수도)' : ''}(으)로 향하고 있다. ${fl.transit.eta <= 1 ? '다음 계절에 닿는다.' : `${fl.transit.eta}계절 뒤 도착.`} ${fname(to.owner)}은(는) 막아 낼 수 있을까?`),
      });
    } else if (fl.transit.mode === 'attack' && !to.owner) {
      hooks.push({ p: 3, text: josa(`${fname(fl.owner)}의 ${fleetWord}이(가) 주인 없는 ${to.name}을(를) 노린다.`) });
    }
  }

  for (const c of s.characters) {
    if (!c.alive || !c.faction || c.role === 'lord') continue;
    if (c.offer && c.loyalty < 45) hooks.push({ p: 8, text: josa(`${c.name}에게 ${fname(c.offer.from)}의 밀서가 닿았다. 답장을 쓸까, 불태울까?`) });
    else if (c.loyalty < 30 && c.stats.ambition >= 7) hooks.push({ p: 6, text: josa(`${c.name}의 눈빛이 심상치 않다. ${fname(c.faction)}의 장막 안에 균열이 보인다.`) });
  }

  for (const t of s.treaties) {
    if (t.kind !== 'alliance' && t.kind !== 'nonaggression') continue;
    const low = Math.min(s.trust[t.a][t.b], s.trust[t.b][t.a]);
    const word = t.kind === 'alliance' ? '동맹' : '불가침 약속';
    if (low < 40) hooks.push({ p: 7, text: josa(`${fname(t.a)}와(과) ${fname(t.b)}의 ${word}. 서로를 믿지 않는 맹약은 얼마나 갈까?`) });
    else hooks.push({ p: 2, text: josa(`${fname(t.a)}와(과) ${fname(t.b)}이(가) 손을 잡고 있다. 남은 하나는 어떻게 버틸까?`) });
  }

  const st = standings(s).filter((x) => x.alive).sort((a, b) => b.score - a.score);
  const lead = st[0];
  const second = st[1];
  if (lead && second && lead.score >= second.score * 1.4) hooks.push({ p: 5, text: josa(`${fname(lead.faction)}이(가) 크게 앞서 있다. 나머지 둘은 손을 잡을까?`) });
  if (lead && second && lead.score < second.score * 1.08) hooks.push({ p: 4, text: josa(`${fname(lead.faction)}와(과) ${fname(second.faction)}, 점수 차가 거의 없다. 다음 한 수가 판을 가른다.`) });
  for (const x of st) if (x.islands <= 2) hooks.push({ p: 7, text: josa(`${fname(x.faction)}은(는) ${island(s.factions[x.faction].capital)} 하나만 남은 벼랑 끝이다.`) });
  if (s.endgameStart !== null) hooks.push({ p: 9, text: '종반전이 시작되었다. 남은 계절이 얼마 없다.' });
  if (s.turn >= s.config.maxTurns - 6) hooks.push({ p: 6, text: `시대의 끝까지 ${Math.max(0, s.config.maxTurns - s.turn)}계절.` });

  // 같은 우선순위는 시드 rng로 섞고, 위에서부터 서로 다른 문장 3개
  // 지난 화 예고와 같은 문장은 뒤로 미룬다 (같은 떡밥을 매일 반복하지 않게)
  for (const h of hooks) if (prevTeaser.includes(h.text)) h.p -= 5;
  const shuffled = rng.shuffle(hooks.slice());
  shuffled.sort((a, b) => b.p - a.p);
  const out: string[] = [];
  for (const h of shuffled) if (!out.includes(h.text) && out.length < 3) out.push(h.text);
  if (!out.length) out.push('바다는 조용하다. 너무 조용하다.');
  return out;
}
