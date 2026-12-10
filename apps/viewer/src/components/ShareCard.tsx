import { useEffect, useState } from 'react';
export type CardKind = 'og' | 'feed' | 'short' | 'reel';
import type { LogSkin } from '../lib/data';
import { FACTIONS, skinOf } from '../lib/data';
import type { LiveBundle } from '../lib/live';
import { loadLive } from '../lib/live';
import { MapView } from './MapView';

/**
 * 공유 카드 화면 (#/card/<id>/<n>/og|short). 배포 때 헤드리스 브라우저가 이 화면을 찍어 PNG로 만든다.
 *  og    1200×630  링크 미리보기 (카톡·디스코드·X)
 *  feed  1080×1350 인스타 피드 (4:5)
 *  short 1080×1920 스토리·쇼츠용 세로 카드
 *  reel  1080×1920 이번 화의 계절이 지도 위에서 차례로 움직이는 영상용 화면 (녹화 → mp4)
 * 다 그려지면 body[data-card-ready], 영상은 끝까지 재생되면 body[data-card-done] 을 단다.
 */
const REEL_STEP_MS = 2600;
export function ShareCard({ id, n, kind, onLoaded }: { id: string; n: number; kind: CardKind; onLoaded: (s: LogSkin) => void }) {
  const [b, setB] = useState<LiveBundle | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    loadLive(id)
      .then((x) => {
        setB(x);
        onLoaded(skinOf(x.log));
      })
      .catch((e: Error) => setErr(e.message));
  }, [id, onLoaded]);
  const [step, setStep] = useState(0);
  // 영상: 이번 화 계절을 하나씩 넘긴 뒤 예고를 보여 주고 끝낸다
  useEffect(() => {
    if (!b || kind !== 'reel') return;
    const ep = b.episodes.find((e) => e.n === n);
    const count = ep ? ep.toTurn - ep.fromTurn + 1 : 1;
    if (step <= count) {
      const t = setTimeout(() => setStep((x) => x + 1), step === 0 ? 1600 : REEL_STEP_MS);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => (document.body.dataset.cardDone = '1'), 5000);
    return () => clearTimeout(t);
  }, [b, kind, n, step]);
  useEffect(() => {
    if (!b) return;
    let done = false;
    // 지도 애니메이션·글꼴이 자리 잡을 시간을 준다
    document.fonts.ready.then(() => setTimeout(() => !done && (document.body.dataset.cardReady = '1'), 1400));
    return () => {
      done = true;
    };
  }, [b]);
  if (err) return <div className="error">{err}</div>;
  if (!b) return null;

  const skin = skinOf(b.log);
  const ep = b.episodes.find((e) => e.n === n) ?? b.episodes[b.episodes.length - 1]!;
  const endIdx = b.turns.findIndex((t) => t.turn === ep.toTurn);
  const fromIdx = b.turns.findIndex((t) => t.turn === ep.fromTurn);
  const reel = kind === 'reel';
  const reelCount = ep.toTurn - ep.fromTurn + 1;
  // 영상은 직전 화의 마지막 계절에서 시작해 한 계절씩 넘어간다
  const idx = reel ? Math.min(endIdx, Math.max(0, fromIdx - 1) + Math.max(0, step - (fromIdx > 0 ? 1 : 0))) : endIdx;
  const prevIdx = reel && idx > 0 ? idx - 1 : -1;
  const reelTurn = reel && step >= 1 && step <= reelCount ? b.turns[idx] : null;
  const reelOutro = reel && step > reelCount;
  const hasMap = endIdx >= 0;
  const max = Math.max(1, ...ep.standings.map((s) => s.score));
  const best = ep.highlights[0];
  const kicker = `${skin.packName} · ${ep.n === 0 ? '프롤로그' : `제${ep.n}화`}`;
  const question = ep.ending ? (ep.ending.winner ? `${skin.factions[ep.ending.winner].name}의 시대` : '누구의 시대도 아니었다') : '누가 이 시대의 주인이 될까?';

  const map = hasMap ? (
    <div className="shc-map map-wrap tilt view-god">
      <MapView log={b.log} skin={skin} idx={idx} prevIdx={prevIdx} view="god" lens={null} durationMs={reel ? 1600 : 0} selectedIsland={null} onSelectIsland={() => {}} />
    </div>
  ) : (
    <div className="shc-map shc-noturn">
      <ul className="shc-factions">
        {FACTIONS.map((f) => (
          <li key={f} style={{ ['--fc' as string]: skin.factions[f].color }}>
            <b>{skin.factions[f].name}</b>
            <span>{skin.factions[f].motto}</span>
          </li>
        ))}
      </ul>
    </div>
  );

  const bars = (
    <div className="shc-bars">
      {ep.standings
        .slice()
        .sort((a, c) => c.score - a.score)
        .map((s) => (
          <div key={s.faction} className={`shc-bar ${s.alive ? '' : 'dead'}`} style={{ ['--fc' as string]: skin.factions[s.faction].color }}>
            <span className="nm">{skin.factions[s.faction].name}</span>
            <span className="tr">
              <span style={{ width: `${(s.score / max) * 100}%` }} />
            </span>
            <b>{s.score}</b>
          </div>
        ))}
    </div>
  );

  return (
    <div className={`share-card shc-${kind === 'reel' ? 'short shc-reel' : kind}`}>
      {kind === 'og' ? (
        <>
          {map}
          <div className="shc-text">
            <div className="shc-kicker">{kicker}</div>
            <h1>{ep.title}</h1>
            {best?.line && <p className="shc-line">{best.line}</p>}
            {!best?.line && ep.teaser[0] && <p className="shc-line">{ep.teaser[0]}</p>}
            {bars}
            <div className="shc-cta">{question}</div>
            <div className="shc-brand">TRI-TIDE · 매일 한 화</div>
          </div>
        </>
      ) : (
        <>
          <div className="shc-top">
            <div className="shc-kicker">{kicker}</div>
            <h1>{ep.title}</h1>
          </div>
          {map}
          {reelTurn && (
            <div className="shc-headline" key={reelTurn.turn}>
              <small>
                {reelTurn.year}년 {reelTurn.seasonName}
              </small>
              {reelTurn.chronicle.headline}
            </div>
          )}
          {(!reel || reelOutro) && (
          <div className={`shc-bottom ${reel ? 'later' : ''}`}>
            {best?.line && kind !== 'feed' && <p className="shc-line">{best.line}</p>}
            {ep.teaser.slice(0, ep.ending || kind === 'feed' ? 1 : 2).map((t, i) => (
              <p key={i} className="shc-teaser">
                {i === 0 && !ep.ending && <span className="lbl">다음 화 예고</span>}
                {t}
              </p>
            ))}
            {bars}
            <div className="shc-cta">{question}</div>
            <div className="shc-sub">{ep.ending ? '최종 순위는 사이트에서' : '예측하고 다음 화를 기다리기'}</div>
            <div className="shc-brand">
              TRI-TIDE · 세 개의 조류 ·{' '}
              {FACTIONS.map((f) => (
                <span key={f} className="dot" style={{ ['--fc' as string]: skin.factions[f].color }} />
              ))}
            </div>
          </div>
          )}
        </>
      )}
    </div>
  );
}
