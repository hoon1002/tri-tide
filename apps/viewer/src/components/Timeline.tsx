import { useMemo, useRef } from 'react';
import type { LogSkin, SeasonLog } from '../lib/data';
import { FACTIONS } from '../lib/data';

interface Props {
  log: SeasonLog;
  skin: LogSkin;
  idx: number;
  playing: boolean;
  speed: number;
  onSeek: (idx: number) => void;
  onTogglePlay: () => void;
  onSpeed: (s: number) => void;
}

/** 재생 컨트롤 + 섬 점유율 흐름 + 명장면 마커 */
export function Timeline({ log, skin, idx, playing, speed, onSeek, onTogglePlay, onSpeed }: Props) {
  const n = log.turns.length;
  const W = 1000;
  const H = 46;
  const bar = useRef<SVGSVGElement>(null);
  const x = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * W);

  const bands = useMemo(() => {
    // 18섬 기준 누적 영역 (중립 포함)
    const total = log.map.islands.length;
    const paths: Record<string, string> = {};
    let lower = log.turns.map(() => 0);
    for (const f of FACTIONS) {
      const upper = log.turns.map((t, i) => lower[i]! + t.state.factions[f].islands / total);
      let d = `M${x(0)},${H - lower[0]! * H}`;
      log.turns.forEach((_, i) => (d += ` L${x(i)},${H - upper[i]! * H}`));
      for (let i = n - 1; i >= 0; i--) d += ` L${x(i)},${H - lower[i]! * H}`;
      paths[f] = d + 'Z';
      lower = upper;
    }
    return paths;
  }, [log]); // eslint-disable-line react-hooks/exhaustive-deps

  const marks = log.turns.map((t, i) => ({ i, t })).filter(({ t }) => t.chronicle.highlight >= 7);

  const seekFromEvent = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r) return;
    const k = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    onSeek(Math.round(k * (n - 1)));
  };

  const t = log.turns[idx]!;
  return (
    <div className="timeline">
      <div className="controls">
        <button className="ctl" onClick={() => onSeek(Math.max(0, idx - 1))} title="이전 턴 (←)" aria-label="이전 턴">
          <svg viewBox="0 0 20 20"><path d="M13 4 L6 10 L13 16" /></svg>
        </button>
        <button className="ctl play" onClick={onTogglePlay} title="재생/일시정지 (Space)" aria-label={playing ? '일시정지' : '재생'}>
          {playing ? (
            <svg viewBox="0 0 20 20"><path d="M6 4 V16 M14 4 V16" /></svg>
          ) : (
            <svg viewBox="0 0 20 20"><path d="M6 3 L16 10 L6 17 Z" className="fill" /></svg>
          )}
        </button>
        <button className="ctl" onClick={() => onSeek(Math.min(n - 1, idx + 1))} title="다음 턴 (→)" aria-label="다음 턴">
          <svg viewBox="0 0 20 20"><path d="M7 4 L14 10 L7 16" /></svg>
        </button>
        <div className="speeds">
          {[1, 2, 4].map((s) => (
            <button key={s} className={speed === s ? 'on' : ''} onClick={() => onSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <div className="turn-readout">
          <span className="big">T{t.turn}</span>
          <span className="of">/ {n}</span>
        </div>
      </div>
      <div className="track">
        <svg
          ref={bar}
          viewBox={`0 -14 ${W} ${H + 22}`}
          preserveAspectRatio="none"
          className="track-svg"
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture?.(e.pointerId);
            seekFromEvent(e.clientX);
          }}
          onPointerMove={(e) => e.buttons === 1 && seekFromEvent(e.clientX)}
        >
          {FACTIONS.map((f) => (
            <path key={f} d={bands[f]} fill={skin.factions[f].color} fillOpacity={0.55} />
          ))}
          <line x1={0} x2={W} y1={H} y2={H} className="axis" />
          <rect x={0} y={0} width={x(idx)} height={H} className="played" />
          <line x1={x(idx)} x2={x(idx)} y1={-12} y2={H + 6} className="playhead" />
        </svg>
        <div className="marks">
          {marks.map(({ i, t: tr }) => (
            <button
              key={i}
              className={`mark ${i === idx ? 'on' : ''} h${tr.chronicle.highlight}`}
              style={{ left: `${(x(i) / W) * 100}%` }}
              onClick={() => onSeek(i)}
              title={`T${tr.turn} · ${tr.chronicle.headline}`}
            >
              <span className="tip">
                <b>T{tr.turn}</b> {tr.chronicle.headline}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
