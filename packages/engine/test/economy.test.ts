import { describe, expect, it } from 'vitest';
import { beginTurn, computeIncome, islandsOf } from '../src/index.js';
import { game } from './helpers.js';

describe('경제 (4.4)', () => {
  it('원형 보정: wealth gold +25%, trust influence +30%', () => {
    const s = game(2);
    // 같은 섬 구성을 주기 위해 might의 섬을 다른 세력 소유로 바꿔 비교
    const ids = islandsOf(s, 'might').map((i) => i.id);
    const base = computeIncome(s, 'might');
    for (const id of ids) s.islands[id]!.owner = 'wealth';
    for (const i of islandsOf(s, 'wealth')) if (!ids.includes(i.id)) i.owner = null;
    s.fleets = s.fleets.filter((f) => f.owner !== 'wealth');
    const w = computeIncome(s, 'wealth');
    expect(w.gold).toBeCloseTo(base.gold * 1.25, 5);
    for (const id of ids) s.islands[id]!.owner = 'trust';
    for (const i of islandsOf(s, 'trust')) if (!ids.includes(i.id)) i.owner = null;
    const t = computeIncome(s, 'trust');
    expect(t.influence).toBeCloseTo(base.influence * 1.3, 5);
  });
  it('might의 함대 유지비는 1.5배', () => {
    const s = game(2);
    const m = computeIncome(s, 'might');
    const w = computeIncome(s, 'wealth');
    const gm = islandsOf(s, 'might').reduce((a, i) => a + i.garrison, 0) * s.config.economy.garrisonUpkeep;
    const gw = islandsOf(s, 'wealth').reduce((a, i) => a + i.garrison, 0) * s.config.economy.garrisonUpkeep;
    expect(m.upkeepSupplies - gm).toBeCloseTo((w.upkeepSupplies - gw) * 1.5, 5);
  });
  it('군량 부족: 사기·충성도 하락, 병력 이탈, STARVATION', () => {
    const s = game(2);
    s.factions.might.supplies = -30;
    const before = s.fleets.filter((f) => f.owner === 'might').map((f) => f.strength);
    const loyBefore = s.characters.filter((c) => c.faction === 'might' && c.role !== 'lord').map((c) => c.loyalty);
    const { state, events } = beginTurn(s);
    expect(events.some((e) => e.type === 'STARVATION' && e.target === 'might')).toBe(true);
    expect(state.factions.might.morale).toBeLessThan(1);
    const after = state.fleets.filter((f) => f.owner === 'might').map((f) => f.strength);
    after.forEach((v, i) => expect(v).toBeLessThan(before[i]!));
    const loyAfter = state.characters.filter((c) => c.faction === 'might' && c.role !== 'lord').map((c) => c.loyalty);
    loyAfter.forEach((v, i) => expect(v).toBeLessThan(loyBefore[i]!));
  });
  it('기근: 군량 수입 절반', () => {
    const s = game(2);
    const a = computeIncome(s, 'trust').supplies;
    s.factions.trust.famineUntil = s.turn + 3;
    expect(computeIncome(s, 'trust').supplies).toBeCloseTo(a * 0.5, 5);
  });
});
