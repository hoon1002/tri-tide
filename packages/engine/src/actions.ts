import { z } from 'zod';
import type { Config } from './config.js';
import type { FactionId, GameState } from './state.js';
import { BUILDING_KINDS, FACTIONS, atPeace, allied, findChar, findFleet, findIsland, routeBetween } from './state.js';
import { windRelation } from './wind.js';
import { apFor, hasMod } from './modifiers.js';

const Faction = z.enum(FACTIONS);

export const ESPIONAGE_OPS = ['SCOUT', 'SPREAD_RUMOR', 'SOW_DISCORD', 'BRIBE', 'ASSASSINATE'] as const;
export type EspionageOp = (typeof ESPIONAGE_OPS)[number];
export const DIPLOMACY_KINDS = ['PROPOSE_ALLIANCE', 'NONAGGRESSION', 'TRADE', 'ULTIMATUM', 'CEASEFIRE', 'BREAK_TREATY', 'LETTER'] as const;
export type DiplomacyKind = (typeof DIPLOMACY_KINDS)[number];

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('MOVE_FLEET'), fleetId: z.string(), to: z.number().int() }),
  z.object({ type: z.literal('ATTACK'), fleetId: z.string(), target: z.number().int() }),
  z.object({ type: z.literal('FIRE_ATTACK'), fleetId: z.string(), route: z.number().int() }),
  z.object({ type: z.literal('RECRUIT'), island: z.number().int(), amount: z.number().int().min(1).max(40) }),
  z.object({ type: z.literal('HIRE_MERCS'), island: z.number().int(), amount: z.number().int().min(1).max(40) }),
  z.object({ type: z.literal('BUILD'), island: z.number().int(), kind: z.enum([...BUILDING_KINDS, 'fireship']) }),
  z.object({
    type: z.literal('ESPIONAGE'),
    target: Faction,
    op: z.enum(ESPIONAGE_OPS),
    character: z.string().optional(),
    island: z.number().int().optional(),
  }),
  z.object({
    type: z.literal('DIPLOMACY'),
    to: Faction,
    kind: z.enum(DIPLOMACY_KINDS),
    text: z.string().max(400).default(''),
    secret: z.boolean().default(false),
  }),
  z.object({ type: z.literal('PRAY_WIND'), direction: z.number().int().min(0).max(5) }),
  z.object({
    type: z.literal('APPOINT'),
    character: z.string(),
    post: z.enum(['governor', 'commander', 'advisor']),
    island: z.number().int().optional(),
    fleetId: z.string().optional(),
  }),
  z.object({ type: z.literal('RECRUIT_TALENT'), character: z.string() }),
]);
export type Action = z.infer<typeof ActionSchema>;

export const LetterSchema = z.object({
  to: z.union([Faction, z.literal('all')]),
  text: z.string().min(1).max(400),
  secret: z.boolean().default(false),
});
export type Letter = z.infer<typeof LetterSchema>;

export interface Decision {
  actions: Action[];
  letters: Letter[];
}

/** AP를 소모하지 않는 행동 (서신성 외교) */
export function isFreeAction(a: Action): boolean {
  return a.type === 'DIPLOMACY' && (a.kind === 'LETTER' || a.kind === 'ULTIMATUM');
}

export function talentCost(s: GameState, id: string): number {
  const c = findChar(s, id);
  if (!c) return Infinity;
  const st = c.stats;
  const sum = st.might + st.wit + st.charm + st.integrity;
  return Math.round(s.config.characters.talentCostBase + s.config.characters.talentCostPerStat * sum);
}

export function recruitCost(cfg: Config, f: FactionId, amount: number): { gold: number; supplies: number } {
  const e = cfg.economy;
  let disc = f === 'might' ? 1 - e.mightRecruitDiscount : 1;
  if (hasMod(cfg, 'recruit_cost_minus_10', f)) disc *= 0.9;
  return { gold: Math.ceil(amount * e.recruitGold * disc), supplies: Math.ceil(amount * e.recruitSupplies * disc) };
}

