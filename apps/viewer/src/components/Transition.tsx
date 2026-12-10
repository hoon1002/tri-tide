import { useEffect, useState } from 'react';
import type { ChainSeason } from '../lib/data';
import { CONTINUITY_KO, ENDING_KO, FACTIONS, MODIFIER_KO } from '../lib/data';
import type { LogSkin } from '../lib/data';
import { themeOf, themeVars } from '../lib/theme';
import { ThemePatterns } from './ThemePatterns';

/**
 * 시즌 전환 연출: ① 지난 시대의 마지막 연대기(옛 세계의 색) → ② 막이 걷히고 새 세계 소개(새 세계의 색, 무늬, 세력).
 * 매일 조금씩 풀리는 이야기에서 "다음 시즌" 공개 화면으로 쓴다.
 */
export function Transition({ chain, number, onPlay }: { chain: ChainSeason[]; number: number; onPlay: (path: string) => void }) {
  const cur = chain.find((s) => s.number === number);
  const prev = chain.find((s) => s.number === (cur?.continuity?.from ?? number - 1));
  const [phase, setPhase] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    setPhase(0);
    const a = setTimeout(() => setPhase(1), 5200);
    const b = setTimeout(() => setPhase(2), 6400);
    return () => (clearTimeout(a), clearTimeout(b));
  }, [number]);
  if (!cur || !prev) return <div className="empty-state">시즌 {number}의 전환 기록이 없다.</div>;
  const tOld = themeOf({ visual: prev.visual ?? undefined } as unknown as LogSkin);
  const tNew = themeOf({ visual: cur.visual ?? undefined } as unknown as LogSkin);
  const L = prev.legacy;
  const t = phase < 2 ? tOld : tNew;
  return (
    <div className={`transition phase-${phase} theme-${t.theme}`} style={themeVars(t)} onClick={() => setPhase((p) => (p < 2 ? 2 : p))}>
      <svg className="tr-bg" preserveAspectRatio="xMidYMid slice" viewBox="0 0 1200 800">
        <defs>
          <ThemePatterns theme={t} />
          <radialGradient id="tr-sea" cx="50%" cy="45%" r="75%">
            <stop offset="0%" stopColor={t.colors.seaGlow} />
            <stop offset="100%" stopColor={t.colors.seaDeep} />
          </radialGradient>
        </defs>
        <rect width="1200" height="800" fill="url(#tr-sea)" />
        <rect width="1200" height="800" fill="url(#waves)" />
        <rect width="1200" height="800" fill="url(#swell)" className="tr-swell" />
      </svg>

      {phase < 2 ? (
        <div className="tr-old">
          <div className="tr-kicker">
            시즌 {prev.number} · {prev.packName} · {ENDING_KO[prev.ending?.kind ?? ''] ?? ''}
          </div>
          {prev.finale?.chapter && <div className="tr-chapter">「{prev.finale.chapter.title}」</div>}
          <p className="tr-line">{prev.finale?.line ?? prev.finale?.headline}</p>
          {L && (
            <>
              <h1 className="tr-era">「{L.eraName}」</h1>
              <p className="tr-sum">{L.summary}</p>
              <div className="tr-legends">
                {L.legends.map((l) => (
                  <span key={l.name}>
                    {l.epithet} <b>{l.name}</b>
                  </span>
                ))}
              </div>
            </>
          )}
          <div className="tr-skip">눌러서 넘기기</div>
        </div>
      ) : (
        <div className="tr-new">
          <div className="tr-kicker">
            시즌 {cur.number} · {cur.continuity ? `${CONTINUITY_KO[cur.continuity.mode]}로 이어진 세계` : '새 세계'}
          </div>
          <h1 className="tr-world">{cur.packName}</h1>
          <p className="tr-intro">{cur.intro}</p>
          {cur.factions && (
            <div className="tr-facs">
              {FACTIONS.map((f) => (
                <div key={f} className="tr-fac" style={{ ['--fc' as string]: cur.factions![f].color }}>
                  <i />
                  <b>{cur.factions![f].name}</b>
                </div>
              ))}
            </div>
          )}
          {cur.modifiers.some((m) => m.source) && (
            <ul className="tr-mods">
              {cur.modifiers
                .filter((m) => m.source)
                .map((m, i) => (
                  <li key={i}>
                    옛 유물 <b>{m.source}</b>을(를) 이어받은 {cur.factions?.[m.faction!]?.name ?? m.faction}: {MODIFIER_KO[m.id] ?? m.id}
                  </li>
                ))}
            </ul>
          )}
          {cur.logPath && (
            <button className="tr-play" onClick={() => onPlay(cur.logPath!)}>
              이 시대를 보기 →
            </button>
          )}
        </div>
      )}
    </div>
  );
}
