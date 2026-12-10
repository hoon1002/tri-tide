import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Legacy } from '@tri-tide/engine';
import { KNOB_RANGES, PACKS_DIR, applyLegacy, loadCandidates, proposeCandidates, tuneKnobs, validatePack } from '../src/index.js';

const pool = loadCandidates();
const archipelago = JSON.parse(readFileSync(join(PACKS_DIR, 'archipelago-01', 'pack.json'), 'utf8'));
const byId = (id: string) => structuredClone(pool.find((c) => c.id === id)!.pack);

const LEGACY: Legacy = {
  season: 1,
  packId: 'archipelago-01',
  packName: '삼분 군도',
  eraName: '안개의 패권기',
  summary: '긴 시대였다.',
  ending: { kind: 'hegemony', winner: 'trust', winnerName: '안개 수도회' },
  legends: [
    { name: '모르가', deed: '패권을 쥐었다.', epithet: '패왕', archetype: 'trust' },
    { name: '도르크', deed: '쓰러졌다.', epithet: '스러진 별', archetype: 'might' },
    { name: '오르벤', deed: '끝까지 맞섰다.', epithet: '맞선 자', archetype: 'wealth' },
  ],
  relics: [
    { name: '안개의 깃발', lore: '승자의 깃발.', hook: 'rumor_noise_minus_10', holder: 'trust' },
    { name: '늙은등대의 등불', lore: '패자의 등불.', hook: 'ap_bonus_once_per_10', holder: 'might' },
  ],
  proverbs: ['하나', '둘', '셋', '넷', '다섯'],
  placeOrigins: [
    { place: '늙은등대', origin: '무너진 성문.' },
    { place: '얼음안개', origin: '피.' },
    { place: '붉은산호섬', origin: '깃발.' },
    { place: '별바다', origin: '죽음.' },
    { place: '고래뼈섬', origin: '역풍.' },
  ],
  scars: ['상처1', '상처2', '상처3'],
  lingeringTensions: ['씨앗1', '씨앗2'],
};

