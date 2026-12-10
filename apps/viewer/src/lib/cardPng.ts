import type { Theme } from './theme';

/**
 * 명장면 카드 PNG (1200×630, 공유용 비율).
 * 지도 SVG를 복제해 화면에 적용된 스타일을 속성으로 박아 넣고(외부 CSS 없이도 같은 모습),
 * 이미지로 그린 뒤 헤드라인·한 줄 요약·세계 이름을 얹는다. 모든 작업은 브라우저 안에서만 한다.
 */
const STYLE_PROPS = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'display',
  'visibility',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'paint-order',
  'filter',
  'transform',
  'transform-origin',
];

function inlineStyles(src: Element, dst: Element) {
  const cs = getComputedStyle(src);
  const parts: string[] = [];
  for (const p of STYLE_PROPS) {
    const v = cs.getPropertyValue(p);
    if (!v || v === 'none' && (p === 'transform' || p === 'filter')) continue;
    if (p === 'transform' && src.getAttribute('transform')) continue; // 속성 transform이 우선
    parts.push(`${p}:${v}`);
  }
  // 애니메이션 중간 상태가 아니라 최종 상태로
  parts.push('animation:none', 'transition:none');
  dst.setAttribute('style', parts.join(';'));
  const a = src.children;
  const b = dst.children;
  for (let i = 0; i < a.length && i < b.length; i++) inlineStyles(a[i]!, b[i]!);
}

async function svgToImage(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  inlineStyles(svg, clone);
  const r = svg.getBoundingClientRect();
  clone.setAttribute('width', String(Math.round(r.width)));
  clone.setAttribute('height', String(Math.round(r.height)));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error('지도 이미지를 만들지 못했다'));
      img.src = url;
    });
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** 띄어쓰기 단위로 줄바꿈, 한 단어가 너무 길 때만 글자 단위로 자른다 */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width <= maxW) {
      cur = next;
      continue;
    }
    if (cur) lines.push(cur);
    cur = '';
    for (const ch of word) {
      if (ctx.measureText(cur + ch).width > maxW && cur) (lines.push(cur), (cur = ''));
      cur += ch;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export interface CardInfo {
  kicker: string;
  headline: string;
  line: string;
  world: string;
  factions: { name: string; color: string; score?: number }[];
}

export async function renderHighlightCard(svg: SVGSVGElement, info: CardInfo, theme: Theme): Promise<Blob> {
  const W = 1200;
  const H = 630;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const C = theme.colors;
  ctx.fillStyle = C.night;
  ctx.fillRect(0, 0, W, H);

  // 지도: 왼쪽 680px, 비율 유지해 가운데 잘라 채운다
  const img = await svgToImage(svg);
  const box = { x: 0, y: 0, w: 690, h: H };
  const s = Math.max(box.w / img.width, box.h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
  const fade = ctx.createLinearGradient(box.w - 160, 0, box.w, 0);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, C.night);
  ctx.fillStyle = fade;
  ctx.fillRect(box.w - 160, 0, 160, H);
  ctx.restore();

  const fontD = theme.display === 'round' ? "'Jua', 'Noto Sans KR', sans-serif" : theme.display === 'sans' ? "700 'Noto Sans KR', sans-serif" : "'Gowun Batang', serif";
  const fontB = "'Noto Sans KR', sans-serif";
  const X = 720;
  const maxW = W - X - 56;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.accent;
  ctx.font = `500 18px ${fontB}`;
  ctx.fillText(info.kicker, X, 92);

  ctx.fillStyle = C.accentHi;
  ctx.font = `700 50px ${fontD.replace(/^700 /, '')}`;
  let y = 160;
  for (const l of wrap(ctx, info.headline, maxW).slice(0, 3)) {
    ctx.fillText(l, X, y);
    y += 62;
  }
  ctx.fillStyle = C.text;
  ctx.font = `400 22px ${fontB}`;
  y += 8;
  for (const l of wrap(ctx, info.line, maxW).slice(0, 6)) {
    ctx.fillText(l, X, y);
    y += 35;
  }
  // 세력 점수 띠
  let fx = X;
  ctx.font = `500 17px ${fontB}`;
  for (const f of info.factions) {
    ctx.fillStyle = f.color;
    ctx.beginPath();
    ctx.arc(fx + 7, H - 92, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.text;
    const t = `${f.name}${f.score !== undefined ? ` ${f.score}` : ''}`;
    ctx.fillText(t, fx + 20, H - 86);
    fx += ctx.measureText(t).width + 44;
  }
  ctx.fillStyle = C.accent;
  ctx.fillRect(X, H - 58, 40, 2);
  ctx.font = `600 16px ${fontB}`;
  ctx.fillStyle = C.text;
  ctx.globalAlpha = 0.7;
  ctx.fillText(`TRI-TIDE · ${info.world}`, X, H - 30);
  ctx.globalAlpha = 1;
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG 변환 실패'))), 'image/png'));
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
