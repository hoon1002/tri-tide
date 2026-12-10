// SPEC 11장 기본값 + 구현에 필요한 세부 수치. 모든 수치는 몬테카를로로 조정한다.
export const DEFAULT_CONFIG = {
  maxTurns: 120,
  ap: 3,
  turnsPerYear: 4,
  islands: 18,
  startIslandsPerFaction: 4,
  wind: { persistence: 0.6, changeEvery: 3, favorableMult: 1.15, adverseMult: 0.85, fireMult: 2.0, backfireMult: 1.5 },
  matrix: { prey: 1.3, neutral: 1.0, predator: 0.77 },
  fog: { observeHops: 1, strengthNoise: 0.35, falseRate: 0.15, trustNoise: 0.15, trustFalseRate: 0.05 },
  letters: { perTurn: 3, interceptTrust: 0.2, interceptOther: 0.05 },
  loyalty: { defectThreshold: 35, governorFlipThreshold: 20, defectBase: 0.04, defectOfferWeight: 0.15 },
  events: { drawChance: 0.5 },
  victory: { hegemonyIslands: 13, hegemonyHoldTurns: 3, concordHoldTurns: 16, concordEarliestTurn: 60, endgameTurns: 20 },
  budget: { usdPerSeason: 8, warnAt: 0.8 },
  /** 유산·월드팩이 거는 기계적 효과 (화이트리스트, modifiers.ts) */
  modifiers: [] as { id: string; faction?: 'might' | 'wealth' | 'trust'; pair?: ['might' | 'wealth' | 'trust', 'might' | 'wealth' | 'trust']; source?: string }[],
  models: { lord: 'claude-sonnet-5-5', advisor: 'claude-haiku-5-5', chronicler: 'claude-sonnet-5-5' },

  // ---- 이하 SPEC에 수치가 없는 구현 세부 ----
  start: { gold: 100, supplies: 100, influence: 50, fleetStrength: 30, fleetsPerFaction: 2, capitalGarrison: 50, capitalDefense: 2, garrison: 20, neutralGarrison: [12, 20] as [number, number] },
  economy: {
    islandGold: 1, islandSupplies: 2,
    farmland: 6, market: 6, shrine: 4, port: 2,
    capital: { gold: 4, supplies: 4, influence: 2 },
    wealthGoldBonus: 0.25, trustInfluenceBonus: 0.3,
    fleetUpkeep: 0.1, mightUpkeepMult: 1.5, garrisonUpkeep: 0.03, buildingUpkeep: 0.5,
    tradeGold: 4,
    recruitGold: 1.0, recruitSupplies: 0.5, mightRecruitDiscount: 0.2,
    mercGold: 1.6, wealthMercDiscount: 0.4,
    buildCost: 30, fireshipCost: 20, maxBuildings: 3,
    maxRecruit: 20, maxFleets: 6,
    starvationFleetLoss: 0.05,
  },
  combat: {
    decisive: 1.15, repel: 0.9, noise: 0.15, fortressBonus: 0.25,
    lossBase: 0.35, plunderGold: 35, garrisonOnCapture: 0.25,
    fireBase: 18, firePerShip: 12, lordDeathOnCapitalFall: 0.35,
  },
  espionage: {
    cost: {
      SCOUT: { gold: 10, influence: 0 },
      SPREAD_RUMOR: { gold: 0, influence: 10 },
      SOW_DISCORD: { gold: 0, influence: 20 },
      BRIBE: { gold: 30, influence: 0 },
      ASSASSINATE: { gold: 40, influence: 20 },
    },
    base: { SCOUT: 0.7, SPREAD_RUMOR: 0.6, SOW_DISCORD: 0.5, BRIBE: 0.45, ASSASSINATE: 0.1 },
    signatureBonus: 0.2, detectOnFail: 0.6, detectOnSuccess: 0.2, trustDetectBonus: 0.15,
    discordLoyalty: 10, rumorLoyalty: 6, bribeLoyalty: 14, rumorUnrest: 15,
  },
  diplomacy: {
    breakTrust: 25, breakCredit: 5, violateTrust: 50, violateCredit: 20, violateOthersTrust: 15,
    secretBreakDetect: 0.3, ceasefireTurns: 5, allyTrustPerTurn: 2, proposalTtl: 2,
  },
  pray: { cost: 20, cooldown: 10, success: 0.85 },
  characters: {
    loyaltyDrift: 1, starvationLoyalty: 3, defeatLoyalty: 4, victoryLoyalty: 3,
    neglectAfter: 5, neglectLoyalty: 2, talentLoyalty: 40, talentCostBase: 10, talentCostPerStat: 1.2,
    successionUnrest: 20, offerDecay: 0.4,
  },
  unrest: { decay: 3, starvation: 5, capture: 15, revoltAt: 85 },
};

export type Config = typeof DEFAULT_CONFIG;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] };
export type ConfigOverride = DeepPartial<Config>;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function mergeConfig(base: Config, override?: ConfigOverride): Config {
  const out = structuredClone(base) as unknown as Record<string, unknown>;
  const walk = (dst: Record<string, unknown>, src: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(src)) {
      if (v === undefined) continue;
      const cur = dst[k];
      if (isPlainObject(v) && isPlainObject(cur)) walk(cur, v);
      else dst[k] = structuredClone(v);
    }
  };
  if (override) walk(out, override as Record<string, unknown>);
  return out as unknown as Config;
}
