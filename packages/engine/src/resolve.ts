import type { Action, Decision } from './actions.js';
import { mercCost, recruitCost, sanitizeDecision, talentCost } from './actions.js';
import { Rng } from './rng.js';
import type { FactionId, Fleet, GameEvent, GameState, LetterRecord, RumorTruth, TreatyKind } from './state.js';
import { FACTIONS, addMemory, clamp, findChar, findFleet, findIsland, islandsOf, round1 } from './state.js';
import { travelTime, updateWind } from './wind.js';
import { drawEvent, revolts } from './events.js';
import { settleEconomy } from './economy.js';
import { autoAssignCommanders, betrayalPhase, loyaltyDrift } from './characters.js';
import { resolveDiplomacy, tickTreaties } from './diplomacy.js';
import { resolveEspionage } from './espionage.js';
import { assaultIsland, fireAttack, seaEncounters } from './combat.js';
import { checkVictory } from './victory.js';
import type { FactionReport } from './fog.js';
import { buildReport } from './fog.js';
import { hasMod } from './modifiers.js';

export interface TurnStart {
  state: GameState;
  events: GameEvent[];
  reports: Record<FactionId, FactionReport>;
  rumors: Record<FactionId, RumorTruth[]>;
  visible: Record<FactionId, number[]>;
}

/** 4.6의 1~3단계: 사건, 정산, 정보 */
export function beginTurn(prev: GameState): TurnStart {
  const s = structuredClone(prev);
  const rng = new Rng(s.rng);
  s.turn += 1;
  const events: GameEvent[] = [];
  const before = s.wind;
  if (updateWind(s, rng)) events.push({ type: 'WIND_SHIFT', turn: s.turn, public: true, value: s.wind, detail: { from: before } });
  drawEvent(s, rng, events);
  settleEconomy(s, events);
  loyaltyDrift(s);
  tickTreaties(s, events);
  revolts(s, events);
  s.scouted = s.scouted.filter((x) => x.turn >= s.turn);
  s.injectedRumors = s.injectedRumors.filter((x) => x.turn >= s.turn);
  s.interceptedLetters = s.interceptedLetters.filter((x) => x.turn >= s.turn);
  s.inbox = s.inbox.filter((x) => x.turn >= s.turn);
  const reports = {} as Record<FactionId, FactionReport>;
  const rumors = {} as Record<FactionId, RumorTruth[]>;
  const visible = {} as Record<FactionId, number[]>;
  for (const f of FACTIONS) {
    if (!s.factions[f].alive) {
      rumors[f] = [];
      visible[f] = [];
      continue;
    }
    const r = buildReport(s, rng, f);
    reports[f] = r.report;
    rumors[f] = r.truth;
    visible[f] = r.visible;
  }
  s.rng = rng.state;
  return { state: s, events, reports, rumors, visible };
}

export interface TurnResult {
  state: GameState;
  events: GameEvent[];
  letters: LetterRecord[];
  accepted: Record<FactionId, Decision>;
}

function newFleet(s: GameState, f: FactionId, at: number, strength: number, mercs: number): Fleet | null {
  if (s.fleets.filter((x) => x.owner === f).length >= s.config.economy.maxFleets) return null;
  const fl: Fleet = { id: `F${s.nextFleetId++}`, owner: f, strength, mercs, fireships: 0, commander: null, at, transit: null };
  s.fleets.push(fl);
  return fl;
}

function fleetAt(s: GameState, f: FactionId, at: number): Fleet | undefined {
  return s.fleets.filter((x) => x.owner === f && x.at === at && !x.transit).sort((a, b) => b.strength - a.strength)[0];
}

