-- Student-safe question averages from published marked answer sheets.
-- No score or answer records are modified.
create or replace function public.get_student_question_average_rates(
  p_test_id uuid,
  p_subject_id uuid
)
returns table (
  layout_box_id uuid,
  score_rate numeric,
  average_score numeric,
  examinee_count integer
)
language sql
stable
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $function$
  with authorized_student as (
    select public.my_student_id() as student_id
    where auth.uid() is not null
      and coalesce(public.my_role()::text, '') = 'student'
      and public.my_student_id() is not null
      and exists (
        select 1
        from public.tests t
        join public.answer_sheets own
          on own.test_id = t.id
         and own.student_id = public.my_student_id()
         and own.status = 'published'
        where t.id = p_test_id
          and t.results_published = true
          and own.subject_id = p_subject_id
      )
  ),
  published_sheets as (
    select a.id
    from public.answer_sheets a
    join authorized_student authz on true
    where a.test_id = p_test_id
      and a.subject_id = p_subject_id
      and a.status = 'published'
      and a.student_id is not null
  ),
  per_sheet_scores as (
    select s.answer_sheet_id, s.layout_box_id, sum(s.score)::numeric as score
    from public.scores s
    join published_sheets ps on ps.id = s.answer_sheet_id
    where s.status = 'marked'
      and s.layout_box_id is not null
    group by s.answer_sheet_id, s.layout_box_id
  )
  select
    b.id as layout_box_id,
    avg(least(100::numeric, greatest(0::numeric,
      coalesce(pss.score, 0) / nullif(b.points, 0) * 100
    )))::numeric as score_rate,
    avg(coalesce(pss.score, 0))::numeric as average_score,
    count(ps.id)::integer as examinee_count
  from public.layout_boxes b
  cross join authorized_student authz
  join published_sheets ps on true
  left join per_sheet_scores pss
    on pss.answer_sheet_id = ps.id
   and pss.layout_box_id = b.id
  where b.test_id = p_test_id
    and b.subject_id = p_subject_id
    and b.box_type = 'answer'
    and coalesce(b.box_role, 'answer') in ('answer', 'minor')
    and coalesce(b.points, 0) > 0
    and coalesce(btrim(b.label), '') not in ('QR','氏名','生徒番号','小計','合計','総計')
  group by b.id, b.sort_order
  order by b.sort_order, b.id;
$function$;

revoke all on function public.get_student_question_average_rates(uuid, uuid) from public;
revoke all on function public.get_student_question_average_rates(uuid, uuid) from anon;
grant execute on function public.get_student_question_average_rates(uuid, uuid) to authenticated;
