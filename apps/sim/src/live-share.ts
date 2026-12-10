// 빌드된 사이트(dist/site)에 공유용 자원을 더한다. `npm run build:site` 다음에 실행.
//  1) 화마다 공유 카드 PNG: 가로 1200×630(링크 미리보기), 세로 1080×1920(쇼츠·릴스)
//     헤드리스 크롬으로 사이트의 #/card 화면을 찍는다. 이미 만든 카드는 runs/live/<id>/cards/ 에 남겨 다시 찍지 않는다.
//  2) 화마다 미리보기 태그(OG)가 붙은 정적 공유 페이지 s/<id>/<n>.html → 열면 그 화로 이동
//  3) 첫 화면(index.html)에 최신 화의 미리보기 태그
//
//   npm run live:share -- [--site-url https://name.github.io/tri-tide/] [--chrome /usr/bin/google-chrome] [--no-cards] [--reel] [--last K: 시즌마다 최근 K화만]
// SITE_URL 환경 변수도 된다. 미리보기 이미지는 절대 주소여야 해서, 주소가 없으면 2·3은 상대 주소로만 만든다.
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve } from 'node:path';
import type { Episode, LiveSeasonFile } from '@tri-tide/agents';
import { parseArgs } from './args.js';

const root = resolve(import.meta.dirname, '../../..');
const site = join(root, 'dist', 'site');
const args = parseArgs(process.argv.slice(2));
const siteUrl = (typeof args['site-url'] === 'string' ? args['site-url'] : process.env.SITE_URL ?? '').replace(/\/?$/, '/');
const absolute = siteUrl !== '/';

if (!existsSync(join(site, 'index.html'))) {
  console.error('dist/site 가 없다. 먼저 npm run build:site');
  process.exit(2);
}
const indexPath = join(root, 'runs', 'live', 'index.json');
if (!existsSync(indexPath)) {
  console.log('[share] 연재가 없다. 건너뛴다.');
  process.exit(0);
}
const index = JSON.parse(readFileSync(indexPath, 'utf8')) as { current: string | null; seasons: { id: string }[] };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- 1) 카드 ----------
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.mp4': 'video/mp4' };
function serve(): Promise<{ url: string; close: () => void }> {
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)).replace(/^(\.\.[/\\])+/, '');
    let file = join(site, path);
    if (!file.startsWith(site)) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => server.close() })));
}

function findChrome(): string | null {
  const c = [typeof args.chrome === 'string' ? args.chrome : '', process.env.CHROME_PATH ?? '', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return c.find((p) => p && existsSync(p)) ?? null;
}

const SIZES = { og: { width: 1200, height: 630 }, feed: { width: 1080, height: 1350 }, short: { width: 1080, height: 1920 } } as const;
export const cardFile = (id: string, n: number, kind: string, ext = 'jpg') => join(root, 'runs', 'live', id, 'cards', `ep-${n}-${kind}.${ext}`);

async function makeCards(jobs: { id: string; n: number }[], reelJobs: { id: string; n: number }[]) {
  const chrome = findChrome();
  if (!chrome) {
    console.warn('[share] 크롬을 찾지 못해 카드를 건너뛴다 (--chrome 경로 지정 가능)');
    return;
  }
  const { chromium } = await import('playwright-core');
  const srv = await serve();
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    for (const kind of ['og', 'feed', 'short'] as const) {
      const size = SIZES[kind];
      const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
      for (const { id, n } of jobs) {
        const out = cardFile(id, n, kind);
        if (existsSync(out)) continue;
        await page.goto('about:blank');
        await page.goto(`${srv.url}#/card/${id}/${n}/${kind}`);
        await page.waitForSelector('body[data-card-ready]', { timeout: 30_000 });
        mkdirSync(join(out, '..'), { recursive: true });
        // 인스타 게시 API는 JPEG만 받는다. 용량도 PNG의 1/5 정도
        await page.screenshot({ path: out, type: 'jpeg', quality: 88, clip: { x: 0, y: 0, ...size } });
        console.log(`[share] 카드 ${id} 제${n}화 ${kind}`);
      }
      await page.close();
    }
    for (const { id, n } of reelJobs) await makeReel(browser, srv.url, id, n);
  } finally {
    await browser.close();
    srv.close();
  }
}

/** 이번 화 영상(9:16 mp4): #/card/<id>/<n>/reel 을 녹화하고 ffmpeg로 H.264 mp4로 바꾼다 (릴스·쇼츠 규격) */
async function makeReel(browser: import('playwright-core').Browser, base: string, id: string, n: number) {
  const out = cardFile(id, n, 'reel', 'mp4');
  if (existsSync(out)) return;
  const { execFileSync } = await import('node:child_process');
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    console.warn('[share] ffmpeg 가 없어 영상을 건너뛴다');
    return;
  }
  const tmp = join(root, 'runs', 'live', id, 'cards', `.reel-${n}`);
  mkdirSync(tmp, { recursive: true });
  // 녹화는 절반 크기로 해서 가볍게, mp4로 바꿀 때 1080×1920으로 키운다
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 0.5, recordVideo: { dir: tmp, size: { width: 540, height: 960 } } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(`${base}#/card/${id}/${n}/reel`);
  await page.waitForSelector('body[data-card-done]', { timeout: 120_000 });
  const video = page.video();
  await ctx.close();
  const webm = await video!.path();
  // 첫 화면이 그려지기 전의 빈 프레임을 0.8초 잘라 낸다
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '0.8', '-i', webm, '-vf', 'scale=1080:1920:flags=lanczos,fps=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '21', '-movflags', '+faststart', '-an', out]);
  rmSync(tmp, { recursive: true, force: true });
  console.log(`[share] 영상 ${id} 제${n}화 (${((Date.now() - t0) / 1000).toFixed(0)}초 녹화)`);
}

