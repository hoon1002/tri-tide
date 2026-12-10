import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FactionId, Legacy, SeasonLog, TurnRecord } from '@tri-tide/engine';
import { FACTIONS, LegacySchema, MODIFIER_KO, SeasonLogSchema } from '@tri-tide/engine';
import { num, parseArgs } from './args.js';

/**
 * 옵시디언 볼트로 내보내기 (SPEC M5).
 *   npm run export:obsidian -- --season 3 [--out exports/obsidian]
 *   npm run export:obsidian -- --all
 * 시즌마다 폴더 하나: 시즌 문서, 장(章)별 문서, 인물·유물·세력 문서. 본문의 이름은 [[링크]]로 이어진다.
 * 인물 문서 이름에는 (S3)처럼 시즌을 붙인다: 평행우주 모드에서 같은 이름이 여러 시즌에 나오기 때문.
 */
const root = resolve(import.meta.dirname, '../../..');
const args = parseArgs(process.argv.slice(2));
const runs = typeof args.runs === 'string' ? resolve(root, args.runs) : join(root, 'runs');
const outRoot = typeof args.out === 'string' ? resolve(root, args.out) : join(root, 'exports', 'obsidian');
const ENDING_KO: Record<string, string> = { hegemony: '패권', equilibrium: '균형', collapse: '몰락', concord: '대화합' };
const ROLE_KO: Record<string, string> = { lord: '군주', advisor: '모사', general: '장수', free: '재야' };
const CONT_KO: Record<string, string> = { descendants: '후손', legend: '전설', parallel: '평행우주' };
const pad = (n: number) => String(n).padStart(3, '0');
/** 파일 이름에 못 쓰는 글자 제거 */
const safe = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, '').trim();
const yaml = (v: unknown) => JSON.stringify(v);

interface Rec {
  number: number;
  packName?: string;
  packId?: string;
  base?: string;
  tone?: string;
  mapTheme?: string;
  continuity?: { mode: string; from: number } | null;
  eraName?: string;
  status: string;
}

function chaptersOf(log: SeasonLog): { title: string; summary?: string; turns: TurnRecord[] }[] {
  const marked = log.turns.filter((t) => t.chapter);
  if (marked.length) {
    // LLM 사관의 장 구분을 그대로 쓴다
    return marked.map((t) => ({ title: t.chapter!.title, summary: t.chapter!.summary, turns: log.turns.filter((x) => x.turn >= t.chapter!.fromTurn && x.turn <= t.chapter!.toTurn) }));
  }
  // mock: 3년(12계절)씩 묶고, 그 안의 가장 극적인 헤드라인을 장 제목으로
  const out: { title: string; turns: TurnRecord[] }[] = [];
  for (let i = 0; i < log.turns.length; i += 12) {
    const ts = log.turns.slice(i, i + 12);
    const peak = ts.slice().sort((a, b) => b.chronicle.highlight - a.chronicle.highlight || a.turn - b.turn)[0]!;
    out.push({ title: peak.chronicle.headline, turns: ts });
  }
  return out;
}

