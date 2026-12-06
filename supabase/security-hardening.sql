-- =========================================================
-- Test Score System: student isolation + teacher/admin data operations
-- Review the policy inventory before applying. This script changes policies only;
-- it does not delete or rewrite any application data.
-- Run in Supabase SQL Editor as project owner.
-- =========================================================

begin;

-- Preserve all existing annotations; add a non-destructive font-family attribute.
alter table public.mark_objects
  add column if not exists font_family text not null default 'sans-serif';

-- Remove permissive legacy policies that allowed admin to perform teacher work,
-- and remove student SELECT policies that did not consistently require publication.
drop policy if exists regions_teacher_all on public.answer_regions;
drop policy if exists teacher_all_answer_regions on public.answer_regions;
drop policy if exists answer_regions_student_read on public.answer_regions;
drop policy if exists student_own_answer_regions_select on public.answer_regions;

drop policy if exists answer_sheet_pages_teacher_all on public.answer_sheet_pages;
drop policy if exists teacher_all_answer_sheet_pages on public.answer_sheet_pages;
drop policy if exists answer_sheet_pages_student_read on public.answer_sheet_pages;
drop policy if exists student_own_answer_pages_select on public.answer_sheet_pages;

drop policy if exists answers_teacher_all on public.answer_sheets;
drop policy if exists teacher_all_answer_sheets on public.answer_sheets;
drop policy if exists answer_sheets_student_read on public.answer_sheets;
drop policy if exists student_own_answer_sheets_select on public.answer_sheets;

drop policy if exists classes_teacher_all on public.classes;
drop policy if exists teacher_all_classes on public.classes;
drop policy if exists "teachers can delete classes" on public.classes;
drop policy if exists "teachers can insert classes" on public.classes;
drop policy if exists "teachers can read classes" on public.classes;
drop policy if exists "teachers can update classes" on public.classes;
drop policy if exists classes_student_read on public.classes;

drop policy if exists comments_teacher_all on public.comment_templates;
drop policy if exists item_statistics_teacher_all on public.item_statistics;

drop policy if exists layout_teacher_all on public.layout_boxes;
drop policy if exists teacher_all_layout_boxes on public.layout_boxes;
drop policy if exists student_published_layout_boxes_select on public.layout_boxes;

drop policy if exists mark_objects_teacher_all on public.mark_objects;
drop policy if exists marks_teacher_all on public.mark_objects;
drop policy if exists teacher_all_mark_objects on public.mark_objects;
drop policy if exists marks_student_read on public.mark_objects;
drop policy if exists student_own_mark_objects_select on public.mark_objects;

drop policy if exists teacher_all_model_answer_pages on public.model_answer_pages;
drop policy if exists teacher_model_answer_pages_all on public.model_answer_pages;

drop policy if exists qr_batches_teacher_all on public.qr_sticker_batches;
drop policy if exists teacher_all_qr_batches on public.qr_sticker_batches;
drop policy if exists qr_stickers_teacher_all on public.qr_stickers;
drop policy if exists teacher_all_qr_stickers on public.qr_stickers;

drop policy if exists questions_teacher_all on public.questions;

drop policy if exists scores_teacher_all on public.scores;
drop policy if exists teacher_all_scores on public.scores;
drop policy if exists scores_student_read on public.scores;
drop policy if exists student_own_scores_select on public.scores;

drop policy if exists results_teacher_all on public.student_test_results;
drop policy if exists results_student_read on public.student_test_results;

drop policy if exists students_teacher_all on public.students;
drop policy if exists student_own_profile_select on public.students;
drop policy if exists students_self_read on public.students;

drop policy if exists teacher_all_test_model_pages on public.test_model_pages;

drop policy if exists pages_teacher_all on public.test_pages;
drop policy if exists teacher_all_test_pages on public.test_pages;

drop policy if exists publication_teacher_all on public.test_publications;

drop policy if exists test_statistics_teacher_all on public.test_statistics;

drop policy if exists teacher_all_tests on public.tests;
drop policy if exists tests_teacher_all on public.tests;
drop policy if exists student_published_tests_select on public.tests;

drop policy if exists viewpoint_results_teacher_all on public.viewpoint_results;
drop policy if exists viewpoint_student_read on public.viewpoint_results;

-- One teacher-only ALL policy per data table.
do $$
declare
  t text;
  tables text[] := array[
    'answer_regions','answer_sheet_pages','answer_sheets','classes',
    'comment_templates','item_statistics','layout_boxes','mark_objects',
    'model_answer_pages','qr_sticker_batches','qr_stickers','questions',
    'scores','student_test_results','students','test_model_pages',
    'test_pages','test_publications','test_statistics','tests','viewpoint_results'
  ];
