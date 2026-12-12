-- Google Classroom integration: encrypted teacher OAuth connection and local mappings.
create table if not exists public.google_classroom_connections (
  teacher_id uuid primary key references auth.users(id) on delete cascade,
  google_sub text not null,
  google_email text,
  access_token_ciphertext text not null,
  refresh_token_ciphertext text,
  token_expires_at timestamptz,
  scopes text[] not null default '{}',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.google_classroom_connections enable row level security;
revoke all on public.google_classroom_connections from anon, authenticated;

create table if not exists public.google_classroom_class_maps (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  google_course_id text not null,
  google_course_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (teacher_id, class_id),
  unique (teacher_id, google_course_id)
);
alter table public.google_classroom_class_maps enable row level security;
create policy "Teachers manage their own Classroom class maps"
on public.google_classroom_class_maps
for all to authenticated
using (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
)
with check (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
);

create table if not exists public.google_classroom_student_maps (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  google_user_id text not null,
  google_email text,
  google_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (teacher_id, student_id),
  unique (teacher_id, google_user_id)
);
alter table public.google_classroom_student_maps enable row level security;
create policy "Teachers manage their own Classroom student maps"
on public.google_classroom_student_maps
for all to authenticated
using (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
)
with check (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
);

create table if not exists public.google_classroom_coursework_maps (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  test_id uuid not null references public.tests(id) on delete cascade,
  google_course_id text not null,
  google_coursework_id text not null,
  max_points numeric not null check (max_points > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (teacher_id, test_id),
  unique (teacher_id, google_course_id, google_coursework_id)
);
alter table public.google_classroom_coursework_maps enable row level security;
create policy "Teachers manage their own Classroom coursework maps"
on public.google_classroom_coursework_maps
for all to authenticated
using (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
)
with check (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
);

create table if not exists public.google_classroom_sync_logs (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  test_id uuid references public.tests(id) on delete set null,
  action text not null,
  status text not null check (status in ('success','partial','error')),
  success_count integer not null default 0,
  error_count integer not null default 0,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.google_classroom_sync_logs enable row level security;
create policy "Teachers read their own Classroom sync logs"
on public.google_classroom_sync_logs
for select to authenticated
using (
  teacher_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('teacher','admin')
  )
);
