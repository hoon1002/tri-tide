import type { Action, Config, Decision, FactionId, FactionReport, FleetView, IslandView, Letter, Rng, SecretGoal } from '@tri-tide/engine';
import { FACTIONS, matrix, mercCost, recruitCost, windRelation } from '@tri-tide/engine';
import { josa } from './josa.js';

export type Personality = 'aggressive' | 'schemer' | 'turtle';
export const PERSONALITIES: Personality[] = ['aggressive', 'schemer', 'turtle'];

export interface AgentContext {
  rng: Rng;
  config: Config;
  personality: Personality;
  /** 세력 표시 이름 (서신 문구용, 월드팩) */
  names: Record<FactionId, string>;
  /** 섬/건물 종류 표시 이름 (월드팩 islandKindLabels) */
  kindLabels?: Record<string, string>;
  advice?: AdvisorOutput[];
}

export interface AdvisorOutput {
  agentId: string;
  name: string;
  recommendation: Action[];
  rationale: string;
  hiddenAgenda?: string;
}

export interface LordOutput {
  decision: Decision;
  thought: string;
  hiddenThought: string;
}

interface Candidate {
  action: Action;
  score: number;
  tag: string;
  why: string;
}

const P = {
  aggressive: { attackAt: 1.0, recruit: 1.3, spy: 0.35, diplo: 0.7, build: 0.6, betray: 0.6 },
  schemer: { attackAt: 1.2, recruit: 0.9, spy: 1.0, diplo: 1.4, build: 0.8, betray: 1.0 },
  turtle: { attackAt: 1.4, recruit: 1.0, spy: 0.5, diplo: 1.0, build: 1.5, betray: 0.3 },
} as const;

// ---------- 보고서 해석 도우미 ----------

export class View {
  readonly me: FactionId;
  readonly adj = new Map<number, { to: number; route: FactionReport['routes'][number] }[]>();
  constructor(
    readonly r: FactionReport,
    readonly cfg: Config,
  ) {
    this.me = r.faction;
    for (const rt of r.routes) {
      if (!this.adj.has(rt.a)) this.adj.set(rt.a, []);
      if (!this.adj.has(rt.b)) this.adj.set(rt.b, []);
      this.adj.get(rt.a)!.push({ to: rt.b, route: rt });
      this.adj.get(rt.b)!.push({ to: rt.a, route: rt });
    }
  }
  island(id: number): IslandView {
    return this.r.islands[id]!;
  }
  neighbors(id: number) {
    return this.adj.get(id) ?? [];
  }
  treaty(o: FactionId, kind?: string): boolean {
    return this.r.treaties.some((t) => ((t.a === this.me && t.b === o) || (t.b === this.me && t.a === o)) && (!kind || t.kind === kind));
  }
  atPeace(o: FactionId): boolean {
    return this.treaty(o, 'alliance') || this.treaty(o, 'nonaggression') || this.treaty(o, 'ceasefire');
  }
  allied(o: FactionId | null): boolean {
    return o === this.me || (o !== null && this.treaty(o, 'alliance'));
  }
  /** 섬의 추정 방어력 (관측/소문 기반) */
  estDefense(id: number): number {
    const isl = this.island(id);
    let g = isl.garrison;
    if (g === null) {
      const rum = this.r.rumors.find((x) => x.what === 'garrison' && x.where === id);
      g = rum ? rum.claimedStrength : isl.owner ? 14 : 12;
    }
    let fleets = 0;
    for (const f of this.r.seenFleets) if (f.at === id && !f.moving && f.owner === isl.owner) fleets += f.strength;
    for (const ru of this.r.rumors) if (ru.what === 'fleet' && ru.where === id && ru.owner === isl.owner) fleets += ru.claimedStrength * ru.confidence;
    const fort = isl.defense ?? (isl.kind === 'capital' ? 1 : isl.kind === 'reef' || isl.kind === 'fortress' ? 1 : 0);
    return (g + fleets) * (1 + this.cfg.combat.fortressBonus * fort);
  }
  /** 섬을 노리는 적 전력 (인접 관측 + 소문) */
  threat(id: number): number {
    let t = 0;
    const near = new Set([id, ...this.neighbors(id).map((n) => n.to)]);
    for (const f of this.r.seenFleets) if (near.has(f.at) && !this.allied(f.owner) && !this.atPeace(f.owner)) t += f.strength;
    for (const ru of this.r.rumors) if (ru.what === 'fleet' && near.has(ru.where) && ru.owner && !this.allied(ru.owner) && !this.atPeace(ru.owner)) t += ru.claimedStrength * 0.6;
    return t;
  }
  myIslands(): IslandView[] {
    return this.r.islands.filter((i) => i.owner === this.me);
  }
  frontier(): IslandView[] {
    return this.myIslands().filter((i) => this.neighbors(i.id).some((n) => this.island(n.to).owner !== this.me));
  }
  idleFleets(): FleetView[] {
    return this.r.ownFleets.filter((f) => !f.moving);
  }
  leader(): FactionId {
    return FACTIONS.filter((f) => this.r.alive[f]).sort((a, b) => this.r.islandCounts[b] - this.r.islandCounts[a])[0] ?? this.me;
  }
  /** BFS 거리 (자기/동맹 섬 통과) */
  distFrom(src: number): Map<number, number> {
    const d = new Map([[src, 0]]);
    const q = [src];
    while (q.length) {
      const x = q.shift()!;
      for (const n of this.neighbors(x)) if (!d.has(n.to)) (d.set(n.to, d.get(x)! + 1), q.push(n.to));
    }
    return d;
  }
}

