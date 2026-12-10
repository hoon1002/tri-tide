import type { Action, Decision } from './actions.js';
import type { Rng } from './rng.js';
import type { FactionId, GameEvent, GameState, LetterRecord, TreatyKind } from './state.js';
import { FACTIONS, clamp, hasTreaty, others } from './state.js';
import { rememberFaction } from './characters.js';

function adjTrust(s: GameState, from: FactionId, to: FactionId, d: number): void {
  s.trust[from][to] = clamp(s.trust[from][to] + d, -100, 100);
}
function adjCredit(s: GameState, f: FactionId, d: number): void {
  s.credit[f] = clamp(s.credit[f] + d, 0, 100);
}

function removeTreaties(s: GameState, a: FactionId, b: FactionId, kinds?: TreatyKind[]): TreatyKind[] {
  const removed: TreatyKind[] = [];
  s.treaties = s.treaties.filter((t) => {
    const match = (t.a === a && t.b === b) || (t.a === b && t.b === a);
    if (match && (!kinds || kinds.includes(t.kind))) {
      removed.push(t.kind);
      return false;
    }
    return true;
  });
  return removed;
}

export function formTreaty(s: GameState, a: FactionId, b: FactionId, kind: TreatyKind, events: GameEvent[]): void {
  if (hasTreaty(s, a, b, kind)) return;
  // 동맹은 불가침/휴전을 대체한다
  if (kind === 'alliance') removeTreaties(s, a, b, ['nonaggression', 'ceasefire']);
  if ((kind === 'nonaggression' || kind === 'ceasefire') && hasTreaty(s, a, b, 'alliance')) return;
  if (kind === 'nonaggression') removeTreaties(s, a, b, ['ceasefire']);
  s.treaties.push({ a, b, kind, since: s.turn, until: kind === 'ceasefire' ? s.turn + s.config.diplomacy.ceasefireTurns : null });
  adjTrust(s, a, b, 10);
  adjTrust(s, b, a, 10);
  events.push({ type: 'TREATY_FORMED', turn: s.turn, actor: a, target: b, public: true, detail: { kind } });
  rememberFaction(s, a, `T${s.turn} ${kind} 조약을 맺었다`, 2);
  rememberFaction(s, b, `T${s.turn} ${kind} 조약을 맺었다`, 2);
}

/** 조약 상대를 공격: 즉시 공개되는 위반 */
export function violateTreaty(s: GameState, att: FactionId, victim: FactionId, events: GameEvent[]): void {
  const d = s.config.diplomacy;
  const kinds = removeTreaties(s, att, victim);
  if (kinds.length === 0) return;
  adjTrust(s, victim, att, -d.violateTrust);
  adjCredit(s, att, -d.violateCredit);
  for (const o of others(att)) if (o !== victim) adjTrust(s, o, att, -d.violateOthersTrust);
  events.push({ type: 'TREATY_VIOLATED', turn: s.turn, actor: att, target: victim, public: true, detail: { kinds: kinds.join(',') } });
  rememberFaction(s, victim, `T${s.turn} 조약을 짓밟은 배신을 당했다`, 5);
}

function treatyKindOf(a: Action & { type: 'DIPLOMACY' }): TreatyKind | null {
  switch (a.kind) {
    case 'PROPOSE_ALLIANCE':
      return 'alliance';
    case 'NONAGGRESSION':
      return 'nonaggression';
    case 'TRADE':
      return 'trade';
    case 'CEASEFIRE':
      return 'ceasefire';
    default:
      return null;
  }
}

/**
 * 해결 1단계: 서신 전달(가로채기), 조약 제안/체결/파기.
 * 제안은 상대가 같은 종류를 이번 턴 또는 proposalTtl 턴 안에 제안했으면 체결된다.
 */
