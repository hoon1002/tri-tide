import type { Character, Config, DecisionRecord, FactionId, GameEvent, GameState, Letter, SeasonLog, TurnRecord } from '@tri-tide/engine';
import { FACTIONS, GameTracker, Rng, beginTurn, compactState, createGame, hashSeed, resolveTurn } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import { factionName, skinNames } from '@tri-tide/worldpacks';
import type { AdvisorOutput, AgentContext, Personality } from './heuristic.js';
import { heuristicAdvisor, heuristicLord } from './heuristic.js';
import { eventDigest, mockChronicle } from './chronicle.js';
import { assembleLog, assignPersonalities, buildConfig } from './runner.js';
import type { RunOptions } from './runner.js';
import type { PriceTable } from './budget.js';
import { BudgetGuard } from './budget.js';
import type { CallResult, LlmClient, RoleSettings } from './llm.js';
import { callStructured } from './llm.js';
import { ADVISOR_TOOL, AdvisorOutputSchema, CHAPTER_TOOL, CHRONICLE_TOOL, ChapterOutputSchema, ChroniclerOutputSchema, LORD_TOOL, LordOutputSchema, normalizeActions } from './schemas.js';
import type { AdvisorLlmOutput, LordLlmOutput } from './schemas.js';
import { advisorSystem, advisorUser, chapterUser, chroniclerSystem, chroniclerUser, lordSystem, lordUser } from './prompts.js';
import type { LordCarry } from './prompts.js';

export type LlmRole = 'lord' | 'advisor' | 'chronicler' | 'chapter';

export interface LlmSettings {
  roles: Record<'lord' | 'advisor' | 'chronicler', RoleSettings>;
  pricing: PriceTable;
}

export interface LlmRunOptions extends Omit<RunOptions, 'agents' | 'collectLog'> {
  client: LlmClient;
  settings: LlmSettings;
  budgetUsd: number;
  warnAt?: number;
  /** 진행 상황 출력 (키나 프롬프트 원문은 넘기지 않는다) */
  log?: (msg: string) => void;
}

interface RoleStats {
  calls: number;
  firstTryValid: number;
  retried: number;
  fallbacks: number;
  latencyMs: number;
  usd: number;
  errors: string[];
}
const emptyRole = (): RoleStats => ({ calls: 0, firstTryValid: 0, retried: 0, fallbacks: 0, latencyMs: 0, usd: 0, errors: [] });

export interface LlmRunStats {
  roles: Record<LlmRole, RoleStats>;
  /** 예산 소진으로 LLM 대신 휴리스틱이 맡은 호출 수 */
  budgetSkipped: number;
  totalUsd: number;
  tokensIn: number;
  tokensOut: number;
  cacheRead: number;
  cacheWrite: number;
  apiCalls: number;
}

export interface LlmRunResult {
  log: SeasonLog;
  final: GameState;
  stats: LlmRunStats;
}

function track(stats: RoleStats, r: CallResult<unknown>): void {
  stats.calls++;
  if (r.firstTryValid) stats.firstTryValid++;
  if (r.attempts > 1) stats.retried++;
  if (r.value === null) {
    stats.fallbacks++;
    if (r.error && stats.errors.length < 10) stats.errors.push(r.error.slice(0, 200));
  }
  stats.latencyMs += r.latencyMs;
  stats.usd += r.usd;
}

const plainAdvice = (a: AdvisorOutput) => ({ name: a.name, recommendation: a.recommendation, rationale: a.rationale });

/**
 * LLM 시즌. 모사(세력당 2) 병렬 → 군주 3 병렬 → 엔진 해결 → 사관.
 * 예산 100%에 닿으면 남은 턴은 휴리스틱으로 진행하고 mode='mixed'로 기록한다.
 */