function islandValue(isl: IslandView): number {
  let v = 1 + (isl.buildings?.length ?? 1) * 0.4;
  if (isl.kind === 'capital') v += 2.5;
  if (isl.kind === 'market' || isl.kind === 'farmland') v += 0.4;
  return v;
}

const pickText = (rng: Rng, xs: string[]) => rng.pick(xs);
const TREATY_KO: Record<string, string> = { alliance: '동맹', nonaggression: '불가침', trade: '통상', ceasefire: '휴전' };

// ---------- 후보 행동 생성 ----------

export function generateCandidates(v: View, ctx: AgentContext, bias: Partial<Record<string, number>> = {}): Candidate[] {
  const { rng, config: cfg } = ctx;
  const r = v.r;
  const me = v.me;
  const P0 = P[ctx.personality];
  const res = r.resources;
  const out: Candidate[] = [];
  const add = (action: Action, score: number, tag: string, why: string) => out.push({ action, score: score * (bias[tag] ?? 1), tag, why });
  const leader = v.leader();
  const myCount = r.islandCounts[me];
  const leadGap = r.islandCounts[leader] - myCount;
  // 위협받는 동맹을 배신할지 여부: 동맹이 너무 강해지면
  const betrayTarget = FACTIONS.find((o) => o !== me && r.alive[o] && v.atPeace(o) && r.islandCounts[o] >= myCount + 3 && r.islandCounts[o] >= 8);

  // --- 군사: 공격 ---
  for (const fl of v.idleFleets()) {
    for (const { to, route } of v.neighbors(fl.at)) {
      if (route.blocked) continue;
      const isl = v.island(to);
      if (isl.owner === me) continue;
      const peace = isl.owner !== null && v.atPeace(isl.owner);
      if (peace && (!betrayTarget || isl.owner !== betrayTarget || rng.next() > 0.35 * P0.betray)) continue;
      const rel = windRelation(r.wind, route, fl.at);
      const wm = rel === 'favorable' ? cfg.wind.favorableMult : rel === 'adverse' ? cfg.wind.adverseMult : 1;
      const A = fl.strength * matrix(cfg, me, isl.owner) * wm * r.resources.morale;
      const D = Math.max(1, v.estDefense(to));
      const ratio = A / D;
      if (ratio < P0.attackAt) continue;
      // 바로 뒤에 남는 수비가 약해지면 감점
      const home = v.island(fl.at);
      const homeRisk = home.kind === 'capital' && v.threat(fl.at) > (home.garrison ?? 0) * 1.2 ? 0.4 : 1;
      let s = (Math.min(ratio, 2.2) - 0.6) * islandValue(isl) * homeRisk * 2.2;
      if (isl.owner === leader && leader !== me) s *= 1.25; // 선두 견제
      if (isl.owner !== null && v.r.alive[isl.owner] && r.islandCounts[isl.owner] <= 2) s *= 1.3; // 마무리
      if (peace) s *= 1.2;
      add({ type: 'ATTACK', fleetId: fl.id, target: to }, s, peace ? 'betray' : 'attack', `${isl.name} 공략 (승산 ${ratio.toFixed(2)}${rel === 'favorable' ? ', 순풍' : rel === 'adverse' ? ', 역풍' : ''})`);
    }
    // --- 화공 ---
    if (fl.fireships > 0) {
      for (const { to, route } of v.neighbors(fl.at)) {
        if (route.blocked || windRelation(r.wind, route, fl.at) !== 'favorable') continue;
        const isl = v.island(to);
        if (isl.owner === me || (isl.owner && v.allied(isl.owner))) continue;
        if (isl.owner && v.atPeace(isl.owner) && isl.owner !== betrayTarget) continue;
        const enemy = r.seenFleets.filter((f) => f.at === to && f.owner !== me && !v.allied(f.owner)).reduce((a, f) => a + f.strength, 0);
        if (enemy < 12) continue;
        add({ type: 'FIRE_ATTACK', fleetId: fl.id, route: route.id }, 2 + enemy / 15, 'fire', `순풍을 타고 ${isl.name}의 적 함대(${enemy})에 화공`);
      }
    }
  }

  // --- 군사: 이동 (전선으로 집결 / 위협받는 섬 지원) ---
  const front = v.frontier();
  for (const fl of v.idleFleets()) {
    const here = v.island(fl.at);
    const threatHere = v.threat(fl.at);
    if (here.owner === me && threatHere > (here.garrison ?? 0) + fl.strength * 0.5 && here.kind === 'capital') continue; // 수도 수비 유지
    // 위협이 가장 큰 인접 아군 섬으로
    let best: { to: number; score: number } | null = null;
    for (const { to, route } of v.neighbors(fl.at)) {
      if (route.blocked) continue;
      const isl = v.island(to);
      if (!v.allied(isl.owner)) continue;
      const need = v.threat(to) - (isl.garrison ?? 0);
      const isFront = front.some((x) => x.id === to);
      const sc = (need > 0 ? 1 + need / 20 : 0) + (isFront && !front.some((x) => x.id === fl.at) ? 0.8 : 0) + (isl.kind === 'capital' && need > 0 ? 1 : 0);
      if (sc > 0 && (!best || sc > best.score)) best = { to, score: sc };
    }
    if (best) add({ type: 'MOVE_FLEET', fleetId: fl.id, to: best.to }, best.score * 0.9, 'move', `${v.island(best.to).name}(으)로 이동해 전선을 강화`);
  }

  // --- 모집/용병 ---
  const upkeepish = r.ownFleets.reduce((a, f) => a + f.strength, 0) * cfg.economy.fleetUpkeep * (me === 'might' ? cfg.economy.mightUpkeepMult : 1);
  const totalFleet = r.ownFleets.reduce((a, f) => a + f.strength, 0);
  const spots = [...front].sort((a, b) => v.threat(b.id) - v.threat(a.id));
  const cap = v.island(r.capital);
  if (cap.owner === me && !spots.some((x) => x.id === cap.id)) spots.push(cap);
  const spot = spots[0] ?? cap;
  if (spot && spot.owner === me) {
    const amount = Math.max(5, Math.min(cfg.economy.maxRecruit, Math.floor((res.gold - 15) / (cfg.economy.recruitGold * (me === 'might' ? 0.8 : 1)))));
    const c = recruitCost(cfg, me, amount);
    if (res.gold >= c.gold + 10 && res.supplies >= c.supplies + upkeepish * 4 + 10) {
      const thin = totalFleet < 45 ? 1.6 : totalFleet < 90 ? 1.1 : 0.6;
      const danger = v.threat(spot.id) > (spot.garrison ?? 0) ? 1.5 : 1;
      add({ type: 'RECRUIT', island: spot.id, amount }, 1.4 * P0.recruit * thin * danger, 'recruit', `${spot.name}에서 병력 ${amount} 모집`);
    }
    const danger = v.threat(spot.id) - (spot.garrison ?? 0) - r.ownFleets.filter((f) => f.at === spot.id).reduce((a, f) => a + f.strength, 0);
    const mAmt = Math.min(20, Math.max(8, Math.ceil(danger)));
    if ((danger > 0 || me === 'wealth') && res.gold >= mercCost(cfg, me, mAmt) + 20 && totalFleet < 140) {
      add({ type: 'HIRE_MERCS', island: spot.id, amount: mAmt }, (danger > 0 ? 2.2 : 0.8) * (me === 'wealth' ? 1.4 : 0.8), 'mercs', `${spot.name}에 용병 ${mAmt} 고용`);
    }
  }

  // --- 건설 ---
  for (const isl of v.myIslands()) {
    const b = isl.buildings ?? [];
    if (b.length >= cfg.economy.maxBuildings || res.gold < cfg.economy.buildCost + 25) continue;
    const frontLine = front.some((x) => x.id === isl.id);
    const opts: [string, number][] = [
      ['farmland', res.supplies < 60 ? 1.6 : 0.9],
      ['market', me === 'wealth' ? 1.4 : 1.0],
      ['shrine', me === 'trust' ? 1.2 : 0.5],
      ['fortress', frontLine ? (ctx.personality === 'turtle' ? 1.5 : 0.7) * (v.threat(isl.id) > 10 ? 1.5 : 1) : 0.2],
    ];
    for (const [k, w] of opts) {
      if (k !== 'fortress' && b.includes(k as never)) continue;
      add({ type: 'BUILD', island: isl.id, kind: k as 'farmland' }, 0.55 * w * P0.build, 'build', `${isl.name}에 ${ctx.kindLabels?.[k] ?? k} 건설`);
    }
  }
  // 불배
  for (const fl of v.idleFleets()) {
    const isl = v.island(fl.at);
    if (fl.fireships > 0 || isl.owner !== me || !(isl.buildings ?? []).includes('port') || res.gold < cfg.economy.fireshipCost + 30) continue;
    const enemyNear = v.threat(fl.at) > 10;
    add({ type: 'BUILD', island: isl.id, kind: 'fireship' }, (enemyNear ? 1.2 : 0.4) * (me === 'might' ? 1.3 : 1), 'fireship', `${isl.name}에서 불배 건조`);
  }

  // --- 첩보 ---
  const enemies = FACTIONS.filter((o) => o !== me && r.alive[o]);
  const spyTarget = enemies.slice().sort((a, b) => r.islandCounts[b] - r.islandCounts[a] + (v.atPeace(a) ? 3 : 0) - (v.atPeace(b) ? 3 : 0))[0];
  if (spyTarget) {
    const gens = r.otherCharacters.filter((c) => c.faction === spyTarget && c.role !== 'lord');
    // 야망이 의리보다 큰 인물만 흔들 가치가 있다
    const weak = gens.filter((c) => c.stats.ambition - c.stats.integrity >= 2).sort((a, b) => b.stats.ambition - b.stats.integrity - (a.stats.ambition - a.stats.integrity))[0];
    const cost = cfg.espionage.cost;
    const sig = me === 'trust' ? 1.5 : me === 'wealth' ? 1.2 : 0.8;
    if (weak && res.influence >= cost.SOW_DISCORD.influence + 10)
      add({ type: 'ESPIONAGE', target: spyTarget, op: 'SOW_DISCORD', character: weak.id }, 1.1 * P0.spy * (me === 'trust' ? 1.5 : 0.8), 'spy', `${weak.name}의 충성을 흔든다`);
    if (weak && res.gold >= cost.BRIBE.gold + 25)
      add({ type: 'ESPIONAGE', target: spyTarget, op: 'BRIBE', character: weak.id }, 1.0 * P0.spy * (me === 'wealth' ? 1.6 : 0.7), 'spy', `${weak.name}에게 금화를 보낸다`);
    const theirFront = r.islands.filter((i) => i.owner === spyTarget && i.kind !== 'capital' && v.neighbors(i.id).some((n) => v.island(n.to).owner === me));
    if (theirFront.length && res.influence >= cost.SPREAD_RUMOR.influence + 5) {
      const t = rng.pick(theirFront);
      add({ type: 'ESPIONAGE', target: spyTarget, op: 'SPREAD_RUMOR', island: t.id }, 0.8 * P0.spy * sig, 'spy', `${t.name}에 흉흉한 소문을 퍼뜨린다`);
    }
    if (res.gold >= cost.SCOUT.gold + 30 && r.rumors.length > 6)
      add({ type: 'ESPIONAGE', target: spyTarget, op: 'SCOUT', }, 0.5 * P0.spy, 'spy', `${ctx.names[spyTarget]}의 실상을 정탐`);
    const lord = r.otherCharacters.find((c) => c.faction === spyTarget && c.role === 'lord');
    if (lord && res.gold >= cost.ASSASSINATE.gold + 30 && res.influence >= cost.ASSASSINATE.influence + 10 && leader === spyTarget && leadGap >= 2)
      add({ type: 'ESPIONAGE', target: spyTarget, op: 'ASSASSINATE', character: lord.id }, 0.9 * P0.spy, 'assassinate', `${lord.name} 암살`);
  }

  // --- 바람 기도 (trust) ---
  if (me === 'trust' && r.prayReadyTurn <= r.turn && res.influence >= cfg.pray.cost) {
    // 적 불배가 내 섬을 노리고 있으면 그 항로를 역풍으로
    let bestDir: { dir: number; score: number; why: string } | null = null;
    for (const ef of r.seenFleets) {
      if (ef.fireships < 1 || v.allied(ef.owner) || ef.moving) continue;
      for (const { to, route } of v.neighbors(ef.at)) {
        if (v.island(to).owner !== me) continue;
        if (windRelation(r.wind, route, ef.at) !== 'favorable') continue;
        const bearing = ef.at === route.a ? route.bearing : (route.bearing + 180) % 360;
        const dir = Math.round(((bearing + 180) % 360) / 60) % 6;
        const sc = 2.5 + ef.strength / 20;
        if (!bestDir || sc > bestDir.score) bestDir = { dir, score: sc, why: `${v.island(to).name}을(를) 노리는 불배를 역풍으로 막는다` };
      }
    }
    // 내 공격/화공에 순풍을
    if (!bestDir) {
      for (const c of out) {
        if (c.action.type !== 'ATTACK' && c.action.type !== 'FIRE_ATTACK') continue;
        const fl = r.ownFleets.find((f) => f.id === (c.action as { fleetId: string }).fleetId)!;
        const to = c.action.type === 'ATTACK' ? c.action.target : (() => { const rt = r.routes[(c.action as { route: number }).route]!; return rt.a === fl.at ? rt.b : rt.a; })();
        const rt = r.routes.find((x) => (x.a === fl.at && x.b === to) || (x.b === fl.at && x.a === to))!;
        if (windRelation(r.wind, rt, fl.at) === 'favorable') continue;
        const bearing = fl.at === rt.a ? rt.bearing : (rt.bearing + 180) % 360;
        const dir = Math.round(bearing / 60) % 6;
        bestDir = { dir, score: 1.2, why: '아군 공격에 순풍을 부른다' };
        break;
      }
    }
    if (bestDir) add({ type: 'PRAY_WIND', direction: bestDir.dir }, bestDir.score, 'pray', bestDir.why);
    else if (rng.chance(0.08)) add({ type: 'PRAY_WIND', direction: rng.int(0, 5) }, 0.6, 'pray', '바람의 뜻을 묻는다');
  }

  // --- 재야 인재 ---
  if (r.freeTalents.length) {
    const best = r.freeTalents.slice().sort((a, b) => sumStats(b) - sumStats(a))[0]!;
    const cost = Math.round(cfg.characters.talentCostBase + cfg.characters.talentCostPerStat * (best.stats.might + best.stats.wit + best.stats.charm + best.stats.integrity));
    const officers = r.ownCharacters.filter((c) => c.role !== 'lord').length;
    if (res.influence >= cost + 15 && officers < 8) add({ type: 'RECRUIT_TALENT', character: best.id }, 0.9 * (officers < 4 ? 1.8 : 1), 'talent', `재야의 ${best.name}을(를) 등용`);
  }

  // --- 임명: 불안한 사령관 교체, 빈 함대 배치 ---
  const restless = r.ownCharacters.filter((c) => c.mood === 'restless' && c.post?.startsWith('commander:'));
  const steadyIdle = r.ownCharacters.filter((c) => c.role === 'general' && !c.post && c.mood !== 'restless');
  if (restless[0] && steadyIdle[0]) {
    const fleetId = restless[0].post!.split(':')[1]!;
    add({ type: 'APPOINT', character: steadyIdle[0].id, post: 'commander', fleetId }, 1.3, 'appoint', `흔들리는 ${restless[0].name} 대신 ${steadyIdle[0].name}에게 함대를`);
  }
  const idleGen = r.ownCharacters.find((c) => c.role === 'general' && !c.post);
  const ungoverned = front.find((i) => i.kind !== 'capital');
  if (idleGen && ungoverned && !restless.length) add({ type: 'APPOINT', character: idleGen.id, post: 'governor', island: ungoverned.id }, 0.5, 'appoint', `${idleGen.name}을(를) ${ungoverned.name} 총독으로`);

  return out;
}

