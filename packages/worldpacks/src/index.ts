import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FactionId, SkinNames } from '@tri-tide/engine';
import { validatePack } from './validate.js';
import type { WorldPack } from './schema.js';

export * from './schema.js';
export * from './validate.js';

export const PACKS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'packs');

/** 팩 id(packs/<id>/pack.json) 또는 pack.json 경로로 읽고 검증한다 */
export function loadPack(idOrPath: string): WorldPack {
  const file = idOrPath.endsWith('.json') ? idOrPath : join(PACKS_DIR, idOrPath, 'pack.json');
  if (!existsSync(file)) throw new Error(`world pack not found: ${idOrPath}`);
  const v = validatePack(JSON.parse(readFileSync(file, 'utf8')));
  if (!v.ok) throw new Error(`invalid world pack ${idOrPath}:\n- ${v.errors.join('\n- ')}`);
  return v.pack;
}

export function skinNames(pack: WorldPack): SkinNames {
  return {
    islands: pack.terrain.namePool,
    factions: { might: pack.characters.namePools.might, wealth: pack.characters.namePools.wealth, trust: pack.characters.namePools.trust },
    free: pack.characters.namePools.free,
  };
}

export function factionName(pack: WorldPack, f: FactionId): string {
  return pack.factions.find((x) => x.archetype === f)?.name ?? f;
}
export * from './generator.js';
