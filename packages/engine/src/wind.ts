import type { Rng } from './rng.js';
import type { GameState, Route } from './state.js';

export type WindRelation = 'favorable' | 'adverse' | 'neutral';

/** 바람 방향 d(0~5)는 바람이 "불어가는" 방향, 각도 = d*60 (화면 좌표계, 0=동) */
export function windAngle(dir: number): number {
  return (((dir % 6) + 6) % 6) * 60;
}

export function angleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

export function travelBearing(route: Pick<Route, 'a' | 'bearing'>, from: number): number {
  return from === route.a ? route.bearing : (route.bearing + 180) % 360;
}

export function windRelation(wind: number, route: Pick<Route, 'a' | 'bearing'>, from: number): WindRelation {
  const d = angleDiff(travelBearing(route, from), windAngle(wind));
  if (d <= 60) return 'favorable';
  if (d >= 120) return 'adverse';
  return 'neutral';
}

export function windMult(s: GameState, route: Route, from: number): number {
  const rel = windRelation(s.wind, route, from);
  return rel === 'favorable' ? s.config.wind.favorableMult : rel === 'adverse' ? s.config.wind.adverseMult : 1;
}

export function travelTime(wind: number, route: Pick<Route, 'a' | 'bearing' | 'length'>, from: number, portBonus: boolean): number {
  const rel = windRelation(wind, route, from);
  let t = route.length + (rel === 'favorable' ? -1 : rel === 'adverse' ? 1 : 0) - (portBonus ? 1 : 0);
  return Math.max(1, t);
}

/** 매 changeEvery 턴마다: persistence 확률로 유지, 아니면 ±1칸 */
export function updateWind(s: GameState, rng: Rng): boolean {
  if (s.turn % s.config.wind.changeEvery !== 0) return false;
  if (rng.chance(s.config.wind.persistence)) return false;
  s.wind = (s.wind + (rng.chance(0.5) ? 1 : 5)) % 6;
  return true;
}
