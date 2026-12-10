import { describe, expect, it } from 'vitest';
import { checkVictory, formTreaty, islandsOf, type GameEvent } from '../src/index.js';
import { game } from './helpers.js';

describe('종료 조건 (4.12)', () => {
  it('패권: 13섬 이상을 3턴 연속', () => {
    const s = game(8);
    for (const i of s.islands.slice(0, 18)) if (i.kind !== 'capital') i.owner = 'might';
    expect(islandsOf(s, 'might').length).toBeGreaterThanOrEqual(13);
    expect(checkVictory(s, [])).toBeNull();
    expect(checkVictory(s, [])).toBeNull();
    const e = checkVictory(s, []);
    expect(e?.kind).toBe('hegemony');
    expect(e?.winner).toBe('might');
  });
  it('패권: 두 적 수도를 모두 점령하면 즉시', () => {
    const s = game(8);
    s.islands[s.factions.wealth.capital]!.owner = 'trust';
    s.islands[s.factions.might.capital]!.owner = 'trust';
    const e = checkVictory(s, []);
    expect(e?.kind).toBe('hegemony');
    expect(e?.winner).toBe('trust');
  });
  it('몰락: 수도를 잃고 함대 전멸 → 소멸, 종반전 20턴 후 섬 수 판정', () => {
    const s = game(8);
    s.islands[s.factions.wealth.capital]!.owner = 'might';
    s.fleets = s.fleets.filter((f) => f.owner !== 'wealth');
    const ev: GameEvent[] = [];
    expect(checkVictory(s, ev)).toBeNull();
    expect(s.factions.wealth.alive).toBe(false);
    expect(ev.some((e) => e.type === 'ELIMINATED')).toBe(true);
    expect(s.endgameStart).toBe(s.turn);
    s.turn += 20;
    const e = checkVictory(s, []);
    expect(e?.kind).toBe('collapse');
    expect(e?.winner).toBe(islandsOf(s, 'might').length > islandsOf(s, 'trust').length ? 'might' : islandsOf(s, 'trust').length > islandsOf(s, 'might').length ? 'trust' : undefined);
  });
  it('균형: maxTurns 도달 + 세 세력 생존', () => {
    const s = game(8);
    s.turn = s.config.maxTurns;
    expect(checkVictory(s, [])?.kind).toBe('equilibrium');
  });
  it('대화합: 60턴 이후, 세 세력 모두 서로 동맹을 16턴 유지', () => {
    const s = game(8);
    formTreaty(s, 'might', 'wealth', 'alliance', []);
    formTreaty(s, 'wealth', 'trust', 'alliance', []);
    formTreaty(s, 'might', 'trust', 'alliance', []);
    s.concordHold = 20;
    s.turn = 30;
    expect(checkVictory(s, [])).toBeNull(); // 이야기 초반에는 대화합으로 끝나지 않는다
    s.turn = 70;
    s.concordHold = 14;
    expect(checkVictory(s, [])).toBeNull();
    s.concordHold = 16;
    expect(checkVictory(s, [])?.kind).toBe('concord');
  });
});
