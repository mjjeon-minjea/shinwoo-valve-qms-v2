-- 승인원 관리(261230): 특수품 검토의뢰서 한 부 = 한 줄. 메인 DB 전용 — users.auth_id 가 글자형이라 정책 비교식만 테스트웹과 다르다.
-- 새로 만드는 것만 있다: 표 1 · 비공개 보관함 1 · 정책 3. 줄은 서버 함수(api/approval-review.js)가 넣고, 화면은 처리 상태 3칸만 바꾼다.
-- 되돌리기: drop policy approval_docs_read_quality_active on storage.objects; drop table public.approval_reviews; (보관함은 파일을 비운 뒤 지운다)
begin;

do $$ begin
  if to_regclass('public.approval_reviews') is not null then raise exception 'HOLD: public.approval_reviews 가 이미 있음'; end if;
  if exists (select 1 from storage.buckets where id = 'approval-docs') then raise exception 'HOLD: approval-docs 보관함이 이미 있음'; end if;
end $$;

create table public.approval_reviews (
  id            text primary key,                  -- 의뢰서 문서번호(예: D261022002)
  order_no      text not null,                     -- 수주번호 = PLM 접수번호
  requester     text not null,
  requested_at  date not null,
  lines         jsonb not null check (jsonb_typeof(lines) = 'array' and lines <> '[]'),
  status        text not null default 'new' check (status in ('new', 'check', 'fixing', 'closed')),
  approval_no   text,
  drawing_rev   text,
  reviewed_at   timestamptz,
  result        jsonb,                             -- 줄 × 19항목 × 문서 5칸. 대조 전이면 비어 있다
  files         jsonb not null default '{}',       -- 문서 이름 → approval-docs 안 경로
  status_by     text,
  status_at     timestamptz,
  updated_at    timestamptz not null default now()
);
comment on table public.approval_reviews is '승인원 관리: 특수품 의뢰서와 19항목 대조 결과(줄은 서버 함수만 넣고, 화면은 처리 상태만 바꾼다)';

alter table public.approval_reviews enable row level security;
revoke all on table public.approval_reviews from anon, authenticated;
grant select, update (status, status_by, status_at) on table public.approval_reviews to authenticated;
grant all on table public.approval_reviews to service_role;
create policy approval_reviews_select_quality_active on public.approval_reviews
  for select to authenticated using (exists (select 1 from public.users u where u.auth_id = (auth.uid())::text and u.status = 'Active' and btrim(coalesce(u.company, '')) = '품질보증부'));
create policy approval_reviews_status_quality_active on public.approval_reviews
  for update to authenticated using (exists (select 1 from public.users u where u.auth_id = (auth.uid())::text and u.status = 'Active' and btrim(coalesce(u.company, '')) = '품질보증부'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('approval-docs', 'approval-docs', false, 52428800, array['application/pdf']);
create policy approval_docs_read_quality_active on storage.objects
  for select to authenticated using (bucket_id = 'approval-docs' and exists (select 1 from public.users u where u.auth_id = (auth.uid())::text and u.status = 'Active' and btrim(coalesce(u.company, '')) = '품질보증부'));

notify pgrst, 'reload schema';
commit;
