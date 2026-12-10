import type { SeasonIndexEntry } from '../lib/data';
import { ENDING_KO } from '../lib/data';

/** 시즌 아카이브 뼈대: 시즌 카드 목록. 유산 도감·계보도는 M4에서 채운다. */
export function Archive({ seasons, onOpen }: { seasons: SeasonIndexEntry[]; onOpen: (path: string) => void }) {
  return (
    <div className="archive">
      <header className="arch-head">
        <div className="kicker">Tri-Tide · 시즌 아카이브</div>
        <h1>지나간 바다의 기록</h1>
        <p>한 시즌은 하나의 시대다. 카드를 누르면 그 시대를 처음부터 다시 볼 수 있다.</p>
      </header>
      <div className="cards">
        {seasons.map((s) => (
          <article key={s.path} className="season-card" onClick={() => onOpen(s.path)}>
            <div className="sc-top">
              <span className="sc-no">시즌 {s.number}</span>
              <span className="sc-mode">{s.mode}</span>
            </div>
            <h2>{s.packName}</h2>
            <div className="sc-id">
              {s.seasonId} · seed {s.seed}
            </div>
            <div className="sc-ending">
              <span className="kind">{ENDING_KO[s.ending.kind] ?? s.ending.kind}</span>
              <span>{s.winnerName ? `${s.winnerName} 승리` : '승자 없음'}</span>
              <span className="turns">{s.turns}계절</span>
            </div>
            <ol className="sc-hl">
              {s.highlights.map((h) => (
                <li key={h.turn}>
                  <b>T{h.turn}</b> {h.headline}
                </li>
              ))}
            </ol>
            <div className="sc-open">리플레이 →</div>
          </article>
        ))}
        {seasons.length === 0 && <p className="empty">runs/ 에 기록된 시즌이 없다. `npm run sim` 으로 하나 만들어 보자.</p>}
      </div>
      <section className="arch-todo">
        <div>
          <h3>유산 도감</h3>
          <p>전설 · 유물 · 속담 — M4에서 시즌 종료 유산(legacy.json)과 함께 채워진다.</p>
        </div>
        <div>
          <h3>계보도</h3>
          <p>시즌 간 유산 연결선 — M4.</p>
        </div>
      </section>
    </div>
  );
}
