import { useEffect, useMemo, useRef, useState } from 'react';
import type { CFleet, CState, FactionId, GEvent, LogSkin, SeasonLog, View } from '../lib/data';
import { FACTIONS, alliesOf, islandPath, islandRadius, routeWind, visibleFleets, visibleSet } from '../lib/data';
import { FlameGlyph, KindGlyph, ShipGlyph } from './Icons';

const W = 1000;
const H = 700;
// 지도 내용은 1000x700, 좌우 여백에 나침반과 카르투슈를 둔다
const VB0 = { x: -150, y: -12, w: 1300, h: 724 };

/** 컨테이너 비율에 맞춰 바다(viewBox)를 위아래/좌우로 늘린다: 레터박스 없이 꽉 차게 */
// 섬 높이(절벽 두께, px). 수도가 가장 높고 암초는 낮다
function islandHeight(kind: string): number {
  return kind === 'capital' ? 12 : kind === 'fortress' ? 10 : kind === 'reef' ? 4 : 7;
}
// 아래(어두운 바닥)부터 위(밝은 절벽 윗단)까지 색을 보간한 층
function cliffLayers(h: number): [number, string][] {
  const out: [number, string][] = [];
  const n = Math.max(2, Math.round(h / 1.5));
  for (let k = n; k >= 1; k--) {
    const t = k / n; // 1 = 바닥
    const c = (a: number, b: number) => Math.round(a + (b - a) * t);
    out.push([+(h * t).toFixed(1), `rgb(${c(122, 52)},${c(100, 40)},${c(70, 28)})`]);
  }
  return out;
}

