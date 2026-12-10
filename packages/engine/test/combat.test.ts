import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, Rng, assaultIsland, battleRatio, classify, lossFractions, matrix, neighbors, routeBetween, windRelation, type BattleInput, type GameEvent, type GameState } from '../src/index.js';
import { game } from './helpers.js';

const base: BattleInput = { attStrength: 30, matrix: 1, windMult: 1, commanderMult: 1, attMorale: 1, defStrength: 0, garrison: 25, fortressLevel: 0, defMorale: 1 };

describe('전투 방향성 (4.8)', () => {
  it('상성: 먹잇감 > 중립 > 천적', () => {
    const c = DEFAULT_CONFIG;
    expect(matrix(c, 'might', 'wealth')).toBe(1.3);
    expect(matrix(c, 'wealth', 'trust')).toBe(1.3);
    expect(matrix(c, 'trust', 'might')).toBe(1.3);
    expect(matrix(c, 'wealth', 'might')).toBe(0.77);
    expect(matrix(c, 'might', null)).toBe(1);
    const prey = battleRatio({ ...base, matrix: matrix(c, 'might', 'wealth') });
    const neutral = battleRatio({ ...base, matrix: 1 });
    const pred = battleRatio({ ...base, matrix: matrix(c, 'might', 'trust') });
    expect(prey).toBeGreaterThan(neutral);
    expect(neutral).toBeGreaterThan(pred);
  });
  it('바람: 순풍 > 무풍 > 역풍', () => {
    const fav = battleRatio({ ...base, windMult: DEFAULT_CONFIG.wind.favorableMult });
    const adv = battleRatio({ ...base, windMult: DEFAULT_CONFIG.wind.adverseMult });
    expect(fav).toBeGreaterThan(battleRatio(base));
    expect(adv).toBeLessThan(battleRatio(base));
  });
  it('요새: 레벨이 오를수록 공격 배율 하락', () => {
    expect(battleRatio({ ...base, fortressLevel: 1 })).toBeLessThan(battleRatio(base));
    expect(battleRatio({ ...base, fortressLevel: 2 })).toBeLessThan(battleRatio({ ...base, fortressLevel: 1 }));
  });
  it('장수 담력과 사기가 배율에 반영된다', () => {
    expect(battleRatio({ ...base, commanderMult: 1 + 0.04 * 4 })).toBeGreaterThan(battleRatio(base));
    expect(battleRatio({ ...base, attMorale: 0.7 })).toBeLessThan(battleRatio(base));
  });
  it('판정 구간과 승자 손실이 더 적음', () => {
    const s = game();
    expect(classify(s, 1.3)).toBe('decisive');
    expect(classify(s, 1.05)).toBe('bloody');
    expect(classify(s, 0.95)).toBe('stalemate');
    expect(classify(s, 0.5)).toBe('repelled');
    for (const r of [0.4, 0.8, 0.95, 1.05, 1.5, 3]) {
      const l = lossFractions(s, r, classify(s, r));
      if (r >= 1) expect(l.att).toBeLessThan(l.def);
      else expect(l.def).toBeLessThan(l.att);
    }
  });
});

function setupAssault(s: GameState) {
  // 철갑 함대 하나를 골라 인접한 비소유 섬을 공격시킨다
  for (const fl of s.fleets.filter((f) => f.owner === 'might')) {
    for (const n of neighbors(s, fl.at)) {
      if (s.islands[n]!.owner !== 'might') return { fl, target: n, route: routeBetween(s, fl.at, n)! };
    }
  }
  throw new Error('no target');
}

describe('공격 시뮬레이션 방향성', () => {
  it('수비대가 강하고 요새가 높을수록 점령률이 떨어진다', () => {
    const trials = (fort: number, garrison: number) => {
      let caps = 0;
      for (let k = 0; k < 200; k++) {
        const s = game(3);
        const { fl, target, route } = setupAssault(s);
        s.islands[target]!.defense = fort;
        s.islands[target]!.garrison = garrison;
        s.fleets = s.fleets.filter((f) => f.at !== target);
        fl.strength = 40;
        const ev: GameEvent[] = [];
        assaultIsland(s, new Rng(k), fl, route, fl.at, ev);
        if (s.islands[target]!.owner === 'might') caps++;
      }
      return caps;
    };
    const weak = trials(0, 20);
    const strong = trials(2, 30);
    expect(weak).toBeGreaterThan(strong);
  });
  it('순풍 항로 공격이 역풍보다 이긴다', () => {
    const s = game(3);
    const { route, fl } = setupAssault(s);
    const from = fl.at;
    const favWind = [0, 1, 2, 3, 4, 5].find((w) => windRelation(w, route, from) === 'favorable')!;
    const advWind = [0, 1, 2, 3, 4, 5].find((w) => windRelation(w, route, from) === 'adverse')!;
    const run = (wind: number) => {
      let caps = 0;
      for (let k = 0; k < 300; k++) {
        const t = game(3);
        const x = setupAssault(t);
        t.wind = wind;
        t.islands[x.target]!.garrison = 32;
        t.islands[x.target]!.defense = 0;
        t.fleets = t.fleets.filter((f) => f.at !== x.target);
        x.fl.strength = 36;
        assaultIsland(t, new Rng(k + 1000), x.fl, x.route, x.fl.at, []);
        if (t.islands[x.target]!.owner === 'might') caps++;
      }
      return caps;
    };
    expect(run(favWind)).toBeGreaterThan(run(advWind));
  });
});
