// 새 화를 SNS에 올린다. 공식 API만 쓴다 (Instagram Graph API · Threads API · YouTube Data API).
// 기본은 연습(dry-run): 게시물 파일만 runs/live/<id>/social/ep-<n>/ 에 쓰고 아무 데도 올리지 않는다.
//
//   npm run live:social                         # 연습: 최신 화 게시물 파일 만들기
//   npm run live:social -- --publish            # 실제 게시 (환경 변수가 있는 플랫폼만)
//   npm run live:social -- --n 7                # 특정 화
//
// 실제 게시에 필요한 환경 변수 (없는 플랫폼은 건너뛴다):
//   SITE_URL                                    배포된 사이트 주소 (이미지·영상은 공개 주소여야 한다)
//   IG_USER_ID, IG_ACCESS_TOKEN                 인스타그램 프로 계정 (Instagram 로그인 방식 토큰)
//   SOCIAL_INSTAGRAM=feed,story,reel            올릴 형식 (기본 feed,story)
//   THREADS_USER_ID, THREADS_ACCESS_TOKEN       스레드
//   YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN   유튜브 쇼츠 (영상이 있을 때만)
// 한 화를 같은 곳에 두 번 올리지 않도록 published.json 에 기록한다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Episode, LiveSeasonFile } from '@tri-tide/agents';
import type { FactionId } from '@tri-tide/engine';
import { parseArgs } from './args.js';

const root = resolve(import.meta.dirname, '../../..');
const args = parseArgs(process.argv.slice(2));
const publish = args.publish === true;
const IG_VERSION = process.env.IG_API_VERSION ?? 'v27.0';

const indexFile = join(root, 'runs', 'live', 'index.json');
if (!existsSync(indexFile)) {
  console.log('[social] 연재가 없다. 건너뛴다.');
  process.exit(0);
}
const index = JSON.parse(readFileSync(indexFile, 'utf8')) as { current: string | null };
const id = typeof args.id === 'string' ? args.id : index.current;
if (!id) {
  console.error('연재가 없다');
  process.exit(2);
}
const dir = join(root, 'runs', 'live', id);
const season = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8')) as LiveSeasonFile;
const episodes = JSON.parse(readFileSync(join(dir, 'episodes.json'), 'utf8')) as Episode[];
const found = typeof args.n === 'string' ? episodes.find((e) => e.n === Number(args.n)) : episodes[episodes.length - 1];
if (!found) {
  console.error('그런 화가 없다');
  process.exit(2);
}
const ep: Episode = found;
const skin = season.meta.skin;
const fname = (f: FactionId) => skin.factions[f].name;
const siteUrl = (process.env.SITE_URL ?? (typeof args['site-url'] === 'string' ? args['site-url'] : '')).replace(/\/?$/, '/');
const hasSite = siteUrl !== '/';
const shareLink = hasSite ? `${siteUrl}s/${id}/${ep.n}.html` : '';
const media = (kind: string, ext = 'jpg') => ({ file: join(dir, 'cards', `ep-${ep.n}-${kind}.${ext}`), url: hasSite ? `${siteUrl}live/${id}/cards/ep-${ep.n}-${kind}.${ext}` : '' });

// ---------------- 게시물 문구 ----------------
const label = ep.n === 0 ? '프롤로그' : `제${ep.n}화`;
const ranking = ep.standings
  .filter((s) => s.alive)
  .sort((a, b) => b.score - a.score)
  .map((s) => `${fname(s.faction)} ${s.score}`)
  .join(' · ');
const line = ep.highlights[0]?.line ?? '';
const teaser = ep.ending ? '' : (ep.teaser[0] ?? '');
const winnerLine = ep.ending ? (ep.ending.winner ? `시대가 끝났다. ${fname(ep.ending.winner)}의 시대.` : '시대가 끝났다. 누구의 시대도 아니었다.') : '';
const ai = ep.mode !== 'mock';
const tags = ['#세개의조류', '#tritide', '#전략시뮬레이션', '#웹소설', '#매일연재', '#승자예측', '#세력전', '#판타지', ...(ai ? ['#AI소설'] : [])];
const question = ep.ending ? '최종 순위표는 사이트에서.' : '누가 이 시대의 주인이 될까? 예측 투표는 매일 저녁 8시 새 화가 열리기 전까지.';

