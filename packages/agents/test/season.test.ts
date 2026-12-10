import { describe, expect, it } from 'vitest';
import { SeasonLogSchema } from '@tri-tide/engine';
import { loadPack } from '@tri-tide/worldpacks';
import { replayLog, runSeason } from '../src/index.js';

const pack = loadPack('archipelago-01');

describe('시즌 실행·로그 (6장, 9장)', () => {
  it('로그가 SPEC 6장 스키마를 만족한다', () => {
    const { log } = runSeason({ pack, seed: 1, turns: 120 });
    expect(() => SeasonLogSchema.parse(log)).not.toThrow();
    expect(log!.turns.length).toBe(log!.ending.turn);
    expect(log!.meta.mode).toBe('mock');
    for (const t of log!.turns) {
      expect(t.chronicle.headline.length).toBeLessThanOrEqual(30);
      expect(t.chronicle.highlight).toBeGreaterThanOrEqual(0);
      expect(t.chronicle.highlight).toBeLessThanOrEqual(10);
    }
  });
  it('같은 시드 → 같은 로그 (결정론)', () => {
    const a = runSeason({ pack, seed: 42, createdAt: 'x' });
    const b = runSeason({ pack, seed: 42, createdAt: 'x' });
    expect(JSON.stringify(a.log)).toBe(JSON.stringify(b.log));
  });
  it('리플레이 결정론: 시드 + 로그의 결정만으로 매 턴 상태가 재현된다', () => {
    for (const seed of [3, 7, 11]) {
      const { log } = runSeason({ pack, seed });
      const re = replayLog(log!, pack);
      expect(re.states.length).toBe(log!.turns.length);
      re.states.forEach((st, i) => expect(st).toEqual(log!.turns[i]!.state));
      expect(re.final.ending?.kind).toBe(log!.ending.kind);
      expect(re.final.ending?.winner).toBe(log!.ending.winner);
    }
  });
  it('로그는 JSON 왕복 후에도 리플레이된다', () => {
    const { log } = runSeason({ pack, seed: 5 });
    const parsed = SeasonLogSchema.parse(JSON.parse(JSON.stringify(log)));
    const re = replayLog(parsed, pack);
    expect(re.states.at(-1)).toEqual(parsed.turns.at(-1)!.state);
  });
  it('랜덤 에이전트 스트레스: 크래시 없이 끝난다', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const r = runSeason({ pack, seed, agents: { might: 'random', wealth: 'random', trust: 'random' }, collectLog: false });
      expect(r.final.ending).not.toBeNull();
    }
    const mixed = runSeason({ pack, seed: 99, agents: { trust: 'random' } });
    expect(mixed.log!.turns.some((t) => t.events.some((e) => e.type === 'INVALID_ORDER'))).toBe(true);
  });
  it('모사의 hiddenAgenda는 로그(신의 시점)에만 있고 군주 입력에는 없다', () => {
    const { log } = runSeason({ pack, seed: 2 });
    const adv = log!.turns.flatMap((t) => t.decisions.filter((d) => d.role === 'advisor'));
    expect(adv.length).toBeGreaterThan(0);
    expect(adv.some((d) => d.hiddenAgenda)).toBe(true);
  });
});

describe('휴리스틱 에이전트가 그럴듯하게 행동한다 (5.5)', () => {
  it('여러 시드에서 화공·기도·동맹·배신·첩보를 실제로 사용한다', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const { log } = runSeason({ pack, seed });
      for (const t of log!.turns) {
        for (const d of t.decisions) if (d.role === 'lord') for (const a of d.actions) seen.add(a.type === 'DIPLOMACY' ? `DIPLOMACY:${a.kind}` : a.type === 'ESPIONAGE' ? `ESPIONAGE:${a.op}` : a.type);
        for (const e of t.events) seen.add(`ev:${e.type}`);
      }
    }
    for (const k of ['ATTACK', 'MOVE_FLEET', 'FIRE_ATTACK', 'PRAY_WIND', 'RECRUIT', 'BUILD', 'DIPLOMACY:PROPOSE_ALLIANCE', 'DIPLOMACY:BREAK_TREATY', 'ESPIONAGE:SOW_DISCORD', 'ESPIONAGE:BRIBE', 'ev:BETRAYAL', 'ev:TREATY_FORMED', 'ev:BACKFIRE', 'ev:FIRE_ATTACK'])
      expect(seen, k).toContain(k);
  });
});
