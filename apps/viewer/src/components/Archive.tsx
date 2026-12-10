import { useState } from 'react';
import type { ChainSeason, FactionId, SeasonIndexEntry } from '../lib/data';
import { CONTINUITY_KO, ENDING_KO, FACTIONS, MODIFIER_KO, TONE_KO } from '../lib/data';
import { SEA_THEME, themeOf, themeVars } from '../lib/theme';
import type { LogSkin } from '../lib/data';

const themeFor = (s: ChainSeason) => themeOf({ visual: s.visual ?? undefined } as unknown as LogSkin);

/** 시즌 아카이브: 시즌 카드 · 계보도 · 유산 도감. 사슬(season-NNN)이 없으면 단독 로그 목록만 */
export function Archive({ seasons, chain, onOpen }: { seasons: SeasonIndexEntry[]; chain: ChainSeason[]; onOpen: (path: string) => void }) {
  const done = chain.filter((s) => s.status === 'finished');
  const loose = seasons.filter((s) => !/^season-\d{3}\//.test(s.path));
  const hl = (path: string | null) => seasons.find((x) => x.path === path)?.highlights ?? [];
  return (
    <div className="archive">
      <header className="arch-head">
        <div className="kicker">Tri-Tide · 시즌 아카이브</div>
        <h1>지나간 세계들의 기록</h1>
        <p>한 시즌은 하나의 시대다. 시대가 끝나면 세계가 통째로 바뀌고, 남은 것은 전설과 유물과 속담뿐이다.</p>
      </header>

      {chain.length > 0 && (
        <>
          <Lineage chain={chain} />
          <div className="cards">
            {chain.map((s) => {
              const t = themeFor(s);
              return (
                <article key={s.dir} className={`season-card themed theme-${t.theme} ${s.status}`} style={themeVars(t)} onClick={() => s.logPath && onOpen(s.logPath)}>
                  <div className="sc-top">
                    <span className="sc-no">시즌 {s.number}</span>
                    <span className="sc-mode">
                      {TONE_KO[s.tone ?? ''] ?? s.tone} · {s.mode}
                    </span>
                  </div>
                  <h2>{s.packName ?? '(후보 제안 중)'}</h2>
                  {s.eraName && <div className="sc-era">「{s.eraName}」</div>}
                  {s.continuity && (
                    <div className="sc-id">
                      시즌 {s.continuity.from}의 {CONTINUITY_KO[s.continuity.mode]} · seed {s.seed}
                    </div>
                  )}
                  {s.factions && (
                    <div className="sc-facs">
                      {FACTIONS.map((f) => (
                        <span key={f} style={{ ['--fc' as string]: s.factions![f].color }}>
                          <i />
                          {s.factions![f].name}
                        </span>
                      ))}
                    </div>
                  )}
                  {s.ending ? (
                    <div className="sc-ending">
                      <span className="kind">{ENDING_KO[s.ending.kind] ?? s.ending.kind}</span>
                      <span>{s.ending.winnerName ? `${s.ending.winnerName} 승리` : '승자 없음'}</span>
                      <span className="turns">{s.ending.turn}계절</span>
                    </div>
                  ) : (
                    <div className="sc-ending">
                      <span className="kind">{s.status === 'rejected' ? '탈락' : '준비 중'}</span>
                      <span>{s.error ?? ''}</span>
                    </div>
                  )}
                  <ol className="sc-hl">
                    {hl(s.logPath).map((h) => (
                      <li key={h.turn}>
                        <b>T{h.turn}</b> {h.headline}
                      </li>
                    ))}
                  </ol>
                  <div className="sc-links">
                    {s.logPath && <span className="sc-open">리플레이 →</span>}
                    {s.number > 1 && s.status === 'finished' && (
                      <a
                        className="sc-open alt"
                        href={`#/transition/${s.number}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        세계 전환 보기 ✦
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {done.some((s) => s.legacy) && <Codex chain={done} />}
        </>
      )}

      {loose.length > 0 && (
        <>
          <h3 className="arch-sub">단독 기록</h3>
          <div className="cards">
            {loose.map((s) => (
              <article key={s.path} className="season-card" onClick={() => onOpen(s.path)}>
                <div className="sc-top">
                  <span className="sc-no">{s.seasonId}</span>
                  <span className="sc-mode">{s.mode}</span>
                </div>
                <h2>{s.packName}</h2>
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
          </div>
        </>
      )}
      {seasons.length === 0 && chain.length === 0 && <p className="empty">runs/ 에 기록된 시즌이 없다. `npm run season:start` 로 첫 시대를 열어 보자.</p>}
    </div>
  );
}

/** 계보도: 시즌 노드 + 다음 세계로 넘어간 것(연속성 모드, 유물 → 효과) */
function Lineage({ chain }: { chain: ChainSeason[] }) {
  const W = 230;
  const H = 210;
  const width = Math.max(1, chain.length) * W;
  return (
    <section className="lineage">
      <h3>계보도</h3>
      <div className="lineage-scroll">
        <svg viewBox={`0 0 ${width} ${H}`} style={{ width, height: H }}>
          {chain.map((s, i) => {
            const t = s.status === 'finished' || s.status === 'ready' ? themeFor(s) : SEA_THEME;
            const x = i * W + W / 2;
            const nx = (i + 1) * W + W / 2;
            const next = chain[i + 1];
            const carried = next?.modifiers?.filter((m) => m.source) ?? [];
            return (
              <g key={s.dir}>
                {next && (
                  <g className="lin-edge">
                    <path d={`M${x + 38},70 C${x + W / 2},40 ${nx - W / 2},100 ${nx - 38},70`} stroke={themeFor(next).colors.accent} />
                    <text x={x + W / 2} y={44} className="lin-mode">
                      {next.continuity ? CONTINUITY_KO[next.continuity.mode] : ''}
                    </text>
                    {carried.slice(0, 2).map((m, k) => (
                      <text key={k} x={x + W / 2} y={118 + k * 14} className="lin-relic">
                        {m.source} → {next.factions?.[m.faction as FactionId]?.name ?? m.faction}
                      </text>
                    ))}
                  </g>
                )}
                <circle cx={x} cy={70} r={34} fill={t.colors.night} stroke={t.colors.accent} strokeWidth={2.5} />
                {s.factions &&
                  FACTIONS.map((f, k) => <circle key={f} cx={x - 14 + k * 14} cy={84} r={4.5} fill={s.factions![f].color} stroke={s.ending?.winner === f ? '#fff' : 'none'} strokeWidth={1.5} />)}
                <text x={x} y={66} className="lin-no" fill={t.colors.accentHi}>
                  S{s.number}
                </text>
                <text x={x} y={160} className="lin-name">
                  {s.packName ?? '…'}
                </text>
                <text x={x} y={178} className="lin-era">
                  {s.eraName ? `「${s.eraName}」` : s.status === 'rejected' ? '밸런스 탈락' : ''}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

/** 유산 도감: 전설 · 유물 · 속담 · 지명 유래 */
function Codex({ chain }: { chain: ChainSeason[] }) {
  const [tab, setTab] = useState<'legends' | 'relics' | 'proverbs' | 'places'>('legends');
  const tabs = [
    ['legends', '전설'],
    ['relics', '유물'],
    ['proverbs', '속담'],
    ['places', '지명 유래'],
  ] as const;
  return (
    <section className="codex">
      <div className="codex-head">
        <h3>유산 도감</h3>
        <div className="codex-tabs">
          {tabs.map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="codex-grid">
        {chain.flatMap((s) => {
          const L = s.legacy;
          if (!L) return [];
          const t = themeFor(s);
          const tag = (
            <span className="cx-src" style={{ color: t.colors.accentHi }}>
              S{s.number} {s.packName}
            </span>
          );
          if (tab === 'legends')
            return L.legends.map((l, i) => (
              <div key={`${s.dir}-l${i}`} className="cx-card" style={{ borderColor: t.colors.accent }}>
                {tag}
                <b>
                  {l.epithet} {l.name}
                </b>
                <p>{l.deed}</p>
              </div>
            ));
          if (tab === 'relics')
            return L.relics.map((r, i) => (
              <div key={`${s.dir}-r${i}`} className="cx-card" style={{ borderColor: t.colors.accent }}>
                {tag}
                <b>{r.name}</b>
                <p>{r.lore}</p>
                {r.hook && (
                  <p className="cx-hook">
                    다음 세계 효과: {MODIFIER_KO[r.hook] ?? r.hook}
                    {r.holder ? ` (${{ might: '무력', wealth: '재력', trust: '신망' }[r.holder]} 원형)` : ''}
                  </p>
                )}
              </div>
            ));
          if (tab === 'proverbs')
            return L.proverbs.map((p, i) => (
              <div key={`${s.dir}-p${i}`} className="cx-card proverb" style={{ borderColor: t.colors.accent }}>
                {tag}
                <p>“{p}”</p>
              </div>
            ));
          return L.placeOrigins.map((p, i) => (
            <div key={`${s.dir}-o${i}`} className="cx-card" style={{ borderColor: t.colors.accent }}>
              {tag}
              <b>{p.place}</b>
              <p>{p.origin}</p>
            </div>
          ));
        })}
      </div>
    </section>
  );
}
