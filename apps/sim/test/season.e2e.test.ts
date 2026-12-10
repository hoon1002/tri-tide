import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LegacySchema, SeasonLogSchema } from '@tri-tide/engine';
import { validatePack } from '@tri-tide/worldpacks';

const root = resolve(import.meta.dirname, '../../..');
const tsx = join(root, 'node_modules/.bin/tsx');
const run = (runs: string, ...a: string[]) => spawnSync(tsx, ['apps/sim/src/season.ts', ...a, '--runs', runs], { cwd: root, encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '', TRITIDE_API_KEY: '' } });
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

describe('시즌 사슬 mock end-to-end (M4)', () => {
  it('시즌 1 → 유산 → 후보 제안 → 원소 세계(legend) → 사막(descendants), 모두 검증·밸런스 통과', { timeout: 240_000 }, () => {
    const runs = mkdtempSync(join(tmpdir(), 'tt-runs-'));
    const s1 = run(runs, 'start', '--seed', '3');
    expect(s1.status, s1.stderr).toBe(0);
    expect(existsSync(join(runs, 'season-001/legacy.json'))).toBe(true);

    // 고르지 않으면 후보만 적고 멈춘다
    const p = run(runs, 'next');
    expect(p.status, p.stderr).toBe(0);
    const cands = json(join(runs, 'season-002/candidates.json')).candidates;
    expect(cands).toHaveLength(3);
    expect(json(join(runs, 'season-002/season.json')).status).toBe('proposed');
    expect(existsSync(join(runs, 'season-002/log.json'))).toBe(false);

    const s2 = run(runs, 'next', '--pick', 'elemental');
    expect(s2.status, s2.stderr + s2.stdout).toBe(0);
    const s3 = run(runs, 'next', '--pick', 'desert', '--mode', 'descendants');
    expect(s3.status, s3.stderr + s3.stdout).toBe(0);

    const themes: string[] = [];
    for (const n of [1, 2, 3]) {
      const dir = join(runs, `season-00${n}`);
      const rec = json(join(dir, 'season.json'));
      expect(rec.status).toBe('finished');
      const pack = json(join(dir, 'pack.json'));
      expect(validatePack(pack).ok).toBe(true);
      themes.push(pack.visual.theme);
      const log = SeasonLogSchema.parse(json(join(dir, 'log.json')));
      expect(log.meta.number).toBe(n);
      expect(log.meta.seasonId).toBe(`season-00${n}`);
      const legacy = LegacySchema.parse(json(join(dir, 'legacy.json')));
      expect(log.legacyOut).toEqual(legacy);
      if (n > 1) {
        expect(log.meta.legacyIn).toEqual(json(join(runs, `season-00${n - 1}`, 'legacy.json')));
        const bal = json(join(dir, 'balance.json'));
        expect(bal.pass).toBe(true);
        expect(bal.seeds).toBe(300);
        for (const w of Object.values(rec.balance.winRate) as number[]) expect(w >= 0.25 && w <= 0.42).toBe(true);
        expect(pack.modifiers.length).toBeGreaterThan(0); // 이전 시대 유물이 효과로 남는다
      }
    }
    expect(themes).toEqual(['sea', 'elemental', 'desert']);
    // descendants: 원소 시대의 지명이 사막 세계에 남는다
    const prevPlaces = json(join(runs, 'season-002/legacy.json')).placeOrigins.map((o: { place: string }) => o.place);
    expect(json(join(runs, 'season-003/pack.json')).terrain.namePool.some((n: string) => prevPlaces.includes(n))).toBe(true);
  });

  it('검증에 실패한 팩은 밸런스도 플레이도 하지 않고 멈춘다 (우회 옵션 없음)', { timeout: 120_000 }, () => {
    const runs = mkdtempSync(join(tmpdir(), 'tt-runs-'));
    expect(run(runs, 'start', '--seed', '2').status).toBe(0);
    const cdir = join(runs, '_cands');
    mkdirSync(cdir);
    const c = json(join(root, 'packages/worldpacks/candidates/orbit.json'));
    c.pack.factions[0].name = '여포 함대';
    writeFileSync(join(cdir, 'bad.json'), JSON.stringify(c));
    const r = run(runs, 'next', '--candidates', cdir, '--pick', 'bad');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('검증 실패');
    expect(existsSync(join(runs, 'season-002/balance.json'))).toBe(false);
    expect(existsSync(join(runs, 'season-002/log.json'))).toBe(false);
    // --llm 없이는 키가 있든 없든 LLM을 부르지 않는다: 키 없는 환경에서 위 실행이 모두 성공했다
  });
});
