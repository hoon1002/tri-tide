import { describe, expect, it } from 'vitest';
import { beginTurn, resolveTurn, sanitizeDecision } from '../src/index.js';
import { game } from './helpers.js';

describe('행동 스키마·유효성 (4.7)', () => {
  it('스키마 위반, 남의 함대, AP 초과는 거부되고 INVALID_ORDER로 기록된다', () => {
    const s = game(3);
    const myFleet = s.fleets.find((f) => f.owner === 'might')!;
    const theirs = s.fleets.find((f) => f.owner === 'wealth')!;
    const { decision, rejected } = sanitizeDecision(s, 'might', {
      actions: [
        { type: 'TELEPORT' },
        { type: 'MOVE_FLEET', fleetId: theirs.id, to: 0 },
        { type: 'BUILD', island: s.factions.might.capital, kind: 'shrine' },
        { type: 'RECRUIT', island: s.factions.might.capital, amount: 5 },
        { type: 'RECRUIT', island: s.factions.might.capital, amount: 5 },
        { type: 'RECRUIT', island: s.factions.might.capital, amount: 5 },
        { type: 'DIPLOMACY', to: 'wealth', kind: 'LETTER', text: '안녕' },
      ],
    });
    expect(decision.actions).toHaveLength(4); // AP 3 + 무료 서신 1
    expect(rejected.map((r) => r.reason)).toEqual(expect.arrayContaining([expect.stringMatching(/schema/), 'not your fleet', 'out of AP']));
    void myFleet;
    const r = resolveTurn(beginTurn(s).state, { might: { actions: [{ type: 'TELEPORT' }] } });
    expect(r.events.some((e) => e.type === 'INVALID_ORDER' && e.actor === 'might')).toBe(true);
  });
  it('서신은 턴당 3통까지', () => {
    const s = game(3);
    const letters = Array.from({ length: 5 }, (_, i) => ({ to: 'trust', text: `편지${i}`, secret: false }));
    const { decision, rejected } = sanitizeDecision(s, 'wealth', { actions: [], letters });
    expect(decision.letters).toHaveLength(3);
    expect(rejected).toHaveLength(2);
  });
  it('resolveTurn은 입력 상태를 변경하지 않는다', () => {
    const s = game(3);
    const st = beginTurn(s).state;
    const snap = JSON.stringify(st);
    resolveTurn(st, { might: { actions: [{ type: 'RECRUIT', island: st.factions.might.capital, amount: 10 }] } });
    expect(JSON.stringify(st)).toBe(snap);
  });
});