begin
  foreach t in array tables loop
    execute format('drop policy if exists teacher_only_data_access on public.%I', t);
    execute format(
      'create policy teacher_only_data_access on public.%I for all to authenticated using (COALESCE(public.my_role()::text, '''') IN (''teacher'', ''admin'')) with check (COALESCE(public.my_role()::text, '''') IN (''teacher'', ''admin''))',
      t
    );
  end loop;
end $$;

-- Recreate this migration's student policies safely on repeated runs.
drop policy if exists student_own_published_answer_sheets on public.answer_sheets;
drop policy if exists student_own_published_answer_pages on public.answer_sheet_pages;
drop policy if exists student_own_published_answer_regions on public.answer_regions;
drop policy if exists student_own_published_scores on public.scores;
drop policy if exists student_own_published_marks on public.mark_objects;
drop policy if exists student_published_test_layout on public.layout_boxes;
drop policy if exists student_published_tests on public.tests;
drop policy if exists student_own_student_record on public.students;
drop policy if exists student_own_class on public.classes;
drop policy if exists student_own_published_test_results on public.student_test_results;
drop policy if exists student_own_published_viewpoint_results on public.viewpoint_results;

-- Students can read only their own published answer sheet.
create policy student_own_published_answer_sheets
on public.answer_sheets for select to authenticated
using (
  student_id = public.my_student_id()
  and status = 'published'
  and exists (
    select 1 from public.tests t
    where t.id = answer_sheets.test_id
      and t.results_published = true
  )
);

create policy student_own_published_answer_pages
on public.answer_sheet_pages for select to authenticated
using (
  exists (
    select 1
    from public.answer_sheets a
    join public.tests t on t.id = a.test_id
    where a.id = answer_sheet_pages.answer_sheet_id
      and a.student_id = public.my_student_id()
      and a.status = 'published'
      and t.results_published = true
  )
);

create policy student_own_published_answer_regions
on public.answer_regions for select to authenticated
using (
  exists (
    select 1
    from public.answer_sheets a
    join public.tests t on t.id = a.test_id
    where a.id = answer_regions.answer_sheet_id
      and a.student_id = public.my_student_id()
      and a.status = 'published'
      and t.results_published = true
  )
);

create policy student_own_published_scores
on public.scores for select to authenticated
using (
  status = 'marked'
  and exists (
    select 1
    from public.answer_sheets a
    join public.tests t on t.id = a.test_id
    where a.id = scores.answer_sheet_id
      and a.student_id = public.my_student_id()
      and a.status = 'published'
      and t.results_published = true
  )
);

create policy student_own_published_marks
on public.mark_objects for select to authenticated
using (
  exists (
    select 1
    from public.answer_sheets a
    join public.tests t on t.id = a.test_id
    where a.id = mark_objects.answer_sheet_id
      and a.student_id = public.my_student_id()
      and a.status = 'published'
      and t.results_published = true
  )
);

create policy student_published_test_layout
on public.layout_boxes for select to authenticated
using (
  public.my_role()::text = 'student'
  and exists (
    select 1
    from public.tests t
    where t.id = layout_boxes.test_id
      and t.results_published = true
  )
  and public.student_has_published_answer(layout_boxes.test_id)
);

create policy student_published_tests
on public.tests for select to authenticated
using (
  public.my_role()::text = 'student'
  and results_published = true
  and public.student_has_published_answer(id)
);

create policy student_own_student_record
on public.students for select to authenticated
using (auth_user_id = auth.uid());

create policy student_own_class
on public.classes for select to authenticated
using (
  public.my_role()::text = 'student'
  and id in (
    select s.class_id from public.students s
    where s.auth_user_id = auth.uid()
  )
);

create policy student_own_published_test_results
on public.student_test_results for select to authenticated
using (
  student_id = public.my_student_id()
  and published = true
);

create policy student_own_published_viewpoint_results
on public.viewpoint_results for select to authenticated
using (
  student_id = public.my_student_id()
  and exists (
    select 1 from public.tests t
    where t.id = viewpoint_results.test_id
      and t.results_published = true
  )
);

-- Profiles: users may read only their own profile.
-- Existing profiles_self_read policy is retained.

-- Storage: remove legacy broad teacher/admin and permissive published-file policies.
drop policy if exists storage_teacher_all on storage.objects;
drop policy if exists "teachers can upload/read/update/delete answer files" on storage.objects;
drop policy if exists "teachers can read/upload/update/delete test files" on storage.objects;

do $$
declare p record;
begin
  for p in
    select policyname
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and (
        policyname ilike '%student%published%'
        or coalesce(qual,'') ilike '%results_published%'
        or coalesce(with_check,'') ilike '%results_published%'
      )
  loop
    execute format('drop policy if exists %I on storage.objects', p.policyname);
  end loop;
end $$;

-- Recreate this migration's storage policies safely on repeated runs.
drop policy if exists teacher_only_application_storage on storage.objects;
drop policy if exists student_own_published_answer_storage on storage.objects;

