import { z } from 'zod';
import { ActionSchema, LetterSchema } from './actions.js';
import { FACTIONS } from './state.js';

// SPEC 6장 로그 포맷. 뷰어는 이 타입만 import 한다.
const F = z.enum(FACTIONS);
const FRecord = <T extends z.ZodTypeAny>(t: T) => z.object({ might: t, wealth: t, trust: t });

const GameEventSchema = z
  .object({
    type: z.string(),
    turn: z.number(),
    actor: F.optional(),
    target: F.optional(),
    island: z.number().optional(),
    route: z.number().optional(),
    character: z.string().optional(),
    fleet: z.string().optional(),
    value: z.number().optional(),
    public: z.boolean(),
    detail: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  })
  .strict();

const RumorTruthSchema = z.object({
  id: z.string(),
  what: z.enum(['fleet', 'garrison']),
  where: z.number(),
  owner: F.nullable(),
  claimedStrength: z.number(),
  confidence: z.number(),
  real: z.boolean(),
  actual: z.number().nullable(),
});

export const CompactStateSchema = z.object({
  islands: z.array(
    z.object({ id: z.number(), owner: F.nullable(), garrison: z.number(), unrest: z.number(), buildings: z.array(z.string()), defense: z.number(), governor: z.string().nullable() }),
  ),
  fleets: z.array(
    z.object({
      id: z.string(),
      owner: F,
      at: z.number(),
      strength: z.number(),
      mercs: z.number(),
      fireships: z.number(),
      commander: z.string().nullable(),
      transit: z.object({ from: z.number(), to: z.number(), eta: z.number(), mode: z.string() }).nullable(),
    }),
  ),
  factions: FRecord(
    z.object({ gold: z.number(), supplies: z.number(), influence: z.number(), morale: z.number(), alive: z.boolean(), islands: z.number(), prayReadyTurn: z.number() }),
  ),
  trust: FRecord(FRecord(z.number())),
  credit: FRecord(z.number()),
  treaties: z.array(z.object({ a: F, b: F, kind: z.enum(['alliance', 'nonaggression', 'trade', 'ceasefire']), since: z.number(), until: z.number().nullable() })),
  characters: z.array(
    z.object({
      id: z.string(),
      faction: F.nullable(),
      role: z.string(),
      loyalty: z.number(),
      alive: z.boolean(),
      post: z.string().nullable(),
      secretGoal: z.string(),
      memory: z.array(z.string()),
    }),
  ),
  blockedRoutes: z.array(z.number()),
  rumors: FRecord(z.array(RumorTruthSchema)),
  visible: FRecord(z.array(z.number())),
});

export const ChronicleSchema = z.object({
  headline: z.string().max(60),
  line: z.string(),
  highlight: z.number().min(0).max(10),
  tags: z.array(z.string()),
});

export const DecisionRecordSchema = z.object({
  agentId: z.string(),
  role: z.string(),
  faction: F.optional(),
  personality: z.string().optional(),
  publicThought: z.string(),
  hiddenThought: z.string().optional(),
  hiddenAgenda: z.string().optional(),
  /** 군주가 이어 가는 여러 계절짜리 전략 계획 (LLM 모드) */
  plan: z.string().optional(),
  actions: z.array(ActionSchema),
  letters: z.array(LetterSchema).optional(),
  fallback: z.boolean().optional(),
});

export const TurnRecordSchema = z.object({
  turn: z.number().int(),
  year: z.number().int(),
  seasonName: z.string(),
  wind: z.number().int().min(0).max(5),
  state: CompactStateSchema,
  events: z.array(GameEventSchema),
  decisions: z.array(DecisionRecordSchema),
  letters: z.array(
    z.object({ from: F, to: z.union([F, z.literal('all')]), secret: z.boolean(), text: z.string(), intercepted: z.boolean().optional(), interceptedBy: z.array(F).optional() }),
  ),
  chronicle: ChronicleSchema,
  /** 10턴마다 사관이 쓰는 장(章) 요약 (LLM 모드) */
  chapter: z.object({ title: z.string(), summary: z.string(), fromTurn: z.number(), toTurn: z.number() }).optional(),
  usage: z.object({ tokensIn: z.number(), tokensOut: z.number(), usd: z.number() }).optional(),
});

