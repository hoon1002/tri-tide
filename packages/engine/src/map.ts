import type { Config } from './config.js';
import { Rng } from './rng.js';
import type { FactionId, Island, IslandKind, Route } from './state.js';
import { FACTIONS } from './state.js';

export const MAP_W = 1000;
export const MAP_H = 700;

export interface Pt {
  x: number;
  y: number;
}

/** 다트 던지기 방식 푸아송 디스크. 정확히 n개가 나올 때까지 반경을 줄인다. */
export function poissonDisk(rng: Rng, n: number, w = MAP_W, h = MAP_H, margin = 60): Pt[] {
  let r = Math.sqrt((w * h) / n) * 0.78;
  for (let attempt = 0; attempt < 40; attempt++) {
    const pts: Pt[] = [];
    for (let k = 0; k < 4000 && pts.length < n; k++) {
      const p = { x: rng.range(margin, w - margin), y: rng.range(margin, h - margin) };
      if (pts.every((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 >= r * r)) pts.push(p);
    }
    if (pts.length === n) return pts;
    r *= 0.93;
  }
  throw new Error('poissonDisk failed');
}

interface Tri {
  a: number;
  b: number;
  c: number;
  cx: number;
  cy: number;
  r2: number;
}

function circum(p: Pt[], a: number, b: number, c: number): Tri {
  const A = p[a]!, B = p[b]!, C = p[c]!;
  const d = 2 * (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y));
  const a2 = A.x * A.x + A.y * A.y, b2 = B.x * B.x + B.y * B.y, c2 = C.x * C.x + C.y * C.y;
  const cx = (a2 * (B.y - C.y) + b2 * (C.y - A.y) + c2 * (A.y - B.y)) / d;
  const cy = (a2 * (C.x - B.x) + b2 * (A.x - C.x) + c2 * (B.x - A.x)) / d;
  return { a, b, c, cx, cy, r2: (A.x - cx) ** 2 + (A.y - cy) ** 2 };
}

/** Bowyer–Watson 들로네 삼각분할. 간선 목록 [i, j] (i<j) 반환 */
export function delaunayEdges(points: Pt[]): [number, number][] {
  const p = points.slice();
  const n = p.length;
  const big = 1e5;
  p.push({ x: -big, y: -big }, { x: big * 2, y: -big }, { x: 0, y: big * 2 });
  let tris: Tri[] = [circum(p, n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const pt = p[i]!;
    const bad: Tri[] = [];
    const keep: Tri[] = [];
    for (const t of tris) ((pt.x - t.cx) ** 2 + (pt.y - t.cy) ** 2 < t.r2 ? bad : keep).push(t);
    const edgeCount = new Map<string, [number, number]>();
    const cnt = new Map<string, number>();
    for (const t of bad) {
      for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as [number, number][]) {
        const k = u < v ? `${u},${v}` : `${v},${u}`;
        edgeCount.set(k, [u, v]);
        cnt.set(k, (cnt.get(k) ?? 0) + 1);
      }
    }
    tris = keep;
    for (const [k, [u, v]] of edgeCount) if (cnt.get(k) === 1) tris.push(circum(p, u, v, i));
  }
  const set = new Set<string>();
  const out: [number, number][] = [];
  for (const t of tris) {
    for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as [number, number][]) {
      if (u >= n || v >= n) continue;
      const [x, y] = u < v ? [u, v] : [v, u];
      const k = `${x},${y}`;
      if (!set.has(k)) {
        set.add(k);
        out.push([x, y]);
      }
    }
  }
  return out;
}

export function isConnected(n: number, edges: [number, number][]): boolean {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) {
    adj[a]!.push(b);
    adj[b]!.push(a);
  }
  const seen = new Set([0]);
  const q = [0];
  while (q.length) {
    const x = q.pop()!;
    for (const y of adj[x]!) if (!seen.has(y)) (seen.add(y), q.push(y));
  }
  return seen.size === n;
}

/** 긴 간선부터 솎아내 차수 2~4, 목표 간선 수에 맞춘다. 연결성은 항상 유지. */
export function pruneEdges(points: Pt[], edges: [number, number][], target: number): [number, number][] {
  const n = points.length;
  const len = (e: [number, number]) => Math.hypot(points[e[0]]!.x - points[e[1]]!.x, points[e[0]]!.y - points[e[1]]!.y);
  let cur = edges.slice().sort((a, b) => len(b) - len(a));
  const deg = () => {
    const d = new Array<number>(n).fill(0);
    for (const [a, b] of cur) (d[a]!++, d[b]!++);
    return d;
  };
  const tryRemove = (pred: (e: [number, number], d: number[]) => boolean) => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of cur) {
        const d = deg();
        if (!pred(e, d)) continue;
        if (d[e[0]]! <= 2 || d[e[1]]! <= 2) continue;
        const next = cur.filter((x) => x !== e);
        if (!isConnected(n, next)) continue;
        cur = next;
        changed = true;
        break;
      }
    }
  };
  // 1) 차수 > 4 해소 (긴 간선 우선)
  tryRemove((e, d) => d[e[0]]! > 4 || d[e[1]]! > 4);
  // 2) 목표 간선 수까지 긴 간선 제거
  tryRemove(() => cur.length > target);
  return cur.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

