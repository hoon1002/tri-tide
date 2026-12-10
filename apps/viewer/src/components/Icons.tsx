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
