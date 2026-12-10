import { z } from 'zod';
import { ActiveModifierSchema, FACTIONS } from '@tri-tide/engine';

const Archetype = z.enum(FACTIONS);
const byArchetype = <T extends z.ZodTypeAny>(t: T) => z.object({ might: t, wealth: t, trust: t });

export const FactionSkinSchema = z.object({
  archetype: Archetype,
  name: z.string().min(1),
  shortName: z.string().min(1),
  motto: z.string(),
  emblem: z.string(),
  description: z.string(),
});

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** 뷰어가 아는 지도 장식 프리셋. 새 팩은 이 중 하나를 고르고 색으로 개성을 낸다 */
export const MAP_THEMES = ['sea', 'desert', 'void', 'campus', 'elemental'] as const;
export const FLEET_GLYPHS = ['ship', 'caravan', 'craft', 'bus', 'spirit'] as const;

export const VisualSchema = z.object({
  theme: z.enum(MAP_THEMES),
  fleetGlyph: z.enum(FLEET_GLYPHS),
  display: z.enum(['serif', 'sans', 'round']).default('serif'),
  colors: z.object({
    night: Hex, // 페이지 배경
    panel: Hex, // 패널 배경
    seaGlow: Hex, // 지도 중앙 밝은 색
    seaDeep: Hex, // 지도 가장자리
    wave: Hex, // 물결/모래결/별 장식 선
    shoal: Hex, // 섬 둘레 여울
    accent: Hex, // 금장(brass) 계열 강조색
    accentHi: Hex,
    favor: Hex, // 순풍 표시
    text: Hex,
  }),
});
export type Visual = z.infer<typeof VisualSchema>;

/** SPEC 8.3. 세력 관련 키는 원형 id(might/wealth/trust)로 통일한다. */
export const WorldPackSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  tone: z.enum(['epic', 'dark', 'humor', 'mythic']),
  calendar: z.object({ seasonNames: z.tuple([z.string(), z.string(), z.string(), z.string()]) }),
  environment: z.object({
    name: z.string().min(1),
    directionLabels: z.array(z.string()).length(6),
    favorableText: z.string(),
    adverseText: z.string(),
  }),
  factions: z.tuple([FactionSkinSchema, FactionSkinSchema, FactionSkinSchema]),
  terrain: z.object({
    islandKindLabels: z.record(z.string()),
    namePool: z.array(z.string().min(1)).min(18),
    routeLabel: z.string(),
  }),
  characters: z.object({
    namePools: byArchetype(z.array(z.string().min(1)).min(6)).extend({ free: z.array(z.string().min(1)).min(6) }),
    titles: z.object({ lord: z.array(z.string()), advisor: z.array(z.string()), general: z.array(z.string()), free: z.array(z.string()) }),
  }),
  eventTexts: z.record(z.array(z.string().min(1)).min(1)),
  /** 사관 헤드라인 덮어쓰기 (이벤트 키 → 템플릿). 바다 고유 표현(역풍 폭발, 불바다 등)을 세계에 맞게 바꾼다 */
  headlines: z.record(z.string().min(1)).optional(),
  glossary: z.record(z.string()),
  narratorStyle: z.string().min(1),
  palette: z.object({
    sea: z.string(),
    land: z.string(),
    factions: byArchetype(z.string().regex(/^#[0-9a-fA-F]{6}$/)),
  }),
  /** 뷰어 테마: 지도 장식 프리셋, 함대 그림, 색. 없으면 해도(sea) 기본값 */
  visual: VisualSchema.optional(),
  /** 새 세계 소개 (시즌 전환 화면, 2~4문장) */
  intro: z.string().optional(),
  /** 시작 시 걸리는 기계적 효과 (화이트리스트만, 보통 유산의 유물에서 온다) */
  modifiers: z.array(ActiveModifierSchema).max(4).optional(),
  /** 이전 시대에서 이어진 이야기 조각 (뷰어 표시용, 규칙 영향 없음) */
  lore: z
    .object({
      fromSeason: z.number().int().optional(),
      mode: z.enum(['descendants', 'legend', 'parallel']).optional(),
      legends: z.array(z.string()).optional(),
      proverbs: z.array(z.string()).optional(),
      placeOrigins: z.array(z.object({ place: z.string(), origin: z.string() })).optional(),
      tensions: z.array(z.string()).optional(),
    })
    .optional(),
  balanceKnobs: z.record(z.unknown()).optional(),
  continuity: z.object({ mode: z.enum(['descendants', 'legend', 'parallel']), legacyRef: z.string().optional() }).optional(),
});
export type WorldPack = z.infer<typeof WorldPackSchema>;
