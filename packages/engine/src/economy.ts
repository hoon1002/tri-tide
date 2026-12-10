import type { FactionId, GameEvent, GameState } from './state.js';
import { FACTIONS, clamp, cleanupFleets, hasTreaty, islandsOf, others } from './state.js';

export interface Income {
  gold: number;
  supplies: number;
  influence: number;
  upkeepSupplies: number;
  upkeepGold: number;
}

export function computeIncome(s: GameState, f: FactionId): Income {
  const e = s.config.economy;
  let gold = 0, supplies = 0, influence = 1;
  for (const isl of islandsOf(s, f)) {
    const mult = isl.unrest > 50 ? 0.5 : 1;
    let g = e.islandGold, sp = e.islandSupplies, inf = 0;
    for (const b of isl.buildings) {
      if (b === 'farmland') sp += e.farmland;
      if (b === 'market') g += e.market;
      if (b === 'shrine') inf += e.shrine;
      if (b === 'port') g += e.port;
    }
    if (isl.kind === 'capital') (g += e.capital.gold, (sp += e.capital.supplies), (inf += e.capital.influence));
    gold += g * mult;
    supplies += sp * mult;
    influence += inf * mult;
  }
  if (f === 'wealth') gold *= 1 + e.wealthGoldBonus;
  if (f === 'trust') influence *= 1 + e.trustInfluenceBonus;
  for (const o of others(f)) if (hasTreaty(s, f, o, 'trade')) gold += e.tradeGold;
  if (s.factions[f].famineUntil > s.turn) supplies *= 0.5;

  const fleets = s.fleets.filter((x) => x.owner === f);
  const str = fleets.reduce((a, x) => a + x.strength, 0);
  const mercs = fleets.reduce((a, x) => a + x.mercs, 0);
  const garrison = islandsOf(s, f).reduce((a, x) => a + x.garrison, 0);
  const upkeepSupplies = str * e.fleetUpkeep * (f === 'might' ? e.mightUpkeepMult : 1) + garrison * e.garrisonUpkeep;
  const buildings = islandsOf(s, f).reduce((a, x) => a + x.buildings.length, 0);
  const upkeepGold = buildings * e.buildingUpkeep + mercs * 0.1;
  return { gold, supplies, influence, upkeepSupplies, upkeepGold };
}

/** 정산 단계: 수입, 유지비, 군량 부족 페널티, 민심/주둔군 자연 변화 */
export function settleEconomy(s: GameState, events: GameEvent[]): void {
  const e = s.config.economy;
  for (const f of FACTIONS) {
    const fs = s.factions[f];
    if (!fs.alive) continue;
    const inc = computeIncome(s, f);
    fs.gold += inc.gold - inc.upkeepGold;
    fs.supplies += inc.supplies - inc.upkeepSupplies;
    fs.influence += inc.influence;
    if (fs.supplies < 0) {
      fs.morale = clamp(fs.morale - 0.05, 0.7, 1.1);
      for (const fl of s.fleets) if (fl.owner === f) fl.strength *= 1 - e.starvationFleetLoss;
      for (const isl of islandsOf(s, f)) isl.unrest = clamp(isl.unrest + s.config.unrest.starvation, 0, 100);
      events.push({ type: 'STARVATION', turn: s.turn, target: f, public: false, value: Math.round(fs.supplies) });
      fs.supplies = Math.max(fs.supplies, -40);
    } else {
      fs.morale = clamp(fs.morale + (fs.morale < 1 ? 0.01 : -0.005), 0.7, 1.1);
    }
    if (fs.gold < 0) {
      let deserted = 0;
      for (const fl of s.fleets) {
        if (fl.owner !== f || fl.mercs <= 0) continue;
        deserted += fl.mercs;
        fl.strength = Math.max(0, fl.strength - fl.mercs);
        fl.mercs = 0;
      }
      if (deserted > 0) events.push({ type: 'MERCS_DESERT', turn: s.turn, target: f, public: false, value: Math.round(deserted) });
      fs.gold = Math.max(fs.gold, -30);
    }
    fs.gold = Math.round(fs.gold * 10) / 10;
    fs.supplies = Math.round(fs.supplies * 10) / 10;
    fs.influence = Math.round(fs.influence * 10) / 10;
  }
  for (const isl of s.islands) {
    isl.unrest = clamp(isl.unrest - s.config.unrest.decay, 0, 100);
    const cap = isl.kind === 'capital' ? s.config.start.capitalGarrison : isl.owner ? s.config.start.garrison : s.config.start.neutralGarrison[1];
    if (isl.garrison < cap) isl.garrison = Math.min(cap, isl.garrison + (isl.owner ? 1 : 0.5));
  }
  cleanupFleets(s);
}
