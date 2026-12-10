import type { Rng } from './rng.js';
import type { FactionId, GameState, IslandKind, BuildingKind, LetterRecord, Rumor, RumorTruth, SecretGoal, Stats, TreatyKind, Role, MemoryItem } from './state.js';
import { FACTIONS, allied, islandsOf, lordOf, neighbors } from './state.js';
import { computeIncome } from './economy.js';
import { apFor, hasMod } from './modifiers.js';

export interface IslandView {
  id: number;
  name: string;
  kind: IslandKind;
  owner: FactionId | null;
  /** own: 정확, observed: ±10%, rumor: 소문 (없을 수 있음) */
  visibility: 'own' | 'observed' | 'rumor';
  garrison: number | null;
  buildings: BuildingKind[] | null;
  defense: number | null;
  unrest: number | null;
}

export interface FleetView {
  id: string;
  owner: FactionId;
  at: number;
  strength: number;
  fireships: number;
  moving: boolean;
  to: number | null;
  eta: number | null;
  commander: string | null;
}

export interface OwnCharacterView {
  id: string;
  name: string;
  role: Role;
  stats: Stats;
  post: string | null;
  /** 군주가 체감하는 분위기(정확한 충성도는 비공개) */
  mood: 'steady' | 'uneasy' | 'restless';
}

export interface PublicCharacterView {
  id: string;
  name: string;
  faction: FactionId | null;
  role: Role;
  stats: Stats;
}

export interface FactionReport {
  faction: FactionId;
  turn: number;
  wind: number;
  ap: number;
  resources: { gold: number; supplies: number; influence: number; morale: number };
  /** 다음 정산 예상치(자기 세력만): 수입과 유지비 */
  economy: { goldIn: number; goldUpkeep: number; suppliesIn: number; suppliesUpkeep: number; influenceIn: number; famine: boolean };
  prayReadyTurn: number;
  capital: number;
  capitalHeld: boolean;
  islands: IslandView[];
  /** 항로는 공개 정보 */
  routes: { id: number; a: number; b: number; length: number; bearing: number; blocked: boolean }[];
  ownFleets: FleetView[];
  seenFleets: FleetView[];
  rumors: Rumor[];
  /** 섬 소유 수는 공개 정보 */
  islandCounts: Record<FactionId, number>;
  alive: Record<FactionId, boolean>;
  treaties: { a: FactionId; b: FactionId; kind: TreatyKind; until: number | null }[];
  proposalsToMe: { from: FactionId; kind: TreatyKind }[];
  myTrust: Record<FactionId, number>;
  credit: Record<FactionId, number>;
  ownCharacters: OwnCharacterView[];
  otherCharacters: PublicCharacterView[];
  freeTalents: PublicCharacterView[];
  lord: { id: string; name: string; secretGoal: SecretGoal; memory: MemoryItem[] } | null;
  inbox: LetterRecord[];
  intercepted: LetterRecord[];
}

const r1 = (v: number) => Math.round(v * 10) / 10;

function noisy(rng: Rng, v: number, noise: number): number {
  return Math.max(1, Math.round(v * (1 + rng.range(-noise, noise))));
}

/**
 * 해당 세력의 안개 적용 관측 보고서.
 * 자기 자산 완전 관측 / 1홉 이내 관측(±10%) / 그 밖은 소문(오차·거짓 포함).
 * 동맹은 시야를 공유한다. SCOUT 성공 시 대상의 실제 함대가 보인다.
 */
