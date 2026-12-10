import type { Action, Decision, FactionReport, Rng } from '@tri-tide/engine';
import { BUILDING_KINDS, DIPLOMACY_KINDS, ESPIONAGE_OPS, FACTIONS } from '@tri-tide/engine';

/** 스트레스 테스트용 랜덤 에이전트. 일부러 무효 명령도 섞는다. */
export function randomAgent(r: FactionReport, rng: Rng): { decision: Decision; thought: string } {
  const actions: Action[] = [];
  const n = rng.int(0, 4);
  const anyIsland = () => rng.int(0, r.islands.length - 1);
  const anyFleet = () => (r.ownFleets.length ? rng.pick(r.ownFleets).id : 'F999');
  const other = () => rng.pick(FACTIONS.filter((f) => f !== r.faction));
  const nb = (at: number) => {
    const rs = r.routes.filter((x) => x.a === at || x.b === at);
    if (!rs.length) return anyIsland();
    const x = rng.pick(rs);
    return x.a === at ? x.b : x.a;
  };
  for (let i = 0; i < n; i++) {
    const fl = r.ownFleets.length ? rng.pick(r.ownFleets) : null;
    const k = rng.int(0, 10);
    if (k === 0 && fl) actions.push({ type: 'MOVE_FLEET', fleetId: fl.id, to: nb(fl.at) });
    else if (k === 1 && fl) actions.push({ type: 'ATTACK', fleetId: fl.id, target: nb(fl.at) });
    else if (k === 2) actions.push({ type: 'FIRE_ATTACK', fleetId: anyFleet(), route: rng.int(0, r.routes.length - 1) });
    else if (k === 3) actions.push({ type: 'RECRUIT', island: anyIsland(), amount: rng.int(1, 20) });
    else if (k === 4) actions.push({ type: 'HIRE_MERCS', island: anyIsland(), amount: rng.int(1, 20) });
    else if (k === 5) actions.push({ type: 'BUILD', island: anyIsland(), kind: rng.pick([...BUILDING_KINDS, 'fireship'] as const) });
    else if (k === 6) {
      const t = other();
      const c = r.otherCharacters.filter((x) => x.faction === t);
      actions.push({ type: 'ESPIONAGE', target: t, op: rng.pick(ESPIONAGE_OPS), character: c.length ? rng.pick(c).id : undefined, island: rng.chance(0.3) ? anyIsland() : undefined });
    } else if (k === 7) actions.push({ type: 'DIPLOMACY', to: other(), kind: rng.pick(DIPLOMACY_KINDS), text: '...', secret: rng.chance(0.5) });
    else if (k === 8) actions.push({ type: 'PRAY_WIND', direction: rng.int(0, 5) });
    else if (k === 9 && r.freeTalents.length) actions.push({ type: 'RECRUIT_TALENT', character: rng.pick(r.freeTalents).id });
    else if (k === 10 && r.ownCharacters.length) actions.push({ type: 'APPOINT', character: rng.pick(r.ownCharacters).id, post: 'commander', fleetId: anyFleet() });
  }
  return { decision: { actions, letters: rng.chance(0.3) ? [{ to: other(), text: '파도가 높다.', secret: rng.chance(0.5) }] : [] }, thought: '파도에 맡긴다.' };
}
