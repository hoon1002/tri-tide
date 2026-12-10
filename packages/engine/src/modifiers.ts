import { z } from 'zod';
import type { Config } from './config.js';
import type { FactionId } from './state.js';

/**
 * 유산(Legacy)과 월드팩이 걸 수 있는 기계적 효과. 밸런스를 지키기 위해 이 목록만 허용한다 (SPEC 8.2).
 * faction: 효과를 받는 세력(원형 id). pair: initial_trust_plus_10 의 두 세력.
 */
export const MODIFIER_IDS = [
  'ap_bonus_once_per_10',
  'wind_cooldown_minus_3',
  'initial_trust_plus_10',
  'starting_relic_gold_plus_20',
  'rumor_noise_minus_10',
  'recruit_cost_minus_10',
] as const;
export type ModifierId = (typeof MODIFIER_IDS)[number];

const F = z.enum(['might', 'wealth', 'trust']);
export const ActiveModifierSchema = z
  .object({ id: z.enum(MODIFIER_IDS), faction: F.optional(), pair: z.tuple([F, F]).optional(), source: z.string().optional() })
  .superRefine((m, ctx) => {
    if (m.id === 'initial_trust_plus_10') {
      if (!m.pair || m.pair[0] === m.pair[1]) ctx.addIssue({ code: 'custom', message: 'initial_trust_plus_10 needs a pair of two different factions' });
    } else if (!m.faction) ctx.addIssue({ code: 'custom', message: `${m.id} needs a faction` });
    if (m.id === 'wind_cooldown_minus_3' && m.faction && m.faction !== 'trust') ctx.addIssue({ code: 'custom', message: 'wind_cooldown_minus_3 only applies to trust' });
  });
export type ActiveModifier = z.infer<typeof ActiveModifierSchema>;

export function hasMod(cfg: Config, id: ModifierId, f: FactionId): boolean {
  return (cfg.modifiers ?? []).some((m) => m.id === id && m.faction === f);
}

/** 이번 턴 이 세력의 AP (ap_bonus_once_per_10: 10턴마다 한 번 AP +1) */
export function apFor(cfg: Config, f: FactionId, turn: number): number {
  return cfg.ap + (hasMod(cfg, 'ap_bonus_once_per_10', f) && turn % 10 === 0 ? 1 : 0);
}

export const MODIFIER_KO: Record<ModifierId, string> = {
  ap_bonus_once_per_10: '10계절마다 한 번 행동력 +1',
  wind_cooldown_minus_3: '환경력 기도 쿨다운 -3',
  initial_trust_plus_10: '두 세력의 첫 신뢰 +10',
  starting_relic_gold_plus_20: '시작 금화 +20',
  rumor_noise_minus_10: '소문 오차 -10%p',
  recruit_cost_minus_10: '모집 비용 -10%',
};