/** 4.6의 6~7, 9단계: 해결 → 인물 판정 → 종료 확인 */
export function resolveTurn(prev: GameState, raw: Partial<Record<FactionId, unknown>>): TurnResult {
  const s = structuredClone(prev);
  const rng = new Rng(s.rng);
  const events: GameEvent[] = [];
  const cfg = s.config;
  const accepted = {} as Record<FactionId, Decision>;
  for (const f of FACTIONS) {
    if (!s.factions[f].alive) {
      accepted[f] = { actions: [], letters: [] };
      continue;
    }
    const { decision, rejected } = sanitizeDecision(s, f, raw[f] ?? { actions: [], letters: [] });
    accepted[f] = decision;
    for (const r of rejected) {
      const t = (r.action as { type?: unknown })?.type;
      events.push({ type: 'INVALID_ORDER', turn: s.turn, actor: f, public: false, detail: { action: typeof t === 'string' ? t : 'unknown', reason: r.reason } });
    }
  }
  const byType = <T extends Action['type']>(type: T) => {
    const out: { f: FactionId; a: Extract<Action, { type: T }> }[] = [];
    // 세력 처리 순서는 턴마다 회전 (선착순 이점 상쇄)
    const order = FACTIONS.map((_, i) => FACTIONS[(i + s.turn) % 3]!);
    for (const f of order) for (const a of accepted[f].actions) if (a.type === type) out.push({ f, a: a as Extract<Action, { type: T }> });
    return out;
  };

  // 1. 외교
  const letters = resolveDiplomacy(s, rng, accepted, events);
  // 2. 첩보
  for (const { f, a } of byType('ESPIONAGE')) if (s.factions[f].alive && s.factions[a.target].alive) resolveEspionage(s, rng, f, a, events);
  // 3. 바람 기도
  for (const { f, a } of byType('PRAY_WIND')) {
    const fs = s.factions[f];
    if (fs.influence < cfg.pray.cost || fs.prayReadyTurn > s.turn) continue;
    fs.influence -= cfg.pray.cost;
    fs.prayReadyTurn = s.turn + cfg.pray.cooldown - (hasMod(cfg, 'wind_cooldown_minus_3', f) ? 3 : 0);
    const ok = rng.chance(cfg.pray.success);
    const from = s.wind;
    if (ok) s.wind = a.direction;
    events.push({ type: 'PRAY_WIND', turn: s.turn, actor: f, value: a.direction, public: true, detail: { success: ok, from } });
  }
  // 용병은 즉시 배치 (이동/전투 전에)
  for (const { f, a } of byType('HIRE_MERCS')) {
    const isl = s.islands[a.island]!;
    if (isl.owner !== f) continue;
    const cost = mercCost(cfg, f, a.amount);
    if (s.factions[f].gold < cost) {
      events.push({ type: 'INVALID_ORDER', turn: s.turn, actor: f, public: false, detail: { action: a.type, reason: 'cannot afford' } });
      continue;
    }
    s.factions[f].gold -= cost;
    const fl = fleetAt(s, f, isl.id) ?? newFleet(s, f, isl.id, 0, 0);
    if (!fl) {
      isl.garrison += a.amount;
    } else {
      fl.strength += a.amount;
      fl.mercs += a.amount;
    }
    events.push({ type: 'MERCS_HIRED', turn: s.turn, actor: f, island: isl.id, value: a.amount, public: false });
  }

  // 4. 이동 명령
  const fireOrders: { f: FactionId; a: Extract<Action, { type: 'FIRE_ATTACK' }> }[] = byType('FIRE_ATTACK');
  for (const type of ['ATTACK', 'MOVE_FLEET'] as const) {
    for (const { f, a } of byType(type)) {
      const fl = findFleet(s, a.fleetId);
      if (!fl || fl.owner !== f || fl.transit) continue;
      const to = a.type === 'ATTACK' ? a.target : a.to;
      const r = s.routes.find((x) => (x.a === fl.at && x.b === to) || (x.b === fl.at && x.a === to));
      if (!r || r.blockedUntil > s.turn) continue;
      const origin = s.islands[fl.at]!;
      const port = origin.owner === f && (origin.buildings.includes('port') || origin.kind === 'port');
      fl.transit = { routeId: r.id, from: fl.at, to, eta: travelTime(s.wind, r, fl.at, port), mode: a.type === 'ATTACK' ? 'attack' : 'move' };
    }
  }
  // 해상 조우 → 진행
  seaEncounters(s, rng, events);
  const arrivals: Fleet[] = [];
  for (const fl of s.fleets) {
    if (!fl.transit) continue;
    fl.transit.eta -= 1;
    if (fl.transit.eta <= 0) arrivals.push(fl);
  }

  // 5. 전투: 화공 먼저, 그 다음 도착 함대
  for (const { f, a } of fireOrders) {
    const fl = findFleet(s, a.fleetId);
    const r = s.routes[a.route];
    if (!fl || !r || fl.owner !== f || fl.transit || fl.fireships < 1 || (r.a !== fl.at && r.b !== fl.at)) continue;
    fireAttack(s, rng, fl, r, events);
  }
  arrivals.sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id));
  for (const fl of arrivals) {
    if (!s.fleets.includes(fl) || !fl.transit) continue;
    const t = fl.transit;
    fl.transit = null;
    const r = s.routes[t.routeId]!;
    const dest = s.islands[t.to]!;
    const friendly = dest.owner === fl.owner || (dest.owner !== null && s.treaties.some((x) => x.kind === 'alliance' && ((x.a === fl.owner && x.b === dest.owner) || (x.b === fl.owner && x.a === dest.owner))));
    if (friendly && t.mode === 'move') {
      fl.at = dest.id;
      continue;
    }
    if (friendly && dest.owner === fl.owner) {
      fl.at = dest.id;
      continue;
    }
    assaultIsland(s, rng, fl, r, t.from, events);
  }

  // 6. 건설 / 모집 / 등용 / 임명
  for (const { f, a } of byType('RECRUIT')) {
    const isl = s.islands[a.island]!;
    if (isl.owner !== f) continue;
    const amount = Math.min(a.amount, cfg.economy.maxRecruit);
    const c = recruitCost(cfg, f, amount);
    const fs = s.factions[f];
    if (fs.gold < c.gold || fs.supplies < c.supplies) {
      events.push({ type: 'INVALID_ORDER', turn: s.turn, actor: f, public: false, detail: { action: a.type, reason: 'cannot afford' } });
      continue;
    }
    fs.gold -= c.gold;
    fs.supplies -= c.supplies;
    const fl = fleetAt(s, f, isl.id) ?? newFleet(s, f, isl.id, 0, 0);
    if (fl) fl.strength += amount;
    else isl.garrison += amount;
    events.push({ type: 'RECRUIT', turn: s.turn, actor: f, island: isl.id, value: amount, public: false });
  }
  for (const { f, a } of byType('BUILD')) {
    const isl = s.islands[a.island]!;
    const fs = s.factions[f];
    if (isl.owner !== f) continue;
    const cost = a.kind === 'fireship' ? cfg.economy.fireshipCost : cfg.economy.buildCost;
    if (fs.gold < cost) {
      events.push({ type: 'INVALID_ORDER', turn: s.turn, actor: f, public: false, detail: { action: a.type, reason: 'cannot afford' } });
      continue;
    }
    if (a.kind === 'fireship') {
      const fl = fleetAt(s, f, isl.id);
      if (!fl) continue;
      fl.fireships += 1;
    } else {
      if (isl.buildings.length >= cfg.economy.maxBuildings) continue;
      isl.buildings.push(a.kind);
      if (a.kind === 'fortress') isl.defense += 1;
    }
    fs.gold -= cost;
    events.push({ type: 'BUILD', turn: s.turn, actor: f, island: isl.id, public: false, detail: { kind: a.kind } });
  }
  for (const { f, a } of byType('RECRUIT_TALENT')) {
    const c = findChar(s, a.character);
    const fs = s.factions[f];
    const cost = talentCost(s, a.character);
    if (!c || c.role !== 'free' || !c.alive || fs.influence < cost) continue;
    fs.influence -= cost;
    c.faction = f;
    const advisors = s.characters.filter((x) => x.alive && x.faction === f && x.role === 'advisor').length;
    c.role = advisors < 2 && c.stats.wit >= c.stats.might ? 'advisor' : 'general';
    c.loyalty = cfg.characters.talentLoyalty + (c.stats.integrity - 5) * 2;
    c.joinedTurn = s.turn;
    c.offer = null;
    addMemory(c, s.turn, `T${s.turn} 새 주군의 부름에 응했다`, 2);
    events.push({ type: 'TALENT_RECRUITED', turn: s.turn, actor: f, character: c.id, public: true, detail: { name: c.name, cost } });
  }
  for (const { f, a } of byType('APPOINT')) {
    const c = findChar(s, a.character);
    if (!c || !c.alive || c.faction !== f || c.role === 'lord') continue;
    // 기존 보직 해제
    if (c.post?.kind === 'commander') {
      const old = findFleet(s, c.post.fleet);
      if (old) old.commander = null;
    }
    if (c.post?.kind === 'governor') {
      const old = s.islands[c.post.island];
      if (old) old.governor = null;
    }
    c.post = null;
    if (a.post === 'advisor') c.role = 'advisor';
    if (a.post === 'governor' && a.island !== undefined) {
      const isl = findIsland(s, a.island);
      if (isl.owner !== f) continue;
      if (isl.governor) {
        const prevG = findChar(s, isl.governor);
        if (prevG) prevG.post = null;
      }
      isl.governor = c.id;
      c.post = { kind: 'governor', island: isl.id };
      c.role = c.role === 'advisor' ? 'advisor' : 'general';
    }
    if (a.post === 'commander' && a.fleetId) {
      const fl = findFleet(s, a.fleetId);
      if (!fl || fl.owner !== f) continue;
      if (fl.commander) {
        const prevC = findChar(s, fl.commander);
        if (prevC) prevC.post = null;
      }
      fl.commander = c.id;
      c.post = { kind: 'commander', fleet: fl.id };
    }
    c.loyalty = clamp(c.loyalty + 3, 0, 100);
    events.push({ type: 'APPOINT', turn: s.turn, actor: f, character: c.id, public: false, detail: { post: a.post } });
  }
  autoAssignCommanders(s);

  // 7. 인물 판정
  betrayalPhase(s, rng, events);

  // 9. 종료 확인
  checkVictory(s, events);
  s.rng = rng.state;
  return { state: s, events, letters, accepted };
}