function sumStats(c: { stats: { might: number; wit: number; charm: number; integrity: number } }): number {
  return c.stats.might + c.stats.wit + c.stats.charm + c.stats.integrity;
}

// ---------- 외교 (조약 행동 + 서신) ----------

function diplomacyCandidates(v: View, ctx: AgentContext): { cands: Candidate[]; letters: Letter[] } {
  const { rng, names } = ctx;
  const r = v.r;
  const me = v.me;
  const P0 = P[ctx.personality];
  const cands: Candidate[] = [];
  const letters: Letter[] = [];
  const alive = FACTIONS.filter((o) => o !== me && r.alive[o]);
  const leader = v.leader();
  const myCount = r.islandCounts[me];
  for (const p of r.proposalsToMe) {
    const o = p.from;
    if (!r.alive[o] || v.treaty(o, p.kind)) continue;
    const dominant = r.islandCounts[o] >= myCount + 4 && o === leader;
    const trust = r.myTrust[o];
    let accept = trust > -40 && !dominant;
    if (p.kind === 'alliance') accept = accept && (leader !== o || alive.length === 2) && trust > -25;
    if (p.kind === 'ceasefire') accept = trust > -60;
    if (!accept) continue;
    const kind = p.kind === 'alliance' ? 'PROPOSE_ALLIANCE' : p.kind === 'nonaggression' ? 'NONAGGRESSION' : p.kind === 'trade' ? 'TRADE' : 'CEASEFIRE';
    cands.push({ action: { type: 'DIPLOMACY', to: o, kind, text: '', secret: false }, score: 1.8 * P0.diplo, tag: 'diplo', why: `${names[o]}의 ${TREATY_KO[p.kind]} 제안 수락` });
  }
  // 2:1 연합: 선두를 견제하기 위해 제3세력과 손잡기
  if (alive.length === 2 && leader !== me) {
    const third = alive.find((o) => o !== leader)!;
    const gap = r.islandCounts[leader] - Math.max(myCount, r.islandCounts[third]);
    if (gap >= 2 && !v.treaty(third, 'alliance') && r.myTrust[third] > -50) {
      cands.push({
        action: { type: 'DIPLOMACY', to: third, kind: 'PROPOSE_ALLIANCE', text: `${names[leader]}의 탐욕이 바다를 삼키기 전에 손을 잡읍시다.`, secret: rng.chance(0.5) },
        score: (1.2 + gap * 0.3) * P0.diplo,
        tag: 'diplo',
        why: `${names[leader]} 견제를 위해 ${names[third]}에 동맹 제안`,
      });
    }
  }
  // 불가침/통상: 당장 싸울 생각 없는 상대와
  for (const o of alive) {
    if (v.atPeace(o) || o === leader) continue;
    const front = r.islands.some((i) => i.owner === me && v.neighbors(i.id).some((n) => v.island(n.to).owner === o));
    if (ctx.personality === 'turtle' || !front) {
      if (r.myTrust[o] > -30 && rng.chance(0.25))
        cands.push({ action: { type: 'DIPLOMACY', to: o, kind: 'NONAGGRESSION', text: '', secret: false }, score: 0.7 * P0.diplo, tag: 'diplo', why: `${names[o]}에 불가침 제안` });
    }
    if (!v.treaty(o, 'trade') && r.myTrust[o] > -20 && rng.chance(ctx.personality === 'turtle' ? 0.25 : 0.1))
      cands.push({ action: { type: 'DIPLOMACY', to: o, kind: 'TRADE', text: '', secret: false }, score: 0.6 * P0.diplo, tag: 'diplo', why: `${names[o]}와(과) 통상` });
  }
  // 동맹이 너무 강해지면 조약 파기 (배신)
  for (const o of alive) {
    if (!v.atPeace(o)) continue;
    const tooStrong = r.islandCounts[o] >= myCount + 3 && r.islandCounts[o] >= 8;
    const lonely = alive.length === 1;
    if ((tooStrong || lonely) && rng.chance(0.35 * P0.betray)) {
      const secret = ctx.personality === 'schemer' && rng.chance(0.6);
      cands.push({ action: { type: 'DIPLOMACY', to: o, kind: 'BREAK_TREATY', text: '', secret }, score: 1.6 * P0.betray, tag: 'betray', why: `커져 버린 ${names[o]}와(과)의 조약을 거둔다${secret ? ' (은밀히)' : ''}` });
    }
  }
  // 수세에 몰리면 휴전
  for (const o of alive) {
    if (v.atPeace(o)) continue;
    if (r.islandCounts[o] >= myCount + 3 && myCount <= 4 && rng.chance(0.4))
      cands.push({ action: { type: 'DIPLOMACY', to: o, kind: 'CEASEFIRE', text: '', secret: false }, score: 1.5, tag: 'diplo', why: `${names[o]}에 휴전을 청한다` });
  }

  // 서신 (AP 없음)
  const L = {
    threat: ['우리의 돛은 이미 당신의 항구를 향하고 있다.', '다음 계절, 당신의 섬에 우리 깃발이 오를 것이다.', '물러서라. 이것이 마지막 경고다.'],
    flatter: ['바다는 넓고, 우리 둘이 나누기에 충분하다.', '당신의 지혜를 존경한다. 함께라면 두려울 것이 없다.', '오래된 원한은 파도에 흘려보냅시다.'],
    warn: ['선두를 달리는 자를 조심하라. 다음은 당신 차례다.', '그들이 당신에 대해 무슨 말을 하는지 들었는가?', '그들의 함대가 움직이고 있다. 우리는 보았다.'],
    lie: ['우리는 당신과 싸울 생각이 없다. 정말로.', '우리 함대는 북쪽으로 향한다. 당신의 바다는 안전하다.', '모든 것은 오해였다.'],
  };
  const nLetters = ctx.personality === 'schemer' ? rng.int(0, 2) : rng.int(0, 1);
  for (let i = 0; i < nLetters; i++) {
    const o = rng.pick(alive.length ? alive : [me]);
    if (o === me) break;
    const kind = o === leader ? (rng.chance(0.5) ? 'threat' : 'lie') : v.atPeace(o) ? (rng.chance(0.6) ? 'flatter' : 'warn') : rng.pick(['threat', 'warn', 'lie'] as const);
    const isPublic = kind === 'threat' && rng.chance(0.4);
    letters.push({ to: isPublic ? 'all' : o, text: pickText(rng, L[kind]), secret: !isPublic });
  }
  return { cands, letters };
}