export function buildReport(s: GameState, rng: Rng, f: FactionId): { report: FactionReport; truth: RumorTruth[]; visible: number[] } {
  const cfg = s.config;
  const fs = s.factions[f];
  const sharers = FACTIONS.filter((o) => allied(s, f, o) && s.factions[o].alive);
  const ownIds = new Set<number>();
  for (const isl of s.islands) if (isl.owner && sharers.includes(isl.owner)) ownIds.add(isl.id);
  for (const fl of s.fleets) if (sharers.includes(fl.owner)) ownIds.add(fl.at);
  const observed = new Set<number>(ownIds);
  let frontier = [...ownIds];
  for (let h = 0; h < cfg.fog.observeHops; h++) {
    const next: number[] = [];
    for (const id of frontier) for (const n of neighbors(s, id)) if (!observed.has(n)) (observed.add(n), next.push(n));
    frontier = next;
  }
  const scoutedTargets = new Set(s.scouted.filter((x) => x.by === f && x.turn === s.turn).map((x) => x.target));

  const islands: IslandView[] = s.islands.map((isl) => {
    const own = isl.owner === f;
    const obs = observed.has(isl.id) || (isl.owner !== null && scoutedTargets.has(isl.owner));
    return {
      id: isl.id,
      name: isl.name,
      kind: isl.kind,
      owner: isl.owner,
      visibility: own ? 'own' : obs ? 'observed' : 'rumor',
      garrison: own ? Math.round(isl.garrison) : obs ? noisy(rng, isl.garrison, 0.1) : null,
      buildings: own || obs ? isl.buildings.slice() : null,
      defense: own || obs ? isl.defense : null,
      unrest: own ? Math.round(isl.unrest) : null,
    };
  });

  const view = (fl: (typeof s.fleets)[number], exact: boolean): FleetView => ({
    id: fl.id,
    owner: fl.owner,
    at: fl.at,
    strength: exact ? Math.round(fl.strength) : noisy(rng, fl.strength, 0.1),
    fireships: fl.fireships,
    moving: !!fl.transit,
    to: fl.transit?.to ?? null,
    eta: exact ? (fl.transit?.eta ?? null) : null,
    commander: fl.commander,
  });
  const ownFleets = s.fleets.filter((x) => x.owner === f).map((x) => view(x, true));
  const seenFleets: FleetView[] = [];
  const truth: RumorTruth[] = [];
  const recvTrust = f === 'trust';
  /** rumor_noise_minus_10: 이 세력이 받는 소문 오차 -10%p (최소 5%) */
  const sharpen = (n: number) => (hasMod(cfg, 'rumor_noise_minus_10', f) ? Math.max(0.05, n - 0.1) : n);
  let rid = 0;
  for (const fl of s.fleets) {
    if (fl.owner === f) continue;
    if (scoutedTargets.has(fl.owner)) {
      seenFleets.push(view(fl, true));
      continue;
    }
    if (observed.has(fl.at) || sharers.includes(fl.owner)) {
      seenFleets.push(view(fl, sharers.includes(fl.owner)));
      continue;
    }
    // 소문
    let noise = sharpen(recvTrust ? cfg.fog.trustNoise : cfg.fog.strengthNoise);
    if (fl.owner === 'trust' && !recvTrust) noise *= 1.5; // 안개 장막
    const r: Rumor = {
      id: `r${s.turn}-${f}-${rid++}`,
      what: 'fleet',
      where: fl.at,
      owner: fl.owner,
      claimedStrength: noisy(rng, fl.strength, noise),
      confidence: Math.round((1 - noise) * 100) / 100,
    };
    truth.push({ ...r, real: true, actual: Math.round(fl.strength) });
  }
  // 거짓 소문: 전체 소문 중 falseRate 비율이 되도록 추가
  const realCount = truth.length;
  let falseRate = recvTrust ? cfg.fog.trustFalseRate : cfg.fog.falseRate;
  const hidden = s.islands.filter((i) => !observed.has(i.id) && i.owner !== f);
  if (hidden.length > 0) {
    const fakes = Math.max(0, realCount) * (falseRate / (1 - falseRate));
    let n = Math.floor(fakes) + (rng.chance(fakes - Math.floor(fakes)) ? 1 : 0);
    for (; n > 0; n--) {
      const isl = rng.pick(hidden);
      const owner = isl.owner ?? rng.pick(FACTIONS.filter((x) => x !== f));
      const veil = owner === 'trust' && !recvTrust;
      const r: Rumor = {
        id: `r${s.turn}-${f}-${rid++}`,
        what: 'fleet',
        where: isl.id,
        owner,
        claimedStrength: Math.round(rng.range(15, 55)),
        confidence: Math.round((1 - sharpen(recvTrust ? cfg.fog.trustNoise : cfg.fog.strengthNoise * (veil ? 1.5 : 1))) * 100) / 100,
      };
      truth.push({ ...r, real: false, actual: null });
    }
  }
  // 주입된 가짜 소문 (SPREAD_RUMOR)
  for (const inj of s.injectedRumors) {
    if (inj.to !== f || inj.turn !== s.turn) continue;
    const r: Rumor = { id: `r${s.turn}-${f}-${rid++}`, what: 'fleet', where: inj.where, owner: inj.owner, claimedStrength: inj.strength, confidence: 0.6 };
    truth.push({ ...r, real: false, actual: null });
  }
  // 관측 밖 섬의 주둔군 소문
  for (const isl of hidden) {
    if (isl.owner === null && !rng.chance(0.5)) continue;
    let noise = sharpen(recvTrust ? cfg.fog.trustNoise : cfg.fog.strengthNoise);
    if (isl.owner === 'trust' && !recvTrust) noise *= 1.5;
    const r: Rumor = { id: `r${s.turn}-${f}-${rid++}`, what: 'garrison', where: isl.id, owner: isl.owner, claimedStrength: noisy(rng, isl.garrison, noise), confidence: Math.round((1 - noise) * 100) / 100 };
    truth.push({ ...r, real: true, actual: Math.round(isl.garrison) });
  }

  // 정렬해서 거짓 소문 위치가 티 나지 않게
  truth.sort((a, b) => a.where - b.where || a.what.localeCompare(b.what) || a.claimedStrength - b.claimedStrength);
  const rumors: Rumor[] = truth.map(({ real: _r, actual: _a, ...rest }) => rest);

  const countBy = Object.fromEntries(FACTIONS.map((x) => [x, islandsOf(s, x).length])) as Record<FactionId, number>;
  const lord = lordOf(s, f);
  const report: FactionReport = {
    faction: f,
    turn: s.turn,
    wind: s.wind,
    ap: apFor(cfg, f, s.turn),
    resources: { gold: Math.round(fs.gold), supplies: Math.round(fs.supplies), influence: Math.round(fs.influence), morale: Math.round(fs.morale * 100) / 100 },
    economy: ((inc) => ({
      goldIn: r1(inc.gold),
      goldUpkeep: r1(inc.upkeepGold),
      suppliesIn: r1(inc.supplies),
      suppliesUpkeep: r1(inc.upkeepSupplies),
      influenceIn: r1(inc.influence),
      famine: fs.famineUntil > s.turn,
    }))(computeIncome(s, f)),
    prayReadyTurn: fs.prayReadyTurn,
    capital: fs.capital,
    capitalHeld: s.islands[fs.capital]?.owner === f,
    islands,
    routes: s.routes.map((r) => ({ id: r.id, a: r.a, b: r.b, length: r.length, bearing: r.bearing, blocked: r.blockedUntil > s.turn })),
    ownFleets,
    seenFleets,
    rumors,
    islandCounts: countBy,
    alive: Object.fromEntries(FACTIONS.map((x) => [x, s.factions[x].alive])) as Record<FactionId, boolean>,
    treaties: s.treaties.map((t) => ({ a: t.a, b: t.b, kind: t.kind, until: t.until })),
    proposalsToMe: s.proposals.filter((p) => p.to === f).map((p) => ({ from: p.from, kind: p.kind })),
    myTrust: { ...s.trust[f] },
    credit: { ...s.credit },
    ownCharacters: s.characters
      .filter((c) => c.alive && c.faction === f)
      .map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        stats: { ...c.stats },
        post: c.post ? (c.post.kind === 'governor' ? `governor:${c.post.island}` : `commander:${c.post.fleet}`) : null,
        // 체감 분위기: 실제 충성도에 소음을 섞은 3단계
        mood: ((l) => (l >= 55 ? 'steady' : l >= 35 ? 'uneasy' : 'restless'))(c.loyalty + rng.range(-12, 12)),
      })),
    otherCharacters: s.characters
      .filter((c) => c.alive && c.faction !== null && c.faction !== f)
      .map((c) => ({ id: c.id, name: c.name, faction: c.faction, role: c.role, stats: { ...c.stats } })),
    freeTalents: s.characters.filter((c) => c.alive && c.role === 'free').map((c) => ({ id: c.id, name: c.name, faction: null, role: c.role, stats: { ...c.stats } })),
    lord: lord ? { id: lord.id, name: lord.name, secretGoal: lord.secretGoal, memory: lord.memory.map((m) => ({ ...m })) } : null,
    inbox: s.inbox.filter((x) => x.to === f && x.turn === s.turn).map((x) => x.letter),
    intercepted: s.interceptedLetters.filter((x) => x.by === f && x.turn === s.turn).map((x) => x.letter),
  };
  return { report, truth, visible: [...observed].sort((a, b) => a - b) };
}
