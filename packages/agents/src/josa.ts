/** 한국어 조사 보정: "X이(가)" 같은 표기를 앞 글자 받침에 맞춰 고른다 */
const PAIRS: [string, string, string][] = [
  // [표기, 받침 있을 때, 받침 없을 때]
  ['이(가)', '이', '가'],
  ['은(는)', '은', '는'],
  ['을(를)', '을', '를'],
  ['와(과)', '과', '와'],
  ['과(와)', '과', '와'],
  ['(이)다', '이다', '다'],
  ['(이)라', '이라', '라'],
  ['(으)로', '으로', '로'],
];

function batchim(ch: string): number | null {
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return null;
  return code % 28;
}

export function josa(text: string): string {
  let out = text;
  for (const [mark, withB, withoutB] of PAIRS) {
    let idx = out.indexOf(mark);
    while (idx > 0) {
      const prev = out[idx - 1]!;
      const b = batchim(prev);
      let pick = b === null ? withoutB : b === 0 ? withoutB : withB;
      // ㄹ 받침 + (으)로 → 로
      if (mark === '(으)로' && b === 8) pick = '로';
      out = out.slice(0, idx) + pick + out.slice(idx + mark.length);
      idx = out.indexOf(mark, idx + pick.length);
    }
  }
  return out;
}