// ---------- 군주 ----------

export function heuristicLord(report: FactionReport, ctx: AgentContext): LordOutput {
  const v = new View(report, ctx.config);
  const cands = generateCandidates(v, ctx);
  const dip = diplomacyCandidates(v, ctx);
  cands.push(...dip.cands);
  // 모사 조언에 가산점
  for (const adv of ctx.advice ?? []) {
    for (const a of adv.recommendation) {
      const same = cands.find((c) => JSON.stringify(c.action) === JSON.stringify(a));
      if (same) same.score *= 1.25;
    }
  }
  for (const c of cands) c.score *= 0.85 + ctx.rng.next() * 0.3; // 약간의 변덕
  cands.sort((a, b) => b.score - a.score);
  const chosen: Candidate[] = [];
  const usedFleets = new Set<string>();
  const usedTags = new Map<string, number>();
  let budget = { gold: report.resources.gold, influence: report.resources.influence };
  for (const c of cands) {
    if (chosen.length >= report.ap) break; // 유산 modifier(ap_bonus_once_per_10)가 반영된 이번 계절 행동력
    if (c.score < 0.35) break;
    const a = c.action;
    if ('fleetId' in a && a.type !== 'APPOINT') {
      if (usedFleets.has(a.fleetId)) continue;
    }
    const tagCount = usedTags.get(c.tag) ?? 0;
    if ((c.tag === 'spy' || c.tag === 'build' || c.tag === 'diplo') && tagCount >= 1) continue;
    if (c.tag === 'recruit' && tagCount >= 1) continue;
    if (a.type === 'DIPLOMACY' && chosen.some((x) => x.action.type === 'DIPLOMACY' && (x.action as { to: string }).to === a.to)) continue;
    // 대략적 비용 확인
    const cost = roughCost(a, ctx.config, report);
    if (cost.gold > budget.gold || cost.influence > budget.influence) continue;
    budget = { gold: budget.gold - cost.gold, influence: budget.influence - cost.influence };
    if ('fleetId' in a && a.type !== 'APPOINT') usedFleets.add(a.fleetId);
    usedTags.set(c.tag, tagCount + 1);
    chosen.push(c);
  }
  const thought = composeThought(report, ctx, chosen);
  const hidden = chosen.map((c) => c.why).join(' / ') || '관망한다';
  return { decision: { actions: chosen.map((c) => c.action), letters: dip.letters }, thought, hiddenThought: josa(`[${ctx.personality}] ${hidden}`) };
}

