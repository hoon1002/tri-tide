import { describe, expect, it } from 'vitest';
import { FACTIONS, Rng, buildReport, type FactionId, type GameState } from '../src/index.js';
import { game } from './helpers.js';

/** 관측 범위 밖에 함대를 잔뜩 뿌린 상태 */
function crowded(seed: number, viewer: FactionId): GameState {
  const s = game(seed);
  const own = new Set(s.islands.filter((i) => i.owner === viewer).map((i) => i.id));
  for (const fl of s.fleets) if (fl.owner === viewer) own.add(fl.at);
  const near = new Set(own);
  for (const r of s.routes) {
    if (own.has(r.a)) near.add(r.b);
    if (own.has(r.b)) near.add(r.a);
  }
  const far = s.islands.filter((i) => !near.has(i.id));
  let k = 0;
  for (const isl of far) {
    for (const o of FACTIONS.filter((x) => x !== viewer && x !== 'trust')) {
      s.fleets.push({ id: `X${k++}`, owner: o, strength: 40, mercs: 0, fireships: 0, commander: null, at: isl.id, transit: null });
    }
  }
  return s;
}

function stats(viewer: FactionId) {
  let real = 0, fake = 0, maxErr = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const s = crowded(seed, viewer);
    for (let k = 0; k < 10; k++) {
      const { truth } = buildReport(s, new Rng(seed * 100 + k), viewer);
      for (const t of truth.filter((x) => x.what === 'fleet')) {
        if (t.real) {
          real++;
          if (t.owner !== 'trust') maxErr = Math.max(maxErr, Math.abs(t.claimedStrength - t.actual!) / t.actual!);
        } else fake++;
      }
    }
  }
  return { real, fake, rate: fake / (real + fake), maxErr };
}

describe('안개와 소문 (4.10)', () => {
  it('일반 세력: 거짓 비율 ≈15%, 병력 오차 ≤ ±35%', () => {
    const r = stats('might');
    expect(r.real).toBeGreaterThan(500);
    expect(r.rate).toBeGreaterThan(0.12);
    expect(r.rate).toBeLessThan(0.18);
    expect(r.maxErr).toBeLessThanOrEqual(0.36);
    expect(r.maxErr).toBeGreaterThan(0.25);
  });
  it('trust 세력: 거짓 ≈5%, 오차 ≤ ±15%', () => {
    const r = stats('trust');
    expect(r.rate).toBeGreaterThan(0.03);
    expect(r.rate).toBeLessThan(0.07);
    expect(r.maxErr).toBeLessThanOrEqual(0.16);
  });
  it('자기 자산은 정확히, 인접 관측은 ±10%', () => {
    const s = game(4);
    const { report } = buildReport(s, new Rng(1), 'might');
    for (const f of report.ownFleets) expect(f.strength).toBe(Math.round(s.fleets.find((x) => x.id === f.id)!.strength));
    for (const f of report.seenFleets) {
      const real = s.fleets.find((x) => x.id === f.id)!.strength;
      expect(Math.abs(f.strength - real) / real).toBeLessThanOrEqual(0.11);
    }
  });
  it('보고서에 타 인물의 충성도/비밀 목표가 들어가지 않는다 (정보 격리)', () => {
    const s = game(4);
    const { report } = buildReport(s, new Rng(1), 'wealth');
    const json = JSON.stringify({ ...report, lord: null });
    expect(json).not.toMatch(/loyalty|secretGoal|offer/);
    // 소문에는 진위 플래그가 없다
    expect(JSON.stringify(report.rumors)).not.toMatch(/"real"|"actual"/);
    // 자기 군주의 secretGoal만 안다
    expect(report.lord?.secretGoal).toBe(s.characters.find((c) => c.id === 'wealth-lord')!.secretGoal);
  });
});
