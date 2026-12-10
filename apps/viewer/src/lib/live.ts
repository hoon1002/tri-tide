// 연재(live) 페이지 데이터 + 승자 예측 투표.
// 공개 파일만 읽는다: live/index.json, live/<id>/{season,turns,episodes}.json, live/config.json
import type { FactionId, SeasonLog, TurnRecord } from './data';
import { FACTIONS, hash } from './data';

export interface Standing {
  faction: FactionId;
  score: number;
  islands: number;
  alive: boolean;
}
export interface Episode {
  n: number;
  title: string;
  fromTurn: number;
  toTurn: number;
  publishedAt: string;
  mode: 'mock' | 'llm' | 'mixed';
  usd?: number;
  recap: string[];
  highlights: { turn: number; headline: string; line: string; highlight: number }[];
  teaser: string[];
  standings: Standing[];
  ending?: SeasonLog['ending'];
}
export interface LiveSeasonFile {
  meta: SeasonLog['meta'];
  map: SeasonLog['map'];
  characters: SeasonLog['characters'];
  live: { status: 'running' | 'ended'; turnsPerEpisode: number; maxTurns: number; schedule?: string; ending?: SeasonLog['ending'] };
}
export interface LiveIndex {
  current: string | null;
  seasons: { id: string; packName: string; status: string; episodes: number; turns: number; winner?: FactionId | null }[];
}
export interface LiveBundle {
  id: string;
  season: LiveSeasonFile;
  turns: TurnRecord[];
  episodes: Episode[];
  /** 뷰어 재사용을 위한 로그 모양 (끝나지 않았으면 ending 없음) */
  log: SeasonLog;
}

const getJson = async <T>(path: string): Promise<T> => {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return (await r.json()) as T;
};

export const loadLiveIndex = () => getJson<LiveIndex>('./live/index.json').catch(() => null);

export async function loadLive(id: string): Promise<LiveBundle> {
  const [season, turns, episodes] = await Promise.all([
    getJson<LiveSeasonFile>(`./live/${id}/season.json`),
    getJson<TurnRecord[]>(`./live/${id}/turns.json`),
    getJson<Episode[]>(`./live/${id}/episodes.json`),
  ]);
  const log = { meta: season.meta, map: season.map, characters: season.characters, turns, ending: season.live.ending } as SeasonLog;
  return { id, season, turns, episodes, log };
}

// ---------------- 다음 화 시각 ----------------

/** "매일 20:00" 같은 일정에서 다음 공개 시각(한국 시간 기준)을 계산한다. 못 읽으면 null */
export function nextRelease(schedule: string | undefined, now: Date): Date | null {
  const m = schedule?.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const KST = 9 * 3600_000;
  const local = new Date(now.getTime() + KST);
  const t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), Number(m[1]), Number(m[2])) - KST;
  return new Date(t > now.getTime() ? t : t + 86400_000);
}

export function countdown(to: Date, now: Date): string {
  const ms = Math.max(0, to.getTime() - now.getTime());
  const h = Math.floor(ms / 3600_000);
  const mi = Math.floor((ms % 3600_000) / 60_000);
  return h > 0 ? `${h}시간 ${mi}분` : `${mi}분`;
}

// ---------------- 투표 ----------------

export interface VoteRow {
  season: string;
  episode: number;
  voterHash: string;
  pick: FactionId;
  nickname: string;
  /** 로컬 연습 모드의 가짜 군중 표 */
  demo?: boolean;
}

export interface VoteStore {
  kind: 'local' | 'supabase';
  list(season: string): Promise<VoteRow[]>;
  cast(v: { season: string; episode: number; voter: string; pick: FactionId; nickname: string }): Promise<void>;
}

export type VoteConfig = { backend: 'local' } | { backend: 'supabase'; url: string; anonKey: string };

export async function loadVoteConfig(): Promise<VoteConfig> {
  const c = await getJson<{ votes?: VoteConfig }>('./live/config.json').catch(() => ({}) as { votes?: VoteConfig });
  return c.votes ?? { backend: 'local' };
}

/** 이 브라우저의 투표자 id (로그인 없음). 서버에는 해시만 공개된다 */
export function voterId(): string {
  const k = 'tritide:voter';
  let v = localStorage.getItem(k);
  if (!v) {
    v = crypto.randomUUID();
    localStorage.setItem(k, v);
  }
  return v;
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function supabaseStore(url: string, anonKey: string): VoteStore {
  const base = url.replace(/\/$/, '');
  const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' };
  return {
    kind: 'supabase',
    async list(season) {
      const rows: { episode: number; voter_hash: string; pick: FactionId; nickname: string }[] = [];
      // 1000행씩 페이지
      for (let from = 0; ; from += 1000) {
        const r = await fetch(`${base}/rest/v1/public_votes?season=eq.${encodeURIComponent(season)}&select=episode,voter_hash,pick,nickname&order=episode`, {
          headers: { ...headers, Range: `${from}-${from + 999}` },
        });
        if (!r.ok) throw new Error(`투표를 읽지 못했다 (${r.status})`);
        const page = (await r.json()) as typeof rows;
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return rows.map((x) => ({ season, episode: x.episode, voterHash: x.voter_hash, pick: x.pick, nickname: x.nickname }));
    },
    async cast(v) {
      const r = await fetch(`${base}/rest/v1/rpc/cast_vote`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ p_season: v.season, p_episode: v.episode, p_voter: v.voter, p_pick: v.pick, p_nickname: v.nickname.slice(0, 16) }),
      });
      if (!r.ok) throw new Error((await r.text()).includes('closed') ? '이 화의 투표는 마감되었다' : `투표하지 못했다 (${r.status})`);
    },
  };
}

