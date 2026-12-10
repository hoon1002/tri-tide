import type { Rng } from './rng.js';
import type { GameEvent, GameState } from './state.js';
import { FACTIONS, clamp, islandsOf } from './state.js';
import { makeCharacter } from './characters.js';

export const EVENT_CARDS = ['STORM', 'PLAGUE', 'FAMINE', 'TALENT_APPEARS', 'RELIC_FOUND', 'WINDFALL', 'SCHISM', 'OMEN', 'TRADE_BOOM'] as const;
export type EventCard = (typeof EVENT_CARDS)[number];

const WEIGHTS: Record<EventCard, number> = {
  STORM: 1.4,
  PLAGUE: 1,
  FAMINE: 0.8,
  TALENT_APPEARS: 1,
  RELIC_FOUND: 0.8,
  WINDFALL: 1,
  SCHISM: 0.9,
  OMEN: 1,
  TRADE_BOOM: 0.8,
};

/** 사건 단계: 턴당 drawChance 확률로 카드 1장 */
export function drawEvent(s: GameState, rng: Rng, events: GameEvent[]): void {
  if (!rng.chance(s.config.events.drawChance)) return;
  const card = rng.weighted(EVENT_CARDS.map((c) => ({ item: c, w: WEIGHTS[c] })));
  const alive = FACTIONS.filter((f) => s.factions[f].alive);
  const ev: GameEvent = { type: card, turn: s.turn, public: true };
  switch (card) {
    case 'STORM': {
      const r = rng.pick(s.routes);
      r.blockedUntil = s.turn + 2;
      ev.route = r.id;
      let hurt = 0;
      for (const fl of s.fleets) {
        if ((fl.transit && fl.transit.routeId === r.id) || (!fl.transit && (fl.at === r.a || fl.at === r.b))) {
          const d = fl.strength * 0.12;
          fl.strength -= d;
          hurt += d;
        }
      }
      ev.value = Math.round(hurt);
      break;
    }
    case 'PLAGUE': {
      const isl = rng.pick(s.islands);
      isl.unrest = clamp(isl.unrest + 25, 0, 100);
      isl.garrison *= 0.8;
      ev.island = isl.id;
      ev.target = isl.owner ?? undefined;
      break;
    }
    case 'FAMINE': {
      if (!alive.length) return;
      const f = rng.pick(alive);
      s.factions[f].famineUntil = s.turn + 3;
      ev.target = f;
      break;
    }
    case 'TALENT_APPEARS': {
      const name = s.freeNamePool.shift();
      if (!name) return;
      const c = makeCharacter(rng, `free-${s.turn}-${s.characters.length}`, name, null, 'free', s.turn);
      s.characters.push(c);
      ev.character = c.id;
      break;
    }
    case 'RELIC_FOUND': {
      if (!alive.length) return;
      const f = rng.pick(alive);
      s.factions[f].influence += 15;
      s.factions[f].morale = clamp(s.factions[f].morale + 0.03, 0.7, 1.1);
      ev.target = f;
      break;
    }
    case 'WINDFALL': {
      if (!alive.length) return;
      const f = rng.pick(alive);
      s.factions[f].gold += 30;
      ev.target = f;
      break;
    }
    case 'SCHISM': {
      const owned = s.islands.filter((i) => i.owner !== null);
      if (!owned.length) return;
      const shrines = owned.filter((i) => i.buildings.includes('shrine'));
      const isl = rng.pick(shrines.length ? shrines : owned);
      isl.unrest = clamp(isl.unrest + 30, 0, 100);
      ev.island = isl.id;
      ev.target = isl.owner ?? undefined;
      break;
    }
    case 'OMEN': {
      ev.detail = { sign: rng.int(0, 5) };
      break;
    }
    case 'TRADE_BOOM': {
      for (const f of alive) {
        const markets = islandsOf(s, f).filter((i) => i.buildings.includes('market')).length;
        s.factions[f].gold += markets * 8;
      }
      break;
    }
  }
  events.push(ev);
}

/** 민심 폭발: unrest가 임계치를 넘은 비수도 섬은 중립으로 이탈 */
export function revolts(s: GameState, events: GameEvent[]): void {
  for (const isl of s.islands) {
    if (!isl.owner || isl.kind === 'capital' || isl.unrest < s.config.unrest.revoltAt) continue;
    const from = isl.owner;
    isl.owner = null;
    isl.garrison = 10;
    isl.unrest = 30;
    if (isl.governor) {
      const g = s.characters.find((c) => c.id === isl.governor);
      if (g) g.post = null;
      isl.governor = null;
    }
    events.push({ type: 'REVOLT', turn: s.turn, target: from, island: isl.id, public: true });
  }
}
