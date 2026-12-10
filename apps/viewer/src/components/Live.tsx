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
      setMsg(`${fname(f)}에 걸었다. 다음 화가 열리기 전까지 바꿀 수 있다.`);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="live">
      <section className="live-hero">
        <div className="lh-kicker">
          {skin.packName} · {ep.n === 0 ? '프롤로그' : `제${ep.n}화`}
          {ep.n > 0 && ` · ${ep.fromTurn === ep.toTurn ? `${ep.fromTurn}` : `${ep.fromTurn}–${ep.toTurn}`}번째 계절`} · {fmtDate(ep.publishedAt)}
          {ep.mode !== 'llm' && <span className="lh-mode" title="휴리스틱 군주가 둔 화 (LLM 아님)">연습 회차</span>}
        </div>
        <h1>{ep.title}</h1>
        {ep.recap.length > 0 && (
          <div className="lh-recap">
            <span className="lbl">지난 이야기</span>
            {ep.recap.map((r, i) => (
              <p key={i}>{r}</p>
            ))}
          </div>
        )}
        <div className="lh-next">
          {ended ? (
            <b>시즌 끝 · {ENDING_KO[latest.ending?.kind ?? ''] ?? ''} · {finalWinner ? `${fname(finalWinner)}의 시대` : '승자 없음'}</b>
          ) : !isLatest ? (
            <button className="link" onClick={() => setShown(null)}>
              최신 화(제{latest.n}화)로 →
            </button>
          ) : next ? (
            <>
              다음 화까지 <b>{countdown(next, now)}</b> <span className="muted">({b.season.live.schedule})</span>
            </>
          ) : (
            <span className="muted">다음 화는 곧 열린다</span>
          )}
        </div>
        <ShareBar id={b.id} ep={ep} skinName={skin.packName} onCard={setHasCard} hasCard={hasCard} />
      </section>

      {b.turns.length > 0 && ep.n > 0 ? (
        <div className="live-stage">
          <Viewer key={`${b.id}-${ep.n}`} log={b.log} initialIdx={startIdx} autoPlay={isLatest} />
        </div>
      ) : (
        <section className="live-prologue">
          <p>{skin.intro ?? '세 세력이 서로를 노려본다.'}</p>
          <ul>
            {FACTIONS.map((f) => (
              <li key={f} style={{ ['--fc' as string]: skin.factions[f].color }}>
                <span className="dot" />
                <b>{fname(f)}</b> <span className="muted">{skin.factions[f].motto}</span>
                <div className="desc">{skin.factions[f].description}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="live-grid">
        <div className="live-card teaser-card">
          <div className="lc-title">{ep.ending ? '시대의 끝' : '다음 화 예고'}</div>
          {ep.teaser.map((t, i) => (
            <p key={i} className={i === 0 ? 'big' : ''}>
              {t}
            </p>
          ))}
          <Standings ep={ep} skin={skin} />
        </div>

        <div className="live-card vote-card">
          <div className="lc-title">
            누가 이 시대의 주인이 될까? <span className="muted">제{latest.n}화 예측 · {total}표</span>
          </div>
          <div className="vote-opts">
            {FACTIONS.map((f) => {
              const share = total ? tally[f] / total : 0;
              const dead = !latest.standings.find((s) => s.faction === f)?.alive;
              return (
                <button key={f} className={`vote-opt ${mine === f ? 'mine' : ''}`} style={{ ['--fc' as string]: skin.factions[f].color }} disabled={!voteOpen || busy || dead} onClick={() => cast(f)}>
                  <span className="vo-name">
                    <span className="dot" />
                    {fname(f)}
                    {mine === f && <span className="vo-mine">내 선택</span>}
                  </span>
                  <span className="vo-bar">
                    <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
                  </span>
                  <span className="vo-nums">
                    <b>{Math.round(share * 100)}%</b>
                    <span title="맞히면 10 × 배당 점수">배당 ×{odds[f].toFixed(1)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {voteOpen && (
            <label className="nick">
              별명
              <input value={nick} maxLength={16} placeholder="순위표에 보일 이름" onChange={(e) => setNick(e.target.value)} />
            </label>
          )}
          <p className="vote-rule muted">
            {voteOpen ? '화마다 한 표. 다음 화가 열리면 이 화의 투표는 마감된다. 시즌이 끝났을 때 맞힌 화마다 10 × (그 화의 배당) 점.' : '투표가 마감되었다.'} 점수와 칭호는 재미용이며 돈이나 상품으로 바꿀 수 없다.
          </p>
          {msg && <p className="vote-msg">{msg}</p>}
          {store?.kind === 'local' && <p className="vote-local">로컬 연습 모드: 표는 이 브라우저에만 저장되고, 다른 사람 표는 연습용 가짜다.</p>}
        </div>
      </section>

      <section className="live-grid">
        <div className="live-card">
          <div className="lc-title">예측 흐름</div>
          <Trend episodes={b.episodes} votes={votes} skin={skin} />
        </div>
        <div className="live-card">
          <div className="lc-title">{ended ? '최종 순위' : '지금 시즌이 끝난다면'}</div>
          <Board rows={board} me={myHash} ended={ended} />
        </div>
      </section>

      <section className="live-card ep-list">
        <div className="lc-title">회차</div>
        <ol reversed>
          {b.episodes
            .slice()
            .reverse()
            .map((e) => (
              <li key={e.n} className={e.n === ep.n ? 'on' : ''}>
                <button onClick={() => (setShown(e.n === latest.n ? null : e.n), window.scrollTo({ top: 0, behavior: 'smooth' }))}>
                  <span className="el-n">{e.n === 0 ? '프롤로그' : `제${e.n}화`}</span>
                  <span className="el-t">{e.title}</span>
                  <span className="el-d muted">{fmtDate(e.publishedAt)}</span>
                </button>
              </li>
            ))}
        </ol>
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