/**
 * 로컬 연습 모드: 이 브라우저에만 저장한다. 비율과 배당이 어떻게 보이는지 보려고
 * 화마다 가짜 군중(결정적 난수, demo 표시)을 섞는다. 실제 공개에서는 쓰지 않는다.
 */
export function localStore(episodes: () => Episode[]): VoteStore {
  const key = (season: string) => `tritide:votes:${season}`;
  const read = (season: string): VoteRow[] => JSON.parse(localStorage.getItem(key(season)) ?? '[]') as VoteRow[];
  return {
    kind: 'local',
    async list(season) {
      return [...demoCrowd(season, episodes()), ...read(season)];
    },
    async cast(v) {
      const eps = episodes();
      const open = eps[eps.length - 1];
      if (!open || open.n !== v.episode || open.ending) throw new Error('이 화의 투표는 마감되었다');
      const voterHash = await sha256Hex(v.voter);
      const rows = read(v.season).filter((r) => !(r.episode === v.episode && r.voterHash === voterHash));
      rows.push({ season: v.season, episode: v.episode, voterHash, pick: v.pick, nickname: v.nickname.slice(0, 16) });
      localStorage.setItem(key(v.season), JSON.stringify(rows));
    },
  };
}

const DEMO_NAMES = ['파도타기', '바람읽기', '금화한닢', '안개속', '등대지기', '갈매기', '닻내림', '소금빵', '물결', '키잡이', '해도수집가', '노젓기'];
export function demoCrowd(season: string, episodes: Episode[]): VoteRow[] {
  const rows: VoteRow[] = [];
  const seed = [...season].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  for (const ep of episodes) {
    // 순위 1위 쪽으로 조금 쏠리는 군중
    const top = ep.standings.slice().sort((a, b) => b.score - a.score)[0]?.faction;
    const n = 8 + Math.floor(hash(seed + ep.n * 13) * 18);
    for (let i = 0; i < DEMO_NAMES.length && i < n; i++) {
      const r = hash(seed + ep.n * 977 + i * 31);
      const pick = r < 0.22 && top ? top : FACTIONS[Math.floor(hash(seed * 3 + ep.n * 131 + i * 17 + 5) * 3)]!;
      rows.push({ season, episode: ep.n, voterHash: `demo-${i}`, pick, nickname: DEMO_NAMES[i]!, demo: true });
    }
  }
  return rows;
}

// ---------------- 비율·배당·점수 ----------------

export type Tally = Record<FactionId, number>;

export function tallyOf(votes: VoteRow[], episode: number): Tally {
  const t: Tally = { might: 0, wealth: 0, trust: 0 };
  for (const v of votes) if (v.episode === episode) t[v.pick]++;
  return t;
}

/** 배당: 전체 표 ÷ 그 세력 표. 아무도 안 찍었거나 표가 적으면 크게 나오지 않게 상한 10배 */
export function oddsOf(t: Tally): Tally {
  const total = FACTIONS.reduce((a, f) => a + t[f], 0);
  const o = {} as Tally;
  for (const f of FACTIONS) o[f] = total === 0 ? 3 : Math.min(10, Math.round(((total + 1) / (t[f] + 1 / 3)) * 10) / 10);
  return o;
}

export interface LeaderRow {
  voterHash: string;
  nickname: string;
  points: number;
  hits: number;
  votes: number;
  demo: boolean;
}

/**
 * 점수: 맞힌 화마다 10 × (그 화가 마감됐을 때의 배당). 매화 투표할수록, 남들이 안 믿을 때 맞힐수록 크다.
 * winner를 '지금 1위'로 넣으면 "지금 끝난다면" 가상 순위가 된다.
 */
export function leaderboard(votes: VoteRow[], winner: FactionId | null | undefined): LeaderRow[] {
  const byEp = new Map<number, Tally>();
  for (const v of votes) if (!byEp.has(v.episode)) byEp.set(v.episode, oddsOf(tallyOf(votes, v.episode)));
  const rows = new Map<string, LeaderRow>();
  for (const v of votes) {
    const r = rows.get(v.voterHash) ?? { voterHash: v.voterHash, nickname: v.nickname, points: 0, hits: 0, votes: 0, demo: !!v.demo };
    r.votes++;
    if (v.nickname) r.nickname = v.nickname;
    if (winner && v.pick === winner) {
      r.hits++;
      r.points += Math.round(10 * byEp.get(v.episode)![winner]);
    }
    rows.set(v.voterHash, r);
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.hits - a.hits || a.nickname.localeCompare(b.nickname));
}

// ---------------- 칭호 (재미용. 현금·상품으로 바꿀 수 없다) ----------------

/** 순위와 적중으로 정하는 칭호. 점수는 화면 속 명예일 뿐이다 */
export function titleOf(r: LeaderRow, rank: number, ended: boolean): string {
  if (ended && rank === 0 && r.points > 0) return '시대의 예언자';
  if (rank < 3 && r.points > 0) return ended ? '현자' : '선견지명';
  if (r.votes >= 10 && r.hits >= r.votes * 0.6) return '흔들리지 않는 자';
  if (r.votes >= 10 && r.hits <= r.votes * 0.2) return '역발상가';
  if (r.votes >= 5) return '단골 관전자';
  return '견습 점술가';
}

// ---------------- 공유 ----------------

/** 화마다 만들어지는 공유 이미지 (CI에서 생성). 없을 수도 있다 */
export const cardUrl = (id: string, n: number, kind: 'og' | 'feed' | 'short') => `./live/${id}/cards/ep-${n}-${kind}.jpg`;
/** 미리보기(OG)가 붙은 공유용 주소. 정적 페이지라 크롤러도 읽는다 */
export const shareUrl = (id: string, n: number) => new URL(`./s/${id}/${n}.html`, location.href.split('#')[0]).href;