export function mercCost(cfg: Config, f: FactionId, amount: number): number {
  const e = cfg.economy;
  return Math.ceil(amount * e.mercGold * (f === 'wealth' ? 1 - e.wealthMercDiscount : 1));
}

/**
 * 엔진 유효성 검사. 현재 상태 기준(결정 시점). null이면 유효, 아니면 거부 사유.
 * 자원 충분 여부는 실행 시점에 다시 확인한다.
 */
export function validateAction(s: GameState, f: FactionId, a: Action): string | null {
  const fs = s.factions[f];
  if (!fs.alive) return 'faction eliminated';
  const ownFleet = (id: string) => {
    const fl = findFleet(s, id);
    if (!fl || fl.owner !== f) return 'not your fleet';
    if (fl.transit) return 'fleet at sea';
    return null;
  };
  const ownIsland = (id: number) => {
    const isl = s.islands[id];
    if (!isl) return 'no such island';
    if (isl.owner !== f) return 'not your island';
    return null;
  };
  switch (a.type) {
    case 'MOVE_FLEET':
    case 'ATTACK': {
      const err = ownFleet(a.fleetId);
      if (err) return err;
      const fl = findFleet(s, a.fleetId)!;
      const to = a.type === 'MOVE_FLEET' ? a.to : a.target;
      const r = routeBetween(s, fl.at, to);
      if (!r) return 'not adjacent';
      if (r.blockedUntil > s.turn) return 'route blocked by storm';
      const dest = s.islands[to]!;
      if (a.type === 'MOVE_FLEET' && dest.owner !== null && !allied(s, f, dest.owner)) return 'cannot move into hostile island (use ATTACK)';
      if (a.type === 'MOVE_FLEET' && dest.owner === null) return 'cannot move into neutral island (use ATTACK)';
      // 조약 상대 공격은 허용한다(= 조약 위반, 해결 단계에서 처리)
      if (a.type === 'ATTACK' && dest.owner === f) return 'cannot attack own island';
      return null;
    }
    case 'FIRE_ATTACK': {
      const err = ownFleet(a.fleetId);
      if (err) return err;
      const fl = findFleet(s, a.fleetId)!;
      if (fl.fireships < 1) return 'no fireships';
      const r = s.routes[a.route];
      if (!r || (r.a !== fl.at && r.b !== fl.at)) return 'route not at fleet location';
      if (r.blockedUntil > s.turn) return 'route blocked by storm';
      if (windRelation(s.wind, r, fl.at) !== 'favorable') return 'wind not favorable';
      const target = r.a === fl.at ? r.b : r.a;
      const t = s.islands[target]!;
      if (t.owner === f) return 'cannot burn own island';
      return null;
    }
    case 'RECRUIT':
    case 'HIRE_MERCS':
      return ownIsland(a.island);
    case 'BUILD': {
      const err = ownIsland(a.island);
      if (err) return err;
      const isl = findIsland(s, a.island);
      if (a.kind === 'fireship') {
        if (!isl.buildings.includes('port') && isl.kind !== 'port') return 'fireships need a port';
        if (!s.fleets.some((x) => x.owner === f && x.at === isl.id && !x.transit)) return 'no fleet to equip';
        return null;
      }
      if (isl.buildings.length >= s.config.economy.maxBuildings) return 'no room to build';
      if (a.kind !== 'fortress' && isl.buildings.includes(a.kind)) return 'already built';
      return null;
    }
    case 'ESPIONAGE': {
      if (a.target === f) return 'cannot spy on self';
      if (!s.factions[a.target].alive) return 'target eliminated';
      if (a.op === 'SOW_DISCORD' || a.op === 'ASSASSINATE' || (a.op === 'BRIBE' && a.island === undefined)) {
        if (!a.character) return 'character required';
        const c = findChar(s, a.character);
        if (!c || !c.alive || c.faction !== a.target) return 'character not in target faction';
      }
      if (a.island !== undefined) {
        const isl = s.islands[a.island];
        if (!isl || isl.owner !== a.target) return 'island not owned by target';
      }
      return null;
    }
    case 'DIPLOMACY': {
      if (a.to === f) return 'cannot treat with self';
      if (!s.factions[a.to].alive) return 'target eliminated';
      if (a.kind === 'BREAK_TREATY' && !s.treaties.some((t) => (t.a === f && t.b === a.to) || (t.b === f && t.a === a.to)))
        return 'no treaty to break';
      if (a.kind === 'CEASEFIRE' && atPeace(s, f, a.to)) return 'already at peace';
      return null;
    }
    case 'PRAY_WIND':
      if (f !== 'trust') return 'only the trust faction can pray for wind';
      if (fs.prayReadyTurn > s.turn) return 'prayer on cooldown';
      if (fs.influence < s.config.pray.cost) return 'not enough influence';
      return null;
    case 'APPOINT': {
      const c = findChar(s, a.character);
      if (!c || !c.alive || c.faction !== f || c.role === 'lord') return 'not your officer';
      if (a.post === 'governor') return a.island === undefined ? 'island required' : ownIsland(a.island);
      if (a.post === 'commander') {
        if (!a.fleetId) return 'fleet required';
        const fl = findFleet(s, a.fleetId);
        if (!fl || fl.owner !== f) return 'not your fleet';
        return null;
      }
      return null;
    }
    case 'RECRUIT_TALENT': {
      const c = findChar(s, a.character);
      if (!c || !c.alive || c.role !== 'free') return 'not a free talent';
      if (fs.influence < talentCost(s, a.character)) return 'not enough influence';
      return null;
    }
  }
}

