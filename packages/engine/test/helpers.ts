import { DEFAULT_CONFIG, createGame, mergeConfig, type ConfigOverride, type GameState } from '../src/index.js';

export const NAMES = {
  islands: Array.from({ length: 24 }, (_, i) => `섬${i}`),
  factions: {
    might: Array.from({ length: 8 }, (_, i) => `철${i}`),
    wealth: Array.from({ length: 8 }, (_, i) => `금${i}`),
    trust: Array.from({ length: 8 }, (_, i) => `안${i}`),
  },
  free: Array.from({ length: 12 }, (_, i) => `재야${i}`),
};

export function game(seed = 7, override?: ConfigOverride): GameState {
  return createGame(seed, mergeConfig(DEFAULT_CONFIG, override), NAMES);
}
