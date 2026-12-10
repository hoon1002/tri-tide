import { FACTIONS } from '@tri-tide/engine';
import { WorldPackSchema, type WorldPack } from './schema.js';

/** M1 수준 검증: 스키마, 원형 3종 정확히 1개씩, 이름 중복. (금지어 사전/modifier 검사는 M4) */
export function validatePack(raw: unknown): { ok: true; pack: WorldPack } | { ok: false; errors: string[] } {
  const p = WorldPackSchema.safeParse(raw);
  if (!p.success) return { ok: false, errors: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  const pack = p.data;
  const errors: string[] = [];
  for (const a of FACTIONS) {
    const n = pack.factions.filter((f) => f.archetype === a).length;
    if (n !== 1) errors.push(`archetype ${a} appears ${n} times`);
  }
  const names = [
    ...pack.characters.namePools.might,
    ...pack.characters.namePools.wealth,
    ...pack.characters.namePools.trust,
    ...pack.characters.namePools.free,
  ];
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) errors.push(`duplicate character names: ${[...new Set(dup)].join(', ')}`);
  const isl = pack.terrain.namePool;
  const dupI = isl.filter((n, i) => isl.indexOf(n) !== i);
  if (dupI.length) errors.push(`duplicate island names: ${[...new Set(dupI)].join(', ')}`);
  return errors.length ? { ok: false, errors } : { ok: true, pack };
}
