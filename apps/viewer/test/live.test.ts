import { describe, expect, it } from 'vitest';
import type { VoteRow } from '../src/lib/live';
import { leaderboard, nextRelease, oddsOf, tallyOf } from '../src/lib/live';

const v = (episode: number, who: string, pick: VoteRow['pick']): VoteRow => ({ season: 's', episode, voterHash: who, pick, nickname: who });

describe('연재 투표 계산', () => {
  it('다음 화 시각은 한국 시간 기준 매일 같은 시각', () => {
    // 2026-12-10 09:00 UTC = 18:00 KST → 오늘 20:00 KST = 11:00 UTC
    expect(nextRelease('매일 20:00', new Date('2026-12-10T09:00:00Z'))!.toISOString()).toBe('2026-12-10T11:00:00.000Z');
    // 21:00 KST 이후면 내일
    expect(nextRelease('매일 20:00', new Date('2026-12-10T12:00:00Z'))!.toISOString()).toBe('2026-12-11T11:00:00.000Z');
    expect(nextRelease(undefined, new Date())).toBeNull();
  });

  it('배당: 표가 고르면 약 3배, 아무도 안 찍은 쪽은 10배 상한, 표가 없으면 모두 3배', () => {
    expect(oddsOf({ might: 10, wealth: 10, trust: 10 }).might).toBeCloseTo(3, 0);
    expect(oddsOf({ might: 30, wealth: 0, trust: 0 }).wealth).toBe(10);
    expect(oddsOf({ might: 0, wealth: 0, trust: 0 })).toEqual({ might: 3, wealth: 3, trust: 3 });
  });

  it('점수: 맞힌 화마다 10 × 그 화의 배당. 소수 의견으로 일찍 맞힐수록 크다', () => {
    const votes = [v(1, 'a', 'trust'), v(1, 'b', 'might'), v(1, 'c', 'might'), v(1, 'd', 'might'), v(2, 'a', 'trust'), v(2, 'b', 'trust')];
    expect(tallyOf(votes, 1)).toEqual({ might: 3, wealth: 0, trust: 1 });
    const board = leaderboard(votes, 'trust');
    const a = board.find((r) => r.voterHash === 'a')!;
    const b = board.find((r) => r.voterHash === 'b')!;
    expect(board[0]!.voterHash).toBe('a');
    expect(a.hits).toBe(2);
    expect(b.hits).toBe(1);
    expect(a.points).toBe(Math.round(10 * oddsOf(tallyOf(votes, 1)).trust) + Math.round(10 * oddsOf(tallyOf(votes, 2)).trust));
    expect(leaderboard(votes, null).every((r) => r.points === 0)).toBe(true);
  });
});
