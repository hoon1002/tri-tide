import type { Config } from './config.js';
import { Rng } from './rng.js';
import type { Character, FactionId, Fleet, GameState } from './state.js';
import { FACTIONS } from './state.js';
import { generateMap } from './map.js';
import { makeCharacter } from './characters.js';

export interface SkinNames {
  islands: string[];
  factions: Record<FactionId, string[]>;
  free: string[];
}

export function createGame(seed: number, config: Config, names: SkinNames): GameState {
  const rng = new Rng(seed);
  const map = generateMap(rng, config, names.islands);
  const characters: Character[] = [];
  const fleets: Fleet[] = [];
  let fleetSeq = 1;
  for (const f of FACTIONS) {
    const pool = rng.shuffle(names.factions[f].slice());
    const take = () => pool.shift() ?? `${f}-${characters.length}`;
    characters.push(makeCharacter(rng, `${f}-lord`, take(), f, 'lord', 0));
    for (let i = 1; i <= 2; i++) characters.push(makeCharacter(rng, `${f}-a${i}`, take(), f, 'advisor', 0));
    const gens = [1, 2, 3].map((i) => makeCharacter(rng, `${f}-g${i}`, take(), f, 'general', 0));
    characters.push(...gens);
    const cap = map.capitals[f];
    const mine = map.islands.filter((i) => i.owner === f && i.id !== cap);
    // 함대 2개: 수도 + 수도에서 가장 먼 시작 섬
    const far = mine.slice().sort((a, b) => {
      const c = map.islands[cap]!;
      return Math.hypot(b.x - c.x, b.y - c.y) - Math.hypot(a.x - c.x, a.y - c.y);
    });
    const spots = [cap, far[0]?.id ?? cap];
    for (let k = 0; k < config.start.fleetsPerFaction; k++) {
      const g = gens[k];
      const fl: Fleet = {
        id: `F${fleetSeq++}`,
        owner: f,
        strength: config.start.fleetStrength,
        mercs: 0,
        fireships: k === 0 ? 1 : 0,
        commander: g?.id ?? null,
        at: spots[k % spots.length]!,
        transit: null,
      };
      if (g) g.post = { kind: 'commander', fleet: fl.id };
      fleets.push(fl);
    }
    // 세 번째 장수는 총독
    const g3 = gens[2];
    const gov = far[1] ?? far[0];
    if (g3 && gov) {
      g3.post = { kind: 'governor', island: gov.id };
      gov.governor = g3.id;
    }
  }
  const freePool = rng.shuffle(names.free.slice());
  for (let i = 0; i < 6; i++) {
    const n = freePool.shift();
    if (!n) break;
    characters.push(makeCharacter(rng, `free-${i}`, n, null, 'free', 0));
  }

  const mk = <T>(v: () => T) => Object.fromEntries(FACTIONS.map((f) => [f, v()])) as Record<FactionId, T>;
  const state: GameState = {
    turn: 0,
    seed,
    rng: 0,
    config,
    wind: rng.int(0, 5),
    islands: map.islands,
    routes: map.routes,
    fleets,
    characters,
    factions: Object.fromEntries(
      FACTIONS.map((f) => [
        f,
        {
          id: f,
          gold: config.start.gold,
          supplies: config.start.supplies,
          influence: config.start.influence,
          morale: 1,
          alive: true,
          capital: map.capitals[f],
          prayReadyTurn: 0,
          famineUntil: 0,
          eliminatedTurn: null,
        },
      ]),
    ) as GameState['factions'],
    trust: mk(() => mk(() => 0)),
    credit: mk(() => 50),
    treaties: [],
    proposals: [],
    hegemonyHold: mk(() => 0),
    concordHold: 0,
    endgameStart: null,
    ending: null,
    nextFleetId: fleetSeq,
    scouted: [],
    injectedRumors: [],
    interceptedLetters: [],
    inbox: [],
    freeNamePool: freePool,
  };
  // 유산 modifier: 시작 금화, 두 세력의 첫 신뢰
  for (const m of config.modifiers ?? []) {
    if (m.id === 'starting_relic_gold_plus_20' && m.faction) state.factions[m.faction].gold += 20;
    if (m.id === 'initial_trust_plus_10' && m.pair) {
      const [a, b] = m.pair;
      state.trust[a][b] += 10;
      state.trust[b][a] += 10;
    }
  }
  state.rng = rng.state;
  return state;
}
