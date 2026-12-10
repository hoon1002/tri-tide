/** 호출별 사용량을 누적하고 예산 한도를 지키는 가드. 가격표는 config/llm.json에서 받는다. */

export interface ModelPrice {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}
export type PriceTable = Record<string, ModelPrice>;

export interface CallUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export interface UsageTotals {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  cacheWrite: number;
  cacheRead: number;
  usd: number;
}

export const emptyTotals = (): UsageTotals => ({ calls: 0, tokensIn: 0, tokensOut: 0, cacheWrite: 0, cacheRead: 0, usd: 0 });

export function costOf(prices: PriceTable, model: string, u: CallUsage): number {
  const p = prices[model];
  if (!p) throw new Error(`가격표(config/llm.json)에 모델 ${model}이 없다`);
  const m = 1_000_000;
  return (
    (u.input_tokens * p.input) / m +
    (u.output_tokens * p.output) / m +
    ((u.cache_creation_input_tokens ?? 0) * p.cacheWrite) / m +
    ((u.cache_read_input_tokens ?? 0) * p.cacheRead) / m
  );
}

export function addUsage(t: UsageTotals, u: CallUsage, usd: number): void {
  t.calls++;
  // tokensIn은 캐시 포함 전체 입력
  t.tokensIn += u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  t.tokensOut += u.output_tokens;
  t.cacheWrite += u.cache_creation_input_tokens ?? 0;
  t.cacheRead += u.cache_read_input_tokens ?? 0;
  t.usd += usd;
}

export type BudgetState = 'ok' | 'warned' | 'exhausted';

export class BudgetGuard {
  readonly total = emptyTotals();
  state: BudgetState = 'ok';
  warnedAtTurn: number | null = null;
  exhaustedAtTurn: number | null = null;

  constructor(
    readonly limitUsd: number,
    readonly warnAt: number,
    readonly prices: PriceTable,
    private readonly onWarn: (msg: string) => void = (m) => console.warn(m),
  ) {}

  /** 호출 하나의 사용량을 기록하고 그 호출의 비용을 돌려준다 */
  record(model: string, u: CallUsage, turn: number): number {
    const usd = costOf(this.prices, model, u);
    addUsage(this.total, u, usd);
    if (this.state === 'ok' && this.total.usd >= this.limitUsd * this.warnAt) {
      this.state = 'warned';
      this.warnedAtTurn = turn;
      this.onWarn(`[budget] 경고: $${this.total.usd.toFixed(3)} / $${this.limitUsd} (${Math.round(this.warnAt * 100)}% 도달, T${turn})`);
    }
    if (this.state !== 'exhausted' && this.total.usd >= this.limitUsd) {
      this.state = 'exhausted';
      this.exhaustedAtTurn = turn;
      this.onWarn(`[budget] 한도 도달: $${this.total.usd.toFixed(3)} (T${turn}). 남은 턴은 휴리스틱 에이전트로 진행한다.`);
    }
    return usd;
  }

  get exhausted(): boolean {
    return this.state === 'exhausted';
  }
}
