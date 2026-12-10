import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ActiveModifier, FactionId, Legacy } from '@tri-tide/engine';
import { FACTIONS } from '@tri-tide/engine';
import type { WorldPack } from './schema.js';
import { MAP_THEMES } from './schema.js';
import { KNOB_RANGES, flattenKnobs } from './validate.js';

/**
 * 다음 세계 생성기 (SPEC 8.4)의 순수 부분: 후보 풀, 후보 고르기, 유산 반영, 밸런스 손잡이 조정.
 * 후보 풀은 candidates/*.json 파일이다. 새 세계관은 파일 하나를 넣으면 끝(코드 변경 없음).
 */

export const CANDIDATES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'candidates');
export type ContinuityMode = 'descendants' | 'legend' | 'parallel';

export const CandidateInfoSchema = z.object({
  concept: z.string().min(1),
  mapping: z.object({ might: z.string(), wealth: z.string(), trust: z.string() }),
  environment: z.string().min(1),
  tone: z.enum(['epic', 'dark', 'humor', 'mythic']),
  mapTheme: z.enum(MAP_THEMES),
  defaultContinuity: z.enum(['descendants', 'legend', 'parallel']),
});
export type CandidateInfo = z.infer<typeof CandidateInfoSchema>;

export interface Candidate {
  id: string;
  info: CandidateInfo;
  /** 아직 검증 전인 팩 원본 (유산을 반영한 뒤 validatePack을 통과해야 쓴다) */
  pack: Record<string, unknown>;
}

export function loadCandidates(dir = CANDIDATES_DIR): Candidate[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const raw = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { candidate: unknown; pack: Record<string, unknown> };
      return { id: f.replace(/\.json$/, ''), info: CandidateInfoSchema.parse(raw.candidate), pack: raw.pack };
    });
}

/**
 * 후보 3개 고르기. 대담한 테마 전환을 선호한다:
 * 직전 세계와 지도 테마가 다를수록, 톤이 다를수록, 이미 쓴 세계일수록 뒤로 민다.
 * 동점이면 시즌 번호로 돌려 가며 고른다(결정론).
 */
export function proposeCandidates(pool: Candidate[], prev: { mapTheme?: string; tone?: string; usedBases: string[] }, season: number, n = 3): Candidate[] {
  const score = (c: Candidate) => (c.info.mapTheme !== prev.mapTheme ? 4 : 0) + (c.info.tone !== prev.tone ? 2 : 0) + (prev.usedBases.includes(c.id) ? -10 : 0);
  return pool
    .map((c, i) => ({ c, s: score(c), r: (i + season) % pool.length }))
    .sort((a, b) => b.s - a.s || a.r - b.r)
    .slice(0, n)
    .map((x) => x.c);
}

const ORIGIN_SUFFIX = ['의 무덤', '의 제단', '의 탑', '의 샘', '의 문'];

/**
 * 유산을 다음 월드팩에 반영한다 (연속성 모드별).
 * - descendants: 같은 세계의 먼 훗날. 지명 유래의 땅 이름이 그대로 남고, 전설의 후손이 재야 인재로 나온다.
 * - legend: 전혀 다른 세계. 이전 시대는 전설로만 남는다 → 전설의 이름을 딴 땅 2곳, 속담과 징조 문구.
 * - parallel: 평행우주. 같은 인물들이 같은 원형의 세력에서 다른 운명으로 다시 태어난다.
 * 공통: 유물의 hook → 같은 원형의 세력에 modifier, 시대의 상처·씨앗 → 사관 문체 지침과 lore.
 */
