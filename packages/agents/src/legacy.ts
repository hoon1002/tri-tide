import type { FactionId, GameEvent, Legacy, ModifierId, SeasonLog } from '@tri-tide/engine';
import { FACTIONS, LegacySchema, MODIFIER_IDS } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import { factionName } from '@tri-tide/worldpacks';
import { josa } from './josa.js';
import type { BudgetGuard } from './budget.js';
import type { CallResult, LlmClient, RoleSettings } from './llm.js';
import { callStructured } from './llm.js';
import { quoteLetter } from './prompts.js';

/**
 * 시즌이 끝나면 남는 유산 (SPEC 8.2).
 * - mock: 엔진 이벤트에서 결정론적으로 템플릿을 채운다 (LLM 없음, 같은 로그 → 같은 유산)
 * - llm: 사관(큰 모델)이 시대 평가를 쓰고, LegacySchema(모디파이어 화이트리스트 포함)로 검증한다
 */

/** 세력(원형)별 유물 효과: 승자의 유물은 그 원형의 강점을 조금 이어 준다 */
const WINNER_HOOK: Record<FactionId, ModifierId> = { might: 'recruit_cost_minus_10', wealth: 'starting_relic_gold_plus_20', trust: 'rumor_noise_minus_10' };
const RELIC_NOUN = ['인장', '나침반', '왕관', '깃발', '등불', '열쇠'];
const ERA_KO: Record<string, string> = { hegemony: '패권', equilibrium: '삼분', collapse: '몰락', concord: '대화합' };

interface Facts {
  pack: WorldPack;
  log: SeasonLog;
  name: (f: FactionId | undefined) => string;
  short: (f: FactionId | undefined) => string;
  isl: (id: number | undefined) => string;
  chr: (id: string | undefined) => string;
  events: GameEvent[];
  ranked: FactionId[];
  winner: FactionId | undefined;
  loser: FactionId;
}

function facts(log: SeasonLog, pack: WorldPack): Facts {
  const events = log.turns.flatMap((t) => t.events);
  const names = new Map(log.characters.map((c) => [c.id, c.name]));
  const ranked = FACTIONS.slice().sort((a, b) => (log.ending.scores[b] ?? 0) - (log.ending.scores[a] ?? 0));
  return {
    pack,
    log,
    events,
    name: (f) => (f ? factionName(pack, f) : '누군가'),
    short: (f) => (f ? (pack.factions.find((x) => x.archetype === f)?.shortName ?? f) : '누군가'),
    isl: (id) => (id !== undefined ? (log.map.islands[id]?.name ?? '어느 땅') : '어느 땅'),
    chr: (id) => (id ? (names.get(id) ?? '이름 모를 이') : '이름 모를 이'),
    ranked,
    winner: log.ending.winner as FactionId | undefined,
    loser: ranked[ranked.length - 1]!,
  };
}

const count = (ev: GameEvent[], type: string) => ev.filter((e) => e.type === type).length;
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

/** 사관 연표에서 가장 극적인 계절들 */
function topTurns(log: SeasonLog, n: number) {
  return log.turns
    .slice()
    .sort((a, b) => b.chronicle.highlight - a.chronicle.highlight || a.turn - b.turn)
    .slice(0, n);
}

