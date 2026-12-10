import { useCallback, useEffect, useState } from 'react';
import type { ChainSeason, LogSkin, SeasonIndexEntry, SeasonLog } from './lib/data';
import { skinOf } from './lib/data';
import { themeOf, themeVars } from './lib/theme';
import { Archive } from './components/Archive';
import { Viewer } from './components/Viewer';
import { Transition } from './components/Transition';
import { Live } from './components/Live';
import { ShareCard } from './components/ShareCard';
import type { CardKind } from './components/ShareCard';
import { loadLiveIndex } from './lib/live';

type Route = { page: 'live'; id: string | null; n: number | null } | { page: 'card'; id: string; n: number; kind: CardKind } | { page: 'archive' } | { page: 'play'; path: string } | { page: 'transition'; n: number };

function parseHash(): Route {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  if (h.startsWith('play/')) return { page: 'play', path: h.slice(5) };
  if (h === 'archive') return { page: 'archive' };
  if (h === 'live' || h.startsWith('live/')) {
    const [id, n] = h.slice(5).split('/');
    return { page: 'live', id: id || null, n: n ? Number(n) : null };
  }
  if (h.startsWith('card/')) {
    const [id = '', n = '0', kind] = h.slice(5).split('/');
    return { page: 'card', id, n: Number(n), kind: (['og', 'feed', 'short', 'reel'] as const).find((k) => k === kind) ?? 'og' };
  }
  // 첫 화면: 연재 중인 시즌이 있으면 오늘의 이야기
  if (h === '') return { page: 'live', id: null, n: null };
  if (h.startsWith('transition/')) return { page: 'transition', n: Number(h.slice(11)) };
  return { page: 'play', path: '' };
}

function isLog(x: unknown): x is SeasonLog {
  const o = x as SeasonLog;
  return !!o && typeof o === 'object' && !!o.meta && Array.isArray(o.turns) && !!o.map && o.turns.length > 0;
}

// 드롭/열기로 읽은 로그는 서버 경로가 없으므로 이 표식으로 재요청을 막는다
const FILE_ROUTE = '~file';

