-- AI NEWS > AI 랭킹 (261229): 하루 한 번 받은 순위를 담아 두는 표. 줄은 하나뿐이고 새로 받을 때마다 덮어쓴다.
-- 읽고 쓰는 것은 서버 함수(api/ai-rank.js)뿐이다. 브라우저 계정(anon · authenticated)은 못 연다.
-- 되돌리기: drop table public.ai_rank;
begin;
create table if not exists public.ai_rank (
    id smallint primary key check (id = 1),
    at timestamptz,
    items jsonb,
    tried_at timestamptz not null default 'epoch'
);
alter table public.ai_rank enable row level security;
revoke all on public.ai_rank from anon, authenticated;
grant select, update on public.ai_rank to service_role;
insert into public.ai_rank (id) values (1) on conflict do nothing;
commit;
