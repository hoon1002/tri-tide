import type { CSSProperties } from 'react';
import type { LogSkin } from './data';

/**
 * 월드팩 visual → 뷰어 테마.
 * 엔진 규칙은 같아도 시즌마다 "보이는 세계"가 통째로 바뀐다: 색, 바탕 무늬(물결/모래 언덕/별/격자/원소 문양), 함대 모양, 글꼴.
 */
export type MapTheme = 'sea' | 'desert' | 'void' | 'campus' | 'elemental';
export type FleetKind = 'ship' | 'caravan' | 'craft' | 'bus' | 'spirit';

export interface Theme {
  theme: MapTheme;
  fleetGlyph: FleetKind;
  display: 'serif' | 'sans' | 'round';
  colors: {
    night: string;
    panel: string;
    seaGlow: string;
    seaDeep: string;
    wave: string;
    shoal: string;
    accent: string;
    accentHi: string;
    favor: string;
    text: string;
  };
}

export const SEA_THEME: Theme = {
  theme: 'sea',
  fleetGlyph: 'ship',
  display: 'serif',
  colors: { night: '#08111C', panel: '#111F31', seaGlow: '#173250', seaDeep: '#060D17', wave: '#9FC3E0', shoal: '#5FB3B0', accent: '#C9A45C', accentHi: '#E7C57D', favor: '#86D8C9', text: '#E9E1CF' },
};

export function themeOf(skin: LogSkin | null | undefined): Theme {
  const v = (skin?.visual ?? null) as Partial<Theme> | null;
  if (!v) return SEA_THEME;
  return { ...SEA_THEME, ...v, colors: { ...SEA_THEME.colors, ...(v.colors ?? {}) } };
}

/** #rrggbb 두 색을 t 비율로 섞는다 */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('');
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

const DISPLAY_FONT: Record<Theme['display'], string> = {
  serif: "'Gowun Batang', 'Noto Serif KR', Georgia, serif",
  sans: "'Noto Sans KR', system-ui, sans-serif",
  round: "'Jua', 'Gowun Dodum', 'Noto Sans KR', sans-serif",
};

/** 앱 루트에 거는 CSS 변수. styles.css의 :root 값을 덮어쓴다 */
export function themeVars(t: Theme): CSSProperties {
  const c = t.colors;
  return {
    ['--night' as string]: c.night,
    ['--deep' as string]: mix(c.night, c.panel, 0.5),
    ['--sea' as string]: c.seaGlow,
    ['--panel' as string]: c.panel,
    ['--panel-2' as string]: mix(c.panel, c.text, 0.05),
    ['--line' as string]: rgba(c.text, 0.14),
    ['--line-2' as string]: rgba(c.text, 0.26),
    ['--parch' as string]: mix(c.text, c.accentHi, 0.15),
    ['--parch-dim' as string]: mix(c.text, c.night, 0.3),
    ['--text' as string]: c.text,
    ['--muted' as string]: mix(c.text, c.night, 0.42),
    ['--brass' as string]: c.accent,
    ['--brass-hi' as string]: c.accentHi,
    ['--favor' as string]: c.favor,
    ['--glow-a' as string]: rgba(c.accent, 0.08),
    ['--glow-b' as string]: rgba(c.shoal, 0.07),
    ['--display' as string]: t.display === 'serif' ? "'Cormorant Garamond', 'Gowun Batang', Georgia, serif" : DISPLAY_FONT[t.display],
    ['--serif' as string]: t.display === 'round' ? DISPLAY_FONT.round : t.display === 'sans' ? DISPLAY_FONT.sans : DISPLAY_FONT.serif,
  };
}

/** 용어집 라벨 (없으면 기본 바다 용어) */
export function term(skin: LogSkin, key: string, fallback: string): string {
  return skin.glossary?.[key] ?? fallback;
}
