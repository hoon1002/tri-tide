import type { Chronicle, FactionId, GameEvent, GameState, Rng } from '@tri-tide/engine';
import type { WorldPack } from '@tri-tide/worldpacks';
import { factionName } from '@tri-tide/worldpacks';
import { josa } from './josa.js';

/** 이벤트 → (템플릿 키, 하이라이트 점수, 짧은 헤드라인) */
function classify(e: GameEvent, s: GameState): { key: string; score: number; head: (n: Names) => string } | null {
  const d = e.detail ?? {};
  switch (e.type) {
    case 'ENDING':
      return { key: 'ENDING', score: 10, head: () => '한 시대의 끝' };
    case 'ELIMINATED':
      return { key: 'ELIMINATED', score: 10, head: (n) => `${n.f(e.target)} 멸망` };
    case 'BACKFIRE':
      return { key: 'BACKFIRE', score: 9, head: (n) => `${n.i(e.island)} 앞 ${n.fire} 역류` };
    case 'CAPTURE':
      return d.capital
        ? { key: 'CAPITAL_FALL', score: 9, head: (n) => `${n.cap} ${n.i(e.island)} 함락` }
        : { key: e.target ? 'CAPTURE' : 'CAPTURE_NEUTRAL', score: e.target ? 5 : 4, head: (n) => `${n.i(e.island)}에 ${n.short(e.actor)} 깃발` };
    case 'LORD_DIED':
      return { key: 'LORD_DIED', score: 9, head: (n) => `${n.c(e.character)} 서거` };
    case 'ESPIONAGE':
      if (d.op === 'ASSASSINATE' && d.success) return { key: 'ASSASSINATION', score: 9, head: (n) => `${n.c(e.character)} 암살` };
      if (d.success && (d.op === 'SOW_DISCORD' || d.op === 'BRIBE')) return { key: 'ESPIONAGE', score: 3, head: (n) => `${n.short(e.target)} 진영의 균열` };
      return null;
    case 'BETRAYAL':
      return { key: 'BETRAYAL', score: 8, head: (n) => `${n.c(e.character)}의 배신` };
    case 'ISLAND_FLIP':
      return { key: 'ISLAND_FLIP', score: 8, head: (n) => `${n.i(e.island)}이 넘어갔다` };
    case 'TREATY_VIOLATED':
      return { key: 'TREATY_VIOLATED', score: 8, head: (n) => `${n.short(e.actor)}, 맹약을 깨다` };
    case 'FIRE_ATTACK':
      return { key: 'FIRE_ATTACK', score: (e.value ?? 0) >= 30 ? 7 : 6, head: (n) => `${n.i(e.island)}의 불바다` };
    case 'SUCCESSION':
      return { key: 'SUCCESSION', score: 7, head: (n) => `${n.short(e.target)}의 새 군주` };
    case 'PRAY_WIND':
      return d.success
        ? { key: 'PRAY_WIND', score: 6, head: () => '기도가 바람을 꺾다' }
        : { key: 'PRAY_FAIL', score: 3, head: () => '닿지 않은 기도' };
    case 'TREATY_BROKEN':
      return e.public ? { key: 'TREATY_BROKEN', score: 6, head: (n) => `${n.short(e.actor)}, 조약 파기` } : null;
    case 'TREATY_FORMED':
      return { key: 'TREATY_FORMED', score: d.kind === 'alliance' ? 5 : 3, head: (n) => `${n.short(e.actor)}·${n.short(e.target)} ${d.kind === 'alliance' ? '동맹' : '조약'}` };
    case 'REVOLT':
      return { key: 'REVOLT', score: 5, head: (n) => `${n.i(e.island)} 봉기` };
    case 'BATTLE':
      if (d.outcome === 'repelled' || d.outcome === 'stalemate') return { key: 'REPELLED', score: 4, head: (n) => `${n.i(e.island)} 사수` };
      return null;
    case 'SEA_BATTLE':
      return { key: 'SEA_BATTLE', score: 4, head: () => '항로 위의 조우' };
    case 'PLUNDER':
      return { key: 'PLUNDER', score: 4, head: (n) => `${n.i(e.island)} 약탈` };
    case 'STARVATION':
      return { key: 'STARVATION', score: 3, head: (n) => `${n.short(e.target)}의 굶주림` };
    case 'STORM':
    case 'PLAGUE':
    case 'FAMINE':
    case 'SCHISM':
      return { key: e.type, score: 3, head: (n) => ({ STORM: '폭풍', PLAGUE: `${n.i(e.island)} 역병`, FAMINE: `${n.short(e.target)} 흉년`, SCHISM: `${n.i(e.island)} 분열` })[e.type]! };
    case 'TALENT_APPEARS':
    case 'RELIC_FOUND':
    case 'WINDFALL':
    case 'OMEN':
    case 'TRADE_BOOM':
      return { key: e.type, score: 2, head: () => ({ TALENT_APPEARS: '인재 출현', RELIC_FOUND: '유물 발견', WINDFALL: '뜻밖의 금화', OMEN: '불길한 징조', TRADE_BOOM: '교역 호황' })[e.type]! };
    case 'TALENT_RECRUITED':
      return { key: 'TALENT_RECRUITED', score: 2, head: (n) => `${n.c(e.character)} 등용` };
    case 'WIND_SHIFT':
      return { key: 'WIND_SHIFT', score: 1, head: () => '바람이 바뀌다' };
    default:
      return null;
  }
}