export function resolveDiplomacy(
  s: GameState,
  rng: Rng,
  decisions: Record<FactionId, Decision>,
  events: GameEvent[],
): LetterRecord[] {
  const letters: LetterRecord[] = [];
  const cfg = s.config;
  // 서신 (LETTER/ULTIMATUM 행동 포함)
  for (const f of FACTIONS) {
    const dec = decisions[f];
    if (!dec || !s.factions[f].alive) continue;
    const raw: { to: FactionId | 'all'; text: string; secret: boolean }[] = dec.letters.map((l) => ({ ...l }));
    for (const a of dec.actions) {
      if (a.type === 'DIPLOMACY' && (a.kind === 'LETTER' || a.kind === 'ULTIMATUM'))
        raw.push({ to: a.kind === 'ULTIMATUM' ? a.to : a.to, text: a.text || (a.kind === 'ULTIMATUM' ? '[최후통첩]' : '…'), secret: a.kind === 'ULTIMATUM' ? false : a.secret });
    }
    for (const l of raw) {
      const rec: LetterRecord = { from: f, to: l.to, secret: l.secret && l.to !== 'all', text: l.text };
      if (rec.secret) {
        const by: FactionId[] = [];
        for (const o of FACTIONS) {
          if (o === f || o === rec.to || !s.factions[o].alive) continue;
          const p = o === 'trust' ? cfg.letters.interceptTrust : cfg.letters.interceptOther;
          if (rng.chance(p)) by.push(o);
        }
        if (by.length) {
          rec.intercepted = true;
          rec.interceptedBy = by;
          for (const o of by) s.interceptedLetters.push({ by: o, turn: s.turn + 1, letter: rec });
          events.push({ type: 'LETTER_INTERCEPTED', turn: s.turn, actor: by[0], target: f, public: false, detail: { to: String(rec.to) } });
        }
      }
      const recipients = rec.to === 'all' || !rec.secret ? FACTIONS.filter((o) => o !== f) : [rec.to];
      for (const o of recipients) s.inbox.push({ to: o, turn: s.turn + 1, letter: rec });
      letters.push(rec);
    }
  }

  // 조약 행동
  const breaks: { f: FactionId; a: Action & { type: 'DIPLOMACY' } }[] = [];
  for (const f of FACTIONS) {
    for (const a of decisions[f]?.actions ?? []) {
      if (a.type !== 'DIPLOMACY') continue;
      if (a.kind === 'BREAK_TREATY') breaks.push({ f, a });
      const kind = treatyKindOf(a);
      if (!kind) continue;
      events.push({ type: 'PROPOSAL', turn: s.turn, actor: f, target: a.to, public: !a.secret, detail: { kind } });
      s.proposals.push({ from: f, to: a.to, kind, turn: s.turn });
    }
  }
  for (const p of s.proposals.slice()) {
    if (p.turn !== s.turn) continue;
    const match = s.proposals.find((q) => q.from === p.to && q.to === p.from && q.kind === p.kind && s.turn - q.turn <= cfg.diplomacy.proposalTtl);
    if (match) formTreaty(s, p.from, p.to, p.kind, events);
  }
  // 체결되었거나 만료된 제안 제거
  s.proposals = s.proposals.filter((p) => s.turn - p.turn < cfg.diplomacy.proposalTtl && !hasTreaty(s, p.from, p.to, p.kind));

  for (const { f, a } of breaks) {
    const kinds = removeTreaties(s, f, a.to);
    if (kinds.length === 0) continue;
    const d = cfg.diplomacy;
    if (a.secret) {
      const pDetect = d.secretBreakDetect + (a.to === 'trust' ? 0.3 : 0);
      const detected = rng.chance(pDetect);
      adjTrust(s, a.to, f, detected ? -d.breakTrust - 10 : -10);
      if (detected) {
        adjCredit(s, f, -d.breakCredit - 5);
        for (const o of others(f)) if (o !== a.to) adjTrust(s, o, f, -5);
      }
      events.push({ type: 'TREATY_BROKEN', turn: s.turn, actor: f, target: a.to, public: detected, detail: { kinds: kinds.join(','), secret: true, detected } });
    } else {
      adjTrust(s, a.to, f, -d.breakTrust);
      adjCredit(s, f, -d.breakCredit);
      events.push({ type: 'TREATY_BROKEN', turn: s.turn, actor: f, target: a.to, public: true, detail: { kinds: kinds.join(','), secret: false } });
    }
    rememberFaction(s, a.to, `T${s.turn} 조약이 파기되었다`, 4);
  }
  return letters;
}

/** 정산 단계: 휴전 만료, 동맹 신뢰 상승, 대화합 카운트 */
export function tickTreaties(s: GameState, events: GameEvent[]): void {
  s.treaties = s.treaties.filter((t) => {
    if (t.until !== null && t.until <= s.turn) {
      events.push({ type: 'TREATY_EXPIRED', turn: s.turn, actor: t.a, target: t.b, public: true, detail: { kind: t.kind } });
      return false;
    }
    if (!s.factions[t.a].alive || !s.factions[t.b].alive) return false;
    return true;
  });
  for (const t of s.treaties) {
    if (t.kind === 'alliance' || t.kind === 'trade') {
      const d = t.kind === 'alliance' ? s.config.diplomacy.allyTrustPerTurn : 1;
      adjTrust(s, t.a, t.b, d);
      adjTrust(s, t.b, t.a, d);
    }
  }
  for (const f of FACTIONS) adjCredit(s, f, s.credit[f] < 50 ? 0.5 : 0);
  const allAllied =
    FACTIONS.every((f) => s.factions[f].alive) &&
    hasTreaty(s, 'might', 'wealth', 'alliance') &&
    hasTreaty(s, 'wealth', 'trust', 'alliance') &&
    hasTreaty(s, 'might', 'trust', 'alliance');
  s.concordHold = allAllied ? s.concordHold + 1 : 0;
}