export function bearingDeg(a: Pt, b: Pt): number {
  const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function routeLength(d: number): number {
  return d < 190 ? 1 : d < 290 ? 2 : 3;
}

export interface GeneratedMap {
  islands: Island[];
  routes: Route[];
  capitals: Record<FactionId, number>;
}

const NEUTRAL_KINDS: IslandKind[] = ['port', 'fortress', 'farmland', 'shrine', 'market', 'reef'];

export function generateMap(rng: Rng, cfg: Config, names: string[]): GeneratedMap {
  const n = cfg.islands;
  for (let attempt = 0; attempt < 30; attempt++) {
    const pts = poissonDisk(rng, n);
    const del = delaunayEdges(pts);
    const target = rng.int(28, 34);
    const edges = pruneEdges(pts, del, target);
    if (!isConnected(n, edges)) continue;
    const degOk = (() => {
      const d = new Array<number>(n).fill(0);
      for (const [a, b] of edges) (d[a]!++, d[b]!++);
      return d.every((x) => x >= 2 && x <= 4);
    })();
    if (!degOk || edges.length < 26) continue;
    return buildMap(rng, cfg, pts, edges, names);
  }
  throw new Error('map generation failed');
}

export function buildMap(rng: Rng, cfg: Config, pts: Pt[], edges: [number, number][], names: string[]): GeneratedMap {
  const n = pts.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) (adj[a]!.push(b), adj[b]!.push(a));

  // 세 수도: 삼각형 꼭짓점 방향의 앵커에 가장 가까운 섬
  const anchors: Pt[] = [
    { x: MAP_W / 2, y: 40 },
    { x: 60, y: MAP_H - 40 },
    { x: MAP_W - 60, y: MAP_H - 40 },
  ];
  rng.shuffle(anchors);
  const capitals = {} as Record<FactionId, number>;
  const taken = new Set<number>();
  FACTIONS.forEach((f, k) => {
    const an = anchors[k]!;
    let best = -1, bd = Infinity;
    pts.forEach((p, i) => {
      if (taken.has(i)) return;
      const d = (p.x - an.x) ** 2 + (p.y - an.y) ** 2;
      if (d < bd) (bd = d, (best = i));
    });
    capitals[f] = best;
    taken.add(best);
  });

  // 그래프 거리 기반 라운드로빈 확장
  const hops = (src: number) => {
    const dist = new Array<number>(n).fill(Infinity);
    dist[src] = 0;
    const q = [src];
    while (q.length) {
      const x = q.shift()!;
      for (const y of adj[x]!) if (dist[y] === Infinity) (dist[y] = dist[x]! + 1, q.push(y));
    }
    return dist;
  };
  const owner: (FactionId | null)[] = new Array(n).fill(null);
  for (const f of FACTIONS) owner[capitals[f]] = f;
  const hopFrom = Object.fromEntries(FACTIONS.map((f) => [f, hops(capitals[f])])) as Record<FactionId, number[]>;
  for (let round = 1; round < cfg.startIslandsPerFaction; round++) {
    for (const f of FACTIONS) {
      let best = -1, bk = Infinity;
      for (let i = 0; i < n; i++) {
        if (owner[i] !== null) continue;
        const cp = pts[capitals[f]]!;
        const k = hopFrom[f][i]! * 1000 + Math.hypot(pts[i]!.x - cp.x, pts[i]!.y - cp.y);
        if (k < bk) (bk = k, (best = i));
      }
      if (best >= 0) owner[best] = f;
    }
  }

  const nameList = rng.shuffle(names.slice());
  const islands: Island[] = pts.map((p, i) => {
    const isCap = Object.values(capitals).includes(i);
    return {
      id: i,
      name: nameList[i % nameList.length] ?? `Isle ${i}`,
      x: Math.round(p.x),
      y: Math.round(p.y),
      owner: owner[i] ?? null,
      kind: isCap ? 'capital' : 'reef',
      buildings: [],
      garrison: 0,
      defense: 0,
      unrest: 0,
      governor: null,
    };
  });

  // 섬 종류: 각 세력 시작 섬엔 농지/시장 하나씩 보장
  for (const f of FACTIONS) {
    const mine = islands.filter((i) => i.owner === f && i.kind !== 'capital');
    const kinds: IslandKind[] = rng.shuffle(['farmland', 'market', rng.pick(['port', 'shrine', 'fortress'] as IslandKind[])]);
    mine.forEach((isl, k) => (isl.kind = kinds[k % kinds.length]!));
  }
  for (const isl of islands) if (isl.owner === null) isl.kind = rng.pick(NEUTRAL_KINDS);

  for (const isl of islands) {
    if (isl.kind === 'capital') isl.buildings = ['port', 'market'];
    else if (isl.kind !== 'reef') isl.buildings = [isl.kind as Exclude<IslandKind, 'capital' | 'reef'>];
    isl.defense = (isl.kind === 'capital' ? cfg.start.capitalDefense : 0) + (isl.kind === 'reef' ? 1 : 0) + isl.buildings.filter((b) => b === 'fortress').length;
    isl.garrison =
      isl.kind === 'capital' ? cfg.start.capitalGarrison : isl.owner ? cfg.start.garrison : rng.int(cfg.start.neutralGarrison[0], cfg.start.neutralGarrison[1]);
  }

  const routes: Route[] = edges.map(([a, b], id) => {
    const pa = pts[a]!, pb = pts[b]!;
    return {
      id,
      a,
      b,
      length: routeLength(Math.hypot(pa.x - pb.x, pa.y - pb.y)),
      bearing: Math.round(bearingDeg(pa, pb)),
      blockedUntil: 0,
    };
  });
  return { islands, routes, capitals };
}
