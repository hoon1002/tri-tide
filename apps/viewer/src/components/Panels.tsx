import { useEffect, useMemo, useRef } from 'react';
import type { FactionId, LogSkin, SeasonLog, View } from '../lib/data';
import { FACTIONS, GOAL_KO, ROLE_KO, TREATY_KO, resourceMax } from '../lib/data';

// ---------------- 사관 연표 ----------------
export function ChroniclePanel({ log, idx, onSeek }: { log: SeasonLog; idx: number; onSeek: (i: number) => void }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // 패널 안에서만 스크롤한다 (scrollIntoView는 바깥 페이지까지 움직여 연재 페이지가 튄다)
    const el = ref.current?.querySelector<HTMLElement>('.now');
    let box: HTMLElement | null = ref.current?.parentElement ?? null;
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
    if (!el || !box || box === document.documentElement || box.classList.contains('live')) return;
    const top = el.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: Math.max(0, top - box.clientHeight / 2), behavior: 'smooth' });
  }, [idx]);
  const items = log.turns.slice(0, idx + 1).map((t, i) => ({ t, i }));
  return (
    <ol className="chronicle" ref={ref}>
      {items.reverse().map(({ t, i }) => {
        const h = t.chronicle.highlight;
        return (
          <li key={i} className={`entry ${i === idx ? 'now' : ''} ${h >= 7 ? 'great' : h >= 4 ? 'mid' : 'calm'}`} onClick={() => onSeek(i)}>
            <div className="meta">
              <span className="tno">T{t.turn}</span>
              <span className="season">
                {t.year}년 {t.seasonName}
              </span>
              {h >= 7 && <span className="star">★ {h}</span>}
            </div>
            <div className="headline">{t.chronicle.headline}</div>
            {(h >= 4 || i === idx) && <p className="line">{t.chronicle.line}</p>}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------- 인물 ----------------
const STAT_KEYS = ['might', 'wit', 'charm', 'ambition', 'integrity'] as const;

export function PeoplePanel({ log, skin, idx, view }: { log: SeasonLog; skin: LogSkin; idx: number; view: View }) {
  const turn = log.turns[idx]!;
  const god = view === 'god';
  const dyn = new Map(turn.state.characters.map((c) => [c.id, c]));
  const order: (FactionId | null)[] = view === 'god' ? [...FACTIONS, null] : [view, ...FACTIONS.filter((f) => f !== view), null];
  const decisionOf = (id: string) => turn.decisions.find((d) => d.agentId === id);
  const roleRank: Record<string, number> = { lord: 0, advisor: 1, general: 2, free: 3 };
  return (
    <div className="people">
      {order.map((f) => {
        const members = log.characters
          .map((c) => ({ base: c, now: dyn.get(c.id) ?? null }))
          .filter((x) => x.now && x.now.faction === f && (x.now.alive || x.base.faction === f))
          .sort((a, b) => (roleRank[a.now!.role] ?? 9) - (roleRank[b.now!.role] ?? 9));
        // 이벤트로 새로 나타난 재야 인재 (초기 명단에 없는 인물)는 이름만
        if (!members.length) return null;
        const title = f ? skin.factions[f].name : '재야';
        return (
          <section key={f ?? 'free'} className="faction-group">
            <h3 style={{ color: f ? skin.factions[f].color : undefined }}>{title}</h3>
            {members.map(({ base, now }) => {
              const d = decisionOf(base.id);
              const defected = base.faction && now!.faction !== base.faction;
              const loy = now!.loyalty;
              return (
                <article key={base.id} className={`card ${now!.alive ? '' : 'dead'}`}>
                  <header>
                    <span className="name">{base.name}</span>
                    <span className="role">{ROLE_KO[now!.role] ?? now!.role}</span>
                    {now!.post && <span className="post">{postLabel(log, now!.post)}</span>}
                    {!now!.alive && <span className="badge dead">사망</span>}
                    {defected && <span className="badge turn">이탈 ← {skin.factions[base.faction!].shortName}</span>}
                  </header>
                  <div className="stats">
                    {STAT_KEYS.map((k) => (
                      <div key={k} className="stat">
                        <span>{skin.glossary[k] ?? k}</span>
                        <i style={{ width: `${base.stats[k] * 10}%` }} />
                        <b>{base.stats[k]}</b>
                      </div>
                    ))}
                  </div>
                  {god && now!.alive && now!.role !== 'lord' && now!.faction && (
                    <div className={`loyalty ${loy < 35 ? 'low' : loy < 55 ? 'mid' : ''}`}>
                      <span>충성</span>
                      <i style={{ width: `${loy}%` }} />
                      <b>{loy}</b>
                    </div>
                  )}
                  {god && (
                    <div className="secret">
                      <span className="eye">◉</span> 숨은 목표 · {GOAL_KO[now!.secretGoal] ?? now!.secretGoal}
                    </div>
                  )}
                  {d && d.publicThought && (view === 'god' || view === f) && (
                    <blockquote className="thought">
                      {d.role === 'advisor' ? '조언: ' : ''}
                      {d.publicThought}
                    </blockquote>
                  )}
                  {d && d.publicThought && view !== 'god' && view !== f && d.role === 'lord' && <blockquote className="thought">{d.publicThought}</blockquote>}
                  {god && d?.hiddenThought && <div className="hidden">속마음 · {d.hiddenThought}</div>}
                  {god && d?.hiddenAgenda && <div className="hidden agenda">숨은 의도 · {d.hiddenAgenda}</div>}
                  {god && now!.memory.length > 0 && (
                    <details className="memory">
                      <summary>기억 {now!.memory.length}</summary>
                      <ul>
                        {now!.memory.map((m, k) => (
                          <li key={k}>{m}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function postLabel(log: SeasonLog, post: string): string {
  const fleet = (log.meta.skin?.glossary as Record<string, string> | undefined)?.fleet ?? '함대';
  const [k, v] = post.split(':');
  if (k === 'governor') return `총독 · ${log.map.islands[Number(v)]?.name ?? v}`;
  if (k === 'commander') return `${fleet} ${v}`;
  return post;
}

// ---------------- 세력 ----------------
export function PowersPanel({ log, skin, idx, view }: { log: SeasonLog; skin: LogSkin; idx: number; view: View }) {
  const st = log.turns[idx]!.state;
  const max = useMemo(() => resourceMax(log), [log]);
  return (
    <div className="powers">
      {FACTIONS.map((f) => {
        const x = st.factions[f];
        const fleets = st.fleets.filter((fl) => fl.owner === f);
        const str = fleets.reduce((a, fl) => a + fl.strength, 0);
        const known = view === 'god' || view === f;
        const c = skin.factions[f];
        return (
          <section key={f} className={`power ${x.alive ? '' : 'gone'}`} style={{ ['--fc' as string]: c.color }}>
            <header>
              <span className="emblem" />
              <div>
                <div className="pname">{c.name}</div>
                <div className="motto">“{c.motto}”</div>
              </div>
              {!x.alive && <span className="badge dead">멸망</span>}
            </header>
            <div className="counts">
              <div>
                <b>{x.islands}</b>
                <span>{skin.glossary.island ?? '섬'}</span>
              </div>
              <div>
                <b>{known ? fleets.length : '?'}</b>
                <span>{skin.glossary.fleet ?? '함대'}</span>
              </div>
              <div>
                <b>{known ? Math.round(str) : '?'}</b>
                <span>병력</span>
              </div>
              <div>
                <b>{st.credit[f]}</b>
                <span>평판</span>
              </div>
            </div>
            {(
              [
                ['gold', '금화'],
                ['supplies', '군량'],
                ['influence', '영향력'],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className={`res res-${k}`}>
                <span>{skin.glossary[k] ?? label}</span>
                <i style={{ width: known ? `${Math.max(0, (x[k] / max[k]) * 100)}%` : '0%' }} />
                <b>{known ? Math.round(x[k]) : '—'}</b>
              </div>
            ))}
            {known && (
              <div className="morale">
                사기 {Math.round(x.morale * 100)}%{f === 'trust' && ` · 기도 ${x.prayReadyTurn <= log.turns[idx]!.turn ? '가능' : `T${x.prayReadyTurn}부터`}`}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ---------------- 외교 ----------------
export function DiplomacyPanel({ log, skin, idx, view }: { log: SeasonLog; skin: LogSkin; idx: number; view: View }) {
  const turn = log.turns[idx]!;
  const st = turn.state;
  const god = view === 'god';
  const pos: Record<FactionId, { x: number; y: number }> = { might: { x: 150, y: 56 }, wealth: { x: 50, y: 222 }, trust: { x: 250, y: 222 } };
  const pairs: [FactionId, FactionId][] = [
    ['might', 'wealth'],
    ['wealth', 'trust'],
    ['might', 'trust'],
  ];
  const trustColor = (v: number) => (v >= 20 ? '#7fd1c0' : v <= -20 ? '#e0715f' : '#b8ac93');
  // 최근 6턴 서신
  const letters = log.turns
    .slice(Math.max(0, idx - 5), idx + 1)
    .flatMap((t) => t.letters.map((l) => ({ ...l, turn: t.turn })))
    .filter((l) => god || !l.secret || l.from === view || l.to === view || l.interceptedBy?.includes(view as FactionId))
    .reverse();
  return (
    <div className="diplomacy">
      <svg viewBox="0 0 300 272" className="tri">
        {pairs.map(([a, b]) => {
          const tab = st.trust[a][b], tba = st.trust[b][a];
          const avg = (tab + tba) / 2;
          const tr = st.treaties.filter((t) => (t.a === a && t.b === b) || (t.a === b && t.b === a));
          const pa = pos[a], pb = pos[b];
          const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
          const alliance = tr.some((t) => t.kind === 'alliance');
          return (
            <g key={a + b}>
              <line x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y} stroke={trustColor(avg)} strokeWidth={1.5 + Math.abs(avg) / 14} strokeDasharray={alliance ? undefined : tr.length ? '8 4' : '2 5'} strokeLinecap="round" />
              <g transform={`translate(${mx},${my})`}>
                <rect x={-34} y={-11} width={68} height={22} rx={11} className="pill" />
                <text y={4} className="pill-t">
                  {tr.length ? tr.map((t) => TREATY_KO[t.kind]).join('·') : '적대'}
                </text>
              </g>
              {(god || view === a || view === b) && (
                <>
                  <text x={pa.x + (pb.x - pa.x) * 0.25} y={pa.y + (pb.y - pa.y) * 0.25 - 6} className="tv">
                    {god || view === a ? fmt(tab) : ''}
                  </text>
                  <text x={pa.x + (pb.x - pa.x) * 0.75} y={pa.y + (pb.y - pa.y) * 0.75 - 6} className="tv">
                    {god || view === b ? fmt(tba) : ''}
                  </text>
                </>
              )}
            </g>
          );
        })}
        {FACTIONS.map((f) => (
          <g key={f} transform={`translate(${pos[f].x},${pos[f].y})`} className={st.factions[f].alive ? '' : 'gone'}>
            <circle r={24} fill={skin.factions[f].color} className="node" />
            <text y={5} className="node-t">
              {skin.factions[f].shortName}
            </text>
            <text y={f === 'might' ? -32 : 42} className="node-s">
              {skin.glossary.island ?? '섬'} {st.factions[f].islands} · 평판 {st.credit[f]}
            </text>
          </g>
        ))}
      </svg>
      <p className="legend">선: 실선 동맹 · 긴 점선 기타 조약 · 짧은 점선 적대. 색은 상호 신뢰(청록 우호 / 적 적대), 굵기는 그 강도.</p>
      <h4>서신 · 최근 6계절</h4>
      {letters.length === 0 && <p className="empty">오간 서신이 없다.</p>}
      <ul className="letters">
        {letters.map((l, k) => (
          <li key={k} className={`${l.secret ? 'secret' : ''} ${l.intercepted ? 'intercepted' : ''}`}>
            <div className="lh">
              <span className="tno">T{l.turn}</span>
              <span style={{ color: skin.factions[l.from].color }}>{skin.factions[l.from].shortName}</span>
              <span className="arrow">→</span>
              <span style={{ color: l.to === 'all' ? undefined : skin.factions[l.to].color }}>{l.to === 'all' ? '모두에게' : skin.factions[l.to].shortName}</span>
              {l.secret && <span className="tag">밀서</span>}
              {l.intercepted && (god || l.interceptedBy?.includes(view as FactionId)) && (
                <span className="tag warn">가로챔 · {l.interceptedBy?.map((x) => skin.factions[x].shortName).join(', ')}</span>
              )}
            </div>
            <p>“{l.text}”</p>
          </li>
        ))}
      </ul>
      {god && <p className="note">밀서와 가로채기는 신의 시점에서만 모두 보인다.</p>}
    </div>
  );
}

const fmt = (v: number) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`);
