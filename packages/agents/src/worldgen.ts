import { z } from 'zod';
import type { Legacy } from '@tri-tide/engine';
import { MODIFIER_IDS } from '@tri-tide/engine';
import type { Candidate, CandidateInfo, WorldPack } from '@tri-tide/worldpacks';
import { CandidateInfoSchema, FORBIDDEN_TERMS, KNOB_RANGES, MAP_THEMES, validatePack } from '@tri-tide/worldpacks';
import type { BudgetGuard } from './budget.js';
import type { CallResult, LlmClient, RoleSettings } from './llm.js';
import { callStructured } from './llm.js';

/**
 * 다음 세계 생성기의 LLM 경로 (SPEC 8.4). --llm일 때만 쓴다.
 * 1) 후보 3개 제안 (개념·원형 매핑·환경 힘·톤·지도 테마)
 * 2) 고른 후보로 월드팩 전체 생성 → validatePack을 통과해야만 쓴다 (실패 시 1회 재시도, 그래도 실패면 null → 호출자가 내장 풀로)
 * 엔진 규칙(상성 might>wealth>trust>might)은 바뀌지 않는다. 바뀌는 것은 이름·환경·톤·색·지도 모양뿐.
 */

const CANDIDATES_TOOL = {
  name: 'propose_worlds',
  description: '다음 시즌의 세계 후보 3개를 제안한다. 반드시 정확히 한 번 호출한다.',
  input_schema: {
    type: 'object' as const,
    properties: {
      candidates: {
        type: 'array',
        minItems: 3,
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '영문 소문자-하이픈 id' },
            concept: { type: 'string' },
            mapping: { type: 'object', properties: { might: { type: 'string' }, wealth: { type: 'string' }, trust: { type: 'string' } }, required: ['might', 'wealth', 'trust'] },
            environment: { type: 'string' },
            tone: { type: 'string', enum: ['epic', 'dark', 'humor', 'mythic'] },
            mapTheme: { type: 'string', enum: [...MAP_THEMES] },
            defaultContinuity: { type: 'string', enum: ['descendants', 'legend', 'parallel'] },
          },
          required: ['id', 'concept', 'mapping', 'environment', 'tone', 'mapTheme', 'defaultContinuity'],
        },
      },
    },
    required: ['candidates'],
  },
};

const RULES = [
  '엔진 규칙은 고정이다: 세 원형 might(무력) > wealth(재력) > trust(신망) > might 상성. 세계관은 이 고리를 자연스럽게 설명해야 한다.',
  '환경 힘은 6방향으로 바뀌며 이동 속도에 영향을 준다(바람·모래바람·태양풍·분위기 등으로 재해석).',
  '삼국지 고유명사, 실존 인물·기업·상표·게임·작품 이름, 그와 닮은 이름은 절대 쓰지 않는다. 모든 이름은 새로 지은 한국어 이름.',
  '이전 세계와 지도 테마·톤이 확 다를수록 좋다(대담한 테마 전환).',
];

export async function llmCandidates(args: {
  client: LlmClient;
  guard: BudgetGuard;
  role: RoleSettings;
  legacy: Legacy;
  prev: { packName: string; mapTheme?: string; tone?: string; usedNames: string[] };
  season: number;
}): Promise<{ candidates: (CandidateInfo & { id: string })[] | null; call: CallResult<unknown> }> {
  const schema = z.object({ candidates: z.array(CandidateInfoSchema.extend({ id: z.string().regex(/^[a-z0-9-]{2,40}$/) })).length(3) });
  const call = await callStructured({
    client: args.client,
    guard: args.guard,
    turn: 0,
    role: args.role,
    system: ['# 역할: 세계 설계자', ...RULES].join('\n'),
    user: [
      `시즌 ${args.season}의 세계 후보 3개를 제안하라.`,
      `직전 세계: ${args.prev.packName} (지도 테마 ${args.prev.mapTheme ?? '?'}, 톤 ${args.prev.tone ?? '?'}). 이미 쓴 세계: ${args.prev.usedNames.join(', ')}`,
      `직전 시대 「${args.legacy.eraName}」: ${args.legacy.summary.slice(0, 500)}`,
      `지도 테마 선택지: ${MAP_THEMES.join(', ')} (가능하면 서로 다른 테마 3개)`,
    ].join('\n'),
    tool: CANDIDATES_TOOL,
    schema,
  });
  return { candidates: call.value?.candidates ?? null, call };
}

const PACK_TOOL = {
  name: 'write_world_pack',
  description: '고른 후보로 월드팩 JSON 전체를 작성한다. 예시 팩과 같은 구조·같은 키, 이름 풀 크기도 같거나 더 크게.',
  input_schema: { type: 'object' as const, properties: { pack: { type: 'object', description: '월드팩 전체' } }, required: ['pack'] },
};

/** 검증기를 zod로 감싼다: 실패 사유가 그대로 재시도 피드백이 된다 */
const PackSchema = z.object({ pack: z.unknown() }).transform((v, ctx) => {
  const r = validatePack(v.pack);
  if (!r.ok) {
    for (const e of r.errors.slice(0, 8)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: e });
    return z.NEVER;
  }
  return r.pack;
});

export async function llmPack(args: {
  client: LlmClient;
  guard: BudgetGuard;
  role: RoleSettings;
  candidate: CandidateInfo & { id: string };
  /** 구조 예시로 보여 줄 팩 (내장 후보 하나) */
  example: Candidate;
  season: number;
}): Promise<{ pack: WorldPack | null; call: CallResult<unknown> }> {
  const ex = structuredClone(args.example.pack) as Record<string, unknown>;
  delete ex.lore;
  const call = await callStructured({
    client: args.client,
    guard: args.guard,
    turn: 0,
    role: args.role,
    system: [
      '# 역할: 세계 설계자 (월드팩 작성)',
      ...RULES,
      `금지어 예: ${FORBIDDEN_TERMS.slice(0, 30).join(', ')} …`,
      `balanceKnobs는 아래 허용 범위 안에서만, 꼭 필요한 것만: ${Object.entries(KNOB_RANGES).map(([k, [a, b]]) => `${k} ${a}~${b}`).join(', ')}`,
      `modifiers는 비워 둔다(유산에서 자동으로 붙는다). 허용 id: ${MODIFIER_IDS.join(', ')}`,
      'visual.colors는 #rrggbb. 세 세력 색은 서로 뚜렷이 다르게. 같은 이름을 두 번 쓰지 않는다(섬, 인물, 세력 모두).',
    ].join('\n'),
    user: [
      `후보: ${JSON.stringify(args.candidate)}`,
      `id는 "${args.candidate.id}", visual.theme는 "${args.candidate.mapTheme}"로.`,
      '구조 예시 (이름·문구는 전부 새로 지을 것):',
      JSON.stringify(ex),
    ].join('\n'),
    tool: PACK_TOOL,
    schema: PackSchema,
  });
  return { pack: call.value, call };
}