export async function runLlmSeason(opts: LlmRunOptions): Promise<LlmRunResult> {
  const { pack, seed, client, settings } = opts;
  const say = opts.log ?? (() => {});
  const config = buildConfig(pack, opts.turns, opts.configOverride);
  config.budget.usdPerSeason = opts.budgetUsd;
  const personalities = assignPersonalities(seed);
  const names = Object.fromEntries(FACTIONS.map((f) => [f, factionName(pack, f)])) as Record<FactionId, string>;
  const guard = new BudgetGuard(opts.budgetUsd, opts.warnAt ?? config.budget.warnAt, settings.pricing, say);
  const stats: LlmRunStats = {
    roles: { lord: emptyRole(), advisor: emptyRole(), chronicler: emptyRole(), chapter: emptyRole() },
    budgetSkipped: 0,
    totalUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    cacheRead: 0,
    cacheWrite: 0,
    apiCalls: 0,
  };
  let switchedAt: number | null = null;

  let s = createGame(seed, config, skinNames(pack));
  const initial = structuredClone(s);
  const tracker = new GameTracker(seed);
  const turns: TurnRecord[] = [];
  const hardCap = config.maxTurns + config.victory.endgameTurns + 5;
  const chronSystem = chroniclerSystem(pack, config);
  /** 군주가 계절을 넘어 이어 가는 맥락: 자기 계획, 지난 발언, 지난 결과 */
  const carry: Partial<Record<FactionId, LordCarry>> = {};

  const ctx: LlmTurnContext = { pack, seed, config, client, settings, guard, stats, personalities, names, chronSystem, carry, say };
  while (!s.ending) {
    if (s.turn >= hardCap) throw new Error(`infinite loop guard: turn ${s.turn}`);
    if (guard.exhausted && switchedAt === null) switchedAt = s.turn + 1;
    const r = await llmTurn(ctx, s, turns);
    s = r.state;
    tracker.observe(s, r.events);
    turns.push(r.record);
    if (guard.exhausted && switchedAt === null && !s.ending) switchedAt = r.record.turn + 1;
  }
  tracker.finish(s.ending);

  const log = assembleLog({ pack, seed, config, initial, final: s, turns, personalities, mode: switchedAt !== null ? 'mixed' : 'llm', seasonId: opts.seasonId, createdAt: opts.createdAt });
  const fallbacks = Object.values(stats.roles).reduce((n, r) => n + r.fallbacks, 0);
  Object.assign(stats, {
    totalUsd: guard.total.usd,
    tokensIn: guard.total.tokensIn,
    tokensOut: guard.total.tokensOut,
    cacheRead: guard.total.cacheRead,
    cacheWrite: guard.total.cacheWrite,
    apiCalls: guard.total.calls,
  });
  log.usage = { tokensIn: guard.total.tokensIn, tokensOut: guard.total.tokensOut, usd: round4(guard.total.usd), fallbacks };
  log.meta.llm = {
    models: { lord: settings.roles.lord.model, advisor: settings.roles.advisor.model, chronicler: settings.roles.chronicler.model },
    budgetUsd: opts.budgetUsd,
    warnedAtTurn: guard.warnedAtTurn,
    switchedToHeuristicAt: switchedAt,
    stats: stats as unknown as Record<string, unknown>,
  };
  return { log, final: s, stats };
}

export interface LlmTurnContext {
  pack: WorldPack;
  seed: number;
  config: Config;
  client: LlmClient;
  settings: LlmSettings;
  guard: BudgetGuard;
  stats: LlmRunStats;
  personalities: Record<FactionId, Personality>;
  names: Record<FactionId, string>;
  chronSystem: string;
  /** 군주가 계절을 넘어 이어 가는 맥락. 이 함수가 갱신한다(연재 모드는 체크포인트에 저장). */
  carry: Partial<Record<FactionId, LordCarry>>;
  say: (m: string) => void;
}

/**
 * LLM으로 한 계절: 모사(세력당 2) 병렬 → 군주 3 병렬 → 엔진 해결 → 사관 (+10턴마다 장 요약).
 * history는 이전 계절 기록(사관 맥락·장 요약용). runLlmSeason과 연재(live) 모드가 함께 쓴다.
 */
