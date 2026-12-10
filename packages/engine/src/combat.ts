import type { Rng } from './rng.js';
import type { FactionId, Fleet, GameEvent, GameState, Island, Route } from './state.js';
import { addMemory, allied, atPeace, clamp, cleanupFleets, findChar, findIsland, islandsOf, matrix, neighbors, round1 } from './state.js';
import { windMult, windRelation } from './wind.js';
import { violateTreaty } from './diplomacy.js';
import { killCharacter, rememberFaction } from './characters.js';

export function commanderMult(s: GameState, fl: Fleet): number {
  const c = fl.commander ? findChar(s, fl.commander) : undefined;
  return 1 + 0.04 * ((c?.stats.might ?? 5) - 5);
}

export function moraleMult(s: GameState, f: FactionId | null): number {
  return f ? clamp(s.factions[f].morale, 0.7, 1.1) : 1;
}

export interface BattleInput {
  attStrength: number;
  matrix: number;
  windMult: number;
  commanderMult: number;
  attMorale: number;
  defStrength: number;
  garrison: number;
  fortressLevel: number;
  defMorale: number;
}

/** SPEC 4.8 공식 (noise 제외) */
export function battleRatio(b: BattleInput, fortressBonus = 0.25): number {
  const A = b.attStrength * b.matrix * b.windMult * b.commanderMult * b.attMorale;
  const D = Math.max(1, (b.defStrength + b.garrison) * (1 + fortressBonus * b.fortressLevel) * b.defMorale);
  return A / D;
}

export type BattleOutcome = 'decisive' | 'bloody' | 'stalemate' | 'repelled';

export function classify(s: GameState, ratio: number): BattleOutcome {
  const c = s.config.combat;
  if (ratio >= c.decisive) return 'decisive';
  if (ratio >= 1.0) return 'bloody';
  if (ratio >= c.repel) return 'stalemate';
  return 'repelled';
}

export function lossFractions(s: GameState, ratio: number, outcome: BattleOutcome): { att: number; def: number } {
  const base = s.config.combat.lossBase;
  let att = clamp(base / ratio, 0.05, 0.85);
  let def = clamp(base * ratio, 0.05, 1);
  if (outcome === 'decisive') def = Math.max(def, 0.7);
  if (outcome === 'repelled') att = Math.max(att, 0.4);
  // 승자의 손실이 더 적게
  if (ratio >= 1 && att >= def) att = def * 0.8;
  if (ratio < 1 && def >= att) def = att * 0.8;
  return { att, def };
}

/** 방어에 참여하는 함대: 섬에 있는 소유자/동맹 함대 + 인접 1홉 동맹 함대 */
function defendersAt(s: GameState, isl: Island, attacker: FactionId): Fleet[] {
  if (!isl.owner) return [];
  const owner = isl.owner;
  const near = new Set(neighbors(s, isl.id));
  return s.fleets.filter((fl) => {
    if (fl.transit || fl.owner === attacker || fl.strength < 1) return false;
    if (fl.at === isl.id) return allied(s, owner, fl.owner);
    return fl.owner !== owner && allied(s, owner, fl.owner) && !allied(s, attacker, fl.owner) && near.has(fl.at);
  });
}

function retreatTarget(s: GameState, fl: Fleet, from: number): number | null {
  for (const n of neighbors(s, from)) if (s.islands[n]!.owner === fl.owner) return n;
  return null;
}

function hurtCommander(s: GameState, fl: Fleet, delta: number): void {
  const c = fl.commander ? findChar(s, fl.commander) : undefined;
  if (c) c.loyalty = clamp(c.loyalty + delta, 0, 100);
}