/** 스키마 + AP + 서신 수 검증. 통과한 행동과 거부 목록을 돌려준다. */
export function sanitizeDecision(
  s: GameState,
  f: FactionId,
  raw: unknown,
): { decision: Decision; rejected: { action: unknown; reason: string }[] } {
  const rejected: { action: unknown; reason: string }[] = [];
  const obj = (raw ?? {}) as { actions?: unknown[]; letters?: unknown[] };
  const actions: Action[] = [];
  let ap = 0;
  const usedFleets = new Set<string>();
  for (const r of obj.actions ?? []) {
    const p = ActionSchema.safeParse(r);
    if (!p.success) {
      rejected.push({ action: r, reason: 'schema: ' + p.error.issues.map((i) => i.message).join('; ') });
      continue;
    }
    const a = p.data;
    const free = isFreeAction(a);
    if (!free && ap >= apFor(s.config, f, s.turn)) {
      rejected.push({ action: a, reason: 'out of AP' });
      continue;
    }
    if ('fleetId' in a && a.type !== 'APPOINT') {
      if (usedFleets.has(a.fleetId)) {
        rejected.push({ action: a, reason: 'fleet already ordered' });
        continue;
      }
    }
    const err = validateAction(s, f, a);
    if (err) {
      rejected.push({ action: a, reason: err });
      continue;
    }
    if ('fleetId' in a && a.type !== 'APPOINT') usedFleets.add(a.fleetId);
    if (!free) ap++;
    actions.push(a);
  }
  const letters: Letter[] = [];
  const freeCount = actions.filter(isFreeAction).length;
  for (const r of obj.letters ?? []) {
    const p = LetterSchema.safeParse(r);
    if (!p.success) {
      rejected.push({ action: r, reason: 'letter schema' });
      continue;
    }
    if (p.data.to === f) continue;
    if (letters.length + freeCount >= s.config.letters.perTurn) {
      rejected.push({ action: r, reason: 'too many letters' });
      continue;
    }
    letters.push(p.data);
  }
  return { decision: { actions, letters }, rejected };
}