export async function llmTurn(ctx: LlmTurnContext, prev: GameState, history: TurnRecord[]): Promise<{ state: GameState; events: GameEvent[]; record: TurnRecord }> {
  const { pack, seed, config, client, settings, guard, stats, personalities, names, chronSystem, carry, say } = ctx;
  const st = beginTurn(prev);
  const t = st.state.turn;
  const before = { ...guard.total };
  const useLlm = () => !guard.exhausted;

  const alive = FACTIONS.filter((f) => st.reports[f] && st.state.factions[f].alive);
  const ctxOf = (f: FactionId, salt: string): AgentContext => ({
    rng: new Rng(hashSeed(seed, t, f, salt)),
    config,
    personality: personalities[f] as Personality,
    names,
    kindLabels: pack.terrain.islandKindLabels,
  });

  // ---- 1. 모사 회의 (전 세력 병렬) ----
  const advisorJobs = alive.flatMap((f) =>
    st.state.characters
      .filter((c) => c.alive && c.faction === f && c.role === 'advisor')
      .slice(0, 2)
      .map((adv) => ({ f, adv })),
  );
  const advisorResults = await Promise.all(
    advisorJobs.map(async ({ f, adv }) => {
      const report = st.reports[f]!;
      const heur = () => heuristicAdvisor(report, { ...ctxOf(f, 'advisor'), rng: new Rng(hashSeed(seed, t, adv.id, 'advisor')) }, { id: adv.id, name: adv.name, secretGoal: adv.secretGoal, wit: adv.stats.wit });
      if (!useLlm()) {
        stats.budgetSkipped++;
        return { f, out: heur(), fallback: true };
      }
      const r = await callStructured<AdvisorLlmOutput>({
        client,
        guard,
        turn: t,
        role: settings.roles.advisor,
        system: advisorSystem(pack, config, f, persona(adv)),
        user: advisorUser(pack, config, report, adv.memory, carry[f]?.outcome),
        tool: ADVISOR_TOOL,
        schema: AdvisorOutputSchema,
        prepare: (i) => ({ ...i, recommendation: normalizeActions(i.recommendation) }),
      });
      track(stats.roles.advisor, r);
      if (!r.value) return { f, out: heur(), fallback: true };
      const out: AdvisorOutput = { agentId: adv.id, name: adv.name, ...r.value };
      return { f, out, fallback: false };
    }),
  );

  // ---- 2. 군주 결정 (병렬, 모사의 hiddenAgenda는 넘기지 않는다) ----
  const lordResults = await Promise.all(
    alive.map(async (f) => {
      const report = st.reports[f]!;
      const advice = advisorResults.filter((a) => a.f === f).map((a) => a.out);
      const heur = () => heuristicLord(report, { ...ctxOf(f, 'agent'), advice: advice.map(({ hiddenAgenda: _h, ...rest }) => rest) });
      const lordChar = st.state.characters.find((c) => c.id === report.lord?.id);
      if (!useLlm() || !lordChar) {
        if (!useLlm()) stats.budgetSkipped++;
        const h = heur();
        return { f, actions: h.decision.actions, letters: h.decision.letters, thought: h.thought, hidden: h.hiddenThought, plan: undefined as string | undefined, fallback: true };
      }
      const r = await callStructured<LordLlmOutput>({
        client,
        guard,
        turn: t,
        role: settings.roles.lord,
        system: lordSystem(pack, config, f, { ...persona(lordChar), temperament: personalities[f] }),
        user: lordUser(pack, config, report, advice.map(plainAdvice), carry[f]),
        tool: LORD_TOOL,
        schema: LordOutputSchema,
        prepare: (i) => ({ ...i, actions: normalizeActions(i.actions) }),
      });
      track(stats.roles.lord, r);
      if (!r.value) {
        const h = heur();
        return { f, actions: h.decision.actions, letters: h.decision.letters, thought: h.thought, hidden: h.hiddenThought, plan: carry[f]?.plan, fallback: true };
      }
      return { f, actions: r.value.actions, letters: r.value.letters as Letter[], thought: r.value.thought, hidden: r.value.hiddenThought, plan: r.value.plan, fallback: false };
    }),
  );

  // ---- 3. 엔진 해결 (엔진이 행동 유효성을 한 번 더 검사하고, 무효는 INVALID_ORDER로 남긴다) ----
  const raw: Partial<Record<FactionId, { actions: unknown[]; letters: Letter[] }>> = {};
  const decisions: DecisionRecord[] = [];
  for (const a of advisorResults) {
    decisions.push({ agentId: a.out.agentId, role: 'advisor', faction: a.f, publicThought: a.out.rationale, hiddenAgenda: a.out.hiddenAgenda, actions: a.out.recommendation, ...(a.fallback ? { fallback: true } : {}) });
  }
  for (const l of lordResults) {
    raw[l.f] = { actions: l.actions, letters: l.letters };
    const report = st.reports[l.f]!;
    decisions.push({
      agentId: report.lord?.id ?? `${l.f}-lord`,
      role: 'lord',
      faction: l.f,
      personality: personalities[l.f],
      publicThought: l.thought,
      hiddenThought: l.hidden,
      ...(l.plan ? { plan: l.plan } : {}),
      actions: l.actions,
      letters: l.letters,
      ...(l.fallback ? { fallback: true } : {}),
    });
  }
  const res = resolveTurn(st.state, raw);
  const s = res.state;
  const events = [...st.events, ...res.events];
  for (const l of lordResults) carry[l.f] = { plan: l.plan, thought: l.thought, outcome: outcomeLines(s, events, pack, l.f, new Rng(hashSeed(seed, t, l.f, 'outcome'))) };

  // ---- 4. 사관 ----
  const chronRng = new Rng(hashSeed(seed, t, 'chronicle'));
  let chronicle = mockChronicle(s, events, pack, chronRng);
  const year = Math.floor((t - 1) / config.turnsPerYear) + 1;
  const seasonName = pack.calendar.seasonNames[(t - 1) % 4]!;
  if (useLlm()) {
    const digest = eventDigest(s, events, pack, new Rng(hashSeed(seed, t, 'digest')));
    const thoughts = lordResults.map((l) => ({ who: names[l.f], thought: l.thought }));
    const r = await callStructured({
      client,
      guard,
      turn: t,
      role: settings.roles.chronicler,
      system: chronSystem,
      user: chroniclerUser(pack, t, year, seasonName, digest, thoughts, history.slice(-3).map((x) => ({ turn: x.turn, headline: x.chronicle.headline, line: x.chronicle.line }))),
      tool: CHRONICLE_TOOL,
      schema: ChroniclerOutputSchema,
    });
    track(stats.roles.chronicler, r);
    if (r.value) chronicle = r.value;
  } else stats.budgetSkipped++;

  const record: TurnRecord = {
    turn: t,
    year,
    seasonName,
    wind: s.wind,
    state: compactState(s, st),
    events,
    decisions,
    letters: res.letters.map((l) => ({ ...l })),
    chronicle,
  };
  const all = [...history, record];

  // ---- 5. 10턴마다 장 요약 ----
  if (t % 10 === 0 && useLlm()) {
    const from = t - 9;
    const entries = all.filter((x) => x.turn >= from).map((x) => ({ turn: x.turn, ...x.chronicle }));
    const r = await callStructured({
      client,
      guard,
      turn: t,
      role: settings.roles.chronicler,
      system: chronSystem,
      user: chapterUser(from, t, entries),
      tool: CHAPTER_TOOL,
      schema: ChapterOutputSchema,
    });
    track(stats.roles.chapter, r);
    if (r.value) record.chapter = { ...r.value, fromTurn: from, toTurn: t };
  }

  const delta = { tokensIn: guard.total.tokensIn - before.tokensIn, tokensOut: guard.total.tokensOut - before.tokensOut, usd: guard.total.usd - before.usd };
  if (delta.tokensIn > 0) record.usage = { ...delta, usd: round4(delta.usd) };
  say(`T${t} $${delta.usd.toFixed(4)} (누적 $${guard.total.usd.toFixed(4)}) · ${chronicle.headline}`);
  return { state: s, events, record };
}

/** 지난 계절 이 세력이 겪은 일(행위자이거나 대상인 사건)과 무효가 된 명령 */
export function outcomeLines(s: GameState, events: GameEvent[], pack: WorldPack, f: FactionId, rng: Rng): string[] {
  const mine = events.filter((e) => e.actor === f || e.target === f);
  const lines = eventDigest(s, mine.filter((e) => e.type !== 'INVALID_ORDER'), pack, rng)
    .slice(0, 8)
    .map((d) => d.text || d.head);
  for (const e of mine) {
    if (e.type !== 'INVALID_ORDER') continue;
    const d = (e.detail ?? {}) as { action?: string; reason?: string };
    lines.push(`무효가 된 명령: ${d.action ?? '?'} (${d.reason ?? '?'})`);
  }
  return lines;
}

function persona(c: Character) {
  return { name: c.name, stats: c.stats, secretGoal: c.secretGoal };
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;