export function mockLegacy(log: SeasonLog, pack: WorldPack, season: number): Legacy {
  const F = facts(log, pack);
  const { events, winner } = F;
  const lead = winner ?? F.ranked[0]!;
  const env = pack.environment.name;
  const kind = log.ending.kind;

  // ---- 시대 이름과 평가 ----
  const eraName =
    kind === 'hegemony' || (kind === 'collapse' && winner)
      ? `${F.short(lead)}의 ${ERA_KO[kind]}기`
      : kind === 'concord'
        ? `${pack.name}의 대화합기`
        : `${env} 아래 ${ERA_KO[kind] ?? '격랑'}의 시대`;
  const betrayals = count(events, 'BETRAYAL') + count(events, 'TREATY_VIOLATED') + count(events, 'TREATY_BROKEN');
  const capFalls = events.filter((e) => e.type === 'CAPTURE' && e.detail?.capital).length;
  const fires = count(events, 'FIRE_ATTACK');
  const cap = pack.terrain.islandKindLabels?.capital ?? '수도';
  const fire = pack.glossary?.FIRE_ATTACK ?? '화공';
  const backfires = count(events, 'BACKFIRE');
  const peaks = topTurns(log, 3);
  const summary = josa(
    [
      `${pack.name}의 이야기는 ${log.turns.length}계절 동안 이어졌다.`,
      `${F.name(F.ranked[0])}이(가) 가장 넓은 땅을 쥐었고, ${F.name(F.loser)}이(가) 가장 크게 흔들렸다.`,
      betrayals > 0 ? `맹세가 깨진 일이 ${betrayals}번 있었다.` : `이 시대에는 맹세가 한 번도 깨지지 않았다.`,
      capFalls > 0 ? `${cap}이(가) 함락된 날이 ${capFalls}번 있었다.` : `어느 ${cap}도 끝내 함락되지 않았다.`,
      fires + backfires > 0 ? `${env}을(를) 탄 ${fire}이(가) ${fires}번, 거꾸로 터진 것이 ${backfires}번이었다.` : `${env}은(는) 끝내 누구의 무기도 되지 못했다.`,
      ...peaks.slice(0, 2).map((t) => `${t.year}년 ${t.seasonName}, ${t.chronicle.headline}.`),
      winner ? `마지막에 웃은 것은 ${F.name(winner)}이었다.` : `끝내 누구도 홀로 서지 못했다.`,
    ].join(' '),
  ).slice(0, 1200);

  // ---- 전설 3: 승자의 군주, 가장 많이 점령한 장수, 배신자(없으면 2위 세력의 군주) ----
  const lordOf = (f: FactionId) => log.characters.find((c) => c.faction === f && c.role === 'lord');
  const conquests = new Map<string, number>();
  for (const t of log.turns) {
    for (const e of t.events) {
      if (e.type !== 'CAPTURE' || !e.fleet) continue;
      const prev = log.turns[log.turns.indexOf(t) - 1]?.state ?? t.state;
      const cmd = prev.fleets.find((x) => x.id === e.fleet)?.commander ?? t.state.fleets.find((x) => x.id === e.fleet)?.commander;
      if (cmd) conquests.set(cmd, (conquests.get(cmd) ?? 0) + 1);
    }
  }
  const legends: Legacy['legends'] = [];
  const used = new Set<string>();
  const push = (id: string | undefined, deed: string, epithet: string) => {
    if (!id || used.has(id) || legends.length >= 3) return;
    const c = log.characters.find((x) => x.id === id);
    if (!c) return;
    used.add(id);
    legends.push({ name: c.name, deed: josa(deed), epithet, archetype: (c.faction ?? undefined) as FactionId | undefined });
  };
  const wl = lordOf(lead);
  push(wl?.id, `${F.name(lead)}을(를) 이끌어 ${kind === 'hegemony' ? '패권을 쥐었다' : '시대의 끝까지 가장 높이 섰다'}.`, kind === 'hegemony' ? '패왕' : '버틴 자');
  const [topCmd, n] = [...conquests.entries()].sort((a, b) => b[1] - a[1])[0] ?? [undefined, 0];
  push(topCmd, `${n}개의 땅에 깃발을 꽂았다.`, '정복자');
  const traitor = events.find((e) => e.type === 'BETRAYAL' && e.character);
  push(traitor?.character, `${F.name(traitor?.target)}을(를) 버리고 ${F.name(traitor?.actor)}의 편에 섰다.`, '두 깃발의 사람');
  const killed = events.find((e) => (e.type === 'ASSASSINATION' || e.type === 'LORD_DIED') && e.character);
  push(killed?.character, `T${killed?.turn ?? 0}에 쓰러졌고, 그 죽음이 판을 바꿨다.`, '스러진 별');
  for (const f of F.ranked) push(lordOf(f)?.id, `${F.name(f)}의 군주로 ${log.turns.length}계절을 견뎠다.`, f === F.loser ? '꺾이지 않은 자' : '맞선 자');
  for (const c of log.characters) push(c.id, `이름 없는 싸움에서 끝까지 자리를 지켰다.`, '이름 없는 영웅');

  // ---- 유물 2: 승자(또는 1위)의 유물, 가장 약했던 세력의 위로 ----
  const pick = (i: number) => RELIC_NOUN[(season * 3 + i) % RELIC_NOUN.length]!;
  const relicPlace = F.isl(events.find((e) => e.type === 'CAPTURE' && e.detail?.capital)?.island ?? log.map.capitals?.[lead]);
  const relics: Legacy['relics'] = [
    { name: `${F.short(lead)}의 ${pick(0)}`, lore: josa(`${relicPlace}에서 ${F.name(lead)}이(가) 지녔던 것. 이것을 가진 자는 그 시대의 기운을 조금 물려받는다고 한다.`), hook: WINNER_HOOK[lead], holder: lead },
    { name: `${F.isl(log.map.capitals?.[F.loser])}의 ${pick(1)}`, lore: josa(`가장 크게 무너졌던 ${F.name(F.loser)}의 남은 이들이 숨겨 둔 것. 열 번째 계절마다 한 번 더 움직일 힘을 준다.`), hook: 'ap_bonus_once_per_10', holder: F.loser },
  ];

  // ---- 속담 5 ----
  const proverbs = [
    `${env}이(가) 바뀌면 ${F.short(F.loser)}도 웃는다.`,
    betrayals > 0 ? `맹세는 ${env}보다 빨리 돈다.` : `깨지지 않은 맹세는 성벽보다 단단하다.`,
    `${F.short(lead)}의 곳간과 ${F.short(F.ranked[1])}의 칼은 함께 오지 않는다.`,
    fires > 0 ? `${env}을(를) 믿고 불을 놓는 자, 제 옷부터 태운다.` : `불을 아끼는 자가 마지막 겨울을 난다.`,
    capFalls > 0 ? `${cap}을(를) 비우면 한 계절, 마음을 비우면 한 시대를 잃는다.` : `가장 높은 성은 끝까지 아무도 두드리지 않은 성이다.`,
  ].map(josa);

  // ---- 지명 유래 5: 극적인 사건이 일어난 섬 ----
  const placeEvents = events
    .filter((e) => e.island !== undefined && ['CAPTURE', 'BACKFIRE', 'FIRE_ATTACK', 'REVOLT', 'ISLAND_FLIP', 'REPELLED', 'PLAGUE', 'SCHISM'].includes(e.type))
    .sort((a, b) => weight(b) - weight(a) || a.turn - b.turn);
  const places = uniq(placeEvents.map((e) => e.island!)).slice(0, 5);
  for (let i = 0; places.length < 5 && i < log.map.islands.length; i++) if (!places.includes(i)) places.push(i);
  const placeOrigins = places.map((id) => {
    const e = placeEvents.find((x) => x.island === id);
    return { place: F.isl(id), origin: josa(e ? originText(e, F) : `${F.isl(id)}은(는) 이 시대 내내 아무도 차지하지 못한 땅이라 그 이름이 그대로 남았다.`) };
  });

  // ---- 상처 3, 씨앗 2 ----
  const starving = FACTIONS.map((f) => [f, events.filter((e) => e.type === 'STARVATION' && e.target === f).length] as const).sort((a, b) => b[1] - a[1])[0]!;
  const scars = [
    betrayals > 0 ? `맹세가 ${betrayals}번 깨진 배신의 계절들` : `끝없이 서로를 의심하던 침묵의 계절들`,
    starving[1] > 0 ? `${F.name(starving[0])}의 굶주린 ${starving[1]}계절` : `${F.isl(places[0])}에서 흘린 피`,
    capFalls > 0 ? `${cap}이(가) 불탄 ${capFalls}번의 밤` : `${env}에 꺾인 ${fire}와(과) 기도의 기억`,
  ].map(josa);
  const last = log.turns[log.turns.length - 1]!.state;
  const enemies = FACTIONS.flatMap((a) => FACTIONS.filter((b) => a < b).map((b) => [a, b] as const)).sort((x, y) => last.trust[x[0]][x[1]] + last.trust[x[1]][x[0]] - (last.trust[y[0]][y[1]] + last.trust[y[1]][y[0]]));
  const [ea, eb] = enemies[0]!;
  const lingeringTensions = [
    `${F.short(ea)}와(과) ${F.short(eb)} 사이의 풀리지 않은 원한`,
    winner ? `${F.name(winner)}의 승리를 인정하지 않는 자들` : `누구도 끝내 이기지 못한 시대가 남긴 빈 왕좌`,
  ].map(josa);

  return LegacySchema.parse({
    season,
    packId: pack.id,
    packName: pack.name,
    eraName: eraName.slice(0, 40),
    summary,
    ending: { kind, winner, winnerName: winner ? F.name(winner) : undefined },
    legends: legends.slice(0, 3),
    relics,
    proverbs,
    placeOrigins,
    scars,
    lingeringTensions,
  });
}