function caption(where: 'instagram' | 'threads' | 'youtube'): string {
  const link = where === 'instagram' ? '👉 투표는 프로필 링크에서' : shareLink ? `👉 ${shareLink}` : '';
  const parts = [`[${skin.packName} · ${label}] ${ep.title}`, line, winnerLine, teaser ? `▶ 다음 화 예고\n${teaser}` : '', ranking ? `지금 점수: ${ranking}` : '', question, link, ai ? '(이야기의 판단과 서술 일부는 AI가 만들었다)' : ''].filter(Boolean);
  if (where === 'threads') {
    // 스레드는 500자. 길면 예고부터 줄인다
    let text = [...parts, tags.slice(0, 3).join(' ')].join('\n\n');
    if ([...text].length > 500) text = [parts[0], teaser || winnerLine, question, link].filter(Boolean).join('\n\n');
    return [...text].slice(0, 500).join('');
  }
  return [...parts, tags.join(' ')].join('\n\n');
}
const ytTitle = [...`${ep.title} | ${skin.packName} ${label} #Shorts`].slice(0, 100).join('');

// ---------------- 파일로 쓰기 (연습 모드의 결과물이자 기록) ----------------
const outDir = join(dir, 'social', `ep-${ep.n}`);
mkdirSync(outDir, { recursive: true });
const post = {
  season: id,
  episode: ep.n,
  title: ep.title,
  mode: ep.mode,
  instagram: { caption: caption('instagram'), feed: media('feed'), story: media('short'), reel: media('reel', 'mp4') },
  threads: { text: caption('threads'), image: media('og') },
  youtube: { title: ytTitle, description: caption('youtube'), video: media('reel', 'mp4') },
};
writeFileSync(join(outDir, 'post.json'), JSON.stringify(post, null, 2));
writeFileSync(join(outDir, 'caption-instagram.txt'), post.instagram.caption + '\n');
writeFileSync(join(outDir, 'caption-threads.txt'), post.threads.text + '\n');
console.log(`[social] ${id} ${label} 게시물 → ${outDir}`);
for (const [k, m] of Object.entries({ feed: post.instagram.feed, story: post.instagram.story, reel: post.instagram.reel })) if (!existsSync(m.file)) console.log(`  (아직 없음: ${k} 카드. npm run live:share 를 먼저)`);

if (!publish) {
  console.log('  연습 모드: 아무 데도 올리지 않았다. 실제 게시는 --publish');
  process.exit(0);
}
if (!hasSite) {
  console.error('실제 게시에는 SITE_URL 이 필요하다 (인스타·스레드는 공개 주소의 이미지를 가져간다).');
  process.exit(2);
}

// ---------------- 실제 게시 ----------------
const recordPath = join(outDir, 'published.json');
const record: Record<string, string> = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {};
const save = () => writeFileSync(recordPath, JSON.stringify(record, null, 2));
const SLEEP_SCALE = Number(process.env.SOCIAL_SLEEP_SCALE ?? 1); // 테스트용
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms * SLEEP_SCALE));

/** 배포 직후엔 파일이 아직 안 보일 수 있다. 최대 5분 기다린다 */
async function waitPublic(url: string) {
  for (let i = 0; i < 20; i++) {
    const r = await fetch(url, { method: 'HEAD' }).catch(() => null);
    if (r?.ok) return;
    await sleep(15_000);
  }
  throw new Error(`공개 주소에서 파일을 찾지 못했다: ${url}`);
}

