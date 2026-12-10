import type { Rng } from './rng.js';
import type { Character, FactionId, GameEvent, GameState, Role, Stats } from './state.js';
import { FACTIONS, SECRET_GOALS, addMemory, clamp, findFleet, findIsland, islandsOf, lordOf, neighbors, others } from './state.js';

export function rollStats(rng: Rng, role: Role): Stats {
  const r = () => rng.int(2, 9);
  const st: Stats = { might: r(), wit: r(), charm: r(), ambition: r(), integrity: r() };
  if (role === 'lord') st.charm = Math.max(st.charm, rng.int(6, 9));
  if (role === 'advisor') st.wit = Math.max(st.wit, rng.int(6, 9));
  if (role === 'general') st.might = Math.max(st.might, rng.int(5, 9));
  return st;
}

export function makeCharacter(rng: Rng, id: string, name: string, faction: FactionId | null, role: Role, turn: number): Character {
  const stats = rollStats(rng, role);
  return {
    id,
    name,
    faction,
    role,
    stats,
    loyalty: role === 'lord' ? 100 : role === 'free' ? 50 : clamp(rng.int(50, 80) + (stats.integrity - 5) * 2, 30, 95),
    secretGoal: rng.pick(SECRET_GOALS),
    alive: true,
    memory: [],
    post: null,
    joinedTurn: turn,
    offer: null,
  };
}

/** 이 세력의 모든 생존 인물에게 기억을 남긴다 */
export function rememberFaction(s: GameState, f: FactionId, text: string, importance: number): void {
  for (const c of s.characters) if (c.alive && c.faction === f) addMemory(c, s.turn, text, importance);
}

export function giveOffer(c: Character, from: FactionId, strength: number): void {
  if (c.offer && c.offer.from === from) c.offer.strength = Math.min(1.5, c.offer.strength + strength);
  else if (!c.offer || c.offer.strength < strength) c.offer = { from, strength };
}

/** 정산 단계: 충성도 자연 변화, 푸대접, 제안 감쇠 */
export function loyaltyDrift(s: GameState): void {
  const cc = s.config.characters;
  for (const c of s.characters) {
    if (!c.alive || !c.faction || c.role === 'lord') continue;
    const fs = s.factions[c.faction];
    const lord = lordOf(s, c.faction);
    const target = 55 + 3 * (c.stats.integrity - 5) + 2 * ((lord?.stats.charm ?? 5) - 5) - 2 * (c.stats.ambition - 5);
    if (fs.supplies < 0) c.loyalty -= cc.starvationLoyalty;
    else if (c.loyalty < target) c.loyalty += cc.loyaltyDrift;
    else if (c.loyalty > target + 5) c.loyalty -= cc.loyaltyDrift;
    // 등용 후 방치
    if (c.role === 'general' && !c.post && s.turn - c.joinedTurn > cc.neglectAfter) c.loyalty -= cc.neglectLoyalty;
    c.loyalty = clamp(c.loyalty, 0, 100);
    if (c.offer) {
      c.offer.strength *= cc.offerDecay;
      if (c.offer.strength < 0.1) c.offer = null;
    }
  }
}

export function defectChance(s: GameState, c: Character): number {
  if (!c.offer || c.loyalty >= s.config.loyalty.defectThreshold) return 0;
  const st = c.stats;
  const L = s.config.loyalty;
  return clamp(
    L.defectBase + 0.04 * (st.ambition - 5) - 0.05 * (st.integrity - 5) + (L.defectThreshold - c.loyalty) / 80 + L.defectOfferWeight * c.offer.strength,
    0.02,
    0.85,
  );
}

function nearestOwnedIsland(s: GameState, f: FactionId, from: number): number | null {
  const seen = new Set([from]);
  const q = [from];
  while (q.length) {
    const x = q.shift()!;
    if (s.islands[x]!.owner === f) return x;
    for (const y of neighbors(s, x)) if (!seen.has(y)) (seen.add(y), q.push(y));
  }
  return null;
}