function roughCost(a: Action, cfg: Config, r: FactionReport): { gold: number; influence: number } {
  switch (a.type) {
    case 'RECRUIT':
      return { gold: recruitCost(cfg, r.faction, a.amount).gold, influence: 0 };
    case 'HIRE_MERCS':
      return { gold: mercCost(cfg, r.faction, a.amount), influence: 0 };
    case 'BUILD':
      return { gold: a.kind === 'fireship' ? cfg.economy.fireshipCost : cfg.economy.buildCost, influence: 0 };
    case 'ESPIONAGE':
      return cfg.espionage.cost[a.op];
    case 'PRAY_WIND':
      return { gold: 0, influence: cfg.pray.cost };
    case 'RECRUIT_TALENT': {
      const t = r.freeTalents.find((x) => x.id === a.character);
      return { gold: 0, influence: t ? Math.round(cfg.characters.talentCostBase + cfg.characters.talentCostPerStat * sumStats(t)) : 999 };
    }
    default:
      return { gold: 0, influence: 0 };
  }
}

function composeThought(r: FactionReport, ctx: AgentContext, chosen: Candidate[]): string {
  const leader = FACTIONS.filter((f) => r.alive[f]).sort((a, b) => r.islandCounts[b] - r.islandCounts[a])[0]!;
  const lead = leader === r.faction ? '바다의 주도권은 우리 손에 있다.' : `${ctx.names[leader]}이(가) 가장 크다.`;
  const main = chosen[0]?.why ?? '지금은 숨을 고른다';
  const tone = { aggressive: '망설임은 패배다.', schemer: '칼보다 말이 먼저다.', turtle: '성벽이 곧 미래다.' }[ctx.personality];
  return josa(`${lead} ${main}. ${tone}`);
}

