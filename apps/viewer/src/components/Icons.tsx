// 섬 종류/건물/함대용 작은 SVG 글리프 (24x24 기준, 중심 0,0)
export function KindGlyph({ kind, size = 11, color = '#2A2118' }: { kind: string; size?: number; color?: string }) {
  const s = size / 12;
  const common = { fill: 'none', stroke: color, strokeWidth: 1.6 / s, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  let body: React.ReactNode = null;
  switch (kind) {
    case 'capital':
      body = <path d="M-8,5 L-8,-3 L-4,1 L0,-6 L4,1 L8,-3 L8,5 Z" {...common} fill={color} fillOpacity={0.18} />;
      break;
    case 'port':
      body = (
        <g {...common}>
          <circle cx={0} cy={-6} r={2} />
          <path d="M0,-4 L0,7 M-7,1 Q-6,7 0,7 Q6,7 7,1 M-4,-1 L4,-1" />
        </g>
      );
      break;
    case 'fortress':
      body = <path d="M-7,7 L-7,-5 L-4,-5 L-4,-2 L-1,-2 L-1,-5 L2,-5 L2,-2 L4,-2 L4,-5 L7,-5 L7,7 Z" {...common} />;
      break;
    case 'farmland':
      body = (
        <g {...common}>
          <path d="M0,8 L0,-7 M0,-4 Q-4,-6 -5,-9 M0,-4 Q4,-6 5,-9 M0,0 Q-4,-2 -5,-5 M0,0 Q4,-2 5,-5 M0,4 Q-4,2 -5,-1 M0,4 Q4,2 5,-1" />
        </g>
      );
      break;
    case 'shrine':
      body = (
        <g {...common}>
          <path d="M-8,0 Q0,-8 8,0 Q0,8 -8,0 Z" />
          <circle cx={0} cy={0} r={2.4} fill={color} />
        </g>
      );
      break;
    case 'market':
      body = (
        <g {...common}>
          <circle cx={0} cy={0} r={6.5} />
          <path d="M0,-4 L0,4 M-2.5,-2 Q0,-4 2.5,-2 Q-2.5,0 2.5,2 Q0,4 -2.5,2" />
        </g>
      );
      break;
    case 'reef':
      body = <path d="M-8,-2 Q-4,-6 0,-2 Q4,2 8,-2 M-8,4 Q-4,0 0,4 Q4,8 8,4" {...common} />;
      break;
    default:
      body = <circle r={3} fill={color} />;
  }
  return <g transform={`scale(${s})`}>{body}</g>;
}

/** 범선 실루엣. 왼쪽→오른쪽 진행 방향 기준 */
export function ShipGlyph({ color, scale = 1, ghost = false, flip = false }: { color: string; scale?: number; ghost?: boolean; flip?: boolean }) {
  return (
    <g transform={`scale(${(flip ? -1 : 1) * scale},${scale})`}>
      <path
        d="M-11,2 L11,2 Q9,8 0,8 Q-9,8 -11,2 Z"
        fill={ghost ? 'none' : color}
        stroke={ghost ? color : '#120d08'}
        strokeWidth={ghost ? 1.4 : 0.9}
        strokeDasharray={ghost ? '2.5 2' : undefined}
      />
      <path d="M0,1 L0,-13" stroke={ghost ? color : '#120d08'} strokeWidth={1.2} strokeDasharray={ghost ? '2 2' : undefined} />
      <path
        d="M1,-12 Q9,-6 2,0 Z"
        fill={ghost ? 'none' : '#F3EAD3'}
        stroke={ghost ? color : '#120d08'}
        strokeWidth={0.8}
        strokeDasharray={ghost ? '2 2' : undefined}
      />
      <path d="M-1,-10 Q-7,-5 -1,-1 Z" fill={ghost ? 'none' : '#E7DCC1'} stroke={ghost ? color : '#120d08'} strokeWidth={0.8} strokeDasharray={ghost ? '2 2' : undefined} />
      {!ghost && <path d="M0,-13 L5,-15 L0,-16 Z" fill={color} stroke="#120d08" strokeWidth={0.5} />}
    </g>
  );
}

export function FlameGlyph({ size = 1 }: { size?: number }) {
  return (
    <g transform={`scale(${size})`}>
      <path d="M0,4 Q-4,2 -3,-2 Q-2,-4 -1,-6 Q0,-3 1,-4 Q4,-1 3,2 Q2,4 0,4 Z" fill="#F08A3C" stroke="#7a2e0e" strokeWidth={0.6} />
      <path d="M0,3 Q-1.5,1.5 -1,-0.5 Q0,0.5 0.8,-0.5 Q1.5,1.5 0,3 Z" fill="#FFD27A" />
    </g>
  );
}

type GlyphProps = { color: string; scale?: number; ghost?: boolean; flip?: boolean };
const ink = '#120d08';
const g = (ghost: boolean | undefined, color: string, fill: string) => ({
  fill: ghost ? 'none' : fill,
  stroke: ghost ? color : ink,
  strokeDasharray: ghost ? '2.5 2' : undefined,
});

/** 사막 대상: 짐 실은 낙타 실루엣 */
export function CaravanGlyph({ color, scale = 1, ghost, flip }: GlyphProps) {
  return (
    <g transform={`scale(${(flip ? -1 : 1) * scale},${scale})`}>
      <path d="M-12,4 Q-12,-4 -6,-4 Q-4,-10 0,-4 Q3,-11 6,-4 L9,-8 Q12,-10 13,-7 L11,-5 L9,0 L9,8 M-10,4 L-10,8 M-4,4 L-4,8 M5,4 L5,8" {...g(ghost, color, color)} strokeWidth={1} strokeLinejoin="round" />
      {!ghost && <rect x={-7} y={-9} width={8} height={5} rx={1} fill="#F3EAD3" stroke={ink} strokeWidth={0.7} />}
    </g>
  );
}

/** 우주 선단: 날렵한 함선 + 엔진 불꽃 */
export function CraftGlyph({ color, scale = 1, ghost, flip }: GlyphProps) {
  return (
    <g transform={`scale(${(flip ? -1 : 1) * scale},${scale})`}>
      {!ghost && <path d="M-12,0 L-18,-2 L-16,0 L-18,2 Z" fill="#8FD3FF" opacity={0.8} />}
      <path d="M-11,-3 L6,-5 L14,0 L6,5 L-11,3 Z" {...g(ghost, color, color)} strokeWidth={0.9} />
      <path d="M-6,-4 L-10,-10 L-2,-4 M-6,4 L-10,10 L-2,4" {...g(ghost, color, color)} strokeWidth={0.8} />
      {!ghost && <path d="M3,-2 L9,0 L3,2 Z" fill="#E6ECFF" stroke={ink} strokeWidth={0.5} />}
    </g>
  );
}

/** 캠퍼스 패거리: 동아리 버스 */
export function BusGlyph({ color, scale = 1, ghost, flip }: GlyphProps) {
  return (
    <g transform={`scale(${(flip ? -1 : 1) * scale},${scale})`}>
      <rect x={-12} y={-8} width={24} height={13} rx={3} {...g(ghost, color, color)} strokeWidth={0.9} />
      {!ghost && [-8, -2, 4].map((x) => <rect key={x} x={x} y={-6} width={4.5} height={4} rx={0.8} fill="#EEF4EF" stroke={ink} strokeWidth={0.4} />)}
      <circle cx={-6} cy={6} r={2.6} {...g(ghost, color, '#2b2b2b')} strokeWidth={0.8} />
      <circle cx={6} cy={6} r={2.6} {...g(ghost, color, '#2b2b2b')} strokeWidth={0.8} />
    </g>
  );
}

/** 원소 정령 무리: 꼬리 달린 불꽃 구슬 */
export function SpiritGlyph({ color, scale = 1, ghost, flip }: GlyphProps) {
  return (
    <g transform={`scale(${(flip ? -1 : 1) * scale},${scale})`}>
      {!ghost && <circle r={11} fill={color} opacity={0.22} />}
      <path d="M8,0 C8,-7 0,-9 -4,-6 C-8,-3 -12,-6 -16,-3 C-12,-2 -10,2 -14,5 C-8,6 -6,4 -3,6 C2,9 8,6 8,0 Z" {...g(ghost, color, color)} strokeWidth={0.9} />
      {!ghost && <circle cx={2} cy={-1} r={2.4} fill="#FFF6E8" />}
    </g>
  );
}

/** 테마별 함대 모양 */
export function FleetGlyph({ kind, ...p }: GlyphProps & { kind: string }) {
  switch (kind) {
    case 'caravan':
      return <CaravanGlyph {...p} />;
    case 'craft':
      return <CraftGlyph {...p} />;
    case 'bus':
      return <BusGlyph {...p} />;
    case 'spirit':
      return <SpiritGlyph {...p} />;
    default:
      return <ShipGlyph {...p} />;
  }
}
