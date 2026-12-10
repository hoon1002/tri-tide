import { describe, expect, it } from 'vitest';
import { FACTIONS, isConnected, neighbors } from '../src/index.js';
import { game } from './helpers.js';

describe('지도 생성 (4.2)', () => {
  for (const seed of [1, 2, 3, 17, 99, 1234]) {
    it(`seed ${seed}: 18섬, 연결, 차수 2~4, 간선 26~34, 시작 배치`, () => {
      const s = game(seed);
      expect(s.islands).toHaveLength(18);
      const edges = s.routes.map((r) => [r.a, r.b] as [number, number]);
      expect(isConnected(18, edges)).toBe(true);
      expect(s.routes.length).toBeGreaterThanOrEqual(26);
      expect(s.routes.length).toBeLessThanOrEqual(34);
      for (const i of s.islands) {
        const d = neighbors(s, i.id).length;
        expect(d).toBeGreaterThanOrEqual(2);
        expect(d).toBeLessThanOrEqual(4);
      }
      for (const f of FACTIONS) {
        expect(s.islands.filter((i) => i.owner === f)).toHaveLength(4);
        expect(s.islands[s.factions[f].capital]!.kind).toBe('capital');
      }
      expect(s.islands.filter((i) => i.owner === null)).toHaveLength(6);
      for (const r of s.routes) expect(r.length).toBeGreaterThanOrEqual(1), expect(r.length).toBeLessThanOrEqual(3);
    });
  }
});
