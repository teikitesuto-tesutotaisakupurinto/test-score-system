-- Data retention defaults requested for answer images, student personal data, and anonymized statistics.
-- Automatic execution intentionally remains disabled until deletion/backup/hold workflows are implemented and verified.
alter table public.students add column if not exists graduated_at date;

create table if not exists public.data_retention_policies (
  policy_key text primary key,
  display_name text not null,
  trigger_event text not null check (trigger_event in ('test_end','graduation','indefinite')),
  retention_years integer,
  retain_indefinitely boolean not null default false,
  execution_enabled boolean not null default false,
  description text not null default '',
  updated_at timestamptz not null default now(),
  constraint data_retention_years_nonnegative check (retention_years is null or retention_years >= 0),
  constraint data_retention_indefinite_valid check (not retain_indefinitely or retention_years is null)
);

insert into public.data_retention_policies
  (policy_key,display_name,trigger_event,retention_years,retain_indefinitely,execution_enabled,description)
values
  ('answer_images','答案画像','test_end',2,false,false,'試験終了日から2年後に答案画像を削除する。採点結果・集計値は別管理。'),
  ('student_personal_data','生徒の個人情報','graduation',0,false,false,'卒業日当日に個人を識別できる情報を匿名化する。'),
  ('anonymized_statistics','匿名化済み統計データ','indefinite',null,true,false,'再識別できない統計データは長期保管する。')
on conflict (policy_key) do nothing;

alter table public.data_retention_policies enable row level security;
revoke all on public.data_retention_policies from anon;
grant select,insert,update on public.data_retention_policies to authenticated;

drop policy if exists "Teachers can read retention policies" on public.data_retention_policies;
create policy "Teachers can read retention policies"
on public.data_retention_policies for select to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role::text = 'teacher'));

drop policy if exists "Teachers can manage retention policies" on public.data_retention_policies;
create policy "Teachers can manage retention policies"
on public.data_retention_policies for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role::text = 'teacher'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role::text = 'teacher'));