export function App() {
  const [route, setRoute] = useState<Route>(parseHash());
  const [seasons, setSeasons] = useState<SeasonIndexEntry[]>([]);
  const [chain, setChain] = useState<ChainSeason[]>([]);
  const [log, setLog] = useState<SeasonLog | null>(null);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [liveId, setLiveId] = useState<string | null | undefined>(undefined);
  const [liveSkin, setLiveSkin] = useState<LogSkin | null>(null);

  useEffect(() => {
    loadLiveIndex().then((x) => setLiveId(x?.current ?? null));
  }, []);
  // 연재가 없는데 첫 화면이면 예전처럼 리플레이로
  useEffect(() => {
    if (route.page === 'live' && !route.id && liveId === null) location.hash = '#/play/';
  }, [route, liveId]);

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    fetch('./index.json')
      .then((r) => (r.ok ? r.json() : { seasons: [] }))
      .then((d: { seasons: SeasonIndexEntry[]; chain?: ChainSeason[] }) => {
        setSeasons(d.seasons ?? []);
        setChain(d.chain ?? []);
      })
      .catch(() => setSeasons([]));
  }, []);

  // 경로가 없으면 가장 최근 시즌 사슬, 없으면 샘플
  const latest = [...chain].reverse().find((s) => s.logPath)?.logPath;
  const wanted = route.page === 'play' ? route.path || latest || seasons.find((s) => s.path.startsWith('sample/'))?.path || seasons[0]?.path || '' : '';
  // 세계마다 앱 전체 색·글꼴이 바뀐다 (재생 중인 로그의 월드팩 visual)
  const theme = themeOf(route.page === 'play' && log ? skinOf(log) : route.page === 'live' || route.page === 'card' ? liveSkin : null);
  useEffect(() => {
    if (wanted === FILE_ROUTE && !label.startsWith('file:')) {
      location.hash = '#/play/'; // 새로고침 등으로 파일 내용이 사라진 경우
      return;
    }
    if (route.page !== 'play' || !wanted || wanted === FILE_ROUTE || label === wanted) return;
    setError(null);
    fetch(`./${wanted}`)
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${wanted}`);
        return r.json();
      })
      .then((d) => {
        if (!isLog(d)) throw new Error('log.json 형식이 아니다');
        setLog(d);
        setLabel(wanted);
      })
      .catch((e: Error) => setError(e.message));
  }, [route, wanted, label]);

  const loadFile = useCallback((file: File) => {
    file
      .text()
      .then((t) => {
        const d = JSON.parse(t);
        if (!isLog(d)) throw new Error('log.json 형식이 아니다');
        setLog(d);
        setLabel(`file:${file.name}`);
        setError(null);
        location.hash = `#/play/${FILE_ROUTE}`;
      })
      .catch((e: Error) => setError(`${file.name}: ${e.message}`));
  }, []);

  if (route.page === 'card')
    return (
      <div className={`card-root theme-${theme.theme}`} style={themeVars(theme)}>
        <ShareCard id={route.id} n={route.n} kind={route.kind} onLoaded={setLiveSkin} />
      </div>
    );

  return (
    <div
      className={`app theme-${theme.theme} ${dragging ? 'dragging' : ''}`}
      style={themeVars(theme)}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files[0];
        if (f) loadFile(f);
      }}
    >
      <header className="topbar">
        <a className="brand" href="#/play/">
          <svg viewBox="0 0 32 20" className="brand-mark">
            <path d="M1 13c4-4 8 4 14 0s9 4 16 0" />
            <path d="M1 7c4-4 8 4 14 0s9 4 16 0" className="b2" />
          </svg>
          <span className="b-en">TRI-TIDE</span>
          <span className="b-ko">세 개의 조류</span>
        </a>
        <div className="loader">
{route.page !== 'live' && (
            <>
          <select
            value={label.startsWith('file:') ? '' : label}
            onChange={(e) => (location.hash = `#/play/${e.target.value}`)}
            aria-label="로그 선택"
          >
            {label.startsWith('file:') && <option value="">{label.slice(5)}</option>}
            {seasons.map((s) => (
              <option key={s.path} value={s.path}>
                {/^season-\d{3}\//.test(s.path) ? `시즌 ${s.number} · ${s.packName}` : `${s.seasonId} · ${s.turns}턴`}
              </option>
            ))}
          </select>
          <label className="file-btn">
            로그 열기
            <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
          </label>
            </>
          )}
          {liveId && (
            <a className={`nav live-nav ${route.page === 'live' ? 'on' : ''}`} href="#/live">
              오늘의 이야기
            </a>
          )}
          <a className={`nav ${route.page === 'archive' ? 'on' : ''}`} href="#/archive">
            {route.page === 'live' ? '지난 시즌' : '시즌 아카이브'}
          </a>
        </div>
      </header>
      {error && <div className="error">불러오지 못했다: {error}</div>}
      {route.page === 'live' ? (
        route.id || liveId ? (
          <Live key={`${route.id ?? liveId}-${route.n ?? ''}`} id={route.id ?? liveId!} episode={route.n} onLoaded={setLiveSkin} />
        ) : (
          <div className="empty-state">
            <p>연재를 찾는 중…</p>
          </div>
        )
      ) : route.page === 'transition' ? (
        <Transition chain={chain} number={route.n} onPlay={(p) => (location.hash = `#/play/${p}`)} />
      ) : route.page === 'archive' ? (
        <Archive seasons={seasons} chain={chain} onOpen={(p) => (location.hash = `#/play/${p}`)} />
      ) : log ? (
        <Viewer key={label} log={log} />
      ) : (
        <div className="empty-state">
          <p>로그를 불러오는 중… 또는 log.json 파일을 이 창에 끌어다 놓아라.</p>
        </div>
      )}
      {dragging && <div className="drop-hint">log.json 을 놓으면 재생한다</div>}
    </div>
  );
}
