-- Tri-Tide 연재 투표 (Supabase 무료 플랜). SQL Editor에 통째로 붙여 넣고 Run.
-- 원칙: 브라우저(anon 키)는 표를 직접 읽거나 쓰지 못한다.
--   읽기 = public_votes 뷰 (투표자 id 대신 해시만 보인다)
--   쓰기 = cast_vote 함수 (지금 열린 화에만, 한 사람 한 화 한 표, 다시 누르면 바뀜)
--   화 열기/닫기 = 연재 CLI가 service_role 키로 live_episodes 에 기록

create table if not exists live_episodes (
  season text not null,
  n int not null,
  closed boolean not null default false,   -- 시즌이 끝난 화는 true (투표 마감)
  published_at timestamptz not null default now(),
  primary key (season, n)
);

create table if not exists votes (
  season text not null,
  episode int not null,
  voter uuid not null,
  pick text not null check (pick in ('might', 'wealth', 'trust')),
  nickname text not null default '' check (char_length(nickname) <= 16),
  created_at timestamptz not null default now(),
  primary key (season, episode, voter)
);

alter table live_episodes enable row level security;
alter table votes enable row level security;
-- 정책을 하나도 두지 않으므로 anon/authenticated 는 두 표를 직접 읽거나 쓸 수 없다.
revoke all on votes from anon, authenticated;
revoke all on live_episodes from anon, authenticated;

create or replace view public_episodes as
  select season, n, closed, published_at from live_episodes;

create or replace view public_votes as
  select season, episode, encode(sha256(voter::text::bytea), 'hex') as voter_hash, pick, nickname, created_at
  from votes;

grant select on public_episodes to anon, authenticated;
grant select on public_votes to anon, authenticated;

create or replace function cast_vote(p_season text, p_episode int, p_voter uuid, p_pick text, p_nickname text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  open_n int;
  is_closed boolean;
begin
  select n, closed into open_n, is_closed
    from live_episodes where season = p_season order by n desc limit 1;
  if open_n is null or open_n <> p_episode or is_closed then
    raise exception 'voting closed for this episode';
  end if;
  insert into votes (season, episode, voter, pick, nickname)
    values (p_season, p_episode, p_voter, p_pick, left(coalesce(p_nickname, ''), 16))
  on conflict (season, episode, voter)
    do update set pick = excluded.pick, nickname = excluded.nickname, created_at = now();
end;
$$;

revoke all on function cast_vote(text, int, uuid, text, text) from public;
grant execute on function cast_vote(text, int, uuid, text, text) to anon, authenticated;
