import { describe, expect, it } from 'vitest';
import { Rng, hashSeed } from '../src/index.js';
import { game } from './helpers.js';

describe('RNG 결정론', () => {
  it('같은 시드는 같은 수열', () => {
    const a = new Rng(42), b = new Rng(42);
    for (let i = 0; i < 1000; i++) expect(a.next()).toBe(b.next());
  });
  it('다른 시드는 다른 수열, 범위 [0,1)', () => {
    const a = new Rng(1), b = new Rng(2);
    const xs = Array.from({ length: 100 }, () => a.next());
    expect(xs).not.toEqual(Array.from({ length: 100 }, () => b.next()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it('상태를 저장했다가 복원하면 이어서 같은 수가 나온다', () => {
    const a = new Rng(9);
    a.next();
    const b = new Rng(a.state);
    expect(a.next()).toBe(b.next());
  });
  it('hashSeed는 안정적', () => {
    expect(hashSeed(1, 'x', 3)).toBe(hashSeed(1, 'x', 3));
    expect(hashSeed(1, 'x', 3)).not.toBe(hashSeed(1, 'x', 4));
  });
  it('createGame은 시드에 대해 결정론적', () => {
    expect(game(5)).toEqual(game(5));
    expect(game(5)).not.toEqual(game(6));
  });
});
