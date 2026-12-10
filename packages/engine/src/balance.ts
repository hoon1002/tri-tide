import type { Ending, FactionId, GameEvent, GameState } from './state.js';
import { FACTIONS, islandsOf, score } from './state.js';

/** 한 게임의 드라마 지표 (SPEC 9장). 정의는 balance 리포트에 그대로 출력한다. */
export interface GameMetrics {
  seed: number;
  turns: number;
  ending: Ending['kind'];
  winner: FactionId | null;
  /** 인물 이탈(BETRAYAL) */
  defections: number;
  /** 조약 위반(TREATY_VIOLATED) + 조약 파기(TREATY_BROKEN) */
  treatyBetrayals: number;
  /** 동맹/불가침 관계 집합의 턴간 변화량 합 */
  allianceChanges: number;
  /** 섬 수 1위가 아닌 두 세력이 동맹/불가침을 맺고 있었던 턴이 있었는가 */
  coalition21: boolean;
  fireSuccess: number;
  backfires: number;
  prayers: number;
  assassinations: number;
  capitalFalls: number;
  /** 마지막 20턴 사이 점수 선두가 바뀌었는가 (게임 길이 ≥ 25일 때만) */
  comeback: boolean;
  invalidOrders: number;
}

export const METRIC_DEFINITIONS: Record<string, string> = {
  betrayals: '게임당 평균 (인물 이탈 BETRAYAL + 조약 위반 TREATY_VIOLATED + 조약 파기 TREATY_BROKEN)',
  defections: '게임당 평균 인물 이탈(BETRAYAL) 수',
  allianceChanges: '게임당 평균, 매 턴 {동맹, 불가침} 쌍 집합의 대칭차 크기 합',
  coalition21: '섬 수 단독 1위 세력을 제외한 두 세력이 동맹/불가침 상태였던 턴이 1번 이상 있는 게임 비율',
  fireRate: '화공 성공(FIRE_ATTACK)이 1번 이상 나온 게임 비율',
  backfireRate: '역풍 폭발(BACKFIRE)이 1번 이상 나온 게임 비율',
  comeback: '종료 20턴 전 점수 선두 ≠ 종료 시 점수 선두인 게임 비율 (25턴 이상 게임만 분모)',
  winRate: '(패권 + 판정승 + 몰락 후 종반전 승리) / 전체 게임. 무승부(대화합, 근소 차 판정)는 별도 집계',
};

export class GameTracker {
  private prevPacts = new Set<string>();
  private leaders: FactionId[] = [];
  m: GameMetrics;

  constructor(seed: number) {
    this.m = {
      seed,
      turns: 0,
      ending: 'equilibrium',
      winner: null,
      defections: 0,
      treatyBetrayals: 0,
      allianceChanges: 0,
      coalition21: false,
      fireSuccess: 0,
      backfires: 0,
      prayers: 0,
      assassinations: 0,
      capitalFalls: 0,
      comeback: false,
      invalidOrders: 0,
    };
  }

  observe(s: GameState, events: GameEvent[]): void {
    const m = this.m;
    for (const e of events) {
      if (e.type === 'BETRAYAL') m.defections++;
      if (e.type === 'TREATY_VIOLATED' || e.type === 'TREATY_BROKEN') m.treatyBetrayals++;
      if (e.type === 'FIRE_ATTACK') m.fireSuccess++;
      if (e.type === 'BACKFIRE') m.backfires++;
      if (e.type === 'PRAY_WIND') m.prayers++;
      if (e.type === 'ESPIONAGE' && e.detail?.op === 'ASSASSINATE' && e.detail.success) m.assassinations++;
      if (e.type === 'CAPTURE' && e.detail?.capital) m.capitalFalls++;
      if (e.type === 'INVALID_ORDER') m.invalidOrders++;
    }
    const pacts = new Set(s.treaties.filter((t) => t.kind === 'alliance' || t.kind === 'nonaggression').map((t) => [t.a, t.b].sort().join('-') + ':' + t.kind));
    for (const p of pacts) if (!this.prevPacts.has(p)) m.allianceChanges++;
    for (const p of this.prevPacts) if (!pacts.has(p)) m.allianceChanges++;
    this.prevPacts = pacts;

    const alive = FACTIONS.filter((f) => s.factions[f].alive);
    if (alive.length === 3) {
      const counts = alive.map((f) => ({ f, n: islandsOf(s, f).length })).sort((a, b) => b.n - a.n);
      if (counts[0]!.n > counts[1]!.n) {
        const lead = counts[0]!.f;
        const [x, y] = alive.filter((f) => f !== lead) as [FactionId, FactionId];
        if (s.treaties.some((t) => ((t.a === x && t.b === y) || (t.a === y && t.b === x)) && (t.kind === 'alliance' || t.kind === 'nonaggression'))) m.coalition21 = true;
      }
    }
    const lead = FACTIONS.slice().sort((a, b) => score(s, b) - score(s, a))[0]!;
    this.leaders.push(lead);
    m.turns = s.turn;
  }

