// 뷰어는 로그만 읽는다. 엔진에서는 타입만 가져온다(값 import 금지).
import type { FactionId, Legacy, LogSkin, SeasonLog, TurnRecord } from '@tri-tide/engine';

export type { FactionId, Legacy, LogSkin, SeasonLog, TurnRecord };
export type CState = TurnRecord['state'];
export type CFleet = CState['fleets'][number];
export type GEvent = TurnRecord['events'][number];
export type View = 'god' | FactionId;

export const FACTIONS: FactionId[] = ['might', 'wealth', 'trust'];

export const DEFAULT_SKIN: LogSkin = {
  packName: 'Tri-Tide',
  tone: 'epic',
  seasonNames: ['봄', '여름', '가을', '겨울'],
  environment: { name: '바람', directionLabels: ['0', '1', '2', '3', '4', '5'], favorableText: '순풍', adverseText: '역풍' },
  factions: {
    might: { name: 'Might', shortName: 'M', motto: '', emblem: 'anvil', color: '#5B6C7D', description: '' },
    wealth: { name: 'Wealth', shortName: 'W', motto: '', emblem: 'scale', color: '#D4A64A', description: '' },
    trust: { name: 'Trust', shortName: 'T', motto: '', emblem: 'eye', color: '#8E7CC3', description: '' },
  },
  sea: '#0E1B2C',
  land: '#E8DCC0',
  islandKindLabels: {},
  glossary: {},
  titles: {},
};

export const skinOf = (log: SeasonLog): LogSkin => (log.meta.skin as LogSkin | undefined) ?? DEFAULT_SKIN;

export const ENDING_KO: Record<string, string> = { hegemony: '패권', equilibrium: '균형', collapse: '몰락', concord: '대화합' };
export const GOAL_KO: Record<string, string> = {
  seize_throne: '왕좌 찬탈',
  revenge: '복수',
  wealth: '재물',
  peace: '평화',
  glory: '영광',
  faith: '신앙',
  protect_homeland: '고향 수호',
};
export const TREATY_KO: Record<string, string> = { alliance: '동맹', nonaggression: '불가침', trade: '통상', ceasefire: '휴전' };
export const ROLE_KO: Record<string, string> = { lord: '군주', advisor: '모사', general: '장수', free: '재야' };

