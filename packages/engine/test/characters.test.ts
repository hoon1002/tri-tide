import { describe, expect, it } from 'vitest';
import { Rng, betrayalPhase, defectChance, killCharacter, type GameEvent } from '../src/index.js';
import { game } from './helpers.js';

describe('배신 판정 (4.5)', () => {
  it('loyalty ≥ 35 이거나 외부 제안이 없으면 배신 확률 0', () => {
    const s = game(1);
    const c = s.characters.find((x) => x.id === 'might-g1')!;
    c.loyalty = 20;
    c.offer = null;
    expect(defectChance(s, c)).toBe(0);
    c.offer = { from: 'trust', strength: 1 };
    c.loyalty = 40;
    expect(defectChance(s, c)).toBe(0);
    c.loyalty = 20;
    expect(defectChance(s, c)).toBeGreaterThan(0);
  });
  it('야망↑ 의리↓ 충성↓ 제안↑ 일수록 확률↑', () => {
    const s = game(1);
    const c = s.characters.find((x) => x.id === 'might-g1')!;
    c.offer = { from: 'trust', strength: 0.5 };
    c.loyalty = 30;
    c.stats.ambition = 5;
    c.stats.integrity = 5;
    const p0 = defectChance(s, c);
    c.stats.ambition = 9;
    expect(defectChance(s, c)).toBeGreaterThan(p0);
    c.stats.ambition = 5;
    c.stats.integrity = 9;
    expect(defectChance(s, c)).toBeLessThan(p0);
    c.stats.integrity = 5;
    c.loyalty = 10;
    expect(defectChance(s, c)).toBeGreaterThan(p0);
    c.loyalty = 30;
    c.offer.strength = 1.2;
    expect(defectChance(s, c)).toBeGreaterThan(p0);
  });
  it('배신 성공 시 지휘 함대가 함께 이탈한다', () => {
    let defected = 0;
    for (let k = 0; k < 50; k++) {
      const s = game(1);
      const c = s.characters.find((x) => x.id === 'might-g1')!;
      const fleetId = (c.post as { fleet: string }).fleet;
      c.loyalty = 5;
      c.stats.ambition = 9;
      c.stats.integrity = 1;
      c.offer = { from: 'trust', strength: 1.5 };
      const ev: GameEvent[] = [];
      betrayalPhase(s, new Rng(k), ev);
      if (c.faction === 'trust') {
        defected++;
        expect(s.fleets.find((f) => f.id === fleetId)!.owner).toBe('trust');
        expect(ev.some((e) => e.type === 'BETRAYAL' && e.target === 'might')).toBe(true);
      }
    }
    expect(defected).toBeGreaterThan(25);
  });
  it('총독은 loyalty < 20 일 때 섬째로 넘어간다', () => {
    let flipped = 0;
    for (let k = 0; k < 80; k++) {
      const s = game(1);
      const g = s.characters.find((x) => x.id === 'wealth-g3')!;
      const isl = (g.post as { island: number }).island;
      g.loyalty = 10;
      g.stats.ambition = 9;
      g.stats.integrity = 1;
      g.offer = { from: 'might', strength: 1.5 };
      betrayalPhase(s, new Rng(k), []);
      if (g.faction === 'might') {
        expect(s.islands[isl]!.owner).toBe('might');
        flipped++;
      }
    }
    expect(flipped).toBeGreaterThan(30);
  });
  it('군주 사망 → 후계 위기: 새 군주, 전 섬 unrest +20', () => {
    const s = game(1);
    const u0 = s.islands.filter((i) => i.owner === 'trust').map((i) => i.unrest);
    const ev: GameEvent[] = [];
    killCharacter(s, new Rng(3), 'trust-lord', 'test', ev);
    const lords = s.characters.filter((c) => c.alive && c.faction === 'trust' && c.role === 'lord');
    expect(lords).toHaveLength(1);
    expect(ev.map((e) => e.type)).toEqual(['LORD_DIED', 'SUCCESSION']);
    s.islands.filter((i) => i.owner === 'trust').forEach((i, k) => expect(i.unrest).toBe(Math.min(100, u0[k]! + 20)));
  });
});
