import type { Ending, FactionId, GameEvent, GameState } from './state.js';
import { FACTIONS, islandsOf, score } from './state.js';

export function scores(s: GameState): Record<FactionId, number> {
  return Object.fromEntries(FACTIONS.map((f) => [f, score(s, f)])) as Record<FactionId, number>;
}

/** 판정승: 최고 점수가 2위보다 5% 이상 높을 때만 승자, 아니면 무승부 */
export function judge(s: GameState, by: 'score' | 'islands'): FactionId | undefined {
  const alive = FACTIONS.filter((f) => s.factions[f].alive);
  const val = (f: FactionId) => (by === 'islands' ? islandsOf(s, f).length * 1000 + score(s, f) : score(s, f));
  const sorted = alive.slice().sort((a, b) => val(b) - val(a));
  const [a, b] = sorted;
  if (!a) return undefined;
  if (!b) return a;
  if (by === 'islands') return val(a) > val(b) ? a : undefined;
  return val(a) >= val(b) * 1.05 ? a : undefined;
}

function eliminate(s: GameState, f: FactionId, events: GameEvent[]): void {
  const fs = s.factions[f];
  fs.alive = false;
  fs.eliminatedTurn = s.turn;
  for (const isl of islandsOf(s, f)) {
    isl.owner = null;
    isl.governor = null;
  }
  s.fleets = s.fleets.filter((x) => x.owner !== f);
  for (const c of s.characters) {
    if (c.faction !== f || !c.alive) continue;
    c.faction = null;
    c.role = 'free';
    c.post = null;
    c.offer = null;
    c.loyalty = 50;
  }
  s.treaties = s.treaties.filter((t) => t.a !== f && t.b !== f);
  s.proposals = s.proposals.filter((p) => p.from !== f && p.to !== f);
  events.push({ type: 'ELIMINATED', turn: s.turn, target: f, public: true });
  if (s.endgameStart === null) s.endgameStart = s.turn;
}

/** 종료 조건 확인 (4.12). 종료되면 s.ending을 채운다. */
export function checkVictory(s: GameState, events: GameEvent[]): Ending | null {
  const v = s.config.victory;
  // 몰락
  for (const f of FACTIONS) {
    const fs = s.factions[f];
    if (!fs.alive) continue;
    const capitalLost = s.islands[fs.capital]!.owner !== f;
    const noFleets = !s.fleets.some((x) => x.owner === f);
    const noIslands = islandsOf(s, f).length === 0;
    if ((capitalLost && noFleets) || (noIslands && noFleets)) eliminate(s, f, events);
  }
  const alive = FACTIONS.filter((f) => s.factions[f].alive);
  const end = (kind: Ending['kind'], winner?: FactionId): Ending => {
    s.ending = { kind, winner, scores: scores(s), turn: s.turn };
    events.push({ type: 'ENDING', turn: s.turn, actor: winner, public: true, detail: { kind } });
    return s.ending;
  };
  if (alive.length === 1) return end(s.endgameStart !== null ? 'collapse' : 'hegemony', alive[0]);
  if (alive.length === 0) return end('collapse');

  // 패권
  for (const f of alive) {
    const n = islandsOf(s, f).length;
    s.hegemonyHold[f] = n >= v.hegemonyIslands ? s.hegemonyHold[f] + 1 : 0;
    const enemyCaps = FACTIONS.filter((o) => o !== f).map((o) => s.factions[o].capital);
    const allCaps = enemyCaps.every((c) => s.islands[c]!.owner === f);
    if (s.hegemonyHold[f] >= v.hegemonyHoldTurns || allCaps) return end('hegemony', f);
  }
  // 대화합
  // 대화합은 이야기 후반에만 (M3 실측: LLM 군주들이 초반에 손쉽게 3자 동맹으로 끝냈다)
  if (s.concordHold >= v.concordHoldTurns && s.turn >= v.concordEarliestTurn) return end('concord');
  // 종반전
  if (s.endgameStart !== null && s.turn - s.endgameStart >= v.endgameTurns) return end('collapse', judge(s, 'islands'));
  // 균형
  if (s.turn >= s.config.maxTurns) {
    if (alive.length === 3) return end('equilibrium', judge(s, 'score'));
    return end('collapse', judge(s, 'islands'));
  }
  return null;
}
