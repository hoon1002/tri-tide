import { describe, expect, it } from 'vitest';
import { josa } from '../src/josa.js';

describe('조사 보정', () => {
  it('받침에 맞춰 고른다', () => {
    expect(josa('철갑 맹약이(가) 황금 상단와(과) 손을 잡았다')).toBe('철갑 맹약이 황금 상단과 손을 잡았다');
    expect(josa('안개 수도회이(가) 소금바위을(를) 쳤다')).toBe('안개 수도회가 소금바위를 쳤다');
    expect(josa('새 주인은 철갑 맹약(이)다')).toBe('새 주인은 철갑 맹약이다');
    expect(josa('바람이 서풍(으)로, 등불곶(으)로, 갈매기둥지(으)로, 별(으)로')).toBe('바람이 서풍으로, 등불곶으로, 갈매기둥지로, 별로');
  });
});
