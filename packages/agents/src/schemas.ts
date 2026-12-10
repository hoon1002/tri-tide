import { z } from 'zod';
import { ActionSchema, DIPLOMACY_KINDS, ESPIONAGE_OPS, FACTIONS, LetterSchema } from '@tri-tide/engine';

/** LLM 출력 계약 (SPEC 5.3). 도구 입력을 zod로 다시 검증한다. */

export const LordOutputSchema = z.object({
  thought: z
    .string()
    .min(1)
    .refine((s) => s.trim().split(/\s+/).length <= 120, '120단어 이하여야 한다'),
  hiddenThought: z.string().max(400).optional(),
  plan: z.string().max(500).optional(),
  actions: z.array(ActionSchema).max(6),
  letters: z.array(LetterSchema).max(3).default([]),
});
export type LordLlmOutput = z.infer<typeof LordOutputSchema>;

export const AdvisorOutputSchema = z.object({
  recommendation: z.array(ActionSchema).max(2),
  rationale: z.string().min(1).max(400),
  hiddenAgenda: z.string().max(200).optional(),
});
export type AdvisorLlmOutput = z.infer<typeof AdvisorOutputSchema>;

export const ChroniclerOutputSchema = z.object({
  headline: z.string().min(1).max(30),
  line: z
    .string()
    .min(1)
    .max(240)
    .refine((s) => (s.match(/[.!?。]/g) ?? []).length <= 2, '2문장 이하여야 한다'),
  highlight: z.number().int().min(0).max(10),
  tags: z.array(z.string().max(20)).max(5),
});

export const ChapterOutputSchema = z.object({
  title: z.string().min(1).max(30),
  summary: z.string().min(1).max(500),
});

// ---- 도구 정의(JSON Schema). 행동은 판별 유니온 대신 평평한 객체로 받고 zod가 엄격히 검사한다 ----

const actionJson = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ActionSchema.options.map((o) => o.shape.type.value) },
    fleetId: { type: 'string' },
    to: { type: ['integer', 'string'], description: 'MOVE_FLEET: 섬 id / DIPLOMACY: 세력 id' },
    target: { type: ['integer', 'string'], description: 'ATTACK: 섬 id / ESPIONAGE: 세력 id' },
    route: { type: 'integer' },
    island: { type: 'integer' },
    amount: { type: 'integer' },
    kind: { type: 'string', description: 'BUILD: farmland|market|shrine|fortress|port|fireship / DIPLOMACY: ' + DIPLOMACY_KINDS.join('|') },
    op: { type: 'string', enum: [...ESPIONAGE_OPS] },
    character: { type: 'string' },
    post: { type: 'string', enum: ['governor', 'commander', 'advisor'] },
    direction: { type: 'integer', minimum: 0, maximum: 5 },
    text: { type: 'string' },
    secret: { type: 'boolean' },
  },
  required: ['type'],
} as const;

const letterJson = {
  type: 'object',
  properties: {
    to: { type: 'string', enum: [...FACTIONS, 'all'] },
    text: { type: 'string' },
    secret: { type: 'boolean' },
  },
  required: ['to', 'text'],
} as const;

export const LORD_TOOL = {
  name: 'submit_orders',
  description: '이번 계절의 명령을 제출한다. 반드시 이 도구를 정확히 한 번 호출한다.',
  input_schema: {
    type: 'object' as const,
    properties: {
      thought: { type: 'string', description: '공개되는 군주의 육성. 성격과 말투를 살려 2~4문장, 120단어 이하.' },
      hiddenThought: { type: 'string', description: '아무에게도 말하지 않는 속마음. 한두 문장.' },
      plan: { type: 'string', description: '다음 계절의 나에게 넘기는 3~6계절 전략 계획(비공개). 300자 이내.' },
      actions: { type: 'array', items: actionJson, description: 'AP 한도 안의 행동 목록' },
      letters: { type: 'array', items: letterJson, maxItems: 3 },
    },
    required: ['thought', 'plan', 'actions', 'letters'],
  },
};

export const ADVISOR_TOOL = {
  name: 'submit_advice',
  description: '군주에게 올릴 조언을 제출한다. 반드시 이 도구를 정확히 한 번 호출한다.',
  input_schema: {
    type: 'object' as const,
    properties: {
      recommendation: { type: 'array', items: actionJson, maxItems: 2 },
      rationale: { type: 'string', description: '군주가 읽을 조언의 근거. 두세 문장.' },
      hiddenAgenda: { type: 'string', description: '군주에게 숨기는 속셈(있다면). 군주는 이것을 보지 못한다.' },
    },
    required: ['recommendation', 'rationale'],
  },
};

export const CHRONICLE_TOOL = {
  name: 'write_chronicle',
  description: '이번 계절의 연대기 한 줄을 기록한다. 반드시 이 도구를 정확히 한 번 호출한다.',
  input_schema: {
    type: 'object' as const,
    properties: {
      headline: { type: 'string', description: '30자 이하 제목' },
      line: { type: 'string', description: '2문장 이하 본문' },
      highlight: { type: 'integer', minimum: 0, maximum: 10, description: '극적인 정도 0~10' },
      tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    },
    required: ['headline', 'line', 'highlight', 'tags'],
  },
};

export const CHAPTER_TOOL = {
  name: 'write_chapter',
  description: '지난 10계절을 하나의 장(章)으로 요약한다. 반드시 이 도구를 정확히 한 번 호출한다.',
  input_schema: {
    type: 'object' as const,
    properties: {
      title: { type: 'string', description: '장 제목, 30자 이하' },
      summary: { type: 'string', description: '3~5문장 요약' },
    },
    required: ['title', 'summary'],
  },
};

/**
 * 모델이 평평한 객체로 준 행동을 엔진 스키마 모양으로 맞춘다.
 * (ATTACK의 target은 섬, ESPIONAGE의 target은 세력 같은 필드 겹침 정리.) 그 뒤 zod가 검증한다.
 */
export function normalizeActions(raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw;
  return raw.map((a) => {
    if (!a || typeof a !== 'object') return a;
    const o = { ...(a as Record<string, unknown>) };
    const num = (k: string) => {
      if (typeof o[k] === 'string' && /^\d+$/.test(o[k] as string)) o[k] = Number(o[k]);
    };
    if (o.type === 'MOVE_FLEET') num('to');
    if (o.type === 'ATTACK') num('target');
    for (const k of ['route', 'island', 'amount', 'direction']) num(k);
    // 쓰이지 않는 필드는 버린다
    for (const k of Object.keys(o)) if (o[k] === null || o[k] === '') delete o[k];
    return o;
  });
}
