import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { loadPack } from '@tri-tide/worldpacks';
import { advanceLive, buildEpisode, runLlmSeason, runSeason, startLive } from '../src/index.js';
import type { Episode, LiveCheckpoint } from '../src/index.js';
import type { TurnRecord } from '@tri-tide/engine';
import type { LlmClient, LlmSettings } from '../src/index.js';

const pack = loadPack('archipelago-01');
const settings: LlmSettings = {
  roles: {
    lord: { model: 'lord-model', effort: 'low', maxTokens: 1000 },
    advisor: { model: 'adv-model', effort: 'low', maxTokens: 1000 },
    chronicler: { model: 'chr-model', effort: 'low', maxTokens: 1000 },
  },
  pricing: {
    'lord-model': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
    'adv-model': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
    'chr-model': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  },
};

let idSeq = 0;
function reply(name: string, input: unknown, usage = { input_tokens: 1000, output_tokens: 200 }): Anthropic.Message {
  return {
    id: `msg_${idSeq++}`,
    type: 'message',
    role: 'assistant',
    model: 'fake',
    content: [{ type: 'tool_use', id: `tu_${idSeq}`, name, input, caller: undefined } as unknown as Anthropic.ToolUseBlock],
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { ...usage, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  } as unknown as Anthropic.Message;
}

const GOOD: Record<string, unknown> = {
  submit_orders: { thought: '바다를 지킨다', hiddenThought: '아직은 때가 아니다', plan: 'PLAN-SENTINEL 세 계절 안에 중립 섬을 친다', actions: [{ type: 'ATTACK', fleetId: 'nope', target: '3' }], letters: [{ to: 'all', text: '평화를 원한다' }] },
  submit_advice: { recommendation: [], rationale: '지금은 기다리십시오.', hiddenAgenda: 'SENTINEL-AGENDA' },
  write_chronicle: { headline: '고요한 계절', line: '바다는 잠잠했다.', highlight: 2, tags: ['quiet'] },
  write_chapter: { title: '첫 장', summary: '세 세력이 서로를 살폈다.' },
};

/** 모든 요청을 기록하고, 도구 이름에 맞는 유효한 응답을 돌려주는 가짜 클라이언트 */
function fakeClient(opts: { usage?: { input_tokens: number; output_tokens: number }; override?: (p: Anthropic.MessageCreateParamsNonStreaming, n: number) => Anthropic.Message | null } = {}) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client: LlmClient = {
    async create(p) {
      requests.push(structuredClone(p));
      const o = opts.override?.(p, requests.length);
      if (o) return o;
      const name = (p.tools![0] as Anthropic.Tool).name;
      return reply(name, structuredClone(GOOD[name]), opts.usage);
    },
  };
  return { client, requests };
}


const roundTrip = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** 체크포인트를 JSON으로 저장했다 다시 읽으며 chunk 계절씩 끝까지 이어 간다 */
async function runEpisodes(seed: number, chunk: number, maxTurns?: number, client?: LlmClient) {
  const s = startLive({ pack, seed, liveId: 't', ...(maxTurns ? { maxTurns } : {}) });
  let cp: LiveCheckpoint = roundTrip(s.checkpoint);
  const history: TurnRecord[] = [];
  const episodes: Episode[] = [s.prologue];
  for (let n = 1; n < 500; n++) {
    const r = await advanceLive({ pack, checkpoint: cp, history, turns: chunk, ...(client ? { llm: { client, settings, budgetUsd: 100 } } : {}) });
    history.push(...roundTrip(r.records));
    episodes.push(buildEpisode({ n, pack, state: r.checkpoint.state, records: r.records, prev: episodes, mode: r.mode, usd: r.usd, publishedAt: 'x' }));
    cp = roundTrip(r.checkpoint);
    if (r.ended) break;
  }
  return { cp, history, episodes };
}

describe('연재 모드: 저장된 상태에서 N계절씩 이어 가기', () => {
  it('mock: 2계절씩 끊어서 JSON 체크포인트로 이어 가도 한 번에 돌린 시즌과 매 계절 똑같다', async () => {
    const full = runSeason({ pack, seed: 7 }).log!;
    const { cp, history, episodes } = await runEpisodes(7, 2);
    expect(history.length).toBe(full.turns.length);
    for (let i = 0; i < history.length; i++) {
      expect(history[i]!.state).toEqual(full.turns[i]!.state);
      expect(history[i]!.chronicle).toEqual(full.turns[i]!.chronicle);
    }
    expect(cp.state.ending).toEqual(expect.objectContaining({ kind: full.ending.kind, winner: full.ending.winner, turn: full.ending.turn }));
    const last = episodes[episodes.length - 1]!;
    expect(last.ending?.kind).toBe(full.ending.kind);
    expect(episodes.length).toBe(1 + Math.ceil(full.turns.length / 2));
  });

  it('끝난 시즌은 더 진행하지 않는다', async () => {
    const { cp } = await runEpisodes(3, 40, 20);
    const r = await advanceLive({ pack, checkpoint: cp, history: [], turns: 2 });
    expect(r.ended).toBe(true);
    expect(r.records).toHaveLength(0);
  });

  it('LLM(가짜 클라이언트): 화를 나눠도 군주의 계획이 체크포인트를 건너 이어지고, 한 번에 돌린 결과와 같다', async () => {
    const a = fakeClient();
    const full = await runLlmSeason({ pack, seed: 3, turns: 4, client: a.client, settings, budgetUsd: 100 });
    const b = fakeClient();
    const { history, cp } = await runEpisodes(3, 1, 4, b.client);
    expect(history.map((t) => t.state)).toEqual(full.log.turns.map((t) => t.state));
    expect(b.requests.length).toBe(a.requests.length);
    // 2화(2계절째)의 군주 요청에 1화에서 세운 계획이 들어간다
    const lordT2 = b.requests.filter((p) => (p.tools![0] as Anthropic.Tool).name === 'submit_orders').slice(3, 6);
    for (const p of lordT2) expect(JSON.stringify(p.messages)).toContain('PLAN-SENTINEL');
    expect(cp.usdTotal).toBeGreaterThan(0);
  });

  it('예고는 1~3줄이고, 프롤로그·화마다 순위표가 있다', async () => {
    const { episodes } = await runEpisodes(11, 2, 30);
    for (const e of episodes) {
      expect(e.teaser.length).toBeGreaterThanOrEqual(1);
      expect(e.teaser.length).toBeLessThanOrEqual(3);
      expect(e.standings).toHaveLength(3);
      for (const t of e.teaser) expect(t).not.toMatch(/\(이\)|이\(가\)|을\(를\)|은\(는\)/);
    }
    expect(episodes[2]!.recap.length).toBeGreaterThan(0);
  });
});
