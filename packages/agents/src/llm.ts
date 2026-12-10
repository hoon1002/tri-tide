import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import type { BudgetGuard } from './budget.js';

/** 테스트에서 가짜로 바꿔 끼울 수 있도록 messages.create 하나만 쓴다 */
export interface LlmClient {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

export interface RoleSettings {
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  maxTokens: number;
}

/**
 * API 키를 환경변수에서 찾는다: ANTHROPIC_API_KEY, 없으면 TRITIDE_API_KEY.
 * (클라우드 세션은 ANTHROPIC_* 이름의 변수를 걸러내므로 TRITIDE_API_KEY 폴백이 필요하다.) 값은 절대 출력하지 않는다.
 */
export function resolveApiKey(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.ANTHROPIC_API_KEY || env.TRITIDE_API_KEY || undefined;
}

/**
 * 실제 클라이언트. 키는 resolveApiKey()로 환경변수에서 읽는다(코드에서 키를 출력하지 않는다).
 * 429/5xx/연결 오류는 SDK가 지수 백오프로 재시도한다(maxRetries).
 */
export function anthropicClient(opts: { maxRetries: number; timeoutMs: number }): LlmClient {
  const client = new Anthropic({ apiKey: resolveApiKey(), maxRetries: opts.maxRetries, timeout: opts.timeoutMs });
  return { create: (p) => client.messages.create(p) };
}

export interface ToolDef {
  name: string;
  description: string;
  input_schema: Anthropic.Tool.InputSchema;
}

export interface CallResult<T> {
  value: T | null;
  attempts: number;
  /** 첫 응답이 바로 유효했는가 */
  firstTryValid: boolean;
  usd: number;
  latencyMs: number;
  error?: string;
}

/** 다시 시도해도 소용없는 오류(키, 권한, 모델 이름, 잘못된 요청)는 시즌 전체를 멈춘다 */
export class FatalLlmError extends Error {}

function issuesText(err: z.ZodError): string {
  return err.issues
    .slice(0, 6)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
}

/**
 * 도구 호출 하나를 받아 zod로 검증한다. 실패하면 오류를 붙여 1회 재시도하고, 그래도 실패하면 value=null(→ 호출자가 휴리스틱 폴백).
 * 시스템 프롬프트(+도구 정의)에 캐시 제어를 건다.
 */
export async function callStructured<T>(args: {
  client: LlmClient;
  guard: BudgetGuard;
  turn: number;
  role: RoleSettings;
  system: string;
  user: string;
  tool: ToolDef;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  prepare?: (input: Record<string, unknown>) => unknown;
  now?: () => number;
}): Promise<CallResult<T>> {
  const { client, guard, role, tool } = args;
  const now = args.now ?? (() => performance.now());
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: args.user }];
  let usd = 0;
  let latencyMs = 0;
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    let resp: Anthropic.Message;
    const t0 = now();
    try {
      resp = await client.create({
        model: role.model,
        max_tokens: role.maxTokens,
        system: [{ type: 'text', text: args.system, cache_control: { type: 'ephemeral' } }],
        tools: [tool],
        tool_choice: { type: 'auto' },
        output_config: { effort: role.effort },
        messages,
      });
    } catch (e) {
      latencyMs += now() - t0;
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError || e instanceof Anthropic.BadRequestError) {
        throw new FatalLlmError(`${e.constructor.name} ${e.status}: ${e.message}`);
      }
      // SDK 재시도까지 끝난 일시 오류: 이 호출만 폴백
      return { value: null, attempts: attempt, firstTryValid: false, usd, latencyMs, error: e instanceof Error ? e.message : String(e) };
    }
    latencyMs += now() - t0;
    usd += guard.record(role.model, resp.usage, args.turn);

    if (resp.stop_reason === 'refusal') return { value: null, attempts: attempt, firstTryValid: false, usd, latencyMs, error: 'refusal' };
    const uses = resp.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const use = uses.find((b) => b.name === tool.name);
    let feedback: string;
    if (!use) {
      lastError = resp.stop_reason === 'max_tokens' ? '출력이 max_tokens에서 잘렸다' : '도구 호출이 없다';
      feedback = `${tool.name} 도구를 반드시 한 번 호출해야 한다. 짧게 다시 제출하라.`;
    } else {
      const input = (args.prepare ? args.prepare(use.input as Record<string, unknown>) : use.input) as unknown;
      const parsed = args.schema.safeParse(input);
      if (parsed.success) return { value: parsed.data, attempts: attempt, firstTryValid: attempt === 1, usd, latencyMs };
      lastError = issuesText(parsed.error);
      feedback = `검증 실패: ${lastError}. 형식을 고쳐 ${tool.name}을(를) 다시 호출하라.`;
    }
    if (attempt === 2) break;
    // 재시도: 응답을 그대로 이어 붙이고(사고 블록 포함), 모든 tool_use에 결과를 돌려준다
    messages.push({ role: 'assistant', content: resp.content });
    if (uses.length) {
      messages.push({
        role: 'user',
        content: uses.map((b) => ({ type: 'tool_result' as const, tool_use_id: b.id, is_error: true, content: b === use || !use ? feedback : '무시됨' })),
      });
    } else {
      messages.push({ role: 'user', content: feedback });
    }
  }
  return { value: null, attempts: 2, firstTryValid: false, usd, latencyMs, error: lastError };
}