describe('후보 풀 (M4.3)', () => {
  it('내장 후보 4개가 모두 검증을 통과하고, 환경 힘·톤·지도 테마가 서로 다르다', () => {
    expect(pool.map((c) => c.id).sort()).toEqual(['campus', 'desert', 'elemental', 'orbit']);
    for (const c of pool) expect(validatePack(c.pack).ok, c.id).toBe(true);
    expect(new Set(pool.map((c) => c.info.environment)).size).toBe(4);
    expect(new Set(pool.map((c) => c.info.tone)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(pool.map((c) => c.info.mapTheme)).size).toBe(4);
    expect(pool.every((c) => c.info.defaultContinuity === 'legend')).toBe(true);
  });

  it('원소 세계: 불=무력, 풀=재력, 물=신망 (상성 고리 유지)', () => {
    const e = pool.find((c) => c.id === 'elemental')!;
    expect(e.info.mapping.might).toContain('불');
    expect(e.info.mapping.wealth).toContain('풀');
    expect(e.info.mapping.trust).toContain('물');
  });

  it('3개를 고르고, 이미 쓴 세계와 같은 테마는 뒤로 민다', () => {
    const three = proposeCandidates(pool, { mapTheme: 'sea', tone: 'epic', usedBases: ['elemental'] }, 2);
    expect(three).toHaveLength(3);
    expect(three.map((c) => c.id)).not.toContain('elemental');
    const again = proposeCandidates(pool, { mapTheme: 'void', tone: 'dark', usedBases: [] }, 3);
    expect(again[0]!.info.mapTheme).not.toBe('void');
  });
});

describe('유산 반영 applyLegacy (연속성 모드)', () => {
  it('legend: 전설의 이름을 딴 땅, 속담·징조 문구, 유물 → modifier, 검증 통과', () => {
    const p = applyLegacy(byId('desert'), LEGACY, { season: 2, mode: 'legend' }) as Record<string, any>;
    expect(p.id).toBe('desert-s2');
    expect(p.terrain.namePool.slice(0, 2).some((n: string) => n.startsWith('모르가의'))).toBe(true);
    expect(p.eventTexts.QUIET.some((t: string) => t.includes('하나'))).toBe(true);
    expect(p.eventTexts.OMEN.some((t: string) => t.includes('모르가'))).toBe(true);
    expect(p.modifiers).toEqual([
      { id: 'rumor_noise_minus_10', faction: 'trust', source: '안개의 깃발' },
      { id: 'ap_bonus_once_per_10', faction: 'might', source: '늙은등대의 등불' },
    ]);
    expect(p.continuity).toEqual({ mode: 'legend', legacyRef: 'season-001' });
    expect(p.lore.fromSeason).toBe(1);
    expect(p.intro).toContain('안개의 패권기');
    expect(validatePack(p).ok).toBe(true);
  });

  it('descendants: 지명 유래가 땅 이름으로 남고, 전설의 후손이 재야에 나온다', () => {
    const p = applyLegacy(byId('orbit'), LEGACY, { season: 2, mode: 'descendants' }) as Record<string, any>;
    expect(p.terrain.namePool).toContain('늙은등대');
    expect(p.characters.namePools.free).toContain('모르가 2세');
    expect(validatePack(p).ok).toBe(true);
  });

  it('parallel: 이전 인물이 같은 원형 세력으로 다시 태어난다', () => {
    const prev = [
      { name: '모르가', faction: 'trust' as const },
      { name: '도르크', faction: 'might' as const },
    ];
    const p = applyLegacy(byId('campus'), LEGACY, { season: 2, mode: 'parallel', prevCharacters: prev }) as Record<string, any>;
    expect(p.characters.namePools.trust[0]).toBe('모르가');
    expect(p.characters.namePools.might[0]).toBe('도르크');
    expect(validatePack(p).ok).toBe(true);
  });

  it('wind_cooldown_minus_3은 신망 원형에만, initial_trust는 유물로 넘어가지 않는다', () => {
    const L = structuredClone(LEGACY);
    L.relics = [
      { name: 'a', lore: 'x', hook: 'wind_cooldown_minus_3', holder: 'might' },
      { name: 'b', lore: 'y', hook: 'initial_trust_plus_10', holder: 'trust' },
    ];
    const p = applyLegacy(byId('desert'), L, { season: 2, mode: 'legend' }) as Record<string, any>;
    expect(p.modifiers).toEqual([]);
  });
});

describe('검증기 (M4.2): 우회 불가', () => {
  const mutate = (f: (p: any) => void) => {
    const p = structuredClone(archipelago);
    f(p);
    return validatePack(p);
  };
  it('금지어(삼국지 고유명사) 거부', () => {
    const v = mutate((p) => (p.factions[0].name = '조조 군단'));
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join()).toContain('조조');
  });
  it('세력 이름 위/촉/오 거부', () => expect(mutate((p) => (p.factions[2].name = '오')).ok).toBe(false));
  it('실존 상표 거부', () => expect(mutate((p) => (p.characters.namePools.free[0] = '포켓몬')).ok).toBe(false));
  it('원형 누락·중복 거부', () => expect(mutate((p) => (p.factions[1].archetype = 'trust')).ok).toBe(false));
  it('이름 중복 거부', () => expect(mutate((p) => (p.characters.namePools.wealth[0] = p.characters.namePools.might[0])).ok).toBe(false));
  it('화이트리스트 밖 modifier 거부', () => expect(mutate((p) => (p.modifiers = [{ id: 'win_instantly', faction: 'might' }])).ok).toBe(false));
  it('신망 아닌 세력의 wind_cooldown 거부', () => expect(mutate((p) => (p.modifiers = [{ id: 'wind_cooldown_minus_3', faction: 'might' }])).ok).toBe(false));
  it('허용 범위 밖 balanceKnobs 거부', () => expect(mutate((p) => (p.balanceKnobs = { matrix: { prey: 2 } })).ok).toBe(false));
  it('조정 대상이 아닌 knob 거부', () => expect(mutate((p) => (p.balanceKnobs = { combat: { garrisonCapital: 999 } })).ok).toBe(false));
});

describe('밸런스 손잡이 자동 조정 tuneKnobs', () => {
  it('센 원형은 약하게, 약한 원형은 강하게 한 칸', () => {
    const r = tuneKnobs({}, { might: 0.2, wealth: 0.48, trust: 0.32 })!;
    expect(r.changes).toHaveLength(2);
    expect((r.knobs as any).economy.mightRecruitDiscount).toBeCloseTo(0.25);
    expect((r.knobs as any).economy.wealthGoldBonus).toBeCloseTo(0.19);
  });
  it('허용 범위를 넘지 않고, 더 못 움직이면 다음 손잡이, 그것도 없으면 null', () => {
    const [, hi] = KNOB_RANGES['economy.wealthGoldBonus']!;
    const [, mercHi] = KNOB_RANGES['economy.wealthMercDiscount']!;
    const r = tuneKnobs({ economy: { wealthGoldBonus: hi, wealthMercDiscount: mercHi } }, { might: 0.3, wealth: 0.2, trust: 0.3 });
    expect(r).toBeNull();
    const r2 = tuneKnobs({ economy: { wealthGoldBonus: hi } }, { might: 0.3, wealth: 0.2, trust: 0.3 })!;
    expect((r2.knobs as any).economy.wealthMercDiscount).toBeCloseTo(0.45);
    expect(validatePack({ ...archipelago, balanceKnobs: r2.knobs }).ok).toBe(true);
  });
  it('모두 범위 안이면 null', () => expect(tuneKnobs({}, { might: 0.33, wealth: 0.33, trust: 0.33 })).toBeNull());
});