/** 함대가 섬에 도착해 공격 (점령 포함) */
export function assaultIsland(s: GameState, rng: Rng, fl: Fleet, route: Route, from: number, events: GameEvent[]): void {
  const isl = findIsland(s, route.a === from ? route.b : route.a);
  const att = fl.owner;
  const def = isl.owner;
  if (def === att) {
    fl.at = isl.id;
    return;
  }
  if (def && atPeace(s, att, def)) violateTreaty(s, att, def, events);
  const defenders = defendersAt(s, isl, att);
  const defStr = defenders.reduce((a, x) => a + x.strength, 0);
  const input: BattleInput = {
    attStrength: fl.strength,
    matrix: matrix(s.config, att, def),
    windMult: windMult(s, route, from),
    commanderMult: commanderMult(s, fl),
    attMorale: moraleMult(s, att),
    defStrength: defStr,
    garrison: isl.garrison,
    fortressLevel: isl.defense,
    defMorale: moraleMult(s, def),
  };
  const noise = rng.range(1 - s.config.combat.noise, 1 + s.config.combat.noise);
  const ratio = battleRatio(input, s.config.combat.fortressBonus) * noise;
  const outcome = classify(s, ratio);
  const loss = lossFractions(s, ratio, outcome);
  const attBefore = fl.strength;
  fl.strength *= 1 - loss.att;
  fl.mercs = Math.min(fl.mercs, fl.strength);
  for (const d of defenders) {
    d.strength *= 1 - loss.def;
    d.mercs = Math.min(d.mercs, d.strength);
  }
  isl.garrison *= 1 - loss.def;
  const captured = outcome === 'decisive' || outcome === 'bloody';
  const detail: Record<string, string | number | boolean | null> = {
    ratio: round1(ratio),
    outcome,
    attBefore: Math.round(attBefore),
    defBefore: Math.round(defStr + input.garrison),
    wind: windRelation(s.wind, route, from),
    from,
  };
  events.push({ type: 'BATTLE', turn: s.turn, actor: att, target: def ?? undefined, island: isl.id, fleet: fl.id, public: true, detail });

  if (captured) {
    for (const d of defenders) {
      if (d.at !== isl.id) continue;
      const to = retreatTarget(s, d, isl.id);
      if (to === null) d.strength = 0;
      else d.at = to;
    }
    const moved = fl.strength * s.config.combat.garrisonOnCapture;
    fl.strength -= moved;
    isl.garrison = moved;
    isl.owner = att;
    isl.unrest = clamp(isl.unrest + s.config.unrest.capture, 0, 100);
    if (isl.governor) {
      const g = findChar(s, isl.governor);
      if (g) g.post = null;
      isl.governor = null;
    }
    fl.at = isl.id;
    s.factions[att].morale = clamp(s.factions[att].morale + 0.03, 0.7, 1.1);
    hurtCommander(s, fl, s.config.characters.victoryLoyalty);
    const ev: GameEvent = { type: 'CAPTURE', turn: s.turn, actor: att, target: def ?? undefined, island: isl.id, public: true, detail: { capital: isl.kind === 'capital' } };
    events.push(ev);
    if (def) {
      s.factions[def].morale = clamp(s.factions[def].morale - 0.04, 0.7, 1.1);
      rememberFaction(s, def, `T${s.turn} ${isl.name}을(를) 잃었다`, isl.kind === 'capital' ? 5 : 3);
      // might가 wealth 섬을 점령하면 약탈
      if (att === 'might' && def === 'wealth') {
        const take = Math.min(s.config.combat.plunderGold, Math.max(0, s.factions.wealth.gold));
        s.factions.wealth.gold -= take;
        s.factions.might.gold += take + 5;
        events.push({ type: 'PLUNDER', turn: s.turn, actor: att, target: def, island: isl.id, value: Math.round(take + 5), public: true });
      }
      if (isl.id === s.factions[def].capital) {
        const lord = s.characters.find((c) => c.alive && c.faction === def && c.role === 'lord');
        if (lord && rng.chance(s.config.combat.lordDeathOnCapitalFall)) killCharacter(s, rng, lord.id, 'fell with the capital', events);
      }
    }
  } else {
    // 교착/격퇴: 공격 함대 귀환
    fl.at = from;
    if (def) s.factions[def].morale = clamp(s.factions[def].morale + 0.02, 0.7, 1.1);
    s.factions[att].morale = clamp(s.factions[att].morale - (outcome === 'repelled' ? 0.04 : 0.01), 0.7, 1.1);
    if (outcome === 'repelled') {
      hurtCommander(s, fl, -s.config.characters.defeatLoyalty);
      const c = fl.commander ? findChar(s, fl.commander) : undefined;
      if (c) addMemory(c, s.turn, `T${s.turn} ${isl.name} 공략에 실패했다`, 3);
    }
  }
  cleanupFleets(s);
}