  finish(ending: Ending): GameMetrics {
    const m = this.m;
    m.ending = ending.kind;
    m.winner = ending.winner ?? null;
    m.turns = ending.turn;
    if (this.leaders.length >= 25) {
      const before = this.leaders[this.leaders.length - 21]!;
      const final = ending.winner ?? this.leaders[this.leaders.length - 1]!;
      m.comeback = before !== final;
    }
    return m;
  }
}

export interface BalanceReport {
  n: number;
  crashes: number;
  infiniteLoops: number;
  winRate: Record<FactionId, number>;
  drawRate: number;
  endings: Record<string, number>;
  length: { median: number; mean: number; p10: number; p90: number };
  drama: {
    betrayals: number;
    defections: number;
    allianceChanges: number;
    coalition21: number;
    fireRate: number;
    backfireRate: number;
    comeback: number;
    assassinationsPerGame: number;
    capitalFallsPerGame: number;
    prayersPerGame: number;
  };
  winRateByPersonality?: Record<string, number>;
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[i]!;
}

export function summarize(games: GameMetrics[], crashes: number, infiniteLoops: number): BalanceReport {
  const n = games.length;
  const wins = { might: 0, wealth: 0, trust: 0 } as Record<FactionId, number>;
  let draws = 0;
  const endings: Record<string, number> = {};
  for (const g of games) {
    if (g.winner) wins[g.winner]++;
    else draws++;
    endings[g.ending] = (endings[g.ending] ?? 0) + 1;
  }
  const lens = games.map((g) => g.turns).sort((a, b) => a - b);
  const avg = (f: (g: GameMetrics) => number) => (n ? games.reduce((a, g) => a + f(g), 0) / n : 0);
  const cbGames = games.filter((g) => g.turns >= 25);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return {
    n,
    crashes,
    infiniteLoops,
    winRate: { might: r(wins.might / Math.max(1, n)), wealth: r(wins.wealth / Math.max(1, n)), trust: r(wins.trust / Math.max(1, n)) },
    drawRate: r(draws / Math.max(1, n)),
    endings: Object.fromEntries(Object.entries(endings).map(([k, v]) => [k, r(v / Math.max(1, n))])),
    length: { median: pct(lens, 0.5), mean: r(avg((g) => g.turns)), p10: pct(lens, 0.1), p90: pct(lens, 0.9) },
    drama: {
      betrayals: r(avg((g) => g.defections + g.treatyBetrayals)),
      defections: r(avg((g) => g.defections)),
      allianceChanges: r(avg((g) => g.allianceChanges)),
      coalition21: r(avg((g) => (g.coalition21 ? 1 : 0))),
      fireRate: r(avg((g) => (g.fireSuccess > 0 ? 1 : 0))),
      backfireRate: r(avg((g) => (g.backfires > 0 ? 1 : 0))),
      comeback: r(cbGames.length ? cbGames.filter((g) => g.comeback).length / cbGames.length : 0),
      assassinationsPerGame: r(avg((g) => g.assassinations)),
      capitalFallsPerGame: r(avg((g) => g.capitalFalls)),
      prayersPerGame: r(avg((g) => g.prayers)),
    },
  };
}

/** SPEC 9장 기준 대비 판정 */
export function checkTargets(rep: BalanceReport): { name: string; value: string; target: string; ok: boolean }[] {
  const rows: { name: string; value: string; target: string; ok: boolean }[] = [];
  rows.push({ name: 'crashes', value: String(rep.crashes), target: '0', ok: rep.crashes === 0 });
  rows.push({ name: 'infinite loops', value: String(rep.infiniteLoops), target: '0', ok: rep.infiniteLoops === 0 });
  for (const f of FACTIONS) rows.push({ name: `win rate ${f}`, value: rep.winRate[f].toFixed(3), target: '0.28~0.40', ok: rep.winRate[f] >= 0.28 && rep.winRate[f] <= 0.4 });
  rows.push({ name: 'median length', value: String(rep.length.median), target: '60~110', ok: rep.length.median >= 60 && rep.length.median <= 110 });
  rows.push({ name: 'betrayals/game', value: rep.drama.betrayals.toFixed(2), target: '>= 1', ok: rep.drama.betrayals >= 1 });
  rows.push({ name: 'alliance changes/game', value: rep.drama.allianceChanges.toFixed(2), target: '>= 2', ok: rep.drama.allianceChanges >= 2 });
  rows.push({ name: '2:1 coalition rate', value: rep.drama.coalition21.toFixed(3), target: '>= 0.15', ok: rep.drama.coalition21 >= 0.15 });
  rows.push({ name: 'comeback rate', value: rep.drama.comeback.toFixed(3), target: '>= 0.20', ok: rep.drama.comeback >= 0.2 });
  rows.push({ name: 'fire success rate', value: rep.drama.fireRate.toFixed(3), target: '(report)', ok: rep.drama.fireRate > 0 });
  rows.push({ name: 'backfire rate', value: rep.drama.backfireRate.toFixed(3), target: '(report)', ok: rep.drama.backfireRate > 0 });
  return rows;
}
