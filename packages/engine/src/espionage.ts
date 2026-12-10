import type { Action, EspionageOp } from './actions.js';
import type { Rng } from './rng.js';
import type { FactionId, GameEvent, GameState } from './state.js';
import { addMemory, clamp, findChar, matrix, others } from './state.js';
import { giveOffer, killCharacter, rememberFaction } from './characters.js';

export const SIGNATURE_OPS: Record<FactionId, EspionageOp[]> = {
  might: [],
  wealth: ['BRIBE'],
  trust: ['SOW_DISCORD', 'SPREAD_RUMOR'],
};

export function bestWit(s: GameState, f: FactionId): number {
  let w = 5;
  for (const c of s.characters) if (c.alive && c.faction === f && (c.role === 'advisor' || c.role === 'lord')) w = Math.max(w, c.stats.wit);
  return w;
}

/** SPEC 4.10 성공 확률 */
export function espionageChance(s: GameState, actor: FactionId, target: FactionId, op: EspionageOp): number {
  const e = s.config.espionage;
  const infDiff = clamp((s.factions[actor].influence - s.factions[target].influence) / 100, -1, 1);
  let p = e.base[op] + 0.25 * infDiff + 0.03 * (bestWit(s, actor) - 5);
  if (SIGNATURE_OPS[actor].includes(op)) p += e.signatureBonus;
  p *= matrix(s.config, actor, target);
  return clamp(p, 0.03, 0.95);
}

export function canAfford(s: GameState, f: FactionId, op: EspionageOp): boolean {
  const c = s.config.espionage.cost[op];
  return s.factions[f].gold >= c.gold && s.factions[f].influence >= c.influence;
}

/** 해결 2단계: 첩보 행동 */
export function resolveEspionage(s: GameState, rng: Rng, f: FactionId, a: Action & { type: 'ESPIONAGE' }, events: GameEvent[]): void {
  const e = s.config.espionage;
  const fs = s.factions[f];
  if (!canAfford(s, f, a.op)) {
    events.push({ type: 'INVALID_ORDER', turn: s.turn, actor: f, public: false, detail: { action: 'ESPIONAGE', reason: 'cannot afford' } });
    return;
  }
  const cost = e.cost[a.op];
  fs.gold -= cost.gold;
  fs.influence -= cost.influence;
  const target = a.target;
  const char = a.character ? findChar(s, a.character) : undefined;
  if (char && (!char.alive || char.faction !== target)) {
    events.push({ type: 'INVALID_ORDER', turn: s.turn, actor: f, public: false, detail: { action: 'ESPIONAGE', reason: 'target moved' } });
    return;
  }
  const p = espionageChance(s, f, target, a.op);
  const success = rng.chance(p);
  const pDetect = clamp((success ? e.detectOnSuccess : e.detectOnFail) + (target === 'trust' ? e.trustDetectBonus : 0), 0, 0.95);
  const detected = rng.chance(pDetect);
  const detail: Record<string, string | number | boolean | null> = { op: a.op, success, detected, p: Math.round(p * 100) / 100 };
  if (char) detail.name = char.name;

  if (success) {
    switch (a.op) {
      case 'SCOUT':
        s.scouted.push({ by: f, target, turn: s.turn + 1 });
        break;
      case 'SPREAD_RUMOR':
        if (char) {
          char.loyalty = clamp(char.loyalty - e.rumorLoyalty, 0, 100);
          giveOffer(char, f, 0.3);
        } else {
          const isl = a.island !== undefined ? s.islands[a.island] : undefined;
          if (isl && isl.owner === target) {
            isl.unrest = clamp(isl.unrest + e.rumorUnrest, 0, 100);
            // 가짜 함대 소문 주입
            s.injectedRumors.push({ to: target, where: isl.id, owner: f, strength: Math.round(rng.range(25, 60)), turn: s.turn + 1 });
            detail.island = isl.id;
          }
        }
        break;
      case 'SOW_DISCORD':
        if (char) {
          char.loyalty = clamp(char.loyalty - e.discordLoyalty, 0, 100);
          giveOffer(char, f, 0.5);
          addMemory(char, s.turn, `T${s.turn} 주군이 나를 의심한다는 말을 들었다`, 3);
        }
        break;
      case 'BRIBE':
        if (char) {
          char.loyalty = clamp(char.loyalty - e.bribeLoyalty, 0, 100);
          giveOffer(char, f, 1.0);
          addMemory(char, s.turn, `T${s.turn} 은밀한 금화 꾸러미를 받았다`, 4);
        } else if (a.island !== undefined) {
          const isl = s.islands[a.island];
          if (isl && isl.owner === target) {
            isl.garrison *= 0.6;
            isl.unrest = clamp(isl.unrest + 20, 0, 100);
            detail.island = isl.id;
          }
        }
        break;
      case 'ASSASSINATE':
        if (char) killCharacter(s, rng, char.id, 'assassinated', events);
        break;
    }
  }
  if (detected) {
    const big = a.op === 'ASSASSINATE';
    s.trust[target][f] = clamp(s.trust[target][f] - (big ? 40 : 10), -100, 100);
    if (big) {
      s.credit[f] = clamp(s.credit[f] - 15, 0, 100);
      for (const o of others(f)) if (o !== target) s.trust[o][f] = clamp(s.trust[o][f] - 10, -100, 100);
    }
    rememberFaction(s, target, `T${s.turn} 첩자를 붙잡았다`, big ? 5 : 2);
  }
  events.push({ type: 'ESPIONAGE', turn: s.turn, actor: f, target, character: char?.id, island: a.island, public: detected, detail });
}
