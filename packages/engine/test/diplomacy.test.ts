import { describe, expect, it } from 'vitest';
import { beginTurn, formTreaty, hasTreaty, neighbors, resolveTurn, routeBetween, windRelation, type GameState } from '../src/index.js';
import { game } from './helpers.js';

function next(s: GameState, raw: Parameters<typeof resolveTurn>[1]) {
  const st = beginTurn(s);
  return resolveTurn(st.state, raw);
}

describe('외교·신용 (4.9)', () => {
  it('양측이 같은 조약을 제안하면 체결된다', () => {
    const s = game(11);
    const r = next(s, {
      might: { actions: [{ type: 'DIPLOMACY', to: 'wealth', kind: 'NONAGGRESSION' }] },
      wealth: { actions: [{ type: 'DIPLOMACY', to: 'might', kind: 'NONAGGRESSION' }] },
    });
    expect(hasTreaty(r.state, 'might', 'wealth', 'nonaggression')).toBe(true);
    expect(r.events.some((e) => e.type === 'TREATY_FORMED')).toBe(true);
  });
  it('한쪽만 제안하면 체결되지 않고, 다음 턴 응답하면 체결된다', () => {
    const s = game(11);
    const r1 = next(s, { might: { actions: [{ type: 'DIPLOMACY', to: 'trust', kind: 'PROPOSE_ALLIANCE' }] } });
    expect(hasTreaty(r1.state, 'might', 'trust')).toBe(false);
    const r2 = next(r1.state, { trust: { actions: [{ type: 'DIPLOMACY', to: 'might', kind: 'PROPOSE_ALLIANCE' }] } });
    expect(hasTreaty(r2.state, 'might', 'trust', 'alliance')).toBe(true);
  });
  it('공개 파기: 상대 trust와 credit 하락', () => {
    const s = game(11);
    formTreaty(s, 'might', 'wealth', 'nonaggression', []);
    const t0 = s.trust.wealth.might, c0 = s.credit.might;
    const r = next(s, { might: { actions: [{ type: 'DIPLOMACY', to: 'wealth', kind: 'BREAK_TREATY', secret: false }] } });
    expect(hasTreaty(r.state, 'might', 'wealth')).toBe(false);
    expect(r.state.trust.wealth.might).toBeLessThan(t0 - 20);
    expect(r.state.credit.might).toBeLessThan(c0);
    expect(r.events.find((e) => e.type === 'TREATY_BROKEN')?.public).toBe(true);
  });
  it('조약 상대 공격 = 공개 위반: 피해자 trust 급락, 제3자 trust와 credit 하락', () => {
    const s = game(11, { events: { drawChance: 0 } });
    const fl = s.fleets.find((f) => f.owner === 'might')!;
    const target = neighbors(s, fl.at).find((n) => s.islands[n]!.kind !== 'capital')!;
    s.islands[target]!.owner = 'wealth';
    const route = routeBetween(s, fl.at, target)!;
    route.length = 1;
    s.wind = [0, 1, 2, 3, 4, 5].find((w) => windRelation(w, route, fl.at) !== 'adverse')!;
    formTreaty(s, 'might', 'wealth', 'alliance', []);
    const before = { victim: s.trust.wealth.might, third: s.trust.trust.might, credit: s.credit.might };
    const r = next(s, { might: { actions: [{ type: 'ATTACK', fleetId: fl.id, target }] } });
    expect(r.events.some((e) => e.type === 'TREATY_VIOLATED' && e.actor === 'might' && e.public)).toBe(true);
    expect(r.state.trust.wealth.might).toBeLessThan(before.victim - 40);
    expect(r.state.trust.trust.might).toBeLessThan(before.third);
    expect(r.state.credit.might).toBeLessThan(before.credit);
    expect(hasTreaty(r.state, 'might', 'wealth')).toBe(false);
  });
  it('비밀 서신은 수신자만, 가로채기 시 가로챈 세력 보고서에 원문으로', () => {
    let intercepted = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const s = game(seed);
      const r = next(s, { might: { actions: [], letters: [{ to: 'wealth', text: '비밀 제안', secret: true }] } });
      const l = r.letters[0]!;
      expect(l.secret).toBe(true);
      const st = beginTurn(r.state);
      expect(st.reports.wealth.inbox.some((x) => x.text === '비밀 제안')).toBe(true);
      if (l.intercepted) {
        intercepted++;
        expect(l.interceptedBy).toContain('trust');
        expect(st.reports.trust.intercepted.some((x) => x.text === '비밀 제안')).toBe(true);
      } else {
        expect(st.reports.trust.inbox.some((x) => x.text === '비밀 제안')).toBe(false);
      }
    }
    // trust의 가로채기 확률 20%
    expect(intercepted).toBeGreaterThan(15);
    expect(intercepted).toBeLessThan(50);
  });
});
