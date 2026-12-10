import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactionId, SeasonLog, View } from '../lib/data';
import { ENDING_KO, FACTIONS, skinOf } from '../lib/data';
import { MapView } from './MapView';
import { Timeline } from './Timeline';
import { ChroniclePanel, DiplomacyPanel, PeoplePanel, PowersPanel } from './Panels';
import { download, renderHighlightCard } from '../lib/cardPng';
import { themeOf } from '../lib/theme';

type Tab = 'chronicle' | 'people' | 'powers' | 'diplomacy';
const TABS: [Tab, string][] = [
  ['chronicle', '연표'],
  ['people', '인물'],
  ['powers', '세력'],
  ['diplomacy', '외교'],
];
const BASE_MS = 1500;

/** initialIdx/autoPlay: 연재 페이지가 '이번 화'의 첫 계절부터 자동 재생할 때 쓴다 */
export function Viewer({ log, initialIdx = 0, autoPlay = false }: { log: SeasonLog; initialIdx?: number; autoPlay?: boolean }) {
  const skin = skinOf(log);
  const n = log.turns.length;
  const [idx, setIdx] = useState(Math.max(0, Math.min(log.turns.length - 1, initialIdx)));
  const [prevIdx, setPrevIdx] = useState(-1);
  const [playing, setPlaying] = useState(autoPlay);
  const [speed, setSpeed] = useState(1);
  const [view, setView] = useState<View>('god');
  const [lens, setLens] = useState<FactionId | null>(null);
  const [tilt, setTilt] = useState(true);
  const [tab, setTab] = useState<Tab>('chronicle');
  const [island, setIsland] = useState<number | null>(null);
  const idxRef = useRef(idx);
  idxRef.current = idx;

  const seek = useCallback(
    (i: number) => {
      const j = Math.max(0, Math.min(n - 1, i));
      setPrevIdx(idxRef.current);
      setIdx(j);
    },
    [n],
  );

  // 재생
  useEffect(() => {
    if (!playing) return;
    if (idx >= n - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => seek(idx + 1), BASE_MS / speed);
    return () => clearTimeout(t);
  }, [playing, idx, speed, n, seek]);

  // 키보드
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => (idxRef.current >= n - 1 ? (seek(0), true) : !p));
      } else if (e.key === 'ArrowRight') seek(idxRef.current + (e.shiftKey ? 10 : 1));
      else if (e.key === 'ArrowLeft') seek(idxRef.current - (e.shiftKey ? 10 : 1));
      else if (e.key === 'g') setView('god');
      else if (e.key === 't') setTilt((v) => !v);
      else if (e.key === '1' || e.key === '2' || e.key === '3') setView(FACTIONS[Number(e.key) - 1]!);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [n, seek]);

  const turn = log.turns[idx]!;
  const atEnd = idx === n - 1;
  const [cardBusy, setCardBusy] = useState(false);
  const exportCard = useCallback(async () => {
    const svg = document.querySelector<SVGSVGElement>('.map-wrap svg.map');
    if (!svg) return;
    setCardBusy(true);
    try {
      const t = log.turns[idxRef.current]!;
      const blob = await renderHighlightCard(
        svg,
        {
          kicker: `${skin.packName} · ${t.year}년 ${t.seasonName} · T${t.turn}${t.chronicle.highlight >= 7 ? ` · ★${t.chronicle.highlight}` : ''}`,
          headline: t.chronicle.headline,
          line: t.chronicle.line,
          world: `시즌 ${log.meta.number} ${skin.packName}`,
          factions: FACTIONS.map((f) => ({ name: skin.factions[f].name, color: skin.factions[f].color, score: t.state.factions[f].islands })),
        },
        themeOf(skin),
      );
      download(blob, `tri-tide-s${log.meta.number}-T${t.turn}.png`);
    } catch (e) {
      console.error(e);
    } finally {
      setCardBusy(false);
    }
  }, [log, skin]);
  const lensFaction = view === 'god' ? lens : null;
  const isl = island !== null ? log.map.islands[island] : null;

  return (
    <div className="viewer">
      <div className="stage">
        <div className="toolbar">
          <div className="views" role="tablist" aria-label="시점">
            <button className={view === 'god' ? 'on god' : 'god'} onClick={() => setView('god')}>
              신의 시점
            </button>
            {FACTIONS.map((f) => (
              <button
                key={f}
                className={view === f ? 'on' : ''}
                style={{ ['--fc' as string]: skin.factions[f].color }}
                onClick={() => setView(f)}
                disabled={!turn.state.factions[f].alive}
              >
                <span className="dot" />
                {skin.factions[f].name}
              </button>
            ))}
          </div>
          <button className="card-btn" onClick={exportCard} disabled={cardBusy} title="지금 장면을 공유용 PNG 카드로 저장">
            {cardBusy ? '만드는 중…' : '명장면 카드 PNG'}
          </button>
          <div className="views tilt-toggle" aria-label="지도 표현">
            <button className={tilt ? '' : 'on'} onClick={() => setTilt(false)} title="평면 해도 (T)">
              평면
            </button>
            <button className={tilt ? 'on' : ''} onClick={() => setTilt(true)} title="기울인 입체 해도 (T)">
              입체
            </button>
          </div>
          {view === 'god' ? (
            <div className="lens">
              <span>소문 대조</span>
              {FACTIONS.map((f) => (
                <button key={f} className={lens === f ? 'on' : ''} style={{ ['--fc' as string]: skin.factions[f].color }} onClick={() => setLens(lens === f ? null : f)}>
                  {skin.factions[f].shortName}
                </button>
              ))}
            </div>
          ) : (
            <div className="lens fogged-note">
              <span>안개 속 · 관측 밖은 흐리게, 소문은 점선으로</span>
            </div>
          )}
        </div>
        <div className={`map-wrap view-${view} ${tilt ? 'tilt' : ''}`}>
          <MapView log={log} skin={skin} idx={idx} prevIdx={prevIdx} view={view} lens={lensFaction} durationMs={Math.min(1100, (BASE_MS / speed) * 0.85)} selectedIsland={island} onSelectIsland={setIsland} />
          <div className="headline-banner" key={idx}>
            <span className="hb-turn">
              {turn.year}년 {turn.seasonName}
            </span>
            <span className={`hb-head ${turn.chronicle.highlight >= 7 ? 'great' : ''}`}>{turn.chronicle.headline}</span>
          </div>
          {isl && <IslandCard log={log} idx={idx} id={isl.id} view={view} onClose={() => setIsland(null)} />}
          {atEnd && log.ending && <EndingCard log={log} />}
        </div>
        <Timeline log={log} skin={skin} idx={idx} playing={playing} speed={speed} onSeek={seek} onTogglePlay={() => setPlaying((p) => (atEnd ? (seek(0), true) : !p))} onSpeed={setSpeed} />
      </div>
      <aside className="panel">
        <nav className="tabs">
          {TABS.map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="panel-body">
          {tab === 'chronicle' && <ChroniclePanel log={log} idx={idx} onSeek={seek} />}
          {tab === 'people' && <PeoplePanel log={log} skin={skin} idx={idx} view={view} />}
          {tab === 'powers' && <PowersPanel log={log} skin={skin} idx={idx} view={view} />}
          {tab === 'diplomacy' && <DiplomacyPanel log={log} skin={skin} idx={idx} view={view} />}
        </div>
      </aside>
    </div>
  );
}

