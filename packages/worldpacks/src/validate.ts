import { FACTIONS, MODIFIER_IDS } from '@tri-tide/engine';
import { WorldPackSchema, type WorldPack } from './schema.js';

/**
 * 금지 요소 사전 (SPEC 2장). 간단한 부분 문자열 검사다.
 * - 삼국지 고유명사: 흔한 낱말과 겹치는 것(원소·장비·공명·성도 등)은 오탐이 커서 뺐다. 세력명 위·촉·오는 이름 전체가 같을 때만 막는다.
 * - 실존 기업·상표·작품·인물: 대표적인 것만. 라틴 문자는 단어 경계로 검사한다.
 */
export const FORBIDDEN_TERMS: string[] = [
  // 삼국지 인물
  '조조', '유비', '손권', '관우', '제갈량', '사마의', '주유', '여포', '동탁', '손책', '조자룡', '조운', '황충', '마초', '노숙', '육손', '여몽', '감녕',
  '장료', '하후돈', '하후연', '순욱', '곽가', '방통', '초선', '헌제', '원술', '유선', '강유', '등애', '종회', '맹획', '화타', '와룡', '봉추',
  // 삼국지 지명·사건
  '적벽', '이릉', '오장원', '형주', '익주', '낙양', '허창', '건업', '장판파', '도원결의', '삼고초려', '오호대장', '촉한', '위나라', '오나라', '삼국지',
  // 기존 게임·작품
  '코에이', '포켓몬', '피카츄', '파이리', '꼬부기', '이상해씨', '디지몬', '젤다', '마리오', '스타워즈', '해리포터', '반지의 제왕',
  // 실존 기업·상표·학교
  '닌텐도', '소니', '삼성', '애플', '구글', '마이크로소프트', '디즈니', '마블', '넥슨', '카카오', '네이버', '테슬라', '아마존', '나이키', '스타벅스', '맥도날드',
  '하버드', '서울대', '연세대', '고려대', '카이스트',
  // 실존 인물
  '이순신', '세종대왕', '일론 머스크', '스티브 잡스',
  // 라틴 문자
  'koei', 'pokemon', 'pikachu', 'nintendo', 'sony', 'samsung', 'apple', 'google', 'microsoft', 'disney', 'marvel', 'tesla', 'amazon', 'nike', 'starbucks', 'harvard', 'kaist', 'star wars',
];
const FORBIDDEN_FACTION_NAMES = ['위', '촉', '오', '魏', '蜀', '吳'];

/** 월드팩 balanceKnobs 허용 범위 (점 경로 → [min, max]) */
export const KNOB_RANGES: Record<string, [number, number]> = {
  'wind.changeEvery': [2, 4],
  'wind.persistence': [0.4, 0.75],
  'wind.favorableMult': [1.1, 1.25],
  'wind.adverseMult': [0.75, 0.9],
  'matrix.prey': [1.2, 1.4],
  'matrix.predator': [0.7, 0.85],
  'fog.strengthNoise': [0.25, 0.45],
  'fog.falseRate': [0.1, 0.25],
  'events.drawChance': [0.35, 0.7],
  'economy.wealthGoldBonus': [0.1, 0.45],
  'economy.trustInfluenceBonus': [0.15, 0.5],
  'economy.mightRecruitDiscount': [0.05, 0.35],
  'economy.mightUpkeepMult': [1.2, 1.8],
  'economy.wealthMercDiscount': [0.2, 0.6],
  'combat.plunderGold': [20, 50],
  'pray.cooldown': [7, 12],
};

export function flattenKnobs(o: unknown, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    for (const [k, v] of Object.entries(o)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flattenKnobs(v, key));
      else out[key] = v;
    }
  }
  return out;
}

function strings(o: unknown, path: string, out: { path: string; text: string }[]): void {
  if (typeof o === 'string') out.push({ path, text: o });
  else if (Array.isArray(o)) o.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) strings(v, path ? `${path}.${k}` : k, out);
}

/** 팩 안의 모든 문자열에서 금지어를 찾는다 */
export function findForbidden(raw: unknown): string[] {
  const all: { path: string; text: string }[] = [];
  strings(raw, '', all);
  const hits: string[] = [];
  for (const { path, text } of all) {
    const low = text.toLowerCase();
    for (const term of FORBIDDEN_TERMS) {
      const latin = /^[a-z ]+$/.test(term);
      const found = latin ? new RegExp(`(^|[^a-z])${term}([^a-z]|$)`).test(low) : text.includes(term);
      if (found) hits.push(`${path}: "${term}"`);
    }
  }
  return hits;
}

/**
 * 월드팩 검증 (SPEC 8.4-5): 스키마, 원형 3종 정확히 1개씩, 이름 중복, 금지 요소, modifier 화이트리스트, balanceKnobs 허용 범위.
 * 생성기가 만든 팩도 이 검증을 통과해야 시즌이 시작된다(우회 옵션 없음).
 */
export function validatePack(raw: unknown): { ok: true; pack: WorldPack } | { ok: false; errors: string[] } {
  const p = WorldPackSchema.safeParse(raw);
  if (!p.success) return { ok: false, errors: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  const pack = p.data;
  const errors: string[] = [];
  for (const a of FACTIONS) {
    const n = pack.factions.filter((f) => f.archetype === a).length;
    if (n !== 1) errors.push(`archetype ${a} appears ${n} times`);
  }
  const dupOf = (xs: string[]) => [...new Set(xs.filter((n, i) => xs.indexOf(n) !== i))];
  const names = [...pack.characters.namePools.might, ...pack.characters.namePools.wealth, ...pack.characters.namePools.trust, ...pack.characters.namePools.free];
  const dup = dupOf(names);
  if (dup.length) errors.push(`duplicate character names: ${dup.join(', ')}`);
  const dupI = dupOf(pack.terrain.namePool);
  if (dupI.length) errors.push(`duplicate island names: ${dupI.join(', ')}`);
  const dupF = dupOf(pack.factions.map((f) => f.name));
  if (dupF.length) errors.push(`duplicate faction names: ${dupF.join(', ')}`);
  for (const f of pack.factions) if (FORBIDDEN_FACTION_NAMES.includes(f.name.trim()) || FORBIDDEN_FACTION_NAMES.includes(f.shortName.trim())) errors.push(`forbidden faction name: ${f.name}`);
  for (const h of findForbidden(raw)) errors.push(`forbidden term ${h}`);
  for (const m of pack.modifiers ?? []) if (!(MODIFIER_IDS as readonly string[]).includes(m.id)) errors.push(`modifier not in whitelist: ${m.id}`);
  for (const [k, v] of Object.entries(flattenKnobs(pack.balanceKnobs ?? {}))) {
    const r = KNOB_RANGES[k];
    if (!r) errors.push(`balanceKnobs.${k} is not an adjustable knob`);
    else if (typeof v !== 'number' || v < r[0] || v > r[1]) errors.push(`balanceKnobs.${k}=${String(v)} out of range [${r[0]}, ${r[1]}]`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, pack };
}
