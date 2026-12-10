import type { Config } from './config.js';

export const FACTIONS = ['might', 'wealth', 'trust'] as const;
export type FactionId = (typeof FACTIONS)[number];

export const ISLAND_KINDS = ['capital', 'port', 'fortress', 'farmland', 'shrine', 'market', 'reef'] as const;
export type IslandKind = (typeof ISLAND_KINDS)[number];
export const BUILDING_KINDS = ['farmland', 'market', 'shrine', 'fortress', 'port'] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];

export const SECRET_GOALS = ['seize_throne', 'revenge', 'wealth', 'peace', 'glory', 'faith', 'protect_homeland'] as const;
export type SecretGoal = (typeof SECRET_GOALS)[number];

export type Role = 'lord' | 'advisor' | 'general' | 'free';

export interface Island {
  id: number;
  name: string;
  x: number;
  y: number;
  owner: FactionId | null;
  kind: IslandKind;
  buildings: BuildingKind[];
  garrison: number;
  /** 요새 레벨 (fortress 건물 수 + 지형 보정) */
  defense: number;
  unrest: number;
  governor: string | null;
}

export interface Route {
  id: number;
  a: number;
  b: number;
  /** 기본 이동 턴 수 1~3 */
  length: number;
  /** a→b 방위각(도, 화면 좌표계: 0=동, 90=남) */
  bearing: number;
  blockedUntil: number;
}

export interface Transit {
  routeId: number;
  from: number;
  to: number;
  eta: number;
  mode: 'move' | 'attack';
}

export interface Fleet {
  id: string;
  owner: FactionId;
  strength: number;
  /** strength 중 용병 몫 */
  mercs: number;
  fireships: number;
  commander: string | null;
  at: number;
  transit: Transit | null;
}

export interface Stats {
  might: number;
  wit: number;
  charm: number;
  ambition: number;
  integrity: number;
}

export interface MemoryItem {
  turn: number;
  text: string;
  importance: number;
}

export interface Character {
  id: string;
  name: string;
  faction: FactionId | null;
  role: Role;
  stats: Stats;
  loyalty: number;
  secretGoal: SecretGoal;
  alive: boolean;
  memory: MemoryItem[];
  post: { kind: 'governor'; island: number } | { kind: 'commander'; fleet: string } | null;
  joinedTurn: number;
  /** 외부 제안(매수/소문/초청). 배신 판정의 전제 조건 */
  offer: { from: FactionId; strength: number } | null;
}

export type TreatyKind = 'alliance' | 'nonaggression' | 'trade' | 'ceasefire';

export interface Treaty {
  a: FactionId;
  b: FactionId;
  kind: TreatyKind;
  since: number;
  until: number | null;
}

export interface Proposal {
  from: FactionId;
  to: FactionId;
  kind: TreatyKind;
  turn: number;
}

export interface FactionState {
  id: FactionId;
  gold: number;
  supplies: number;
  influence: number;
  morale: number;
  alive: boolean;
  capital: number;
  prayReadyTurn: number;
  famineUntil: number;
  eliminatedTurn: number | null;
}

export interface Rumor {
  id: string;
  what: 'fleet' | 'garrison';
  where: number;
  owner: FactionId | null;
  claimedStrength: number;
  confidence: number;
}

/** 신의 시점 전용: 소문의 진위 */
export interface RumorTruth extends Rumor {
  real: boolean;
  actual: number | null;
}

export interface GameEvent {
  type: string;
  turn: number;
  actor?: FactionId;
  target?: FactionId;
  island?: number;
  route?: number;
  character?: string;
  fleet?: string;
  value?: number;
  public: boolean;
  detail?: Record<string, string | number | boolean | null>;
}

export interface LetterRecord {
  from: FactionId;
  to: FactionId | 'all';
  secret: boolean;
  text: string;
  intercepted?: boolean;
  interceptedBy?: FactionId[];
}

export interface Ending {
  kind: 'hegemony' | 'equilibrium' | 'collapse' | 'concord';
  winner?: FactionId;
  scores: Record<FactionId, number>;
  turn: number;
}

