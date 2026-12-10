import { describe, expect, it } from 'vitest';
import { ActiveModifierSchema, DEFAULT_CONFIG, Rng, apFor, buildReport, createGame, hasMod, mergeConfig, recruitCost } from '../src/index.js';
import type { Config } from '../src/index.js';
import { NAMES } from './helpers.js';

const withMods = (mods: Config['modifiers']): Config => ({ ...mergeConfig(DEFAULT_CONFIG), modifiers: mods });

describe('유산 modifier (화이트리스트)', () => {
  it('스키마: 목록 밖 id 거부, pair/faction 요구, wind_cooldown은 신망만', () => {
    expect(ActiveModifierSchema.safeParse({ id: 'free_win', faction: 'might' }).success).toBe(false);
    expect(ActiveModifierSchema.safeParse({ id: 'initial_trust_plus_10', faction: 'might' }).success).toBe(false);
    expect(ActiveModifierSchema.safeParse({ id: 'initial_trust_plus_10', pair: ['might', 'wealth'] }).success).toBe(true);
    expect(ActiveModifierSchema.safeParse({ id: 'recruit_cost_minus_10' }).success).toBe(false);
    expect(ActiveModifierSchema.safeParse({ id: 'wind_cooldown_minus_3', faction: 'wealth' }).success).toBe(false);
    expect(ActiveModifierSchema.safeParse({ id: 'wind_cooldown_minus_3', faction: 'trust' }).success).toBe(true);
  });

  it('starting_relic_gold_plus_20 · initial_trust_plus_10: 시작 상태에 반영', () => {
    const base = createGame(5, withMods([]), NAMES);
    const s = createGame(5, withMods([{ id: 'starting_relic_gold_plus_20', faction: 'wealth' }, { id: 'initial_trust_plus_10', pair: ['might', 'trust'] }]), NAMES);
    expect(s.factions.wealth.gold).toBe(base.factions.wealth.gold + 20);
    expect(s.factions.might.gold).toBe(base.factions.might.gold);
    expect(s.trust.might.trust).toBe(base.trust.might.trust + 10);
    expect(s.trust.trust.might).toBe(base.trust.trust.might + 10);
  });

  it('ap_bonus_once_per_10: 10의 배수 계절에만 그 세력 AP +1', () => {
    const cfg = withMods([{ id: 'ap_bonus_once_per_10', faction: 'might' }]);
    expect(apFor(cfg, 'might', 9)).toBe(cfg.ap);
    expect(apFor(cfg, 'might', 10)).toBe(cfg.ap + 1);
    expect(apFor(cfg, 'wealth', 10)).toBe(cfg.ap);
  });

  it('recruit_cost_minus_10: 모집 비용 10% 할인', () => {
    const plain = recruitCost(withMods([]), 'trust', 20);
    const cheap = recruitCost(withMods([{ id: 'recruit_cost_minus_10', faction: 'trust' }]), 'trust', 20);
    expect(cheap.gold).toBeLessThan(plain.gold);
    expect(cheap.gold).toBe(Math.ceil(20 * DEFAULT_CONFIG.economy.recruitGold * 0.9));
  });

  it('rumor_noise_minus_10: 같은 상태에서 받는 소문의 신뢰도가 오른다', () => {
    const s = createGame(9, withMods([]), NAMES);
    const s2 = structuredClone(s);
    s2.config = withMods([{ id: 'rumor_noise_minus_10', faction: 'might' }]);
    expect(hasMod(s2.config, 'rumor_noise_minus_10', 'might')).toBe(true);
    const a = buildReport(s, new Rng(1), 'might').report;
    const b = buildReport(s2, new Rng(1), 'might').report;
    const conf = (r: typeof a) => r.rumors.reduce((x, y) => x + y.confidence, 0) / Math.max(1, r.rumors.length);
    expect(a.rumors.length).toBeGreaterThan(0);
    expect(conf(b)).toBeGreaterThan(conf(a));
  });
});
