// 새 화가 공개되면 투표 저장소에 "이 화가 열렸다"를 알린다 (그 전 화의 투표는 자동으로 마감).
// SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY 가 없으면 아무것도 하지 않는다 (로컬/mock 투표).
import type { Episode } from '@tri-tide/agents';

export async function publishEpisodeToVoteStore(season: string, ep: Episode): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/live_episodes?on_conflict=season,n`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({ season, n: ep.n, closed: !!ep.ending, published_at: ep.publishedAt }),
  });
  if (!res.ok) throw new Error(`투표 저장소에 제${ep.n}화를 열지 못했다: ${res.status} ${await res.text()}`);
  console.log(`[votes] 제${ep.n}화 투표 ${ep.ending ? '마감(시즌 끝)' : '열림'}`);
}
