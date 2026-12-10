import type { Config, ConfigOverride, DecisionRecord, FactionId, GameEvent, GameState, Letter, LogSkin, SeasonLog, TurnRecord } from '@tri-tide/engine';
import { DEFAULT_CONFIG, FACTIONS, GameTracker, Rng, beginTurn, compactState, createGame, hashSeed, mergeConfig, resolveTurn } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import { factionName, skinNames } from '@tri-tide/worldpacks';
import type { AdvisorOutput, Personality } from './heuristic.js';
import { PERSONALITIES, heuristicAdvisor, heuristicLord } from './heuristic.js';
import { randomAgent } from './random.js';
import { mockChronicle } from './chronicle.js';

export type AgentKind = Personality | 'random';

export interface RunOptions {
  pack: WorldPack;
  seed: number;
  turns?: number;
  configOverride?: ConfigOverride;
  /** 세력별 성향. 생략하면 시드로 섞은 aggressive/schemer/turtle 순열 */
  agents?: Partial<Record<FactionId, AgentKind>>;
  /** false면 로그 스냅샷을 만들지 않는다(몬테카를로 속도용) */
  collectLog?: boolean;
  seasonId?: string;
  createdAt?: string;
}

export interface RunResult {
  log: SeasonLog | null;
  final: GameState;
  tracker: GameTracker;
  agents: Record<FactionId, AgentKind>;
}

export function assignPersonalities(seed: number): Record<FactionId, Personality> {
  const p = new Rng(hashSeed(seed, 'personality')).shuffle(PERSONALITIES.slice());
  return { might: p[0]!, wealth: p[1]!, trust: p[2]! };
}

export function buildConfig(pack: WorldPack, turns?: number, override?: ConfigOverride): Config {
  let cfg = mergeConfig(DEFAULT_CONFIG, (pack.balanceKnobs ?? {}) as ConfigOverride);
  cfg = mergeConfig(cfg, override);
  // 유산·월드팩 modifier (검증된 화이트리스트)는 엔진 config로 그대로 넘긴다
  if (pack.modifiers?.length) cfg.modifiers = pack.modifiers.map((m) => ({ ...m })) as Config['modifiers'];
  if (turns !== undefined) cfg.maxTurns = turns;
  return cfg;
}

export function packSkin(pack: WorldPack): LogSkin {
  const fac = (f: FactionId) => {
    const x = pack.factions.find((p) => p.archetype === f)!;
    return { name: x.name, shortName: x.shortName, motto: x.motto, emblem: x.emblem, color: pack.palette.factions[f], description: x.description };
  };
  return {
    packName: pack.name,
    tone: pack.tone,
    seasonNames: [...pack.calendar.seasonNames],
    environment: { ...pack.environment },
    factions: { might: fac('might'), wealth: fac('wealth'), trust: fac('trust') },
    sea: pack.palette.sea,
    land: pack.palette.land,
    islandKindLabels: pack.terrain.islandKindLabels,
    glossary: pack.glossary,
    titles: pack.characters.titles,
    ...(pack.visual ? { visual: pack.visual as unknown as Record<string, unknown> } : {}),
    ...(pack.intro ? { intro: pack.intro } : {}),
  };
}

export function runSeason(opts: RunOptions): RunResult {
  const { pack, seed } = opts;
  const config = buildConfig(pack, opts.turns, opts.configOverride);
  const assigned = { ...assignPersonalities(seed), ...(opts.agents ?? {}) } as Record<FactionId, AgentKind>;
  const names = Object.fromEntries(FACTIONS.map((f) => [f, factionName(pack, f)])) as Record<FactionId, string>;
  let s = createGame(seed, config, skinNames(pack));
  const initial = structuredClone(s);
  const tracker = new GameTracker(seed);
  const turns: TurnRecord[] = [];
  const collect = opts.collectLog !== false;
  const hardCap = config.maxTurns + config.victory.endgameTurns + 5;

  const ctx: MockTurnContext = { pack, seed, config, agents: assigned, names };
  while (!s.ending) {
    if (s.turn >= hardCap) throw new Error(`infinite loop guard: turn ${s.turn}`);
    const r = mockTurn(ctx, s, collect);
    s = r.state;
    tracker.observe(s, r.events);
    if (r.record) turns.push(r.record);
  }
  tracker.finish(s.ending);
  const log = collect
    ? assembleLog({ pack, seed, config, initial, final: s, turns, personalities: assigned, mode: 'mock', seasonId: opts.seasonId, createdAt: opts.createdAt })
    : null;
  return { log, final: s, tracker, agents: assigned };
}

export interface MockTurnContext {
  pack: WorldPack;
  seed: number;
  config: Config;
  agents: Record<FactionId, AgentKind>;
  names: Record<FactionId, string>;
}