function exportSeason(n: number) {
  const dir = join(runs, `season-${pad(n)}`);
  if (!existsSync(join(dir, 'log.json'))) throw new Error(`시즌 ${n}의 log.json이 없다 (${dir})`);
  const log = SeasonLogSchema.parse(JSON.parse(readFileSync(join(dir, 'log.json'), 'utf8')));
  const rec = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8')) as Rec;
  const legacy: Legacy | null = existsSync(join(dir, 'legacy.json')) ? LegacySchema.parse(JSON.parse(readFileSync(join(dir, 'legacy.json'), 'utf8'))) : null;
  const skin = log.meta.skin!;
  const S = `S${n}`;
  const world = skin.packName;
  const seasonDoc = `시즌 ${n} - ${safe(world)}`;
  const base = join(outRoot, safe(`시즌 ${pad(n)} ${world}`));
  for (const d of ['장', '인물', '유물', '세력']) mkdirSync(join(base, d), { recursive: true });

  const fName = (f: FactionId) => skin.factions[f].name;
  const facDoc = (f: FactionId) => `${safe(fName(f))} (${S})`;
  const charDoc = (name: string) => `${safe(name)} (${S})`;
  const relicDoc = (name: string) => `${safe(name)} (${S})`;

  // 본문 링크: 인물·세력 이름 → [[문서|이름]] (긴 이름부터, 한 번에 치환)
  const linkables = new Map<string, string>();
  for (const f of FACTIONS) linkables.set(fName(f), facDoc(f));
  for (const c of log.characters) linkables.set(c.name, charDoc(c.name));
  const names = [...linkables.keys()].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = names.length ? new RegExp(names.join('|'), 'g') : null;
  const link = (text: string) => (re ? text.replace(re, (m) => `[[${linkables.get(m)}|${m}]]`) : text);

  const chapters = chaptersOf(log);
  const chapDoc = (i: number) => `${S} ${String(i + 1).padStart(2, '0')} ${safe(chapters[i]!.title)}`;
  const chapterOfTurn = (turn: number) => chapters.findIndex((c) => c.turns.some((t) => t.turn === turn));
  const tags = ['tri-tide', `season-${n}`, `pack/${rec.base ?? log.meta.packId}`, `ending/${log.ending.kind}`, `tone/${skin.tone}`];
  const fm = (o: Record<string, unknown>) => `---\n${Object.entries(o).map(([k, v]) => `${k}: ${yaml(v)}`).join('\n')}\n---\n`;

  // ---- 장 ----
  chapters.forEach((ch, i) => {
    const t0 = ch.turns[0]!;
    const t1 = ch.turns[ch.turns.length - 1]!;
    const body = [
      fm({ season: n, pack: world, chapter: i + 1, turns: `${t0.turn}-${t1.turn}`, tags: [...tags, 'chapter'] }),
      `# ${ch.title}`,
      `[[${seasonDoc}]] · 제${i + 1}장 · T${t0.turn}~T${t1.turn} (${t0.year}년 ${t0.seasonName} ~ ${t1.year}년 ${t1.seasonName})`,
      ch.summary ? `\n> ${link(ch.summary)}\n` : '',
      ...ch.turns.map((t) => `- **T${t.turn} · ${t.year}년 ${t.seasonName}${t.chronicle.highlight >= 7 ? ` ★${t.chronicle.highlight}` : ''}** ${link(t.chronicle.headline)} — ${link(t.chronicle.line)}`),
      '',
      i > 0 ? `← [[${chapDoc(i - 1)}]]` : '',
      i < chapters.length - 1 ? `→ [[${chapDoc(i + 1)}]]` : '',
    ];
    writeFileSync(join(base, '장', `${chapDoc(i)}.md`), body.join('\n'));
  });

  // ---- 인물 ----
  const legendOf = new Map((legacy?.legends ?? []).map((l) => [l.name, l]));
  for (const c of log.characters) {
    const appear = log.turns.filter((t) => t.events.some((e) => e.character === c.id) || t.chronicle.line.includes(c.name));
    const lg = legendOf.get(c.name);
    const body = [
      fm({ season: n, pack: world, role: ROLE_KO[c.role] ?? c.role, faction: c.faction ? fName(c.faction) : '재야', legend: !!lg, tags: [...tags, 'character', ...(lg ? ['legend'] : [])] }),
      `# ${c.name}`,
      `[[${seasonDoc}]] · ${ROLE_KO[c.role] ?? c.role} · ${c.faction ? `[[${facDoc(c.faction)}|${fName(c.faction)}]]` : '재야'}`,
      lg ? `\n> **전설: ${lg.epithet} ${lg.name}**. ${lg.deed}\n` : '',
      `| ${Object.keys(c.stats).map((k) => skin.glossary[k] ?? k).join(' | ')} |`,
      `| ${Object.keys(c.stats).map(() => '---').join(' | ')} |`,
      `| ${Object.values(c.stats).join(' | ')} |`,
      '',
      appear.length ? '## 등장' : '',
      ...appear.slice(0, 40).map((t) => {
        const k = chapterOfTurn(t.turn);
        return `- T${t.turn} ${t.chronicle.headline}${k >= 0 ? ` ([[${chapDoc(k)}|${k + 1}장]])` : ''}`;
      }),
    ];
    writeFileSync(join(base, '인물', `${charDoc(c.name)}.md`), body.join('\n'));
  }

  // ---- 세력 ----
  for (const f of FACTIONS) {
    const x = skin.factions[f];
    const members = log.characters.filter((c) => c.faction === f);
    writeFileSync(
      join(base, '세력', `${facDoc(f)}.md`),
      [
        fm({ season: n, pack: world, archetype: f, score: log.ending.scores[f], winner: log.ending.winner === f, tags: [...tags, 'faction'] }),
        `# ${x.name}`,
        `[[${seasonDoc}]] · 원형 ${f} · 최종 점수 ${log.ending.scores[f]}${log.ending.winner === f ? ' · **승자**' : ''}`,
        x.motto ? `\n> “${x.motto}”\n` : '',
        x.description ?? '',
        '',
        '## 인물',
        ...members.map((c) => `- [[${charDoc(c.name)}|${c.name}]] (${ROLE_KO[c.role] ?? c.role})`),
      ].join('\n'),
    );
  }

  // ---- 유물 ----
  const next = existsSync(join(runs, `season-${pad(n + 1)}`, 'pack.json')) ? JSON.parse(readFileSync(join(runs, `season-${pad(n + 1)}`, 'pack.json'), 'utf8')) : null;
  for (const r of legacy?.relics ?? []) {
    const heir = next?.modifiers?.find((m: { source?: string }) => m.source === r.name) as { faction?: FactionId } | undefined;
    const heirName = heir?.faction ? next.factions.find((x: { archetype: string }) => x.archetype === heir.faction)?.name : null;
    writeFileSync(
      join(base, '유물', `${relicDoc(r.name)}.md`),
      [
        fm({ season: n, pack: world, hook: r.hook ?? null, holder: r.holder ?? null, tags: [...tags, 'relic'] }),
        `# ${r.name}`,
        `[[${seasonDoc}]]`,
        '',
        link(r.lore),
        '',
        r.hook ? `**다음 세계에 남는 힘**: ${MODIFIER_KO[r.hook]}${r.holder ? ` (${r.holder} 원형)` : ''}` : '',
        heirName ? `\n이어받은 이: 시즌 ${n + 1}의 ${heirName} → [[시즌 ${n + 1} - ${safe(next.name)}]]` : '',
      ].join('\n'),
    );
  }

  // ---- 시즌 문서 ----
  const e = log.ending;
  const prevRec = rec.continuity ? (JSON.parse(readFileSync(join(runs, `season-${pad(rec.continuity.from)}`, 'season.json'), 'utf8')) as Rec) : null;
  const body = [
    fm({
      season: n,
      pack: world,
      packId: log.meta.packId,
      ending: e.kind,
      winner: e.winner ? fName(e.winner) : null,
      turns: e.turn,
      era: legacy?.eraName ?? null,
      continuity: rec.continuity?.mode ?? null,
      mode: log.meta.mode,
      tags,
    }),
    `# 시즌 ${n}: ${world}`,
    legacy ? `## 「${legacy.eraName}」` : '',
    prevRec ? `이전 세계: [[시즌 ${prevRec.number} - ${safe(prevRec.packName ?? '')}]] (${CONT_KO[rec.continuity!.mode] ?? rec.continuity!.mode}로 이어짐)` : '첫 세계',
    next ? `다음 세계: [[시즌 ${n + 1} - ${safe(next.name)}]]` : '',
    '',
    skin.intro ? `> ${skin.intro}\n` : '',
    `**결말**: ${ENDING_KO[e.kind] ?? e.kind}${e.winner ? `, ${link(fName(e.winner))} 승리` : ', 승자 없음'} (T${e.turn})`,
    `**점수**: ${FACTIONS.map((f) => `[[${facDoc(f)}|${fName(f)}]] ${e.scores[f]}`).join(' / ')}`,
    '',
    legacy ? `## 시대 평가\n${link(legacy.summary)}\n` : '',
    '## 장',
    ...chapters.map((c, i) => `${i + 1}. [[${chapDoc(i)}|${c.title}]] (T${c.turns[0]!.turn}~T${c.turns[c.turns.length - 1]!.turn})`),
    '',
    ...(legacy
      ? [
          '## 전설',
          ...legacy.legends.map((l) => `- **${l.epithet}** ${log.characters.some((c) => c.name === l.name) ? `[[${charDoc(l.name)}|${l.name}]]` : l.name}: ${l.deed}`),
          '',
          '## 유물',
          ...legacy.relics.map((r) => `- [[${relicDoc(r.name)}|${r.name}]]`),
          '',
          '## 속담',
          ...legacy.proverbs.map((p) => `- “${p}”`),
          '',
          '## 지명 유래',
          ...legacy.placeOrigins.map((p) => `- **${p.place}**: ${link(p.origin)}`),
          '',
          '## 시대의 상처',
          ...legacy.scars.map((s) => `- ${s}`),
          '',
          '## 다음 이야기의 씨앗',
          ...legacy.lingeringTensions.map((s) => `- ${s}`),
        ]
      : []),
  ];
  writeFileSync(join(base, `${seasonDoc}.md`), body.join('\n'));
  const count = chapters.length + log.characters.length + 3 + (legacy?.relics.length ?? 0) + 1;
  console.log(`시즌 ${n} ${world} → ${base} (문서 ${count}개)`);
}

const all = existsSync(runs)
  ? readdirSync(runs)
      .map((d) => /^season-(\d{3})$/.exec(d)?.[1])
      .filter((x): x is string => !!x)
      .map(Number)
      .filter((k) => existsSync(join(runs, `season-${pad(k)}`, 'log.json')))
  : [];
const list = args.all === true ? all : [num(args.season, NaN)];
if (!list.length || list.some((x) => !Number.isFinite(x))) {
  console.error('사용법: npm run export:obsidian -- --season <번호>   (또는 --all)');
  process.exit(2);
}
for (const k of list) exportSeason(k);