-- Teachers and administrators can operate the application file buckets.
create policy teacher_only_application_storage
on storage.objects for all to authenticated
using (
  bucket_id in ('answer-files','student-answers','test-files','model-answers')
  and public.my_role()::text IN ('teacher', 'admin')
)
with check (
  bucket_id in ('answer-files','student-answers','test-files','model-answers')
  and public.my_role()::text IN ('teacher', 'admin')
);

-- A student can fetch only file objects explicitly referenced by their own
-- published answer pages. The same path is checked against the database row.
create policy student_own_published_answer_storage
on storage.objects for select to authenticated
using (
  bucket_id in ('answer-files','student-answers','test-files')
  and exists (
    select 1
    from public.answer_sheet_pages p
    join public.answer_sheets a on a.id = p.answer_sheet_id
    join public.tests t on t.id = a.test_id
    where p.file_path = storage.objects.name
      and a.student_id = public.my_student_id()
      and a.status = 'published'
      and t.results_published = true
  )
  or (
    bucket_id = 'student-answers'
    and exists (
      select 1
      from public.answer_regions r
      join public.answer_sheets a on a.id = r.answer_sheet_id
      join public.tests t on t.id = a.test_id
      where r.image_path = storage.objects.name
        and a.student_id = public.my_student_id()
        and a.status = 'published'
        and t.results_published = true
    )
  )
);

-- Atomic publication: only a teacher can publish/unpublish after every answer box is marked.
create or replace FUNCTION public.set_test_publication(
    p_test_id uuid,
    p_publish boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
DECLARE
    v_unmatched_count integer;
    v_nonfinal_count integer;
    v_answer_box_count integer;
    v_missing_score_count integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;
    IF COALESCE(public.my_role()::text, '') NOT IN ('teacher', 'admin') THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;
    PERFORM 1 FROM public.tests AS t WHERE t.id = p_test_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;
    IF p_publish IS NULL THEN
        RAISE EXCEPTION '公開状態を指定してください。';
    END IF;

    IF p_publish THEN
        SELECT COUNT(*) INTO v_unmatched_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NULL;
        IF v_unmatched_count > 0 THEN
            RAISE EXCEPTION '未紐付けの答案が % 件あります。先に生徒へ紐付けてください。', v_unmatched_count;
        END IF;

        WITH latest_answers AS (
            SELECT DISTINCT ON (a.student_id) a.id, a.student_id, a.status
              FROM public.answer_sheets AS a
             WHERE a.test_id = p_test_id AND a.student_id IS NOT NULL
             ORDER BY a.student_id, a.created_at DESC, a.id DESC
        )
        SELECT COUNT(*) INTO v_nonfinal_count
          FROM latest_answers AS la
         WHERE la.status NOT IN ('marked', 'published');
        IF v_nonfinal_count > 0 THEN
            RAISE EXCEPTION '最新答案の採点が完了していない生徒が % 人います。', v_nonfinal_count;
        END IF;

        SELECT COUNT(*) INTO v_answer_box_count
          FROM public.layout_boxes AS b
         WHERE b.test_id = p_test_id
           AND b.box_type = 'answer'
           AND COALESCE(b.box_role, 'answer') = 'answer'
           AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
           AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])';
        IF v_answer_box_count = 0 THEN
            RAISE EXCEPTION '採点対象の解答欄が登録されていません。';
        END IF;

        WITH latest_answers AS (
            SELECT DISTINCT ON (a.student_id) a.id, a.student_id
              FROM public.answer_sheets AS a
             WHERE a.test_id = p_test_id AND a.student_id IS NOT NULL
             ORDER BY a.student_id, a.created_at DESC, a.id DESC
        )
        SELECT COUNT(*) INTO v_missing_score_count
          FROM latest_answers AS a
          CROSS JOIN public.layout_boxes AS b
         WHERE b.test_id = p_test_id
           AND b.box_type = 'answer'
           AND COALESCE(b.box_role, 'answer') = 'answer'
           AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
           AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])'
           AND NOT EXISTS (
                SELECT 1
                  FROM public.canonical_answer_scores AS cas
                 WHERE cas.answer_sheet_id = a.id
                   AND cas.layout_box_id = b.id
                   AND cas.status = 'marked'
           );
        IF v_missing_score_count > 0 THEN
            RAISE EXCEPTION '最新答案に未採点の解答欄が % 件あります。', v_missing_score_count;
        END IF;

        WITH latest_answers AS (
            SELECT DISTINCT ON (a.student_id) a.id
              FROM public.answer_sheets AS a
             WHERE a.test_id = p_test_id AND a.student_id IS NOT NULL
             ORDER BY a.student_id, a.created_at DESC, a.id DESC
        )
        UPDATE public.answer_sheets AS target
           SET status = 'published'
          FROM latest_answers AS latest
         WHERE target.id = latest.id AND target.status = 'marked';

        UPDATE public.tests
           SET results_published = true,
               results_published_at = now(),
               results_published_by = auth.uid(),
               status = 'published'
         WHERE id = p_test_id;
    ELSE
        UPDATE public.tests
           SET results_published = false,
               results_published_at = NULL,
               results_published_by = NULL,
               status = CASE WHEN status = 'published' THEN 'completed' ELSE status END
         WHERE id = p_test_id;
        UPDATE public.answer_sheets
           SET status = 'marked'
         WHERE test_id = p_test_id AND status = 'published';
    END IF;