/** 인물 판정 단계: 배신 */
export function betrayalPhase(s: GameState, rng: Rng, events: GameEvent[]): void {
  for (const c of s.characters) {
    if (!c.alive || !c.faction || c.role === 'lord' || c.role === 'free' || !c.offer) continue;
    const to = c.offer.from;
    if (!s.factions[to].alive || to === c.faction) continue;
    const p = defectChance(s, c);
    if (p <= 0 || !rng.chance(p)) continue;
    const from = c.faction;
    const detail: Record<string, string | number | boolean | null> = { name: c.name, loyalty: Math.round(c.loyalty) };
    // 지휘 함대 동반 이탈
    if (c.post?.kind === 'commander') {
      const fl = findFleet(s, c.post.fleet);
      if (fl && fl.owner === from) {
        fl.owner = to;
        const dest = nearestOwnedIsland(s, to, fl.at);
        if (dest !== null) fl.at = dest;
        fl.transit = null;
        detail.fleet = fl.id;
        detail.strength = Math.round(fl.strength);
      }
    }
    // 총독 섬 이탈
    if (c.post?.kind === 'governor') {
      const isl = findIsland(s, c.post.island);
      if (isl.owner === from && c.loyalty < s.config.loyalty.governorFlipThreshold && isl.kind !== 'capital') {
        isl.owner = to;
        isl.unrest = clamp(isl.unrest + 20, 0, 100);
        detail.island = isl.id;
        events.push({ type: 'ISLAND_FLIP', turn: s.turn, actor: to, target: from, island: isl.id, character: c.id, public: true });
      } else {
        c.post = null;
        isl.governor = null;
      }
    }
    c.faction = to;
    c.loyalty = 55;
    c.offer = null;
    c.joinedTurn = s.turn;
    if (c.role === 'advisor' && s.characters.filter((x) => x.alive && x.faction === to && x.role === 'advisor').length > 2) c.role = 'general';
    events.push({ type: 'BETRAYAL', turn: s.turn, actor: to, target: from, character: c.id, public: true, detail });
    rememberFaction(s, from, `T${s.turn} ${c.name}이(가) 우리를 배신했다`, 5);
    addMemory(c, s.turn, `T${s.turn} 옛 주인을 버리고 새 깃발 아래 섰다`, 5);
  }
}

export function killCharacter(s: GameState, rng: Rng, id: string, cause: string, events: GameEvent[]): void {
  const c = s.characters.find((x) => x.id === id);
  if (!c || !c.alive) return;
  c.alive = false;
  const f = c.faction;
  if (c.post?.kind === 'commander') {
    const fl = findFleet(s, c.post.fleet);
    if (fl) fl.commander = null;
  }
  if (c.post?.kind === 'governor') {
    const isl = s.islands[c.post.island];
    if (isl) isl.governor = null;
  }
  c.post = null;
  events.push({ type: c.role === 'lord' ? 'LORD_DIED' : 'CHARACTER_DIED', turn: s.turn, target: f ?? undefined, character: c.id, public: true, detail: { cause, name: c.name } });
  if (f && c.role === 'lord') succession(s, rng, f, events);
}

/** 후계 위기: charm+loyalty 상위 2인 경쟁 → 신임 군주, 전 섬 unrest +20, 야심 큰 낙선자는 이탈 후보 */
export function succession(s: GameState, rng: Rng, f: FactionId, events: GameEvent[]): void {
  const cands = s.characters
    .filter((c) => c.alive && c.faction === f && (c.role === 'advisor' || c.role === 'general'))
    .sort((a, b) => b.stats.charm + b.loyalty / 10 - (a.stats.charm + a.loyalty / 10) || a.id.localeCompare(b.id))
    .slice(0, 2);
  for (const isl of islandsOf(s, f)) isl.unrest = clamp(isl.unrest + s.config.characters.successionUnrest, 0, 100);
  if (cands.length === 0) {
    events.push({ type: 'SUCCESSION', turn: s.turn, target: f, public: true, detail: { heir: null } });
    return;
  }
  const scored = cands.map((c) => ({ c, v: c.stats.charm * 5 + c.loyalty + rng.range(0, 15) })).sort((a, b) => b.v - a.v);
  const winner = scored[0]!.c;
  const loser = scored[1]?.c;
  if (winner.post?.kind === 'commander') {
    const fl = findFleet(s, winner.post.fleet);
    if (fl) fl.commander = null;
  }
  if (winner.post?.kind === 'governor') {
    const isl = s.islands[winner.post.island];
    if (isl) isl.governor = null;
  }
  winner.role = 'lord';
  winner.post = null;
  winner.loyalty = 100;
  winner.offer = null;
  const detail: Record<string, string | number | boolean | null> = { heir: winner.name, rival: loser?.name ?? null };
  if (loser && loser.stats.ambition >= 7) {
    loser.loyalty = clamp(loser.loyalty - 30, 0, 100);
    // 가장 강한 적이 낙선자에게 손을 내민다
    const enemy = others(f)
      .filter((o) => s.factions[o].alive)
      .sort((a, b) => islandsOf(s, b).length - islandsOf(s, a).length)[0];
    if (enemy) giveOffer(loser, enemy, 0.6);
    detail.rivalBitter = true;
  }
  events.push({ type: 'SUCCESSION', turn: s.turn, target: f, character: winner.id, public: true, detail });
  rememberFaction(s, f, `T${s.turn} 군주가 쓰러지고 ${winner.name}이(가) 뒤를 이었다`, 5);
}

/** 사령관 없는 함대에 보직 없는 장수를 자동 배치 */
export function autoAssignCommanders(s: GameState): void {
  for (const f of FACTIONS) {
    const idle = s.characters.filter((c) => c.alive && c.faction === f && c.role === 'general' && !c.post);
    for (const fl of s.fleets) {
      if (fl.owner !== f || fl.commander) continue;
      const g = idle.shift();
      if (!g) break;
      fl.commander = g.id;
      g.post = { kind: 'commander', fleet: fl.id };
    }
  }
}