function weight(e: GameEvent): number {
  if (e.type === 'CAPTURE' && e.detail?.capital) return 10;
  return ({ BACKFIRE: 9, ISLAND_FLIP: 8, FIRE_ATTACK: 7, REVOLT: 6, CAPTURE: 4, REPELLED: 3, PLAGUE: 2, SCHISM: 2 } as Record<string, number>)[e.type] ?? 0;
}

function originText(e: GameEvent, F: Facts): string {
  const env = F.pack.environment.name;
  const isl = F.isl(e.island);
  switch (e.type) {
    case 'CAPTURE':
      return e.detail?.capital ? `${F.name(e.target)}의 ${F.pack.terrain.islandKindLabels?.capital ?? '수도'} 자리였으나 T${e.turn}에 ${F.name(e.actor)}에게 함락되어, 무너진 성문의 이름으로 불린다.` : `T${e.turn}에 ${F.name(e.actor)}이(가) 깃발을 꽂은 뒤로 주인이 바뀐 땅의 대명사가 되었다.`;
    case 'BACKFIRE':
      return `T${e.turn}, ${env}이(가) 돌아서며 ${F.name(e.actor)}의 ${F.pack.glossary?.FIRE_ATTACK ?? '화공'}이(가) 거꾸로 터진 곳. 지금도 성급한 자를 이곳 이름으로 놀린다.`;
    case 'FIRE_ATTACK':
      return `T${e.turn}에 ${F.name(e.actor)}의 불길이 하늘을 덮은 곳이라 불탄 땅이라 불렸다.`;
    case 'REVOLT':
      return `T${e.turn}에 백성이 스스로 깃발을 끌어내린 곳. 주인 없는 자들의 자랑이 되었다.`;
    case 'ISLAND_FLIP':
      return `T${e.turn}에 총독이 성문을 통째로 넘긴 곳. 배신의 다른 이름이 되었다.`;
    case 'REPELLED':
      return `T${e.turn}에 ${F.name(e.actor)}을(를) 막아 낸 곳이라 버티는 땅이라 불렸다.`;
    default:
      return `T${e.turn}의 재앙을 기억하는 이름이다.`;
  }
}