const CharacterSchema = z.object({
  id: z.string(),
  name: z.string(),
  faction: F.nullable(),
  role: z.string(),
  stats: z.object({ might: z.number(), wit: z.number(), charm: z.number(), ambition: z.number(), integrity: z.number() }),
  loyalty: z.number(),
  secretGoal: z.string(),
  alive: z.boolean(),
  memory: z.array(z.object({ turn: z.number(), text: z.string(), importance: z.number() })),
  post: z.unknown(),
  joinedTurn: z.number(),
  offer: z.unknown(),
});

/** 뷰어가 월드팩 없이 로그만으로 그릴 수 있도록 넣는 "스킨" 요약 */
export const LogSkinSchema = z.object({
  packName: z.string(),
  tone: z.string(),
  seasonNames: z.array(z.string()),
  environment: z.object({ name: z.string(), directionLabels: z.array(z.string()), favorableText: z.string(), adverseText: z.string() }),
  factions: FRecord(z.object({ name: z.string(), shortName: z.string(), motto: z.string(), emblem: z.string(), color: z.string(), description: z.string() })),
  sea: z.string(),
  land: z.string(),
  islandKindLabels: z.record(z.string()),
  glossary: z.record(z.string()),
  titles: z.record(z.array(z.string())),
  /** 뷰어 테마 (월드팩 visual). 없으면 해도 기본 테마 */
  visual: z.record(z.unknown()).optional(),
  /** 새 세계 소개 문구 (시즌 전환 화면) */
  intro: z.string().optional(),
});
export type LogSkin = z.infer<typeof LogSkinSchema>;

export const SeasonLogSchema = z.object({
  meta: z.object({
    seasonId: z.string(),
    number: z.number().int(),
    packId: z.string(),
    seed: z.number().int(),
    createdAt: z.string(),
    config: z.record(z.unknown()),
    mode: z.enum(['mock', 'llm', 'mixed']),
    personalities: FRecord(z.string()).optional(),
    skin: LogSkinSchema.optional(),
    legacyIn: z.unknown().optional(),
    /** LLM 실행 정보: 모델, 예산, 휴리스틱 전환 턴, 호출 통계 */
    llm: z
      .object({
        models: z.record(z.string()),
        budgetUsd: z.number(),
        warnedAtTurn: z.number().nullable(),
        switchedToHeuristicAt: z.number().nullable(),
        stats: z.record(z.unknown()),
      })
      .optional(),
  }),
  map: z.object({
    islands: z.array(z.object({ id: z.number(), name: z.string(), x: z.number(), y: z.number(), kind: z.string(), owner: F.nullable() }).passthrough()),
    routes: z.array(z.object({ id: z.number(), a: z.number(), b: z.number(), length: z.number(), bearing: z.number() }).passthrough()),
    capitals: FRecord(z.number()),
  }),
  characters: z.array(CharacterSchema),
  turns: z.array(TurnRecordSchema),
  ending: z.object({
    kind: z.enum(['hegemony', 'equilibrium', 'collapse', 'concord']),
    winner: F.optional(),
    scores: FRecord(z.number()),
    turn: z.number(),
  }),
  legacyOut: z.unknown().optional(),
  usage: z.object({ tokensIn: z.number(), tokensOut: z.number(), usd: z.number(), fallbacks: z.number() }).optional(),
});

export type SeasonLog = z.infer<typeof SeasonLogSchema>;
export type TurnRecord = z.infer<typeof TurnRecordSchema>;
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;
export type Chronicle = z.infer<typeof ChronicleSchema>;