/** 화공: 해결 시점의 바람으로 판정. 순풍이 아니면 역풍 폭발 */
export function fireAttack(s: GameState, rng: Rng, fl: Fleet, route: Route, events: GameEvent[]): void {
  const from = fl.at;
  const targetId = route.a === from ? route.b : route.a;
  const isl = findIsland(s, targetId);
  const att = fl.owner;
  const rel = windRelation(s.wind, route, from);
  const power = s.config.combat.fireBase + s.config.combat.firePerShip * fl.fireships;
  const ships = fl.fireships;
  fl.fireships = 0;
  if (rel !== 'favorable') {
    const dmg = power * s.config.wind.backfireMult * rng.range(0.85, 1.15);
    fl.strength = Math.max(0, fl.strength - dmg);
    s.factions[att].morale = clamp(s.factions[att].morale - 0.06, 0.7, 1.1);
    hurtCommander(s, fl, -s.config.characters.defeatLoyalty);
    events.push({ type: 'BACKFIRE', turn: s.turn, actor: att, target: isl.owner ?? undefined, island: isl.id, route: route.id, fleet: fl.id, value: Math.round(dmg), public: true, detail: { ships } });
    rememberFaction(s, att, `T${s.turn} ${isl.name} 앞바다에서 바람이 등을 돌렸다`, 5);
    cleanupFleets(s);
    return;
  }
  if (isl.owner && atPeace(s, att, isl.owner)) violateTreaty(s, att, isl.owner, events);
  const enemies = s.fleets.filter((x) => !x.transit && x.at === isl.id && x.owner !== att && !allied(s, att, x.owner));
  const total = power * s.config.wind.fireMult * matrix(s.config, att, isl.owner) * rng.range(0.85, 1.15);
  const enemyStr = enemies.reduce((a, x) => a + x.strength, 0);
  let dealt = 0;
  for (const e of enemies) {
    const d = Math.min(e.strength, (total * e.strength) / Math.max(1, enemyStr));
    e.strength -= d;
    dealt += d;
  }
  const gDmg = Math.min(isl.garrison, total * (enemies.length ? 0.3 : 0.6));
  isl.garrison -= gDmg;
  dealt += gDmg;
  isl.unrest = clamp(isl.unrest + 10, 0, 100);
  events.push({ type: 'FIRE_ATTACK', turn: s.turn, actor: att, target: isl.owner ?? undefined, island: isl.id, route: route.id, fleet: fl.id, value: Math.round(dealt), public: true, detail: { ships } });
  if (isl.owner) rememberFaction(s, isl.owner, `T${s.turn} ${isl.name}의 바다가 불탔다`, 4);
  cleanupFleets(s);
}

/** 같은 항로를 반대 방향으로 지나는 적대 함대의 해상 조우 */
export function seaEncounters(s: GameState, rng: Rng, events: GameEvent[]): void {
  const moving = s.fleets.filter((x) => x.transit);
  for (let i = 0; i < moving.length; i++) {
    for (let j = i + 1; j < moving.length; j++) {
      const a = moving[i]!, b = moving[j]!;
      if (!a.transit || !b.transit || a.strength < 1 || b.strength < 1) continue;
      if (a.transit.routeId !== b.transit.routeId || a.transit.from === b.transit.from) continue;
      if (a.owner === b.owner || allied(s, a.owner, b.owner)) continue;
      if (atPeace(s, a.owner, b.owner)) continue; // 불가침/휴전 중이면 서로 지나친다
      const ra = a.strength * matrix(s.config, a.owner, b.owner) * commanderMult(s, a) * moraleMult(s, a.owner);
      const rb = b.strength * matrix(s.config, b.owner, a.owner) * commanderMult(s, b) * moraleMult(s, b.owner);
      const ratio = (ra / Math.max(1, rb)) * rng.range(0.85, 1.15);
      const base = s.config.combat.lossBase;
      a.strength *= 1 - clamp(base / ratio, 0.05, 0.85);
      b.strength *= 1 - clamp(base * ratio, 0.05, 0.85);
      const loser = ratio >= 1 ? b : a;
      // 패자는 출발지로 회항
      if (loser.transit) {
        loser.at = loser.transit.from;
        loser.transit = null;
      }
      events.push({ type: 'SEA_BATTLE', turn: s.turn, actor: a.owner, target: b.owner, route: a.transit?.routeId ?? b.transit?.routeId, public: true, detail: { winner: (ratio >= 1 ? a : b).owner, ratio: round1(ratio) } });
    }
  }
  cleanupFleets(s);
}

/** 섬에 남은 적대 함대가 없는 수도가 있는지 등은 victory에서 판단 */
export function fleetCount(s: GameState, f: FactionId): number {
  return s.fleets.filter((x) => x.owner === f).length;
}

export function totalStrength(s: GameState, f: FactionId): number {
  return s.fleets.filter((x) => x.owner === f).reduce((a, x) => a + x.strength, 0) + islandsOf(s, f).reduce((a, x) => a + x.garrison, 0);
}