// ---------- 2·3) 공유 페이지와 미리보기 태그 ----------
function ogTags(o: { title: string; desc: string; image: string; url: string }): string {
  return [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="TRI-TIDE 세 개의 조류" />`,
    `<meta property="og:title" content="${esc(o.title)}" />`,
    `<meta property="og:description" content="${esc(o.desc)}" />`,
    `<meta property="og:image" content="${esc(o.image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    ...(absolute ? [`<meta property="og:url" content="${esc(o.url)}" />`] : []),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="description" content="${esc(o.desc)}" />`,
  ].join('\n    ');
}

function episodeMeta(season: LiveSeasonFile, ep: Episode, id: string) {
  const name = season.meta.skin.packName;
  const label = ep.n === 0 ? '프롤로그' : `제${ep.n}화`;
  const title = `${name} ${label} 「${ep.title}」`;
  const desc = `${ep.teaser[0] ?? ''} 누가 이 시대의 주인이 될까? 매일 한 화, 승자를 예측하라.`.trim();
  const rel = `live/${id}/cards/ep-${ep.n}-og.jpg`;
  return { title, desc, rel, image: absolute ? siteUrl + rel : `../../${rel}` };
}

function writeSharePages(id: string, season: LiveSeasonFile, episodes: Episode[]) {
  const dir = join(site, 's', id);
  mkdirSync(dir, { recursive: true });
  for (const ep of episodes) {
    const m = episodeMeta(season, ep, id);
    const target = `../../#/live/${id}/${ep.n}`;
    const html = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(m.title)}</title>
    ${ogTags({ ...m, url: `${siteUrl}s/${id}/${ep.n}.html` })}
    <meta http-equiv="refresh" content="0; url=${esc(target)}" />
  </head>
  <body style="background:#08111c;color:#e9e1cf;font-family:sans-serif">
    <p><a href="${esc(target)}" style="color:#e7c57d">${esc(m.title)} 보러 가기</a></p>
  </body>
</html>
`;
    writeFileSync(join(dir, `${ep.n}.html`), html);
  }
  // 최신 화로 가는 고정 주소 (프로필 링크용)
  const last = episodes[episodes.length - 1]!;
  writeFileSync(join(dir, 'latest.html'), readFileSync(join(dir, `${last.n}.html`), 'utf8'));
}

function patchIndex(id: string, season: LiveSeasonFile, last: Episode) {
  const p = join(site, 'index.html');
  let html = readFileSync(p, 'utf8').replace(/\n?\s*<!-- live-og -->[\s\S]*?<!-- \/live-og -->/, '');
  const m = episodeMeta(season, last, id);
  const image = absolute ? m.image : `./${m.rel}`;
  html = html.replace('</head>', `    <!-- live-og -->\n    ${ogTags({ ...m, image, url: siteUrl })}\n    <!-- /live-og -->\n  </head>`);
  writeFileSync(p, html);
}

const jobs: { id: string; n: number }[] = [];
const loaded = index.seasons.map((s) => {
  const dir = join(root, 'runs', 'live', s.id);
  const season = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8')) as LiveSeasonFile;
  const episodes = JSON.parse(readFileSync(join(dir, 'episodes.json'), 'utf8')) as Episode[];
  const last = typeof args.last === 'string' ? Number(args.last) : Infinity;
  for (const e of episodes.slice(-last)) jobs.push({ id: s.id, n: e.n });
  return { id: s.id, season, episodes };
});
// 영상은 무거우므로 --reel 일 때 현재 연재의 최신 화만
const cur0 = loaded.find((s) => s.id === index.current);
const reelJobs = args.reel === true && cur0 ? [{ id: cur0.id, n: cur0.episodes[cur0.episodes.length - 1]!.n }].filter((j) => j.n > 0) : [];
if (args['no-cards'] !== true) await makeCards(jobs, reelJobs);
// 새로 찍은 카드를 빌드 결과에도 복사 (빌드는 카드 촬영 전에 끝났으므로)
for (const { id, n } of jobs)
  for (const [kind, ext] of [['og', 'jpg'], ['feed', 'jpg'], ['short', 'jpg'], ['reel', 'mp4']] as const) {
    const src = cardFile(id, n, kind, ext);
    const dst = join(site, 'live', id, 'cards', `ep-${n}-${kind}.${ext}`);
    if (existsSync(src) && !existsSync(dst)) {
      mkdirSync(join(dst, '..'), { recursive: true });
      copyFileSync(src, dst);
    }
  }
for (const s of loaded) writeSharePages(s.id, s.season, s.episodes);
const cur = loaded.find((s) => s.id === index.current);
if (cur) patchIndex(cur.id, cur.season, cur.episodes[cur.episodes.length - 1]!);
console.log(`[share] 공유 페이지 ${loaded.reduce((a, s) => a + s.episodes.length, 0)}개${absolute ? ` · ${siteUrl}` : ' (SITE_URL 없음: 미리보기 이미지가 상대 주소라 실제 공유 미리보기는 배포 때 채워진다)'}`);
