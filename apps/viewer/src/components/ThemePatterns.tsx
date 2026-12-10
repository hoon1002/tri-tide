import { hash } from '../lib/data';
import type { Theme } from '../lib/theme';

/**
 * 지도 바탕 무늬 두 겹: #waves(잔무늬)와 #swell(천천히 흐르는 큰 무늬).
 * MapView는 테마와 상관없이 두 id만 쓴다 → 세계마다 바다/모래 언덕/별/캠퍼스 격자/원소 문양으로 바뀐다.
 */
export function ThemePatterns({ theme }: { theme: Theme }) {
  const c = theme.colors;
  switch (theme.theme) {
    case 'desert':
      return (
        <>
          <pattern id="waves" width="90" height="34" patternUnits="userSpaceOnUse">
            <path d="M0,24 C20,10 40,10 60,22 S85,30 90,24" fill="none" stroke={c.wave} strokeOpacity="0.07" strokeWidth="1" />
            <circle cx="14" cy="8" r="0.8" fill={c.wave} fillOpacity="0.12" />
            <circle cx="70" cy="30" r="0.7" fill={c.wave} fillOpacity="0.1" />
          </pattern>
          <pattern id="swell" width="240" height="90" patternUnits="userSpaceOnUse">
            {/* 모래 언덕 능선: 밝은 바람받이 + 어두운 그늘면 */}
            <path d="M0,70 C50,30 90,28 130,58 S210,80 240,70" fill="none" stroke={c.accentHi} strokeOpacity="0.09" strokeWidth="2.4" />
            <path d="M0,74 C50,36 90,34 130,62 S210,84 240,74 L240,90 L0,90 Z" fill={c.seaDeep} fillOpacity="0.16" />
            <path d="M-120,25 C-70,-5 -30,-7 10,20 S90,40 120,25" fill="none" stroke={c.accentHi} strokeOpacity="0.05" strokeWidth="1.6" transform="translate(120,0)" />
          </pattern>
        </>
      );
    case 'void': {
      const stars = Array.from({ length: 28 }, (_, i) => ({ x: hash(i * 3 + 1) * 160, y: hash(i * 3 + 2) * 160, r: 0.4 + hash(i * 3 + 3) * 1.1, o: 0.15 + hash(i * 5) * 0.5 }));
      return (
        <>
          <pattern id="waves" width="160" height="160" patternUnits="userSpaceOnUse">
            {stars.map((s, i) => (
              <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={c.wave} fillOpacity={s.o} />
            ))}
          </pattern>
          <pattern id="swell" width="420" height="300" patternUnits="userSpaceOnUse">
            {/* 궤도선 조각 + 밝은 별 몇 개 (천천히 흐른다) */}
            <ellipse cx="210" cy="150" rx="190" ry="60" fill="none" stroke={c.shoal} strokeOpacity="0.07" strokeWidth="1" strokeDasharray="2 7" transform="rotate(-14 210 150)" />
            <circle cx="60" cy="40" r="1.8" fill={c.accentHi} fillOpacity="0.55" />
            <circle cx="330" cy="250" r="1.4" fill={c.wave} fillOpacity="0.5" />
            <path d="M330,244 v12 M324,250 h12" stroke={c.wave} strokeOpacity="0.35" strokeWidth="0.6" />
          </pattern>
        </>
      );
    }
    case 'campus':
      return (
        <>
          <pattern id="waves" width="40" height="40" patternUnits="userSpaceOnUse">
            {/* 모눈종이 */}
            <path d="M40,0 L0,0 0,40" fill="none" stroke={c.wave} strokeOpacity="0.06" strokeWidth="1" />
            <path d="M20,0 V40 M0,20 H40" fill="none" stroke={c.wave} strokeOpacity="0.025" strokeWidth="0.6" />
          </pattern>
          <pattern id="swell" width="320" height="200" patternUnits="userSpaceOnUse">
            {/* 산책로·잔디 블록 */}
            <path d="M0,150 Q80,120 160,150 T320,150" fill="none" stroke={c.accentHi} strokeOpacity="0.07" strokeWidth="6" strokeLinecap="round" strokeDasharray="1 14" />
            <rect x="40" y="30" width="70" height="40" rx="8" fill={c.shoal} fillOpacity="0.05" />
            <rect x="220" y="60" width="50" height="60" rx="8" fill={c.shoal} fillOpacity="0.04" />
          </pattern>
        </>
      );
    case 'elemental':
      return (
        <>
          <pattern id="waves" width="120" height="104" patternUnits="userSpaceOnUse">
            {/* 불(삼각) · 풀(잎) · 물(물방울) 문양이 번갈아 */}
            <path d="M20,20 l6,10 h-12 Z" fill="none" stroke={c.accent} strokeOpacity="0.13" strokeWidth="1" />
            <path d="M80,30 q8,-10 0,-18 q-8,8 0,18 Z" fill="none" stroke={c.shoal} strokeOpacity="0.13" strokeWidth="1" />
            <path d="M50,82 q-6,-6 0,-14 q6,8 0,14 Z" fill="none" stroke={c.favor} strokeOpacity="0.13" strokeWidth="1" />
            <circle cx="104" cy="86" r="1" fill={c.wave} fillOpacity="0.2" />
          </pattern>
          <pattern id="swell" width="360" height="260" patternUnits="userSpaceOnUse">
            {/* 세 원소의 소용돌이 */}
            <path d="M60,130 a40,40 0 1,1 80,0 a28,28 0 1,1 -56,0 a16,16 0 1,1 32,0" fill="none" stroke={c.accent} strokeOpacity="0.08" strokeWidth="1.6" />
            <path d="M220,60 a34,34 0 1,1 68,0 a22,22 0 1,1 -44,0" fill="none" stroke={c.shoal} strokeOpacity="0.08" strokeWidth="1.6" />
            <path d="M240,210 a30,30 0 1,1 60,0 a18,18 0 1,1 -36,0" fill="none" stroke={c.favor} strokeOpacity="0.08" strokeWidth="1.6" />
          </pattern>
        </>
      );
    default:
      return (
        <>
          <pattern id="waves" width="60" height="26" patternUnits="userSpaceOnUse">
            <path d="M0,13 q7.5,-6 15,0 t15,0 t15,0 t15,0" fill="none" stroke={c.wave} strokeOpacity="0.05" strokeWidth="1" />
          </pattern>
          <pattern id="swell" width="120" height="44" patternUnits="userSpaceOnUse">
            <path d="M0,22 q15,-10 30,0 t30,0 t30,0 t30,0" fill="none" stroke={c.wave} strokeOpacity="0.06" strokeWidth="1.6" />
            <path d="M-60,44 q15,-10 30,0 t30,0 t30,0 t30,0 t30,0 t30,0" fill="none" stroke={c.wave} strokeOpacity="0.035" strokeWidth="1.2" />
          </pattern>
        </>
      );
  }
}