// ---------- 모사 ----------

const GOAL_BIAS: Record<SecretGoal, Partial<Record<string, number>>> = {
  seize_throne: { attack: 1.4, betray: 1.5, recruit: 0.7 },
  revenge: { attack: 1.3, spy: 1.4, assassinate: 2 },
  wealth: { build: 1.6, diplo: 1.2, mercs: 0.6 },
  peace: { diplo: 1.8, attack: 0.6, betray: 0.3 },
  glory: { attack: 1.6, fire: 1.6 },
  faith: { pray: 2, spy: 1.2 },
  protect_homeland: { recruit: 1.4, build: 1.3, attack: 0.8 },
};

const AGENDA: Partial<Record<SecretGoal, string[]>> = {
  seize_throne: ['군주가 무리한 원정으로 힘을 잃으면, 그 자리는 비게 된다.', '전선이 길어질수록 수도는 비고, 기회는 내 것이 된다.'],
  revenge: ['저들에게 진 빚은 피로 갚는다. 군주의 뜻과는 상관없다.'],
  wealth: ['평화가 길수록 내 창고도 찬다.', '시장이 커지면 내 몫도 커진다.'],
  peace: ['이 전쟁은 누구도 이기지 못한다. 칼을 거두게 해야 한다.'],
  glory: ['역사에 남을 한 번의 전투면 충분하다.'],
  faith: ['바람의 뜻이 군주의 뜻보다 앞선다.'],
};

