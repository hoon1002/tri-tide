import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKS_DIR, loadPack, validatePack } from '../src/index.js';

describe('월드팩 archipelago-01 (8.3)', () => {
  it('스키마·원형·이름 중복 검증을 통과한다', () => {
    const p = loadPack('archipelago-01');
    expect(p.factions.map((f) => f.name)).toEqual(['철갑 맹약', '황금 상단', '안개 수도회']);
    expect(p.environment.name).toBe('바람');
    expect(p.palette.factions).toEqual({ might: '#5B6C7D', wealth: '#D4A64A', trust: '#8E7CC3' });
  });
  it('삼국지 고유명사가 들어 있지 않다 (간이 사전)', () => {
    const raw = readFileSync(join(PACKS_DIR, 'archipelago-01', 'pack.json'), 'utf8');
    const banned = ['위나라', '촉', '오나라', '조조', '유비', '손권', '제갈량', '관우', '장비', '주유', '여포', '적벽', '이릉', '형주', '익주', '낙양', '허창', '건업', '삼국'];
    for (const b of banned) expect(raw, b).not.toContain(b);
  });
  it('원형이 중복되면 거부한다', () => {
    const raw = JSON.parse(readFileSync(join(PACKS_DIR, 'archipelago-01', 'pack.json'), 'utf8'));
    raw.factions[1].archetype = 'might';
    const v = validatePack(raw);
    expect(v.ok).toBe(false);
  });
});