export function applyLegacy(
  base: Record<string, unknown>,
  legacy: Legacy,
  opts: { season: number; mode: ContinuityMode; prevCharacters?: { name: string; faction: FactionId | null }[] },
): Record<string, unknown> {
  const p = structuredClone(base) as WorldPack & Record<string, unknown>;
  const baseId = String(p.id).replace(/-s\d+$/, '');
  p.id = `${baseId}-s${opts.season}`;
  const isl = p.terrain.namePool;
  const taken = new Set<string>([...isl, ...Object.values(p.characters.namePools).flat()]);

  if (opts.mode === 'descendants') {
    legacy.placeOrigins.forEach((o, i) => {
      if (!taken.has(o.place) && i < isl.length) {
        isl[i] = o.place;
        taken.add(o.place);
      }
    });
    for (const l of legacy.legends) {
      const n = `${l.name} 2세`;
      if (!taken.has(n)) (p.characters.namePools.free.unshift(n), taken.add(n));
    }
  }
  if (opts.mode === 'legend') {
    legacy.legends.slice(0, 2).forEach((l, i) => {
      const n = `${l.name}${ORIGIN_SUFFIX[(opts.season + i) % ORIGIN_SUFFIX.length]}`;
      if (!taken.has(n)) {
        isl[i] = n;
        taken.add(n);
      }
    });
  }
  if (opts.mode === 'parallel' && opts.prevCharacters?.length) {
    for (const f of FACTIONS) {
      const again = opts.prevCharacters.filter((c) => c.faction === f).map((c) => c.name);
      const pool = p.characters.namePools[f];
      // 앞쪽을 이전 인물로 바꾼다(다른 풀과 겹치지 않게)
      again.forEach((name, i) => {
        if (i < pool.length && !taken.has(name)) {
          taken.delete(pool[i]!);
          pool[i] = name;
          taken.add(name);
        }
      });
    }
  }

  // 속담과 징조: 이전 시대가 세계 속 말로 남는다
  const ev = p.eventTexts;
  ev.QUIET = [...(ev.QUIET ?? []), ...legacy.proverbs.slice(0, 3).map((s) => `사람들은 "${s}"라고 말하며 때를 기다렸다.`)];
  const lg = legacy.legends[0];
  if (lg) ev.OMEN = [...(ev.OMEN ?? []), opts.mode === 'legend' ? `옛 전설 속 ${lg.epithet} ${lg.name}의 그림자가 하늘에 비쳤다는 소문이 돈다.` : `${lg.epithet} ${lg.name}의 이름이 다시 사람들 입에 오르내린다.`];

  // 유물 → modifier (같은 원형이 이어받는다)
  const mods: ActiveModifier[] = [...(p.modifiers ?? [])];
  for (const r of legacy.relics) {
    if (!r.hook || !r.holder || r.hook === 'initial_trust_plus_10') continue;
    if (r.hook === 'wind_cooldown_minus_3' && r.holder !== 'trust') continue;
    if (mods.some((m) => m.id === r.hook && m.faction === r.holder)) continue;
    mods.push({ id: r.hook, faction: r.holder, source: r.name });
  }
  p.modifiers = mods.slice(0, 4);

  const memory = opts.mode === 'legend' ? '먼 옛날의 전설' : opts.mode === 'descendants' ? '조상들의 기억' : '다른 우주의 메아리';
  p.narratorStyle = `${p.narratorStyle} 이 세계에는 이전 시대 「${legacy.eraName}」의 일이 ${memory}로 남아 있다. 상처: ${legacy.scars.join(', ')}. 씨앗: ${legacy.lingeringTensions.join(', ')}. 필요할 때만 가볍게 암시한다.`;
  p.lore = {
    fromSeason: legacy.season,
    mode: opts.mode,
    legends: legacy.legends.map((l) => `${l.epithet} ${l.name}: ${l.deed}`),
    proverbs: legacy.proverbs,
    placeOrigins: legacy.placeOrigins,
    tensions: legacy.lingeringTensions,
  };
  p.continuity = { mode: opts.mode, legacyRef: `season-${String(legacy.season).padStart(3, '0')}` };
  const echo = opts.mode === 'legend' ? `이곳 사람들은 아무도 믿지 않는 옛이야기 하나를 안다. 「${legacy.eraName}」, 아득한 시대의 이야기다.` : opts.mode === 'descendants' ? `「${legacy.eraName}」의 시대가 끝난 지 수백 년, 그 이름들은 아직 땅 이름으로 남아 있다.` : `다른 하늘 아래에서, 「${legacy.eraName}」의 인물들이 다시 눈을 뜬다.`;
  p.intro = `${p.intro ?? ''} ${echo}`.trim();
  return p;
}

/** 원형별로 승률을 움직이는 손잡이: [경로, 한 칸 크기(+면 그 원형이 강해짐)] */
const TUNERS: Record<FactionId, [string, number][]> = {
  might: [['economy.mightRecruitDiscount', 0.05], ['economy.mightUpkeepMult', -0.1]],
  wealth: [['economy.wealthGoldBonus', 0.06], ['economy.wealthMercDiscount', 0.05]],
  trust: [['economy.trustInfluenceBonus', 0.06], ['pray.cooldown', -1]],
};
const DEFAULTS: Record<string, number> = {
  'economy.mightRecruitDiscount': 0.2,
  'economy.mightUpkeepMult': 1.5,
  'economy.wealthGoldBonus': 0.25,
  'economy.wealthMercDiscount': 0.4,
  'economy.trustInfluenceBonus': 0.3,
  'pray.cooldown': 10,
};

function setPath(o: Record<string, unknown>, path: string, v: number) {
  const ks = path.split('.');
  let cur = o;
  for (const k of ks.slice(0, -1)) cur = (cur[k] ??= {}) as Record<string, unknown>;
  cur[ks[ks.length - 1]!] = Math.round(v * 1000) / 1000;
}

/**
 * 승률이 범위를 벗어난 원형의 손잡이를 한 칸씩 움직인다 (허용 범위 안에서만).
 * 너무 센 원형은 약하게, 너무 약한 원형은 강하게. 바뀐 것이 없으면 null.
 */
export function tuneKnobs(knobs: Record<string, unknown> | undefined, winRate: Record<FactionId, number>, band: [number, number] = [0.25, 0.42]): { knobs: Record<string, unknown>; changes: string[] } | null {
  const out = structuredClone(knobs ?? {}) as Record<string, unknown>;
  const flat = flattenKnobs(out);
  const changes: string[] = [];
  for (const f of FACTIONS) {
    const w = winRate[f];
    const dir = w > band[1] ? -1 : w < band[0] ? 1 : 0;
    if (!dir) continue;
    for (const [path, step] of TUNERS[f]) {
      const [lo, hi] = KNOB_RANGES[path]!;
      const cur = typeof flat[path] === 'number' ? (flat[path] as number) : DEFAULTS[path]!;
      const next = Math.min(hi, Math.max(lo, cur + dir * step));
      if (Math.abs(next - cur) < 1e-9) continue;
      setPath(out, path, next);
      changes.push(`${path}: ${cur} → ${Math.round(next * 1000) / 1000} (${f} 승률 ${w})`);
      break;
    }
  }
  return changes.length ? { knobs: out, changes } : null;
}