function useFitViewBox(ref: React.RefObject<SVGSVGElement | null>) {
  const [vb, setVb] = useState(VB0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e!.contentRect;
      if (!width || !height) return;
      const aspect = width / height;
      const base = VB0.w / VB0.h;
      if (aspect < base) {
        const h = VB0.w / aspect;
        setVb({ ...VB0, y: VB0.y - (h - VB0.h) / 2, h });
      } else {
        const w = VB0.h * aspect;
        setVb({ ...VB0, x: VB0.x - (w - VB0.w) / 2, w });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return vb;
}

interface Props {
  log: SeasonLog;
  skin: LogSkin;
  idx: number;
  prevIdx: number;
  view: View;
  /** 신의 시점에서 겹쳐 볼 세력의 소문 */
  lens: FactionId | null;
  durationMs: number;
  selectedIsland: number | null;
  onSelectIsland: (id: number | null) => void;
}

type Pt = { x: number; y: number };

function fleetRestPositions(log: SeasonLog, st: CState): Map<string, Pt & { dir: number }> {
  const out = new Map<string, Pt & { dir: number }>();
  const byIsland = new Map<number, CFleet[]>();
  for (const f of st.fleets) {
    if (f.transit) {
      const a = log.map.islands[f.transit.from]!, b = log.map.islands[f.transit.to]!;
      const q = 1 / (f.transit.eta + 1);
      out.set(f.id, { x: a.x + (b.x - a.x) * q, y: a.y + (b.y - a.y) * q - 4, dir: b.x >= a.x ? 1 : -1 });
    } else {
      const arr = byIsland.get(f.at) ?? [];
      arr.push(f);
      byIsland.set(f.at, arr);
    }
  }
  for (const [id, arr] of byIsland) {
    const isl = log.map.islands[id]!;
    const r = islandRadius(isl.kind) + 15;
    arr.sort((a, b) => a.id.localeCompare(b.id));
    arr.forEach((f, k) => {
      const ang = (-150 + k * 42) * (Math.PI / 180);
      out.set(f.id, { x: isl.x + Math.cos(ang) * r, y: isl.y + Math.sin(ang) * r, dir: Math.cos(ang) >= 0 ? 1 : -1 });
    });
  }
  return out;
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export function MapView({ log, skin, idx, prevIdx, view, lens, durationMs, selectedIsland, onSelectIsland }: Props) {
  const turn = log.turns[idx]!;
  const st = turn.state;
  const prev = prevIdx >= 0 ? log.turns[prevIdx]!.state : null;
  const factionColor = (f: FactionId | null | undefined) => (f ? skin.factions[f].color : '#9a8f78');

  // ---- 애니메이션 진행도 (턴이 1칸 바뀔 때만 보간) ----
  const [p, setP] = useState(1);
  const raf = useRef(0);
  const animate = prev !== null && Math.abs(idx - prevIdx) === 1;
  useEffect(() => {
    if (!animate) {
      setP(1);
      return;
    }
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / durationMs);
      setP(k);
      if (k < 1) raf.current = requestAnimationFrame(tick);
    };
    setP(0);
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [idx, prevIdx, animate, durationMs]);

  const vis = visibleSet(st, view);
  const curPos = useMemo(() => fleetRestPositions(log, st), [log, st]);
  const prevPos = useMemo(() => (prev ? fleetRestPositions(log, prev) : new Map()), [log, prev]);

  const bounces = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of turn.events) if (e.type === 'BATTLE' && e.fleet && e.island !== undefined && (e.detail?.outcome === 'repelled' || e.detail?.outcome === 'stalemate')) m.set(e.fleet, e.island);
    return m;
  }, [turn]);

  const curFleets = visibleFleets(st, view);
  const prevFleets = prev ? visibleFleets(prev, view) : [];
  const curIds = new Set(curFleets.map((f) => f.id));
  const vanished = animate ? prevFleets.filter((f) => !curIds.has(f.id)) : [];

  const e = ease(p);
  const fleetXY = (f: CFleet): Pt & { dir: number } => {
    const c = curPos.get(f.id)!;
    const o = prevPos.get(f.id);
    if (!animate || !o) return c;
    const b = bounces.get(f.id);
    if (b !== undefined) {
      const isl = log.map.islands[b]!;
      const tip = { x: o.x + (isl.x - o.x) * 0.72, y: o.y + (isl.y - o.y) * 0.72 };
      if (p < 0.5) {
        const k = ease(p * 2);
        return { x: o.x + (tip.x - o.x) * k, y: o.y + (tip.y - o.y) * k, dir: isl.x >= o.x ? 1 : -1 };
      }
      const k = ease((p - 0.5) * 2);
      return { x: tip.x + (c.x - tip.x) * k, y: tip.y + (c.y - tip.y) * k, dir: c.x >= tip.x ? 1 : -1 };
    }
    return { x: o.x + (c.x - o.x) * e, y: o.y + (c.y - o.y) * e, dir: Math.abs(c.x - o.x) > 2 ? (c.x >= o.x ? 1 : -1) : c.dir };
  };

  // ---- 소문(유령 함대) ----
  const rumorOwner: FactionId | null = view === 'god' ? lens : view;
  const rumors = rumorOwner ? st.rumors[rumorOwner].filter((r) => r.what === 'fleet') : [];
  const garrisonRumor = (id: number) => (view === 'god' ? undefined : st.rumors[view].find((r) => r.what === 'garrison' && r.where === id));

  const windDeg = turn.wind * 60;
  const svgRef = useRef<SVGSVGElement>(null);
  const VB = useFitViewBox(svgRef);
  const prevOwner = (id: number) => (prev ? prev.islands[id]!.owner : st.islands[id]!.owner);

  return (
    <svg ref={svgRef} className="map" viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`} preserveAspectRatio="xMidYMid meet" onClick={() => onSelectIsland(null)}>
      <defs>
        <radialGradient id="sea" cx="50%" cy="45%" r="75%">
          <stop offset="0%" stopColor="#173250" />
          <stop offset="55%" stopColor={skin.sea} />
          <stop offset="100%" stopColor="#060d17" />
        </radialGradient>
        <pattern id="waves" width="60" height="26" patternUnits="userSpaceOnUse">
          <path d="M0,13 q7.5,-6 15,0 t15,0 t15,0 t15,0" fill="none" stroke="#9fc3e0" strokeOpacity="0.05" strokeWidth="1" />
        </pattern>
        <filter id="paper" x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="7" result="noise" />
          <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.27  0 0 0 0 0.16  0 0 0 0.55 0" result="grain" />
          <feComposite in="grain" in2="SourceGraphic" operator="in" result="g2" />
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="g2" />
          </feMerge>
        </filter>
        <filter id="fog" x="-50%" y="-50%" width="200%" height="200%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="3" />
          <feColorMatrix type="matrix" values="0 0 0 0 0.75  0 0 0 0 0.8  0 0 0 0 0.86  0 0 0 0.9 0" />
          <feComposite in2="SourceGraphic" operator="in" />
          <feGaussianBlur stdDeviation="2.5" />
        </filter>
        <filter id="glow" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <filter id="halo">
          <feMorphology operator="dilate" radius="2" in="SourceAlpha" result="d" />
          <feFlood floodColor="#0b1624" floodOpacity="0.85" />
          <feComposite in2="d" operator="in" result="h" />
          <feMerge>
            <feMergeNode in="h" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        {/* 입체감: 섬 그림자, 얕은 여울, 상면 음영(좌상단 광원), 너울 */}
        <filter id="castShadow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <radialGradient id="shoal">
          <stop offset="55%" stopColor="#5fb3b0" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#5fb3b0" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="relief" cx="34%" cy="28%" r="80%">
          <stop offset="0%" stopColor="#fff8e6" stopOpacity="0.42" />
          <stop offset="45%" stopColor="#fff8e6" stopOpacity="0" />
          <stop offset="78%" stopColor="#1c1208" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#1c1208" stopOpacity="0.38" />
        </radialGradient>
        <radialGradient id="sun" cx="22%" cy="12%" r="70%">
          <stop offset="0%" stopColor="#bfe3ff" stopOpacity="0.10" />
          <stop offset="100%" stopColor="#bfe3ff" stopOpacity="0" />
        </radialGradient>
        <pattern id="swell" width="120" height="44" patternUnits="userSpaceOnUse">
          <path d="M0,22 q15,-10 30,0 t30,0 t30,0 t30,0" fill="none" stroke="#a9d2ef" strokeOpacity="0.06" strokeWidth="1.6" />
          <path d="M-60,44 q15,-10 30,0 t30,0 t30,0 t30,0 t30,0 t30,0" fill="none" stroke="#a9d2ef" strokeOpacity="0.035" strokeWidth="1.2" />
        </pattern>
        <marker id="chev" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M1,1 L7,5 L1,9" fill="none" stroke="#86d8c9" strokeWidth="1.8" />
        </marker>
      </defs>

      {/* 바다, 물결, 경위선, 테두리 */}
      <rect x={VB.x} y={VB.y} width={VB.w} height={VB.h} fill="url(#sea)" />
      <rect x={VB.x} y={VB.y} width={VB.w} height={VB.h} fill="url(#waves)" />
      <g className="swell">
        <rect x={VB.x - 120} y={VB.y - 44} width={VB.w + 240} height={VB.h + 88} fill="url(#swell)" />
      </g>
      <rect x={VB.x} y={VB.y} width={VB.w} height={VB.h} fill="url(#sun)" pointerEvents="none" />
      {/* 섬 그림자는 항로보다 아래 깔린다 */}
      <g className="shadows">
        {log.map.islands.map((b) => (
          <path key={b.id} d={islandPath(b.id, b.x, b.y, islandRadius(b.kind))} transform={`translate(${9 + islandHeight(b.kind)},${12 + islandHeight(b.kind)})`} filter="url(#castShadow)" />
        ))}
      </g>
      <g className="graticule">
        {Array.from({ length: 13 }, (_, i) => (
          <line key={`v${i}`} x1={-100 + i * 100} y1={VB.y + 14} x2={-100 + i * 100} y2={VB.y + VB.h - 14} />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <line key={`h${i}`} x1={VB.x + 14} y1={(i + 1) * 100} x2={VB.x + VB.w - 14} y2={(i + 1) * 100} />
        ))}
      </g>
      <g className="neatline">
        <rect x={VB.x + 8} y={VB.y + 8} width={VB.w - 16} height={VB.h - 16} />
        <rect x={VB.x + 14} y={VB.y + 14} width={VB.w - 28} height={VB.h - 28} />
        {Array.from({ length: Math.floor((VB.w - 28) / 20) }, (_, i) => (
          <rect key={`t${i}`} x={VB.x + 14 + i * 20} y={VB.y + 8} width={10} height={6} className="tick-b" />
        ))}
        {Array.from({ length: Math.floor((VB.w - 28) / 20) }, (_, i) => (
          <rect key={`b${i}`} x={VB.x + 24 + i * 20} y={VB.y + VB.h - 14} width={10} height={6} className="tick-b" />
        ))}
      </g>

      {/* 항로 */}
      <g className="routes">
        {log.map.routes.map((r) => {
          const a = log.map.islands[r.a]!, b = log.map.islands[r.b]!;
          const blocked = st.blockedRoutes.includes(r.id);
          const w = routeWind(turn.wind, r.bearing);
          const [s, t] = w === 'ba' ? [b, a] : [a, b];
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          return (
            <g key={r.id} className={`route ${blocked ? 'blocked' : ''} ${w !== 'none' ? 'windy' : ''}`}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              {w !== 'none' && !blocked && (
                <>
                  <path className="favor" d={`M${s.x + (t.x - s.x) * 0.38},${s.y + (t.y - s.y) * 0.38} L${s.x + (t.x - s.x) * 0.42},${s.y + (t.y - s.y) * 0.42}`} markerEnd="url(#chev)" />
                  <path className="favor" d={`M${s.x + (t.x - s.x) * 0.58},${s.y + (t.y - s.y) * 0.58} L${s.x + (t.x - s.x) * 0.62},${s.y + (t.y - s.y) * 0.62}`} markerEnd="url(#chev)" />
                </>
              )}
              {r.length > 1 && !blocked && (
                <text x={mid.x} y={mid.y - 5} className="route-len">
                  {'·'.repeat(r.length)}
                </text>
              )}
              {blocked && (
                <g transform={`translate(${mid.x},${mid.y})`} className="storm">
                  <circle r={9} />
                  <path d="M-4,-4 L4,4 M4,-4 L-4,4" />
                </g>
              )}
            </g>
          );
        })}
      </g>

      {/* 섬 */}
      <g className="islands">
        {log.map.islands.map((base) => {
          const isl = st.islands[base.id]!;
          const r = islandRadius(base.kind);
          const seen = !vis || vis.has(base.id);
          const color = factionColor(isl.owner);
          const flipped = animate && prevOwner(base.id) !== isl.owner;
          const capitalOf = FACTIONS.find((f) => log.map.capitals[f] === base.id);
          const g = garrisonRumor(base.id);
          const garrisonText = seen ? Math.round(isl.garrison) : g ? `≈${g.claimedStrength}` : '?';
          const sel = selectedIsland === base.id;
          const H = islandHeight(base.kind);
          const top = islandPath(base.id, base.x, base.y, r);
          return (
            <g
              key={base.id}
              className={`island ${seen ? '' : 'fogged'} ${flipped ? 'flipped' : ''} ${sel ? 'selected' : ''}`}
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectIsland(sel ? null : base.id);
              }}
            >
              <path className="shoal" d={islandPath(base.id, base.x, base.y + H, r, 14)} fill="url(#shoal)" />
              <path className="ripple r2" d={islandPath(base.id, base.x, base.y + H, r, 11)} />
              <path className="ripple r1" d={islandPath(base.id, base.x, base.y + H, r, 5)} />
              {/* 절벽: 섬 윤곽을 아래로 겹쳐 쌓아 높이를 만든다 */}
              {cliffLayers(H).map(([dy, fill]) => (
                <path key={dy} className="cliff" d={top} transform={`translate(0,${dy})`} fill={fill} />
              ))}
              {isl.owner && <path className="cliff-tint" d={top} transform={`translate(0,${H * 0.5})`} fill={color} />}
              <path className="land" d={top} fill={skin.land} filter="url(#paper)" />
              <path className="tint" d={top} fill={color} fillOpacity={isl.owner ? 0.36 : 0} />
              {base.kind !== 'reef' && <path className="contour" d={islandPath(base.id + 3, base.x - r * 0.08, base.y - r * 0.1, r * 0.6)} />}
              <path className="relief" d={top} fill="url(#relief)" />
              <path className="coast" d={islandPath(base.id, base.x, base.y, r - 2.5)} stroke={isl.owner ? color : '#6d6150'} strokeWidth={isl.owner ? 3.2 : 1.2} />
              {capitalOf && <circle className="capital-ring" cx={base.x} cy={base.y} r={r + 3} stroke={skin.factions[capitalOf].color} />}
              <g transform={`translate(${base.x},${base.y - 3})`}>
                <KindGlyph kind={base.kind} size={base.kind === 'capital' ? 13 : 10} />
              </g>
              <g transform={`translate(${base.x},${base.y + 10})`} className="garrison">
                <text>{garrisonText}</text>
              </g>
              {isl.defense > 0 && (
                <g transform={`translate(${base.x + r - 2},${base.y - r + 4})`} className="def">
                  <path d="M-5,-5 L5,-5 L5,1 Q5,5 0,7 Q-5,5 -5,1 Z" />
                  <text y={2.5}>{isl.defense}</text>
                </g>
              )}
              {seen && isl.buildings.length > 0 && (
                <g transform={`translate(${base.x - (isl.buildings.length - 1) * 5},${base.y + r + H * 0.6 + 3})`}>
                  {isl.buildings.map((b, k) => (
                    <circle key={k} cx={k * 10} cy={0} r={2.6} className={`bld bld-${b}`} />
                  ))}
                </g>
              )}
              <text className="iname" x={base.x} y={base.y + r + H * 0.6 + 17} filter="url(#halo)">
                {base.name}
              </text>
              {!seen && <path className="fog" d={islandPath(base.id + 50, base.x, base.y, r + 16)} filter="url(#fog)" />}
            </g>
          );
        })}
      </g>

      {/* 이번 턴 사건 효과 */}
      <g className="effects" key={`fx-${idx}`}>
        {turn.events.map((ev, k) => (
          <EventFx key={k} ev={ev} log={log} prev={prev} skin={skin} visible={!vis || ev.public || (ev.island !== undefined && vis.has(ev.island))} />
        ))}
      </g>

      {/* 유령 함대 (소문) */}
      <g className="ghosts">
        {rumors.map((r, k) => {
          const isl = log.map.islands[r.where]!;
          const ang = ((k * 67) % 360) * (Math.PI / 180);
          const rad = islandRadius(isl.kind) + 30;
          const x = isl.x + Math.cos(ang) * rad;
          const y = isl.y + Math.sin(ang) * rad * 0.8;
          const col = factionColor(r.owner);
          const lensMode = view === 'god';
          return (
            <g key={r.id} transform={`translate(${x},${y})`} className={`ghost ${lensMode && !r.real ? 'false' : ''}`}>
              <ShipGlyph color={col} ghost scale={0.95} />
              <text y={20} className="ghost-label">
                {lensMode ? (r.real ? `소문 ${r.claimedStrength} · 실제 ${r.actual}` : `소문 ${r.claimedStrength} · 거짓`) : `≈${r.claimedStrength}?`}
              </text>
            </g>
          );
        })}
      </g>

      {/* 함대 */}
      <g className="fleets">
        {vanished.map((f) => {
          const o = prevPos.get(f.id);
          if (!o) return null;
          return (
            <g key={`v-${f.id}`} transform={`translate(${o.x},${o.y})`} opacity={1 - e} className="fleet">
              <ShipGlyph color={factionColor(f.owner)} scale={0.9 + Math.min(0.6, f.strength / 120)} flip={o.dir < 0} />
            </g>
          );
        })}
        {curFleets.map((f) => {
          const pos = fleetXY(f);
          const fresh = animate && !prevPos.has(f.id);
          const own = view !== 'god' && alliesOf(st, view).includes(f.owner);
          return (
            <g key={f.id} transform={`translate(${pos.x},${pos.y})`} className={`fleet ${f.transit ? 'sailing' : ''}`} opacity={fresh ? e : 1}>
              <ellipse className="ship-shadow" cx={4} cy={10} rx={13} ry={3.4} />
              <ShipGlyph color={factionColor(f.owner)} scale={0.9 + Math.min(0.6, f.strength / 120)} flip={pos.dir < 0} />
              {f.fireships > 0 && (
                <g transform="translate(12,-12)">
                  <FlameGlyph size={1.1} />
                </g>
              )}
              <text className="fleet-str" y={19}>
                {view === 'god' || own ? Math.round(f.strength) : `~${Math.round(f.strength)}`}
              </text>
            </g>
          );
        })}
      </g>

      {/* 나침반 + 바람 */}
      <g className="compass" transform={`translate(${W + 72},96)`}>
        <circle r={58} className="c-outer" />
        <circle r={46} className="c-inner" />
        {Array.from({ length: 6 }, (_, d) => {
          const a = (d * 60 * Math.PI) / 180;
          return (
            <g key={d}>
              <line x1={Math.cos(a) * 46} y1={Math.sin(a) * 46} x2={Math.cos(a) * 58} y2={Math.sin(a) * 58} className={d === turn.wind ? 'tick on' : 'tick'} />
            </g>
          );
        })}
        <path d="M0,-40 L5,0 L0,40 L-5,0 Z" className="rose" />
        <path d="M-40,0 L0,5 L40,0 L0,-5 Z" className="rose" />
        <text y={-47} className="north">
          N
        </text>
        <g className="wind-arrow" style={{ transform: `rotate(${windDeg}deg)` }}>
          <path d="M-30,0 L24,0" />
          <path d="M24,0 L14,-7 M24,0 L14,7" />
          <path d="M-30,0 L-36,-6 M-30,0 L-36,6 M-24,0 L-30,-6 M-24,0 L-30,6" />
        </g>
        <text y={80} className="wind-label">
          {skin.environment.directionLabels[turn.wind]}
        </text>
        <text y={97} className="wind-sub">
          {skin.environment.name}
        </text>
      </g>

      {/* 카르투슈 */}
      <g className="cartouche" transform="translate(-132,560)">
        <rect width={118} height={124} rx={3} />
        <rect x={4} y={4} width={110} height={116} rx={2} className="inner" />
        <text x={59} y={34} className="c-title">
          {skin.packName}
        </text>
        <line x1={24} x2={94} y1={46} y2={46} className="c-rule" />
        <text x={59} y={70} className="c-year">
          {turn.year}년
        </text>
        <text x={59} y={90} className="c-sub">
          {turn.seasonName}
        </text>
        <text x={59} y={108} className="c-sub small">
          제{turn.turn}계절
        </text>
      </g>
    </svg>
  );
}

function EventFx({ ev, log, prev, skin, visible }: { ev: GEvent; log: SeasonLog; prev: CState | null; skin: LogSkin; visible: boolean }) {
  if (!visible) return null;
  const at = (id?: number) => (id !== undefined ? log.map.islands[id] : undefined);
  const col = (f?: FactionId) => (f ? skin.factions[f].color : '#E8DCC0');
  switch (ev.type) {
    case 'BATTLE': {
      const i = at(ev.island);
      if (!i) return null;
      return (
        <g transform={`translate(${i.x},${i.y})`}>
          <circle className="fx-ring" r={20} stroke={col(ev.actor)} />
          <circle className="fx-ring delay" r={20} stroke="#f3e6c5" />
        </g>
      );
    }
    case 'CAPTURE': {
      const i = at(ev.island);
      if (!i) return null;
      return (
        <g transform={`translate(${i.x},${i.y})`}>
          <circle className="fx-capture" r={36} stroke={col(ev.actor)} />
        </g>
      );
    }
    case 'FIRE_ATTACK': {
      const i = at(ev.island);
      if (!i) return null;
      return (
        <g transform={`translate(${i.x},${i.y})`} className="fx-fire">
          <circle r={34} fill="#ff7a2a" filter="url(#glow)" />
          <g className="flames">
            <g transform="translate(-14,-6)"><FlameGlyph size={2.2} /></g>
            <g transform="translate(10,-10)"><FlameGlyph size={2.6} /></g>
            <g transform="translate(2,10)"><FlameGlyph size={2} /></g>
          </g>
        </g>
      );
    }
    case 'BACKFIRE': {
      const fleet = prev?.fleets.find((f) => f.id === ev.fleet);
      const i = fleet ? log.map.islands[fleet.at] : at(ev.island);
      if (!i) return null;
      return (
        <g transform={`translate(${i.x},${i.y})`} className="fx-fire backfire">
          <circle r={40} fill="#ff4b2a" filter="url(#glow)" />
          <g transform="translate(-8,-14)"><FlameGlyph size={2.8} /></g>
          <text y={-44} className="fx-text">
            역풍 폭발
          </text>
        </g>
      );
    }
    case 'REVOLT':
    case 'PLAGUE':
    case 'SCHISM': {
      const i = at(ev.island);
      if (!i) return null;
      return (
        <g transform={`translate(${i.x},${i.y})`}>
          <circle className="fx-ring slow" r={28} stroke={ev.type === 'PLAGUE' ? '#9bbf6a' : '#d26b5b'} />
        </g>
      );
    }
    case 'ISLAND_FLIP': {
      const i = at(ev.island);
      if (!i) return null;
      return (
        <g transform={`translate(${i.x},${i.y})`}>
          <circle className="fx-capture" r={40} stroke={col(ev.actor)} strokeDasharray="4 4" />
        </g>
      );
    }
    case 'PRAY_WIND':
      return (
        <g transform={`translate(${1000 + 72},96)`}>
          <circle className="fx-pray" r={60} stroke={col('trust')} />
        </g>
      );
    default:
      return null;
  }
}
