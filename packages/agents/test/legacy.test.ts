import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { LegacySchema, MODIFIER_IDS } from '@tri-tide/engine';
import { loadCandidates, loadPack, validatePack } from '@tri-tide/worldpacks';
import type { WorldPack } from '@tri-tide/worldpacks';
import { BudgetGuard, llmCandidates, llmLegacy, llmPack, mockLegacy, runSeason } from '../src/index.js';
import type { LlmClient } from '../src/index.js';

const role = { model: 'm', effort: 'low' as const, maxTokens: 1000 };
const guard = () => new BudgetGuard(5, 0.8, { m: { input: 1, output: 1, cacheWrite: 1, cacheRead: 0.1 } }, () => {});
let seq = 0;
const reply = (name: string, input: unknown): Anthropic.Message =>
  ({
    id: `m${seq++}`,
    type: 'message',
    role: 'assistant',
    model: 'fake',
    content: [{ type: 'tool_use', id: `t${seq}`, name, input }],
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  }) as unknown as Anthropic.Message;
function fake(answers: unknown[]) {
  const reqs: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client: LlmClient = {
    async create(p) {
      reqs.push(structuredClone(p));
      return reply((p.tools![0] as Anthropic.Tool).name, answers[Math.min(reqs.length - 1, answers.length - 1)]);
    },
  };
  return { client, reqs };
}

const pool = loadCandidates();
const packs: WorldPack[] = [loadPack('archipelago-01'), ...pool.map((c) => validatePack(c.pack)).map((v) => (v.ok ? v.pack : null)!)];

describe('mock 유산 (엔진 이벤트 → 템플릿)', () => {
  it.each(packs.map((p) => [p.id, p] as const))('%s: 스키마를 통과하고 같은 로그면 같은 유산', (_id, pack) => {
    const log = runSeason({ pack, seed: 4 }).log!;
    const a = mockLegacy(log, pack, 2);
    const b = mockLegacy(structuredClone(log), pack, 2);
    expect(LegacySchema.safeParse(a).success).toBe(true);
    expect(a).toEqual(b);
    expect(a.season).toBe(2);
    expect(a.packName).toBe(pack.name);
    // 유물 hook는 화이트리스트, 장소는 이 세계 지명
    for (const r of a.relics) if (r.hook) expect(MODIFIER_IDS).toContain(r.hook);
    const places = new Set(log.map.islands.map((i) => i.name));
    for (const o of a.placeOrigins) expect(places.has(o.place)).toBe(true);
    // 바다 세계가 아니면 '수도/화공' 대신 그 세계의 말을 쓴다
    if (pack.terrain.islandKindLabels.capital !== '수도') expect(a.summary).not.toMatch(/수도가 함락|어느 수도도/);
  });
});

describe('LLM 사관 유산 (가짜 클라이언트)', () => {
  const pack = packs[0]!;
  const log = runSeason({ pack, seed: 3 }).log!;
  const draft = mockLegacy(log, pack, 1);
  const good = { ...draft, eraName: '사관이 지은 이름' } as Record<string, unknown>;
  delete good.season;
  delete good.packId;
  delete good.packName;
  delete good.ending;

  it('유효한 응답 → 시즌·팩·결말을 붙여 돌려준다', async () => {
    const { client } = fake([good]);
    const r = await llmLegacy({ log, pack, season: 1, client, guard: guard(), role });
    expect(r.legacy?.eraName).toBe('사관이 지은 이름');
    expect(r.legacy?.ending.kind).toBe(log.ending.kind);
  });

  it('화이트리스트 밖 hook → 재시도 → 그래도 틀리면 null (호출자는 mock 유산 사용)', async () => {
    const bad = { ...good, relics: [{ name: 'x', lore: 'y', hook: 'win_now', holder: 'might' }, { name: 'z', lore: 'w' }] };
    const { client, reqs } = fake([bad, bad]);
    const r = await llmLegacy({ log, pack, season: 1, client, guard: guard(), role });
    expect(r.legacy).toBeNull();
    expect(reqs).toHaveLength(2);
  });
});

describe('LLM 세계 생성 (가짜 클라이언트)', () => {
  const legacy = mockLegacy(runSeason({ pack: packs[0]!, seed: 2 }).log!, packs[0]!, 1);
  it('후보 3개 제안: 스키마 검증', async () => {
    const c = { id: 'tide-glass', concept: '유리 사막', mapping: { might: 'a', wealth: 'b', trust: 'c' }, environment: '빛바람', tone: 'mythic', mapTheme: 'desert', defaultContinuity: 'legend' };
    const { client } = fake([{ candidates: [c, { ...c, id: 'b-2' }, { ...c, id: 'c-3' }] }]);
    const r = await llmCandidates({ client, guard: guard(), role, legacy, prev: { packName: '삼분 군도', usedNames: [] }, season: 2 });
    expect(r.candidates).toHaveLength(3);
  });

  it('팩 생성: 검증기 오류가 재시도 피드백이 되고, 고친 팩만 통과한다', async () => {
    const ok = structuredClone(pool.find((c) => c.id === 'desert')!.pack);
    const bad = structuredClone(ok) as any;
    bad.factions[0].name = '조조 기병대';
    const { client, reqs } = fake([{ pack: bad }, { pack: ok }]);
    const info = { ...pool[0]!.info, id: 'desert' };
    const r = await llmPack({ client, guard: guard(), role, candidate: info, example: pool[0]!, season: 2 });
    expect(r.pack?.name).toBe(ok.name);
    expect(JSON.stringify(reqs[1]!.messages)).toContain('조조');
  });

  it('팩 생성이 두 번 다 검증 실패면 null (우회 없음)', async () => {
    const bad = structuredClone(pool[0]!.pack) as any;
    bad.factions[1].archetype = 'might';
    const { client } = fake([{ pack: bad }]);
    const r = await llmPack({ client, guard: guard(), role, candidate: { ...pool[0]!.info, id: 'x' }, example: pool[0]!, season: 2 });
    expect(r.pack).toBeNull();
  });
});