async function call(url: string, init: RequestInit & { token: string }): Promise<Record<string, unknown>> {
  const { token, ...rest } = init;
  const r = await fetch(url, { ...rest, headers: { ...(rest.headers ?? {}), Authorization: `Bearer ${token}` } });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(`${new URL(url).pathname} → ${r.status} ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  return body;
}

async function instagram() {
  const user = process.env.IG_USER_ID;
  const token = process.env.IG_ACCESS_TOKEN;
  if (!user || !token) return console.log('  인스타그램: 설정 없음, 건너뜀');
  const base = process.env.IG_API_BASE ?? `https://graph.instagram.com/${IG_VERSION}`;
  const kinds = (process.env.SOCIAL_INSTAGRAM ?? 'feed,story').split(',').map((s) => s.trim());
  const json = (o: Record<string, unknown>) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o), token });
  const waitReady = async (container: string) => {
    for (let i = 0; i < 10; i++) {
      const s = await call(`${base}/${container}?fields=status_code`, { token });
      if (s.status_code === 'FINISHED') return;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`인스타 컨테이너 ${s.status_code}`);
      await sleep(i < 3 ? 10_000 : 30_000);
    }
    throw new Error('인스타 컨테이너가 준비되지 않았다');
  };
  for (const kind of kinds) {
    const key = `instagram:${kind}`;
    if (record[key]) {
      console.log(`  인스타 ${kind}: 이미 올림 (${record[key]})`);
      continue;
    }
    const m = kind === 'feed' ? post.instagram.feed : kind === 'story' ? post.instagram.story : post.instagram.reel;
    if (!existsSync(m.file)) {
      console.log(`  인스타 ${kind}: 파일 없음, 건너뜀`);
      continue;
    }
    await waitPublic(m.url);
    const body: Record<string, unknown> =
      kind === 'feed'
        ? { image_url: m.url, caption: post.instagram.caption }
        : kind === 'story'
          ? { image_url: m.url, media_type: 'STORIES' }
          : { video_url: m.url, media_type: 'REELS', caption: post.instagram.caption, share_to_feed: false };
    if (ai && kind !== 'story') body.is_ai_generated = true;
    const c = await call(`${base}/${user}/media`, json(body));
    await waitReady(String(c.id));
    const p = await call(`${base}/${user}/media_publish`, json({ creation_id: c.id }));
    record[key] = String(p.id);
    save();
    console.log(`  인스타 ${kind}: 게시 ${p.id}`);
  }
}

async function threads() {
  const user = process.env.THREADS_USER_ID;
  const token = process.env.THREADS_ACCESS_TOKEN;
  if (!user || !token) return console.log('  스레드: 설정 없음, 건너뜀');
  if (record.threads) return console.log(`  스레드: 이미 올림 (${record.threads})`);
  const base = process.env.THREADS_API_BASE ?? 'https://graph.threads.com/v1.0';
  await waitPublic(post.threads.image.url);
  const q = (o: Record<string, string>) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString(), token });
  const c = await call(`${base}/${user}/threads`, q({ media_type: 'IMAGE', image_url: post.threads.image.url, text: post.threads.text }));
  await sleep(30_000); // 문서 권장: 만들고 30초쯤 뒤 게시
  const p = await call(`${base}/${user}/threads_publish`, q({ creation_id: String(c.id) }));
  record.threads = String(p.id);
  save();
  console.log(`  스레드: 게시 ${p.id}`);
}

async function youtube() {
  const { YT_CLIENT_ID: cid, YT_CLIENT_SECRET: secret, YT_REFRESH_TOKEN: refresh } = process.env;
  if (!cid || !secret || !refresh) return console.log('  유튜브: 설정 없음, 건너뜀');
  if (record.youtube) return console.log(`  유튜브: 이미 올림 (${record.youtube})`);
  const v = post.youtube.video;
  if (!existsSync(v.file)) return console.log('  유튜브: 영상 없음 (live:share --reel), 건너뜀');
  const tok = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cid, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }).toString(),
  });
  if (!tok.ok) throw new Error(`유튜브 토큰 갱신 실패 ${tok.status}`);
  const token = String(((await tok.json()) as { access_token: string }).access_token);
  const bytes = readFileSync(v.file);
  const meta = {
    snippet: { title: post.youtube.title, description: post.youtube.description, categoryId: '24', defaultLanguage: 'ko', tags: ['세개의조류', 'tritide', '전략시뮬레이션', '웹소설', 'Shorts'] },
    status: { privacyStatus: process.env.YT_PRIVACY ?? 'public', selfDeclaredMadeForKids: false },
  };
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(bytes.length) },
    body: JSON.stringify(meta),
  });
  const loc = init.headers.get('location');
  if (!init.ok || !loc) throw new Error(`유튜브 업로드 시작 실패 ${init.status}`);
  const up = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: bytes });
  if (!up.ok) throw new Error(`유튜브 업로드 실패 ${up.status}`);
  const vid = String(((await up.json()) as { id: string }).id);
  record.youtube = vid;
  save();
  console.log(`  유튜브: 게시 https://youtube.com/shorts/${vid}`);
}

// 한 플랫폼이 실패해도 나머지는 계속한다. 실패가 있으면 마지막에 종료 코드 1
let failed = 0;
for (const [name, fn] of [['인스타그램', instagram], ['스레드', threads], ['유튜브', youtube]] as const) {
  try {
    await fn();
  } catch (e) {
    failed++;
    console.error(`  ${name} 실패: ${(e as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
