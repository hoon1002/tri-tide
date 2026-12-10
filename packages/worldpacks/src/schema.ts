import { z } from 'zod';
import { FACTIONS } from '@tri-tide/engine';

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
  glossary: z.record(z.string()),
  narratorStyle: z.string().min(1),
  palette: z.object({
    sea: z.string(),
    land: z.string(),
    factions: byArchetype(z.string().regex(/^#[0-9a-fA-F]{6}$/)),
  }),
  balanceKnobs: z.record(z.unknown()).optional(),
  continuity: z.object({ mode: z.enum(['descendants', 'legend', 'parallel']), legacyRef: z.string().optional() }).optional(),
});
export type WorldPack = z.infer<typeof WorldPackSchema>;