interface Names {
  f: (x?: FactionId) => string;
  short: (x?: FactionId) => string;
  i: (x?: number) => string;
  c: (x?: string) => string;
  /** 이 세계의 '수도' 이름 (예: 왕좌, 성채도시, 본진 건물) */
  cap: string;
  /** 이 세계의 '화공' 이름 */
  fire: string;
}

function fill(tpl: string, e: GameEvent | null, n: Names, pack: WorldPack, s: GameState): string {
  const dir = e?.type === 'WIND_SHIFT' ? e.value : e?.type === 'PRAY_WIND' ? e.value : undefined;
  return josa(
    tpl
    .replaceAll('{actor}', n.f(e?.actor))
    .replaceAll('{target}', n.f(e?.target))
    .replaceAll('{island}', n.i(e?.island))
    .replaceAll('{character}', n.c(e?.character))
    .replaceAll('{value}', String(e?.value ?? ''))
    .replaceAll('{direction}', dir !== undefined ? (pack.environment.directionLabels[dir] ?? '') : '')
    .replaceAll('{season}', pack.calendar.seasonNames[(s.turn - 1) % 4] ?? ''),
  );
}

function namesFor(s: GameState, pack: WorldPack): Names {
  return {
    f: (x) => (x ? factionName(pack, x) : '누군가'),
    short: (x) => (x ? (pack.factions.find((p) => p.archetype === x)?.shortName ?? x) : '누군가'),
    i: (x) => (x !== undefined ? (s.islands[x]?.name ?? '?') : `어느 ${pack.glossary?.island ?? '섬'}`),
    c: (x) => (x ? (s.characters.find((c) => c.id === x)?.name ?? '?') : '누군가'),
    cap: pack.terrain.islandKindLabels?.capital ?? '수도',
    fire: pack.glossary?.FIRE_ATTACK ?? '화공',
  };
}

/** 헤드라인: 월드팩 headlines에 템플릿이 있으면 그것을 쓴다 */
function headOf(c: { key: string; head: (n: Names) => string }, e: GameEvent, n: Names, pack: WorldPack, s: GameState): string {
  const tpl = pack.headlines?.[c.key];
  return tpl ? fill(tpl, e, n, pack, s) : josa(c.head(n));
}

/** LLM 사관에게 줄 사건 요약: 극적인 순으로 (점수, 요지, 월드팩 문구) */
export function eventDigest(s: GameState, events: GameEvent[], pack: WorldPack, rng: Rng): { score: number; head: string; text: string }[] {
  const n = namesFor(s, pack);
  return events
    .map((e) => ({ e, c: classify(e, s) }))
    .filter((x): x is { e: GameEvent; c: NonNullable<ReturnType<typeof classify>> } => x.c !== null)
    .sort((a, b) => b.c.score - a.c.score)
    .map(({ e, c }) => ({
      score: c.score,
      head: headOf(c, e, n, pack, s),
      text: fill(rng.pick(pack.eventTexts[c.key] ?? pack.eventTexts[e.type] ?? ['{actor}이(가) 움직였다.']), e, n, pack, s),
    }));
}

/** mock 사관: 엔진 이벤트에서 가장 극적인 것을 골라 월드팩 문구로 쓴다 */
export function mockChronicle(s: GameState, events: GameEvent[], pack: WorldPack, rng: Rng): Chronicle {
  const n = namesFor(s, pack);
  const ranked = events
    .map((e) => ({ e, c: classify(e, s) }))
    .filter((x): x is { e: GameEvent; c: NonNullable<ReturnType<typeof classify>> } => x.c !== null)
    .sort((a, b) => b.c.score - a.c.score);
  if (!ranked.length) {
    const tpl = rng.pick(pack.eventTexts.QUIET ?? ['고요한 계절이었다.']);
    return { headline: '고요한 바다', line: fill(tpl, null, n, pack, s), highlight: 0, tags: ['quiet'] };
  }
  const top = ranked[0]!;
  const tpl = rng.pick(pack.eventTexts[top.c.key] ?? pack.eventTexts[top.e.type] ?? pack.eventTexts.CAPTURE ?? ['{actor}이(가) 움직였다.']);
  let line = fill(tpl, top.e, n, pack, s);
  const second = ranked.find((x) => x !== top && x.c.score >= 4 && x.c.key !== top.c.key);
  if (second) {
    const t2 = rng.pick(pack.eventTexts[second.c.key] ?? pack.eventTexts[second.e.type] ?? ['']);
    if (t2) line += ' ' + fill(t2, second.e, n, pack, s);
  }
  const bonus = ranked.filter((x) => x.c.score >= 5).length >= 3 ? 1 : 0;
  const headline = headOf(top.c, top.e, n, pack, s).slice(0, 30);
  const tags = [...new Set(ranked.slice(0, 4).map((x) => x.c.key.toLowerCase()))];
  return { headline, line, highlight: Math.min(10, top.c.score + bonus), tags };
}