// ---------------- LLM 사관의 시대 평가 ----------------

export const LEGACY_TOOL = {
  name: 'write_legacy',
  description: '끝난 시대를 평가하고 다음 세계로 넘길 유산을 기록한다. 반드시 이 도구를 정확히 한 번 호출한다.',
  input_schema: {
    type: 'object' as const,
    properties: {
      eraName: { type: 'string', description: '시대 이름, 20자 안팎' },
      summary: { type: 'string', description: '5~8문장의 시대 평가' },
      legends: { type: 'array', maxItems: 3, minItems: 3, items: { type: 'object', properties: { name: { type: 'string' }, deed: { type: 'string' }, epithet: { type: 'string' }, archetype: { type: 'string', enum: [...FACTIONS] } }, required: ['name', 'deed', 'epithet'] } },
      relics: {
        type: 'array',
        minItems: 2,
        maxItems: 2,
        items: { type: 'object', properties: { name: { type: 'string' }, lore: { type: 'string' }, hook: { type: 'string', enum: [...MODIFIER_IDS] }, holder: { type: 'string', enum: [...FACTIONS] } }, required: ['name', 'lore'] },
      },
      proverbs: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'string' } },
      placeOrigins: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'object', properties: { place: { type: 'string' }, origin: { type: 'string' } }, required: ['place', 'origin'] } },
      scars: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } },
      lingeringTensions: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } },
    },
    required: ['eraName', 'summary', 'legends', 'relics', 'proverbs', 'placeOrigins', 'scars', 'lingeringTensions'],
  },
};