export function heuristicAdvisor(
  report: FactionReport,
  ctx: AgentContext,
  self: { id: string; name: string; secretGoal: SecretGoal; wit: number },
): AdvisorOutput {
  const v = new View(report, ctx.config);
  const bias = GOAL_BIAS[self.secretGoal];
  const cands = generateCandidates(v, ctx, bias);
  cands.push(...diplomacyCandidates(v, ctx).cands.map((c) => ({ ...c, score: c.score * (bias[c.tag] ?? 1) })));
  // 지모가 낮으면 판단이 흐리다
  for (const c of cands) c.score *= 1 + (ctx.rng.next() - 0.5) * (1.2 - self.wit * 0.1);
  cands.sort((a, b) => b.score - a.score);
  const picks: Candidate[] = [];
  for (const c of cands) {
    if (picks.length >= 2) break;
    if (picks.some((p) => p.tag === c.tag)) continue;
    picks.push(c);
  }
  const distorted = (AGENDA[self.secretGoal] && ctx.rng.chance(0.45)) || false;
  const rationale = josa(picks.length ? picks.map((p) => p.why).join('. 그리고 ') + '.' : '지금은 움직일 때가 아닙니다.');
  return {
    agentId: self.id,
    name: self.name,
    recommendation: picks.map((p) => p.action),
    rationale,
    hiddenAgenda: distorted ? ctx.rng.pick(AGENDA[self.secretGoal]!) : undefined,
  };
}