// ---------- 로그용 스냅샷 ----------

export interface CompactState {
  islands: { id: number; owner: FactionId | null; garrison: number; unrest: number; buildings: string[]; defense: number; governor: string | null }[];
  fleets: { id: string; owner: FactionId; at: number; strength: number; mercs: number; fireships: number; commander: string | null; transit: { from: number; to: number; eta: number; mode: string } | null }[];
  factions: Record<FactionId, { gold: number; supplies: number; influence: number; morale: number; alive: boolean; islands: number; prayReadyTurn: number }>;
  trust: Record<FactionId, Record<FactionId, number>>;
  credit: Record<FactionId, number>;
  treaties: { a: FactionId; b: FactionId; kind: TreatyKind; since: number; until: number | null }[];
  characters: { id: string; faction: FactionId | null; role: string; loyalty: number; alive: boolean; post: string | null; secretGoal: string; memory: string[] }[];
  blockedRoutes: number[];
  rumors: Record<FactionId, RumorTruth[]>;
  visible: Record<FactionId, number[]>;
}

export function compactState(s: GameState, start?: Pick<TurnStart, 'rumors' | 'visible'>): CompactState {
  return {
    islands: s.islands.map((i) => ({ id: i.id, owner: i.owner, garrison: round1(i.garrison), unrest: Math.round(i.unrest), buildings: i.buildings.slice(), defense: i.defense, governor: i.governor })),
    fleets: s.fleets.map((f) => ({
      id: f.id,
      owner: f.owner,
      at: f.at,
      strength: round1(f.strength),
      mercs: round1(f.mercs),
      fireships: f.fireships,
      commander: f.commander,
      transit: f.transit ? { from: f.transit.from, to: f.transit.to, eta: f.transit.eta, mode: f.transit.mode } : null,
    })),
    factions: Object.fromEntries(
      FACTIONS.map((f) => {
        const x = s.factions[f];
        return [f, { gold: round1(x.gold), supplies: round1(x.supplies), influence: round1(x.influence), morale: Math.round(x.morale * 100) / 100, alive: x.alive, islands: islandsOf(s, f).length, prayReadyTurn: x.prayReadyTurn }];
      }),
    ) as CompactState['factions'],
    trust: structuredClone(s.trust),
    credit: Object.fromEntries(FACTIONS.map((f) => [f, Math.round(s.credit[f])])) as Record<FactionId, number>,
    treaties: s.treaties.map((t) => ({ ...t })),
    characters: s.characters.map((c) => ({
      id: c.id,
      faction: c.faction,
      role: c.role,
      loyalty: Math.round(c.loyalty),
      alive: c.alive,
      post: c.post ? (c.post.kind === 'governor' ? `governor:${c.post.island}` : `commander:${c.post.fleet}`) : null,
      secretGoal: c.secretGoal,
      memory: c.memory.map((m) => m.text),
    })),
    blockedRoutes: s.routes.filter((r) => r.blockedUntil > s.turn).map((r) => r.id),
    rumors: start?.rumors ?? ({ might: [], wealth: [], trust: [] } as Record<FactionId, RumorTruth[]>),
    visible: start?.visible ?? ({ might: [], wealth: [], trust: [] } as Record<FactionId, number[]>),
  };
}