/** 휴리스틱 에이전트로 한 계절을 진행한다. runSeason과 연재(live) 모드가 함께 쓴다. */
export function mockTurn(ctx: MockTurnContext, prev: GameState, collect = true): { state: GameState; events: GameEvent[]; record: TurnRecord | null } {
  const { pack, seed, config, names } = ctx;
  const assigned = ctx.agents;
  const st = beginTurn(prev);
  const t = st.state.turn;
  const raw: Partial<Record<FactionId, { actions: unknown[]; letters: Letter[] }>> = {};
  const decisions: DecisionRecord[] = [];
  for (const f of FACTIONS) {
    const report = st.reports[f];
    if (!report || !st.state.factions[f].alive) continue;
    const kind = assigned[f];
    const rng = new Rng(hashSeed(seed, t, f, 'agent'));
    if (kind === 'random') {
      const out = randomAgent(report, rng);
      raw[f] = { actions: out.decision.actions, letters: out.decision.letters };
      decisions.push({ agentId: report.lord?.id ?? `${f}-lord`, role: 'lord', faction: f, personality: kind, publicThought: out.thought, actions: out.decision.actions, letters: out.decision.letters });
      continue;
    }
    const actx = { rng, config, personality: kind, names, kindLabels: pack.terrain.islandKindLabels };
    // 모사 회의
    const advice: AdvisorOutput[] = [];
    for (const adv of st.state.characters.filter((c) => c.alive && c.faction === f && c.role === 'advisor').slice(0, 2)) {
      const out = heuristicAdvisor(report, { ...actx, rng: new Rng(hashSeed(seed, t, adv.id, 'advisor')) }, { id: adv.id, name: adv.name, secretGoal: adv.secretGoal, wit: adv.stats.wit });
      advice.push(out);
      decisions.push({ agentId: adv.id, role: 'advisor', faction: f, publicThought: out.rationale, hiddenAgenda: out.hiddenAgenda, actions: out.recommendation });
    }
    // 군주 결정 (모사의 hiddenAgenda는 전달하지 않는다)
    const lord = heuristicLord(report, { ...actx, advice: advice.map(({ hiddenAgenda: _h, ...rest }) => rest) });
    raw[f] = { actions: lord.decision.actions, letters: lord.decision.letters };
    decisions.push({
      agentId: report.lord?.id ?? `${f}-lord`,
      role: 'lord',
      faction: f,
      personality: kind,
      publicThought: lord.thought,
      hiddenThought: lord.hiddenThought,
      actions: lord.decision.actions,
      letters: lord.decision.letters,
    });
  }
  const res = resolveTurn(st.state, raw);
  const s = res.state;
  const events = [...st.events, ...res.events];
  if (!collect) return { state: s, events, record: null };
  const chronicle = mockChronicle(s, events, pack, new Rng(hashSeed(seed, t, 'chronicle')));
  return {
    state: s,
    events,
    record: {
      turn: t,
      year: Math.floor((t - 1) / config.turnsPerYear) + 1,
      seasonName: pack.calendar.seasonNames[(t - 1) % 4]!,
      wind: s.wind,
      state: compactState(s, st),
      events,
      decisions,
      letters: res.letters.map((l) => ({ ...l })),
      chronicle,
    },
  };
}

export interface AssembleInput {
  pack: WorldPack;
  seed: number;
  config: Config;
  initial: GameState;
  final: GameState;
  turns: TurnRecord[];
  personalities: Record<FactionId, string>;
  mode: SeasonLog['meta']['mode'];
  seasonId?: string;
  createdAt?: string;
}

export function assembleLog(a: AssembleInput): SeasonLog {
  const { pack, initial, final: s } = a;
  if (!s.ending) throw new Error('season not finished');
  return {
    meta: {
      seasonId: a.seasonId ?? `${pack.id}-s${a.seed}`,
      number: 1,
      packId: pack.id,
      seed: a.seed,
      createdAt: a.createdAt ?? new Date(0).toISOString(),
      config: a.config as unknown as Record<string, unknown>,
      mode: a.mode,
      personalities: a.personalities,
      skin: packSkin(pack),
    },
    map: {
      islands: initial.islands.map((i) => ({ ...i, buildings: i.buildings.slice() })),
      routes: initial.routes.map((r) => ({ ...r })),
      capitals: Object.fromEntries(FACTIONS.map((f) => [f, initial.factions[f].capital])) as Record<FactionId, number>,
    },
    characters: initial.characters.map((c) => structuredClone(c)),
    turns: a.turns,
    ending: { kind: s.ending.kind, winner: s.ending.winner, scores: s.ending.scores, turn: s.ending.turn },
  };
}

/** 리플레이: 로그의 시드 + 군주 결정만으로 엔진을 다시 돌린다 */
export function replayLog(log: SeasonLog, pack: WorldPack): { states: ReturnType<typeof compactState>[]; final: GameState } {
  const config = log.meta.config as unknown as Config;
  let s = createGame(log.meta.seed, config, skinNames(pack));
  const states: ReturnType<typeof compactState>[] = [];
  for (const tr of log.turns) {
    const st = beginTurn(s);
    const raw: Partial<Record<FactionId, unknown>> = {};
    for (const d of tr.decisions) {
      if (d.role !== 'lord' || !d.faction) continue;
      raw[d.faction] = { actions: d.actions, letters: d.letters ?? [] };
    }
    const res = resolveTurn(st.state, raw);
    s = res.state;
    states.push(compactState(s, st));
  }
  return { states, final: s };
}