function IslandCard({ log, idx, id, view, onClose }: { log: SeasonLog; idx: number; id: number; view: View; onClose: () => void }) {
  const skin = skinOf(log);
  const base = log.map.islands[id]!;
  const st = log.turns[idx]!.state;
  const isl = st.islands[id]!;
  const seen = view === 'god' || st.visible[view].includes(id);
  const gov = isl.governor ? log.characters.find((c) => c.id === isl.governor)?.name : null;
  return (
    <div className="island-card" onClick={(e) => e.stopPropagation()}>
      <button className="x" onClick={onClose} aria-label="닫기">
        ×
      </button>
      <div className="ic-name">{base.name}</div>
      <div className="ic-kind">
        {skin.islandKindLabels[base.kind] ?? base.kind}
        {isl.owner ? ` · ${skin.factions[isl.owner].name}` : ' · 중립'}
      </div>
      {seen ? (
        <dl>
          <dt>주둔군</dt>
          <dd>{Math.round(isl.garrison)}</dd>
          <dt>요새</dt>
          <dd>{isl.defense}</dd>
          <dt>민심 불안</dt>
          <dd>{isl.unrest}</dd>
          <dt>건물</dt>
          <dd>{isl.buildings.map((b) => skin.islandKindLabels[b] ?? b).join(', ') || '없음'}</dd>
          {gov && (
            <>
              <dt>총독</dt>
              <dd>{gov}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="ic-fog">안개 너머. 들려오는 소문만 있을 뿐이다.</p>
      )}
    </div>
  );
}

function EndingCard({ log }: { log: SeasonLog }) {
  const skin = skinOf(log);
  const e = log.ending;
  const sorted = FACTIONS.slice().sort((a, b) => e.scores[b] - e.scores[a]);
  return (
    <div className="ending-card">
      <div className="ec-kicker">시대의 끝 · T{e.turn}</div>
      <div className="ec-kind">{ENDING_KO[e.kind] ?? e.kind}</div>
      <div className="ec-winner">{e.winner ? `${skin.factions[e.winner].name}의 시대` : '누구의 시대도 아니었다'}</div>
      <ul>
        {sorted.map((f) => (
          <li key={f} style={{ ['--fc' as string]: skin.factions[f].color }}>
            <span className="dot" />
            {skin.factions[f].name}
            <b>{e.scores[f]}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