export interface GameState {
  turn: number;
  seed: number;
  rng: number;
  config: Config;
  wind: number;
  islands: Island[];
  routes: Route[];
  fleets: Fleet[];
  characters: Character[];
  factions: Record<FactionId, FactionState>;
  trust: Record<FactionId, Record<FactionId, number>>;
  credit: Record<FactionId, number>;
  treaties: Treaty[];
  proposals: Proposal[];
  hegemonyHold: Record<FactionId, number>;
  concordHold: number;
  endgameStart: number | null;
  ending: Ending | null;
  nextFleetId: number;
  /** actor가 target의 실제 상태를 보는 턴 */
  scouted: { by: FactionId; target: FactionId; turn: number }[];
  /** SPREAD_RUMOR로 주입된 가짜 소문 (다음 보고서에 들어감) */
  injectedRumors: { to: FactionId; where: number; owner: FactionId; strength: number; turn: number }[];
  /** 가로챈 서신 (다음 보고서에 원문으로 들어감) */
  interceptedLetters: { by: FactionId; turn: number; letter: LetterRecord }[];
  /** 최근 수신 서신 (다음 보고서) */
  inbox: { to: FactionId; turn: number; letter: LetterRecord }[];
  freeNamePool: string[];
}

export function others(f: FactionId): FactionId[] {
  return FACTIONS.filter((x) => x !== f);
}

/** 순환 상성: might > wealth > trust > might */
export function preyOf(f: FactionId): FactionId {
  return f === 'might' ? 'wealth' : f === 'wealth' ? 'trust' : 'might';
}

export function matrix(cfg: Config, atk: FactionId, def: FactionId | null): number {
  if (def === null || def === atk) return cfg.matrix.neutral;
  if (preyOf(atk) === def) return cfg.matrix.prey;
  if (preyOf(def) === atk) return cfg.matrix.predator;
  return cfg.matrix.neutral;
}

export function findIsland(s: GameState, id: number): Island {
  const i = s.islands[id];
  if (!i || i.id !== id) throw new Error(`no island ${id}`);
  return i;
}

export function findChar(s: GameState, id: string): Character | undefined {
  return s.characters.find((c) => c.id === id);
}

export function findFleet(s: GameState, id: string): Fleet | undefined {
  return s.fleets.find((f) => f.id === id);
}

export function lordOf(s: GameState, f: FactionId): Character | undefined {
  return s.characters.find((c) => c.alive && c.faction === f && c.role === 'lord');
}

export function routeBetween(s: GameState, a: number, b: number): Route | undefined {
  return s.routes.find((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a));
}

export function neighbors(s: GameState, id: number): number[] {
  const out: number[] = [];
  for (const r of s.routes) {
    if (r.a === id) out.push(r.b);
    else if (r.b === id) out.push(r.a);
  }
  return out;
}

export function islandsOf(s: GameState, f: FactionId): Island[] {
  return s.islands.filter((i) => i.owner === f);
}

export function hasTreaty(s: GameState, a: FactionId, b: FactionId, kind?: TreatyKind): boolean {
  return s.treaties.some((t) => ((t.a === a && t.b === b) || (t.a === b && t.b === a)) && (!kind || t.kind === kind));
}

/** 공격하면 조약 위반이 되는 관계인가 */
export function atPeace(s: GameState, a: FactionId, b: FactionId): boolean {
  return hasTreaty(s, a, b, 'alliance') || hasTreaty(s, a, b, 'nonaggression') || hasTreaty(s, a, b, 'ceasefire');
}

export function allied(s: GameState, a: FactionId, b: FactionId): boolean {
  return a === b || hasTreaty(s, a, b, 'alliance');
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function addMemory(c: Character, turn: number, text: string, importance: number): void {
  c.memory.push({ turn, text, importance });
  if (c.memory.length > 5) {
    // 중요도 낮은 것부터, 같으면 오래된 것부터 제거
    let idx = 0;
    for (let i = 1; i < c.memory.length; i++) {
      const m = c.memory[i]!;
      const w = c.memory[idx]!;
      if (m.importance < w.importance || (m.importance === w.importance && m.turn < w.turn)) idx = i;
    }
    c.memory.splice(idx, 1);
  }
}

export function score(s: GameState, f: FactionId): number {
  const fs = s.factions[f];
  if (!fs.alive) return 0;
  const isl = islandsOf(s, f);
  const str = s.fleets.filter((x) => x.owner === f).reduce((a, x) => a + x.strength, 0);
  const capitalHeld = findIsland(s, fs.capital).owner === f ? 10 : 0;
  return Math.round(isl.length * 10 + capitalHeld + str / 5 + Math.max(0, fs.gold) / 20 + s.credit[f] / 10);
}

/** strength < 1 인 함대 제거, 사령관 보직 해제 */
export function cleanupFleets(s: GameState): void {
  const dead = new Set(s.fleets.filter((x) => x.strength < 1).map((x) => x.id));
  if (dead.size === 0) return;
  s.fleets = s.fleets.filter((x) => !dead.has(x.id));
  for (const c of s.characters) if (c.post?.kind === 'commander' && dead.has(c.post.fleet)) c.post = null;
}
