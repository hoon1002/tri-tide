import { describe, expect, it } from 'vitest';
import { beginTurn, neighbors, resolveTurn, routeBetween, travelTime, windRelation, type GameState } from '../src/index.js';
import { game } from './helpers.js';

/** might 화공 함대와 인접 trust 섬(적 함대 주둔) 구성 */
function fireSetup(seed: number) {
  const s = game(seed, { events: { drawChance: 0 }, pray: { success: 1 } });
  const fl = s.fleets.find((f) => f.owner === 'might')!;
  const target = neighbors(s, fl.at).find((n) => s.islands[n]!.kind !== 'capital')!;
  s.islands[target]!.owner = 'trust';
  s.fleets.push({ id: 'T-victim', owner: 'trust', strength: 40, mercs: 0, fireships: 0, commander: null, at: target, transit: null });
  fl.fireships = 2;
  fl.strength = 40;
  const route = routeBetween(s, fl.at, target)!;
  s.wind = [0, 1, 2, 3, 4, 5].find((w) => windRelation(w, route, fl.at) === 'favorable')!;
  const adverse = [0, 1, 2, 3, 4, 5].find((w) => windRelation(w, route, fl.at) === 'adverse')!;
  return { s, fl, target, route, adverse };
}

function step(s: GameState, raw: Parameters<typeof resolveTurn>[1]) {
  return resolveTurn(beginTurn(s).state, raw);
}

describe('바람 (4.3)', () => {
  it('순풍 −1턴, 역풍 +1턴 (최소 1)', () => {
    const route = { a: 0, bearing: 0, length: 2 };
    expect(windRelation(0, route, 0)).toBe('favorable');
    expect(windRelation(3, route, 0)).toBe('adverse');
    expect(windRelation(1, route, 0)).toBe('favorable'); // 60도 이내
    expect(windRelation(2, route, 0)).toBe('adverse'); // 120도 이상
    expect(travelTime(0, route, 0, false)).toBe(1);
    expect(travelTime(3, route, 0, false)).toBe(3);
    expect(travelTime(0, { ...route, length: 1 }, 0, false)).toBe(1);
  });
  it('바람은 3턴마다만 바뀐다', () => {
    let s = game(5);
    const winds: number[] = [];
    for (let t = 0; t < 30; t++) {
      s = beginTurn(s).state;
      winds.push(s.wind);
    }
    for (let t = 1; t < winds.length; t++) if ((t + 1) % 3 !== 0) expect(winds[t]).toBe(winds[t - 1]);
  });
  it('화공: 순풍이 유지되면 적 함대에 큰 피해', () => {
    const { s, fl, route } = fireSetup(21);
    const r = step(s, { might: { actions: [{ type: 'FIRE_ATTACK', fleetId: fl.id, route: route.id }] } });
    expect(r.events.some((e) => e.type === 'FIRE_ATTACK')).toBe(true);
    const victim = r.state.fleets.find((f) => f.id === 'T-victim');
    expect(victim ? victim.strength : 0).toBeLessThan(15);
  });
  it('기도 → 화공 역풍 폭발: 기도가 먼저 처리되어 공격자가 1.5배 피해', () => {
    const { s, fl, route, adverse } = fireSetup(21);
    const r = step(s, {
      might: { actions: [{ type: 'FIRE_ATTACK', fleetId: fl.id, route: route.id }] },
      trust: { actions: [{ type: 'PRAY_WIND', direction: adverse }] },
    });
    const types = r.events.map((e) => e.type);
    expect(types).toContain('PRAY_WIND');
    expect(types).toContain('BACKFIRE');
    expect(types.indexOf('PRAY_WIND')).toBeLessThan(types.indexOf('BACKFIRE'));
    expect(types).not.toContain('FIRE_ATTACK');
    const bf = r.events.find((e) => e.type === 'BACKFIRE')!;
    const power = s.config.combat.fireBase + s.config.combat.firePerShip * 2;
    expect(bf.value!).toBeGreaterThanOrEqual(Math.floor(power * 1.5 * 0.85));
    const mine = r.state.fleets.find((f) => f.id === fl.id);
    expect(mine ? mine.strength : 0).toBeLessThanOrEqual(Math.max(0, 40 - power));
    expect(r.state.fleets.find((f) => f.id === 'T-victim')!.strength).toBe(40);
  });
  it('기도는 trust 전용, 쿨다운 10턴', () => {
    const { s } = fireSetup(21);
    const r1 = step(s, { might: { actions: [{ type: 'PRAY_WIND', direction: 2 }] }, trust: { actions: [{ type: 'PRAY_WIND', direction: 2 }] } });
    expect(r1.events.some((e) => e.type === 'INVALID_ORDER' && e.actor === 'might')).toBe(true);
    expect(r1.state.wind).toBe(2);
    const r2 = step(r1.state, { trust: { actions: [{ type: 'PRAY_WIND', direction: 4 }] } });
    expect(r2.events.some((e) => e.type === 'INVALID_ORDER' && e.actor === 'trust')).toBe(true);
  });
  it('역풍 항로에서는 화공 명령 자체가 거부된다', () => {
    const { s, fl, route, adverse } = fireSetup(21);
    s.wind = adverse;
    const r = step(s, { might: { actions: [{ type: 'FIRE_ATTACK', fleetId: fl.id, route: route.id }] } });
    expect(r.events.some((e) => e.type === 'INVALID_ORDER' && e.detail?.reason === 'wind not favorable')).toBe(true);
  });
});