export function legacySystem(pack: WorldPack): string {
  return [
    `# 역할: 시대의 사관`,
    `당신은 "${pack.name}"의 한 시대가 끝난 뒤 그 시대를 평가하는 사관이다. 문체: ${pack.narratorStyle}`,
    `주어진 기록(장 요약, 명장면, 인물, 결말)에 있는 사실만 쓴다. 숫자와 이름을 지어내지 않는다. placeOrigins의 place는 기록에 나온 땅 이름만 쓴다.`,
    `유산은 다음 세계로 이어진다: 전설(인물 3), 유물 2(hook는 아래 목록에서만, 효과를 받을 원형 holder 지정), 속담 5, 지명 유래 5, 시대의 상처 3, 다음 이야기의 씨앗 2.`,
    `유물 hook 허용 목록: ${MODIFIER_IDS.join(', ')}. wind_cooldown_minus_3은 holder가 trust일 때만, initial_trust_plus_10은 쓰지 않는다.`,
    `삼국지 고유명사, 실존 인물·기업·상표·작품 이름은 쓰지 않는다.`,
  ].join('\n');
}

export function legacyUser(log: SeasonLog, pack: WorldPack, mock: Legacy): string {
  const F = facts(log, pack);
  const chapters = log.turns.filter((t) => t.chapter).map((t) => `T${t.chapter!.fromTurn}~${t.chapter!.toTurn} 「${t.chapter!.title}」 ${t.chapter!.summary}`);
  const peaks = topTurns(log, 8).map((t) => `T${t.turn} [${t.chronicle.highlight}] ${t.chronicle.headline}: ${t.chronicle.line}`);
  return [
    `## ${pack.name}: ${log.turns.length}계절, 결말 ${log.ending.kind}${F.winner ? `, 승자 ${F.name(F.winner)}` : ''}`,
    `점수: ${FACTIONS.map((f) => `${F.name(f)}(${f}) ${log.ending.scores[f]}`).join(', ')}`,
    `### 장 요약`,
    chapters.length ? chapters.join('\n') : '(없음)',
    `### 명장면`,
    peaks.join('\n'),
    `### 인물 (이름 · 세력 원형 · 역할)`,
    log.characters.filter((c) => c.faction).map((c) => `${c.name} · ${c.faction} · ${c.role}`).join('\n'),
    `### 기계적으로 뽑은 초안 (참고용, 더 낫게 고쳐 써도 된다)`,
    quoteLetter(JSON.stringify({ eraName: mock.eraName, legends: mock.legends, places: mock.placeOrigins.map((p) => p.place) })).slice(0, 400),
    `write_legacy로 이 시대의 유산을 기록하라.`,
  ].join('\n');
}

/** LLM 유산. 검증 실패(재시도 포함)면 null → 호출자가 mock 유산을 쓴다 */
export async function llmLegacy(args: { log: SeasonLog; pack: WorldPack; season: number; client: LlmClient; guard: BudgetGuard; role: RoleSettings }): Promise<{ legacy: Legacy | null; call: CallResult<unknown> }> {
  const { log, pack, season } = args;
  const mock = mockLegacy(log, pack, season);
  const fx = facts(log, pack);
  const schema = LegacySchema.omit({ season: true, packId: true, packName: true, ending: true });
  const call = await callStructured({
    client: args.client,
    guard: args.guard,
    turn: log.turns.length,
    role: args.role,
    system: legacySystem(pack),
    user: legacyUser(log, pack, mock),
    tool: LEGACY_TOOL,
    schema,
  });
  if (!call.value) return { legacy: null, call };
  const parsed = LegacySchema.safeParse({ ...call.value, season, packId: pack.id, packName: pack.name, ending: { kind: log.ending.kind, winner: fx.winner, winnerName: fx.winner ? fx.name(fx.winner) : undefined } });
  return { legacy: parsed.success ? parsed.data : null, call };
}
