import { z } from 'zod';
import { MODIFIER_IDS } from './modifiers.js';

const F = z.enum(['might', 'wealth', 'trust']);

/**
 * 유산 (SPEC 8.2). 한 시즌이 끝나면 사관이 쓰고, 다음 월드팩 생성기가 읽는다.
 * 서사 요소는 자유 텍스트, 기계적 효과는 relic.hook(화이트리스트 ModifierId)뿐이다.
 * holder: 유물을 지닌 원형. 다음 세계에서도 같은 원형의 세력이 이어받는다.
 */
export const LegacySchema = z.object({
  season: z.number().int().min(1),
  packId: z.string(),
  packName: z.string(),
  eraName: z.string().min(1).max(40),
  summary: z.string().min(1).max(1200),
  ending: z.object({ kind: z.string(), winner: F.optional(), winnerName: z.string().optional() }),
  legends: z.array(z.object({ name: z.string().min(1), deed: z.string().min(1), epithet: z.string().min(1), archetype: F.optional() })).length(3),
  relics: z.array(z.object({ name: z.string().min(1), lore: z.string().min(1), hook: z.enum(MODIFIER_IDS).optional(), holder: F.optional() })).length(2),
  proverbs: z.array(z.string().min(1)).length(5),
  placeOrigins: z.array(z.object({ place: z.string().min(1), origin: z.string().min(1) })).length(5),
  scars: z.array(z.string().min(1)).length(3),
  lingeringTensions: z.array(z.string().min(1)).length(2),
});
export type Legacy = z.infer<typeof LegacySchema>;