// ---- 결정적 의사난수 (뷰어 장식용) ----
export function hash(n: number): number {
  let t = (n * 0x9e3779b1) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 섬 외곽선: 반지름에 겹친 사인 노이즈 + 해시로 들쭉날쭉한 해안 */
export function islandPath(id: number, cx: number, cy: number, r: number, pad = 0): string {
  const n = 22;
  const pts: [number, number][] = [];
  const ph1 = hash(id * 7 + 1) * Math.PI * 2;
  const ph2 = hash(id * 7 + 2) * Math.PI * 2;
  const stretch = 0.8 + hash(id * 7 + 3) * 0.45;
  const rot = hash(id * 7 + 4) * Math.PI;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + 0.18 * Math.sin(a * 3 + ph1) + 0.1 * Math.sin(a * 5 + ph2) + (hash(id * 100 + i) - 0.5) * 0.16;
    const rr = (r + pad) * k;
    const x0 = Math.cos(a) * rr * stretch;
    const y0 = Math.sin(a) * rr;
    pts.push([cx + x0 * Math.cos(rot) - y0 * Math.sin(rot), cy + x0 * Math.sin(rot) + y0 * Math.cos(rot)]);
  }
  // Catmull-Rom → 베지어로 매끈하게
  let d = `M${pts[0]![0].toFixed(1)},${pts[0]![1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!, p1 = pts[i]!, p2 = pts[(i + 1) % n]!, p3 = pts[(i + 2) % n]!;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0]!.toFixed(1)},${c1[1]!.toFixed(1)} ${c2[0]!.toFixed(1)},${c2[1]!.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}

export function islandRadius(kind: string): number {
  return kind === 'capital' ? 30 : kind === 'reef' ? 17 : 22;
}

// ---- 바람 (표시용 기하 계산. 엔진과 같은 정의: 방향 d = 불어가는 쪽, 각도 d*60°) ----
export function angleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}
export function routeWind(wind: number, bearing: number): 'ab' | 'ba' | 'none' {
  const w = wind * 60;
  if (angleDiff(bearing, w) <= 60) return 'ab';
  if (angleDiff((bearing + 180) % 360, w) <= 60) return 'ba';
  return 'none';
}

// ---- 시점 ----
export function treatyBetween(st: CState, a: FactionId, b: FactionId, kind?: string) {
  return st.treaties.find((t) => ((t.a === a && t.b === b) || (t.a === b && t.b === a)) && (!kind || t.kind === kind));
}
export function alliesOf(st: CState, f: FactionId): FactionId[] {
  return FACTIONS.filter((o) => o === f || !!treatyBetween(st, f, o, 'alliance'));
}

/** 이 시점에서 보이는 섬 집합 (null = 전부) */
export function visibleSet(st: CState, view: View): Set<number> | null {
  if (view === 'god') return null;
  return new Set(st.visible[view]);
}

/** 이 시점에서 보이는 실제 함대 */
export function visibleFleets(st: CState, view: View): CFleet[] {
  if (view === 'god') return st.fleets;
  const vis = new Set(st.visible[view]);
  const allies = alliesOf(st, view);
  return st.fleets.filter((f) => allies.includes(f.owner) || (!f.transit && vis.has(f.at)));
}

export function turnLabel(log: SeasonLog, t: TurnRecord): string {
  return `${t.year}년 ${t.seasonName}`;
}

export function charName(log: SeasonLog, id?: string | null): string {
  if (!id) return '';
  return log.characters.find((c) => c.id === id)?.name ?? id;
}

/** 로그 전체에서 각 자원의 최댓값 (막대 정규화용) */
export function resourceMax(log: SeasonLog): { gold: number; supplies: number; influence: number } {
  let gold = 1, supplies = 1, influence = 1;
  for (const t of log.turns)
    for (const f of FACTIONS) {
      const x = t.state.factions[f];
      gold = Math.max(gold, x.gold);
      supplies = Math.max(supplies, x.supplies);
      influence = Math.max(influence, x.influence);
    }
  return { gold, supplies, influence };
}

export interface SeasonIndexEntry {
  path: string;
  seasonId: string;
  number: number;
  packId: string;
  packName: string;
  seed: number;
  mode: string;
  createdAt: string;
  turns: number;
  ending: SeasonLog['ending'];
  winnerName: string | null;
  highlights: { turn: number; headline: string }[];
}

// ---- 시즌 사슬 (runs/season-NNN) ----

export interface ChainSeason {
  number: number;
  id: string;
  dir: string;
  status: 'proposed' | 'rejected' | 'ready' | 'finished';
  base?: string;
  packId?: string;
  packName?: string;
  tone?: string;
  mapTheme?: string;
  continuity?: { mode: 'descendants' | 'legend' | 'parallel'; from: number } | null;
  seed?: number;
  mode?: string;
  ending?: SeasonLog['ending'] & { winnerName?: string };
  eraName?: string;
  balance?: { winRate: Record<FactionId, number>; tunes: string[]; pass: boolean };
  logPath: string | null;
  visual: Record<string, unknown> | null;
  intro: string | null;
  factions: Record<FactionId, { name: string; color: string }> | null;
  modifiers: { id: string; faction?: FactionId; source?: string }[];
  legacy: Legacy | null;
  finale: { headline: string; line: string; chapter?: { title: string; summary: string } } | null;
  error?: string;
}

export const MODIFIER_KO: Record<string, string> = {
  ap_bonus_once_per_10: '10계절마다 한 번 행동력 +1',
  wind_cooldown_minus_3: '환경력 기도 쿨다운 -3',
  initial_trust_plus_10: '두 세력의 첫 신뢰 +10',
  starting_relic_gold_plus_20: '시작 금화 +20',
  rumor_noise_minus_10: '소문 오차 -10%p',
  recruit_cost_minus_10: '모집 비용 -10%',
};
export const CONTINUITY_KO: Record<string, string> = { descendants: '후손', legend: '전설', parallel: '평행우주' };
export const TONE_KO: Record<string, string> = { epic: '서사', dark: '암울', humor: '유머', mythic: '신화' };