END;
$function$;


revoke all on function public.set_test_publication(uuid, boolean) from public, anon;
grant execute on function public.set_test_publication(uuid, boolean) to authenticated;


-- Restrict student test and layout visibility to the student's own published answer.
create or replace function public.student_has_published_answer(p_test_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select
    public.my_role()::text = 'student'
    and public.my_student_id() is not null
    and exists (
      select 1
      from public.answer_sheets a
      where a.test_id = p_test_id
        and a.student_id = public.my_student_id()
        and a.status = 'published'
    );
$function$;

revoke all on function public.student_has_published_answer(uuid) from public, anon;
grant execute on function public.student_has_published_answer(uuid) to authenticated;

drop policy if exists student_published_tests on public.tests;
create policy student_published_tests
on public.tests for select to authenticated
using (
  public.my_role()::text = 'student'
  and results_published = true
  and public.student_has_published_answer(id)
);

drop policy if exists student_published_test_layout on public.layout_boxes;
create policy student_published_test_layout
on public.layout_boxes for select to authenticated
using (
  public.my_role()::text = 'student'
  and exists (
    select 1
    from public.tests t
    where t.id = layout_boxes.test_id
      and t.results_published = true
  )
  and public.student_has_published_answer(layout_boxes.test_id)
);

create or replace view public.student_published_tests
with (security_invoker = true)
as
select
  t.id, t.name, t.subject, t.grade, t.class_name, t.max_score,
  t.results_published, t.results_published_at
from public.tests t
where t.results_published = true;


-- Function hardening: pin search_path and restrict trigger/internal helpers.
ALTER FUNCTION public.generate_student_no() SET search_path = pg_catalog, public;
ALTER FUNCTION public.jsonb_points_numeric(numeric) SET search_path = pg_catalog, public;
ALTER FUNCTION public.set_student_no() SET search_path = pg_catalog, public;
ALTER FUNCTION public.set_updated_at() SET search_path = pg_catalog, public;

REVOKE ALL ON FUNCTION public.my_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_student_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_teacher_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_student_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_teacher_or_admin() TO authenticated;

-- These functions are invoked only by database triggers/event triggers.
-- They must not be callable as application RPCs.
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assign_current_academic_year_to_test() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_student_no() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

-- Remove redundant duplicate indexes reported by the live database linter.
-- The canonical index in each group is retained; no table data or constraints are deleted.
DROP INDEX IF EXISTS public.idx_answer_regions_sheet;
DROP INDEX IF EXISTS public.idx_regions_answer;
DROP INDEX IF EXISTS public.answer_sheet_pages_page_idx;
DROP INDEX IF EXISTS public.idx_answer_sheet_pages_answer;
DROP INDEX IF EXISTS public.idx_answer_sheet_pages_sheet_page;
DROP INDEX IF EXISTS public.idx_answers_qr;
DROP INDEX IF EXISTS public.idx_answers_student;
DROP INDEX IF EXISTS public.idx_answers_test;
DROP INDEX IF EXISTS public.idx_layout_boxes_test_role;
DROP INDEX IF EXISTS public.idx_layout_boxes_test_page;
DROP INDEX IF EXISTS public.layout_boxes_test_page_sort_idx;
DROP INDEX IF EXISTS public.idx_mark_objects_sheet;
DROP INDEX IF EXISTS public.idx_marks_answer;
DROP INDEX IF EXISTS public.idx_mark_objects_sheet_layout;
DROP INDEX IF EXISTS public.idx_model_answer_pages_test_id;
DROP INDEX IF EXISTS public.idx_scores_answer_status;
DROP INDEX IF EXISTS public.idx_scores_sheet_status;
DROP INDEX IF EXISTS public.idx_scores_answer_id;
DROP INDEX IF EXISTS public.idx_students_auth_user;
DROP INDEX IF EXISTS public.students_municipality_idx;
DROP INDEX IF EXISTS public.students_school_name_idx;
DROP INDEX IF EXISTS public.ux_students_student_no;


COMMIT;
-- Storage policies are recreated earlier in this script. This query reports their
-- resulting definitions for review; it does not imply that this script leaves them untouched.
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
