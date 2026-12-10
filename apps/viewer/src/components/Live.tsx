import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FactionId, LogSkin } from '../lib/data';
import { ENDING_KO, FACTIONS, skinOf } from '../lib/data';
import type { Episode, LeaderRow, LiveBundle, VoteRow, VoteStore } from '../lib/live';
import { cardUrl, countdown, leaderboard, shareUrl, titleOf, loadLive, loadVoteConfig, localStore, nextRelease, oddsOf, sha256Hex, supabaseStore, tallyOf, voterId } from '../lib/live';
import { Viewer } from './Viewer';

const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function Live({ id, episode, onLoaded }: { id: string; episode?: number | null; onLoaded: (skin: LogSkin) => void }) {
  const [b, setB] = useState<LiveBundle | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(episode ?? null);
  const [hasCard, setHasCard] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [store, setStore] = useState<VoteStore | null>(null);
  const [votes, setVotes] = useState<VoteRow[]>([]);
  const [myHash, setMyHash] = useState('');
  const [nick, setNick] = useState(() => localStorage.getItem('tritide:nick') ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const epsRef = useRef<Episode[]>([]);

  useEffect(() => {
    loadLive(id)
      .then((x) => {
        setB(x);
        epsRef.current = x.episodes;
        onLoaded(skinOf(x.log));
      })
      .catch((e: Error) => setErr(e.message));
  }, [id, onLoaded]);

  useEffect(() => {
    loadVoteConfig().then((c) => setStore(c.backend === 'supabase' ? supabaseStore(c.url, c.anonKey) : localStore(() => epsRef.current)));
    sha256Hex(voterId()).then(setMyHash);
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const refresh = useCallback(() => {
    if (!store || !b) return;
    store
      .list(b.id)
      .then(setVotes)
      .catch((e: Error) => setMsg(e.message));
  }, [store, b]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 60_000);
    return () => clearInterval(t);
  }, [refresh]);

  if (err) return <div className="error">연재를 불러오지 못했다: {err}</div>;
  if (!b) return <div className="empty-state"><p>오늘의 이야기를 펼치는 중…</p></div>;

  const skin = skinOf(b.log);
  const latest = b.episodes[b.episodes.length - 1]!;
  const ep = b.episodes.find((e) => e.n === shown) ?? latest;
  const isLatest = ep.n === latest.n;
  const ended = b.season.live.status === 'ended';
  const next = ended ? null : nextRelease(b.season.live.schedule, now);
  const startIdx = Math.max(0, b.turns.findIndex((t) => t.turn === ep.fromTurn));
  const fname = (f: FactionId) => skin.factions[f].name;

  const tally = tallyOf(votes, latest.n);
  const total = FACTIONS.reduce((a, f) => a + tally[f], 0);
  const odds = oddsOf(tally);
  const mine = votes.find((v) => v.episode === latest.n && v.voterHash === myHash)?.pick ?? null;
  const voteOpen = !ended && !latest.ending;
  const leader = latest.standings.filter((s) => s.alive).sort((a, b2) => b2.score - a.score)[0]?.faction;
  const finalWinner = latest.ending?.winner ?? null;
  const board = leaderboard(votes, ended ? finalWinner : leader);

  const cast = async (f: FactionId) => {
    if (!store || !voteOpen) return;
    setBusy(true);
    setMsg(null);
    try {
      localStorage.setItem('tritide:nick', nick);
      await store.cast({ season: b.id, episode: latest.n, voter: voterId(), pick: f, nickname: nick.trim() });
      setMsg(`${fname(f)}의 승리를 예측했어요. 내일 이야기에서 확인하세요.`);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const epTurns = b.turns.filter((t) => t.turn >= ep.fromTurn && t.turn <= ep.toTurn);
  const standing = (f: FactionId) => latest.standings.find((s) => s.faction === f);
  const scrollToStory = () => document.getElementById('today')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="live">
      {/* ---------- 첫 화면: 이게 뭔지 + 할 일 하나 ---------- */}
      <section className="hero">
        <div className="hero-kicker">매일 저녁 8시 · 한 화씩 열리는 전쟁 연재</div>
        <h1 className="hero-title">
          {ended ? (
            <>
              시대가 끝났다.
              <br />
              {finalWinner ? `${fname(finalWinner)}의 시대.` : '누구의 시대도 아니었다.'}
            </>
          ) : (
            <>
              세 세력 중 누가
              <br />
              끝까지 살아남을까?
            </>
          )}
        </h1>
        <p className="hero-sub">
          AI 군주 셋이 <b>{skin.packName}</b>에서 하루에 한 수씩 둡니다. 결말은 아직 아무도 모릅니다.
          <br className="wide-only" /> 이길 세력을 골라 두고, 내일 이야기가 어떻게 흘러가는지 확인하세요.
        </p>
        <div className="hero-status">
          {ended ? (
            <span>전체 {latest.n}화 완결</span>
          ) : (
            <>
              <span className="pill">지금 {latest.n === 0 ? '프롤로그' : `제${latest.n}화`}</span>
              {next && (
                <span>
                  다음 화까지 <b>{countdown(next, now)}</b>
                </span>
              )}
              <span className="muted">· {total}명 예측 중</span>
            </>
          )}
        </div>

        <div className="pick-grid" role="group" aria-label="승자 예측">
          {FACTIONS.map((f) => {
            const st = standing(f);
            const share = total ? tally[f] / total : 0;
            const dead = !st?.alive;
            const won = ended && finalWinner === f;
            return (
              <button
                key={f}
                className={`pick ${mine === f ? 'mine' : ''} ${dead ? 'dead' : ''} ${won ? 'won' : ''}`}
                style={{ ['--fc' as string]: skin.factions[f].color }}
                disabled={!voteOpen || busy || dead}
                onClick={() => cast(f)}
              >
                <span className="pick-name">{fname(f)}</span>
                <span className="pick-motto">“{skin.factions[f].motto}”</span>
                <span className="pick-desc">{skin.factions[f].description}</span>
                <span className="pick-stats">
                  <span>
                    {skin.glossary.island ?? '섬'} <b>{st?.islands ?? 0}</b>
                  </span>
                  <span>
                    예측 <b>{Math.round(share * 100)}%</b>
                  </span>
                  <span title="맞히면 10 × 배당 점수">배당 ×{odds[f].toFixed(1)}</span>
                </span>
                <span className="pick-bar">
                  <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
                </span>
                <span className="pick-cta">{dead ? '멸망' : won ? '승리' : mine === f ? '✓ 내 예측' : voteOpen ? '이 세력이 이긴다' : '마감'}</span>
              </button>
            );
          })}
        </div>
        {msg && <p className="vote-msg">{msg}</p>}
        {mine && voteOpen && (
          <label className="nick">
            순위표 이름
            <input value={nick} maxLength={16} placeholder="별명 (선택)" onChange={(e) => setNick(e.target.value)} onBlur={() => mine && nick !== (localStorage.getItem('tritide:nick') ?? '') && cast(mine)} />
          </label>
        )}

        <div className="hero-actions">
          <button className="btn primary" onClick={scrollToStory}>
            {latest.n === 0 ? '이야기의 시작 읽기' : `제${latest.n}화 읽기`} ↓
          </button>
          <span className="muted small">투표는 화마다 한 번, 다음 화가 열리기 전까지 바꿀 수 있어요.</span>
        </div>
      </section>

      {/* ---------- 오늘의 이야기: 글 먼저, 지도는 원할 때 ---------- */}
      <section id="today" className="story">
        <div className="story-head">
          <div className="story-kicker">
            {skin.packName} · {ep.n === 0 ? '프롤로그' : `제${ep.n}화`} · {fmtDate(ep.publishedAt)}
            {ep.mode !== 'llm' && <span className="lh-mode" title="휴리스틱 군주가 둔 화 (LLM 아님)">연습 회차</span>}
          </div>
          <h2>{ep.title}</h2>
          {!isLatest && (
            <button className="link" onClick={() => setShown(null)}>
              최신 화(제{latest.n}화)로 돌아가기 →
            </button>
          )}
        </div>

        {ep.recap.length > 0 && (
          <div className="recap">
            <span className="lbl">지난 이야기</span>
            {ep.recap.map((r, i) => (
              <p key={i}>{r}</p>
            ))}
          </div>
        )}

        {epTurns.length > 0 ? (
          <ol className="beats">
            {epTurns.map((t) => (
              <li key={t.turn} className={t.chronicle.highlight >= 7 ? 'great' : ''}>
                <span className="beat-when">
                  {t.year}년 {t.seasonName}
                </span>
                <span className="beat-head">{t.chronicle.headline}</span>
                <p>{t.chronicle.line}</p>
              </li>
            ))}
          </ol>
        ) : (
          <div className="prologue">
            <p>{skin.intro ?? '세 세력이 서로를 노려본다.'}</p>
            <p className="muted">첫 화는 {b.season.live.schedule ?? '곧'} 열립니다. 그 전에 예측해 두면 가장 일찍 맞힌 사람이 됩니다.</p>
          </div>
        )}

        <div className="teaser-box">
          <span className="lbl">{ep.ending ? '시대의 끝' : '다음 화 예고'}</span>
          <p className="big">{ep.teaser[0]}</p>
          {ep.teaser.slice(1).map((t, i) => (
            <p key={i}>{t}</p>
          ))}
        </div>

        {b.turns.length > 0 && ep.n > 0 && (
          <>
            {!showMap ? (
              <button className="btn ghost map-open" onClick={() => setShowMap(true)}>
                ▶ 지도 위에서 이번 화 보기
              </button>
            ) : (
              <div className="live-stage">
                <Viewer key={`${b.id}-${ep.n}`} log={b.log} initialIdx={startIdx} autoPlay={isLatest} />
              </div>
            )}
          </>
        )}
        <ShareBar id={b.id} ep={ep} skinName={skin.packName} onCard={setHasCard} hasCard={hasCard} />
      </section>

      {/* ---------- 더 보기: 접어 둔다 ---------- */}
      <section className="more">
        <details>
          <summary>
            예측 순위표 <span className="muted">{ended ? '최종' : '지금 끝난다면'}</span>
          </summary>
          <Board rows={board} me={myHash} ended={ended} />
        </details>
        <details>
          <summary>예측은 어떻게 흔들렸나</summary>
          <Trend episodes={b.episodes} votes={votes} skin={skin} />
          <Standings ep={ep} skin={skin} />
        </details>
        <details>
          <summary>
            지난 회차 다시 보기 <span className="muted">{b.episodes.length - 1}화</span>
          </summary>
          <ol reversed className="ep-list">
            {b.episodes
              .slice()
              .reverse()
              .map((e) => (
                <li key={e.n} className={e.n === ep.n ? 'on' : ''}>
                  <button onClick={() => (setShown(e.n === latest.n ? null : e.n), setShowMap(false), setTimeout(scrollToStory, 50))}>
                    <span className="el-n">{e.n === 0 ? '프롤로그' : `제${e.n}화`}</span>
                    <span className="el-t">{e.title}</span>
                    <span className="el-d muted">{fmtDate(e.publishedAt)}</span>
                  </button>
                </li>
              ))}
          </ol>
        </details>
        <details>
          <summary>규칙과 점수</summary>
          <ul className="rules">
            <li>매일 저녁 한 화(1~2계절)가 열립니다. 세 세력의 군주는 AI이고, 전투·경제 규칙은 코드가 계산합니다.</li>
            <li>화마다 이길 세력을 한 번 고를 수 있고, 다음 화가 열리면 그 화의 예측은 마감됩니다.</li>
            <li>시즌이 끝나면 맞힌 화마다 10 × (그 화의 배당) 점. 남들이 안 믿을 때 맞힐수록, 매일 올수록 점수가 큽니다.</li>
            <li>점수와 칭호는 재미용이며 돈이나 상품으로 바꿀 수 없습니다.</li>
            {store?.kind === 'local' && <li className="vote-local">지금은 연습 모드라 예측이 이 브라우저에만 저장되고, 다른 사람 표는 연습용 가짜입니다.</li>}
          </ul>
        </details>
      </section>
    </div>
  );
}

function Standings({ ep, skin }: { ep: Episode; skin: LogSkin }) {
  const max = Math.max(1, ...ep.standings.map((s) => s.score));
  return (
    <div className="standings">
      <div className="st-title muted">지금 세력 점수</div>
      {ep.standings
        .slice()
        .sort((a, b) => b.score - a.score)
        .map((s) => (
          <div key={s.faction} className={`st-row ${s.alive ? '' : 'dead'}`} style={{ ['--fc' as string]: skin.factions[s.faction].color }}>
            <span className="st-name">{skin.factions[s.faction].name}</span>
            <span className="st-bar">
              <span style={{ width: `${(s.score / max) * 100}%` }} />
            </span>
            <span className="st-num">
              {s.score} <span className="muted">· {skin.glossary.island ?? '섬'} {s.islands}</span>
            </span>
          </div>
        ))}
    </div>
  );
}

/** 화별 예측 비율의 흐름 (100% 누적 영역) */
function Trend({ episodes, votes, skin }: { episodes: Episode[]; votes: VoteRow[]; skin: LogSkin }) {
  const W = 560;
  const H = 150;
  const data = useMemo(
    () =>
      episodes.map((e) => {
        const t = tallyOf(votes, e.n);
        const tot = FACTIONS.reduce((a, f) => a + t[f], 0);
        return { n: e.n, tot, share: Object.fromEntries(FACTIONS.map((f) => [f, tot ? t[f] / tot : 1 / 3])) as Record<FactionId, number> };
      }),
    [episodes, votes],
  );
  if (data.length < 2) return <p className="muted">두 화 이상 쌓이면 예측이 어떻게 흔들렸는지 보인다.</p>;
  const x = (i: number) => (i / (data.length - 1)) * W;
  let lower = data.map(() => 0);
  const paths = FACTIONS.map((f) => {
    const upper = data.map((d, i) => lower[i]! + d.share[f]);
    let p = `M${x(0)},${H - lower[0]! * H}`;
    data.forEach((_, i) => (p += ` L${x(i)},${H - upper[i]! * H}`));
    for (let i = data.length - 1; i >= 0; i--) p += ` L${x(i)},${H - lower[i]! * H}`;
    lower = upper;
    return { f, d: p + 'Z' };
  });
  return (
    <svg className="trend" viewBox={`0 0 ${W} ${H + 18}`} preserveAspectRatio="none" role="img" aria-label="화별 예측 비율">
      {paths.map(({ f, d }) => (
        <path key={f} d={d} fill={skin.factions[f].color} fillOpacity={0.75} stroke="var(--night)" strokeWidth={0.6} />
      ))}
      {data.map((d, i) =>
        i % Math.ceil(data.length / 8) === 0 || i === data.length - 1 ? (
          <text key={d.n} x={Math.min(W - 10, Math.max(10, x(i)))} y={H + 14} className="trend-x">
            {d.n === 0 ? '프롤' : `${d.n}화`}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function ShareBar({ id, ep, skinName, hasCard, onCard }: { id: string; ep: Episode; skinName: string; hasCard: boolean; onCard: (v: boolean) => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    // 공유 카드는 배포 때 만들어진다. 없으면(로컬 개발) 버튼을 숨긴다
    fetch(cardUrl(id, ep.n, 'short'), { method: 'HEAD' })
      .then((r) => onCard(r.ok && (r.headers.get('content-type') ?? '').startsWith('image')))
      .catch(() => onCard(false));
  }, [id, ep.n, onCard]);
  const url = shareUrl(id, ep.n);
  const text = `${skinName} ${ep.n === 0 ? '프롤로그' : `제${ep.n}화`} 「${ep.title}」 누가 이 시대의 주인이 될까?`;
  const share = async () => {
    if (navigator.share) {
      await navigator.share({ title: text, url }).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(`${text} ${url}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="share-bar">
      <button onClick={share}>{copied ? '링크를 복사했다' : '이 화 공유하기'}</button>
      {hasCard && (
        <>
          <a href={cardUrl(id, ep.n, 'short')} download={`tri-tide-${id}-ep${ep.n}-9x16.jpg`}>
            세로 카드 (스토리·쇼츠)
          </a>
          <a href={cardUrl(id, ep.n, 'feed')} download={`tri-tide-${id}-ep${ep.n}-4x5.jpg`}>
            피드 카드
          </a>
        </>
      )}
    </div>
  );
}

function Board({ rows, me, ended }: { rows: LeaderRow[]; me: string; ended: boolean }) {
  if (!rows.length) return <p className="muted">아직 아무도 예측하지 않았다. 첫 표의 주인공이 되어라.</p>;
  const top = rows.slice(0, 8);
  const myRank = rows.findIndex((r) => r.voterHash === me);
  return (
    <ol className="board">
      {top.map((r, i) => (
        <li key={r.voterHash} className={r.voterHash === me ? 'me' : ''}>
          <span className="b-rank">{i + 1}</span>
          <span className="b-name">
            {r.nickname || '이름 없는 예언자'} <span className="b-title">{titleOf(r, i, ended)}</span>
          </span>
          <span className="b-hits muted">
            {r.hits}/{r.votes}화 적중
          </span>
          <b>{r.points}점</b>
        </li>
      ))}
      {myRank >= top.length && (
        <li className="me">
          <span className="b-rank">{myRank + 1}</span>
          <span className="b-name">
            나 <span className="b-title">{titleOf(rows[myRank]!, myRank, ended)}</span>
          </span>
          <span className="b-hits muted">
            {rows[myRank]!.hits}/{rows[myRank]!.votes}화 적중
          </span>
          <b>{rows[myRank]!.points}점</b>
        </li>
      )}
    </ol>
  );
}
