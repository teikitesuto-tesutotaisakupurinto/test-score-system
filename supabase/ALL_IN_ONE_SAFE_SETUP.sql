-- TEST SCORE SYSTEM — SINGLE CONSOLIDATED DATABASE SETUP
-- Generated from every SQL migration in supabase/migrations/ plus security-hardening.sql.
-- Run ONLY this file in Supabase SQL Editor as project owner.
-- It is designed to be repeatable: policies are dropped by exact name before recreation;
-- tables, columns, indexes and functions use guarded/replace operations where available.
-- It does NOT delete student, class, account, test, answer or score records.
-- IMPORTANT: take a database backup before applying. Do not run manual_reset_all_test_data.sql
-- as part of setup; that file is intentionally destructive and is not required here.
-- Storage files are not deleted by SQL; use the management console for intentional resets.



-- =====================================================================
-- SOURCE: supabase/migrations/20261126_complete_workflow_fix.sql
-- =====================================================================
-- Complete workflow correction for the existing test-score-system schema.
-- Safe to run repeatedly. Does not drop tables, rows, or existing RLS policies.
-- Requires the existing public.my_role(), public.my_student_id() and auth.uid().

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Query indexes used by upload, marking, and result screens
-- ---------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_answer_sheets_test_status_student
    ON public.answer_sheets (test_id, status, student_id);

CREATE INDEX IF NOT EXISTS idx_answer_sheets_student_test_created
    ON public.answer_sheets (student_id, test_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scores_sheet_layout_status
    ON public.scores (answer_sheet_id, layout_box_id, status);

CREATE INDEX IF NOT EXISTS idx_layout_boxes_test_type_role_page
    ON public.layout_boxes (test_id, box_type, box_role, page_no);

CREATE INDEX IF NOT EXISTS idx_answer_sheet_pages_sheet_page
    ON public.answer_sheet_pages (answer_sheet_id, page_no);

CREATE INDEX IF NOT EXISTS idx_mark_objects_sheet_layout
    ON public.mark_objects (answer_sheet_id, layout_box_id);

CREATE INDEX IF NOT EXISTS idx_students_auth_user
    ON public.students (auth_user_id);


-- ---------------------------------------------------------------------
-- 2. Rebuild the views with invoker RLS and correct answer-box filtering
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW public.student_published_tests
WITH (security_invoker = true)
AS
SELECT
    t.id,
    t.name,
    t.subject,
    t.grade,
    t.class_name,
    t.max_score,
    t.results_published,
    t.results_published_at
FROM public.tests AS t
WHERE t.results_published = true;


CREATE OR REPLACE VIEW public.student_published_test_results
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    s.student_no,
    s.name AS student_name,
    COALESCE(SUM(sc.score), 0::numeric) AS total_score,
    COUNT(DISTINCT sc.layout_box_id) AS marked_count
FROM public.answer_sheets AS a
JOIN public.students AS s
    ON s.id = a.student_id
JOIN public.tests AS t
    ON t.id = a.test_id
LEFT JOIN (
    SELECT
        sc.answer_sheet_id,
        sc.layout_box_id,
        sc.score
    FROM public.scores AS sc
    JOIN public.layout_boxes AS lb
        ON lb.id = sc.layout_box_id
    WHERE
        sc.status = 'marked'
        AND COALESCE(lb.box_role, 'answer') = 'answer'
        AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
        AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
) AS sc
    ON sc.answer_sheet_id = a.id
WHERE
    s.auth_user_id = auth.uid()
    AND t.results_published = true
    AND a.status = 'published'
GROUP BY
    a.test_id,
    a.id,
    a.student_id,
    s.student_no,
    s.name;


CREATE OR REPLACE VIEW public.test_question_summary
WITH (security_invoker = true)
AS
SELECT
    lb.test_id,
    lb.id AS layout_box_id,
    lb.page_no,
    lb.label,
    lb.points,
    lb.x,
    lb.y,
    lb.width,
    lb.height
FROM public.layout_boxes AS lb
WHERE
    lb.box_type = 'answer'
    AND COALESCE(lb.box_role, 'answer') = 'answer'
    AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
    AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])';


CREATE OR REPLACE VIEW public.question_score_summary
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    sc.layout_box_id,
    lb.label,
    lb.page_no,
    lb.points AS max_points,
    COUNT(*) AS marked_count,
    COALESCE(SUM(sc.score), 0::numeric) AS score_sum,
    AVG(sc.score) AS score_average,
    MIN(sc.score) AS score_min,
    MAX(sc.score) AS score_max
FROM public.scores AS sc
JOIN public.answer_sheets AS a
    ON a.id = sc.answer_sheet_id
JOIN public.layout_boxes AS lb
    ON lb.id = sc.layout_box_id
WHERE
    sc.status = 'marked'
    AND a.status IN ('marked', 'published')
    AND COALESCE(lb.box_role, 'answer') = 'answer'
    AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
    AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
GROUP BY
    a.test_id,
    sc.layout_box_id,
    lb.label,
    lb.page_no,
    lb.points;


CREATE OR REPLACE VIEW public.test_score_summary
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    s.student_no,
    s.name AS student_name,
    COALESCE(SUM(sc.score), 0::numeric) AS total_score,
    COUNT(DISTINCT sc.layout_box_id) AS marked_count
FROM public.answer_sheets AS a
LEFT JOIN public.students AS s
    ON s.id = a.student_id
LEFT JOIN (
    SELECT
        sc.answer_sheet_id,
        sc.layout_box_id,
        sc.score
    FROM public.scores AS sc
    JOIN public.layout_boxes AS lb
        ON lb.id = sc.layout_box_id
    WHERE
        sc.status = 'marked'
        AND COALESCE(lb.box_role, 'answer') = 'answer'
        AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
        AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
) AS sc
    ON sc.answer_sheet_id = a.id
WHERE
    a.student_id IS NOT NULL
    AND a.status IN ('marked', 'published')
GROUP BY
    a.test_id,
    a.id,
    a.student_id,
    s.student_no,
    s.name;


-- ---------------------------------------------------------------------
-- 3. Keep view permissions read-only for signed-in application users
-- ---------------------------------------------------------------------

REVOKE ALL PRIVILEGES ON TABLE
    public.question_score_summary,
    public.student_published_test_results,
    public.student_published_tests,
    public.test_question_summary,
    public.test_score_summary
FROM anon, authenticated;

GRANT SELECT ON TABLE
    public.question_score_summary,
    public.student_published_test_results,
    public.student_published_tests,
    public.test_question_summary,
    public.test_score_summary
TO authenticated;


-- ---------------------------------------------------------------------
-- 4. Correct publication workflow
--    Valid answer_sheets.status values:
--    unmatched, matched, marking, marked, published
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_test_publication(
    p_test_id uuid,
    p_publish boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_answer_sheet_count integer;
    v_unmatched_count integer;
    v_nonfinal_count integer;
    v_answer_box_count integer;
    v_missing_score_count integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;

    IF public.my_role()::text IS DISTINCT FROM 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    PERFORM 1
      FROM public.tests AS t
     WHERE t.id = p_test_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;

    IF p_publish IS NULL THEN
        RAISE EXCEPTION '公開状態を指定してください。';
    END IF;

    IF p_publish THEN
        SELECT COUNT(*)
          INTO v_answer_sheet_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL;

        IF v_answer_sheet_count = 0 THEN
            RAISE EXCEPTION '生徒に紐付いた答案がありません。';
        END IF;

        SELECT COUNT(*)
          INTO v_unmatched_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND (a.student_id IS NULL OR a.status = 'unmatched');

        IF v_unmatched_count > 0 THEN
            RAISE EXCEPTION '未紐付けの答案が % 件あります。先に生徒へ紐付けてください。', v_unmatched_count;
        END IF;

        SELECT COUNT(*)
          INTO v_nonfinal_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
           AND a.status NOT IN ('marked', 'published');

        IF v_nonfinal_count > 0 THEN
            RAISE EXCEPTION '採点が完了していない答案が % 件あります。', v_nonfinal_count;
        END IF;

        SELECT COUNT(*)
          INTO v_answer_box_count
          FROM public.layout_boxes AS b
         WHERE b.test_id = p_test_id
           AND b.box_type = 'answer'
           AND COALESCE(b.box_role, 'answer') = 'answer'
           AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
           AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])';

        IF v_answer_box_count = 0 THEN
            RAISE EXCEPTION '採点対象の解答欄が登録されていません。';
        END IF;

        SELECT COUNT(*)
          INTO v_missing_score_count
          FROM public.answer_sheets AS a
          CROSS JOIN public.layout_boxes AS b
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
           AND a.status IN ('marked', 'published')
           AND b.test_id = p_test_id
           AND b.box_type = 'answer'
           AND COALESCE(b.box_role, 'answer') = 'answer'
           AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
           AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])'
           AND NOT EXISTS (
                SELECT 1
                  FROM public.scores AS sc
                 WHERE sc.answer_sheet_id = a.id
                   AND sc.layout_box_id = b.id
                   AND sc.status = 'marked'
           );

        IF v_missing_score_count > 0 THEN
            RAISE EXCEPTION '未採点の解答欄が % 件あります。', v_missing_score_count;
        END IF;

        UPDATE public.answer_sheets
           SET status = 'published'
         WHERE test_id = p_test_id
           AND student_id IS NOT NULL
           AND status = 'marked';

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
               status = CASE
                   WHEN status = 'published' THEN 'completed'
                   ELSE status
               END
         WHERE id = p_test_id;

        UPDATE public.answer_sheets
           SET status = 'marked'
         WHERE test_id = p_test_id
           AND status = 'published';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_test_publication(uuid, boolean)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.set_test_publication(uuid, boolean)
TO authenticated;


-- ---------------------------------------------------------------------
-- 5. Student-only standard-score RPC (overall / municipality / school)
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_student_test_standard_scores(p_test_id uuid)
RETURNS TABLE (
    total_score numeric,
    max_score numeric,
    overall_mean numeric,
    overall_sd numeric,
    overall_standard_score numeric,
    municipality_mean numeric,
    municipality_sd numeric,
    municipality_standard_score numeric,
    school_mean numeric,
    school_sd numeric,
    school_standard_score numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_student_id uuid;
BEGIN
    IF public.my_role()::text IS DISTINCT FROM 'student' THEN
        RAISE EXCEPTION '生徒権限が必要です。';
    END IF;

    v_student_id := public.my_student_id();

    IF v_student_id IS NULL THEN
        RAISE EXCEPTION '生徒アカウントが紐付いていません。';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.tests AS t
        WHERE t.id = p_test_id
          AND t.results_published = true
    ) THEN
        RAISE EXCEPTION '公開済みのテストではありません。';
    END IF;

    RETURN QUERY
    WITH latest_answers AS (
        SELECT DISTINCT ON (a.student_id)
            a.id AS answer_sheet_id,
            a.student_id
        FROM public.answer_sheets AS a
        WHERE a.test_id = p_test_id
          AND a.status = 'published'
          AND a.student_id IS NOT NULL
        ORDER BY a.student_id, a.created_at DESC, a.id DESC
    ),
    eligible_scores AS (
        SELECT
            sc.answer_sheet_id,
            sc.score
        FROM public.scores AS sc
        JOIN public.layout_boxes AS lb
            ON lb.id = sc.layout_box_id
        WHERE sc.status = 'marked'
          AND COALESCE(lb.box_role, 'answer') = 'answer'
          AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
          AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
    ),
    totals AS (
        SELECT
            la.student_id,
            COALESCE(SUM(es.score), 0::numeric) AS total_score
        FROM latest_answers AS la
        LEFT JOIN eligible_scores AS es
            ON es.answer_sheet_id = la.answer_sheet_id
        GROUP BY la.student_id
    ),
    cohort AS (
        SELECT
            totals.student_id,
            totals.total_score,
            st.municipality,
            st.school_name
        FROM totals
        JOIN public.students AS st
            ON st.id = totals.student_id
    ),
    mine AS (
        SELECT *
        FROM cohort
        WHERE student_id = v_student_id
    ),
    maximum AS (
        SELECT COALESCE(SUM(lb.points), 0::numeric) AS max_score
        FROM public.layout_boxes AS lb
        WHERE lb.test_id = p_test_id
          AND lb.box_type = 'answer'
          AND COALESCE(lb.box_role, 'answer') = 'answer'
          AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
          AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
    ),
    overall_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
    ),
    municipality_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
        JOIN mine AS m
            ON c.municipality = m.municipality
        WHERE m.municipality IS NOT NULL
          AND BTRIM(m.municipality) <> ''
    ),
    school_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
        JOIN mine AS m
            ON c.school_name = m.school_name
        WHERE m.school_name IS NOT NULL
          AND BTRIM(m.school_name) <> ''
    )
    SELECT
        m.total_score,
        maximum.max_score,
        overall_stats.mean_score,
        overall_stats.sd_score,
        CASE
            WHEN COALESCE(overall_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - overall_stats.mean_score)
                    / overall_stats.sd_score,
                    1
                )
            ELSE 50::numeric
        END,
        municipality_stats.mean_score,
        municipality_stats.sd_score,
        CASE
            WHEN COALESCE(municipality_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - municipality_stats.mean_score)
                    / municipality_stats.sd_score,
                    1
                )
            WHEN municipality_stats.mean_score IS NOT NULL
                THEN 50::numeric
            ELSE NULL
        END,
        school_stats.mean_score,
        school_stats.sd_score,
        CASE
            WHEN COALESCE(school_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - school_stats.mean_score)
                    / school_stats.sd_score,
                    1
                )
            WHEN school_stats.mean_score IS NOT NULL
                THEN 50::numeric
            ELSE NULL
        END
    FROM mine AS m
    CROSS JOIN maximum
    CROSS JOIN overall_stats
    LEFT JOIN municipality_stats ON true
    LEFT JOIN school_stats ON true;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_student_test_standard_scores(uuid)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_student_test_standard_scores(uuid)
TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261126_layout_hierarchy_and_student_groups.sql
-- =====================================================================
-- Production-safe additive schema extension for layout hierarchy and score grouping.
-- This migration does not drop tables, rows, or existing policies.
begin;

alter table public.layout_boxes
  add column if not exists box_role text,
  add column if not exists parent_box_id uuid,
  add column if not exists major_no integer,
  add column if not exists minor_no integer,
  add column if not exists sort_order integer not null default 0,
  add column if not exists subtotal_group integer;

update public.layout_boxes
set box_role = case
  when lower(coalesce(box_type,'')) = 'qr' then 'qr'
  when lower(coalesce(box_type,'')) = 'name' then 'name'
  when lower(coalesce(box_type,'')) = 'student_no' then 'student_no'
  when lower(coalesce(box_type,'')) = 'other' then 'other'
  when coalesce(label,'') = '大問' then 'major'
  else 'answer'
end
where box_role is null or btrim(box_role) = '';

alter table public.students
  add column if not exists municipality text,
  add column if not exists school_name text;

create index if not exists layout_boxes_test_page_sort_idx
  on public.layout_boxes(test_id, page_no, sort_order);

create index if not exists students_municipality_idx
  on public.students(municipality);

create index if not exists students_school_name_idx
  on public.students(school_name);


-- Return only the authenticated student's own published standard scores.
-- Cohort aggregates are calculated inside this SECURITY DEFINER function so
-- students never receive other students' names or individual marks.
create or replace function public.get_student_test_standard_scores(p_test_id uuid)
returns table (
  total_score numeric,
  max_score numeric,
  overall_mean numeric,
  overall_sd numeric,
  overall_standard_score numeric,
  municipality_mean numeric,
  municipality_sd numeric,
  municipality_standard_score numeric,
  school_mean numeric,
  school_sd numeric,
  school_standard_score numeric
)
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_student_id uuid;
begin
  if public.my_role()::text <> 'student' then
    raise exception '生徒権限が必要です。';
  end if;

  v_student_id := public.my_student_id();
  if v_student_id is null then
    raise exception '生徒アカウントが紐付いていません。';
  end if;

  if not exists (
    select 1 from public.tests t
    where t.id = p_test_id and t.results_published = true
  ) then
    raise exception '公開済みのテストではありません。';
  end if;

  return query
  with latest_answers as (
    select distinct on (a.student_id)
      a.id as answer_sheet_id,
      a.student_id
    from public.answer_sheets a
    where a.test_id = p_test_id
      and a.status = 'published'
      and a.student_id is not null
    order by a.student_id, a.created_at desc
  ),
  totals as (
    select
      la.student_id,
      sum(coalesce(s.score, 0))::numeric as total_score
    from latest_answers la
    join public.scores s
      on s.answer_sheet_id = la.answer_sheet_id
     and s.status = 'marked'
    group by la.student_id
  ),
  cohort as (
    select
      t.student_id,
      t.total_score,
      st.municipality,
      st.school_name
    from totals t
    join public.students st on st.id = t.student_id
  ),
  mine as (
    select * from cohort where student_id = v_student_id
  ),
  maximum as (
    select coalesce(sum(b.points), 0)::numeric as max_score
    from public.layout_boxes b
    where b.test_id = p_test_id
      and lower(coalesce(b.box_type, '')) = 'answer'
      and coalesce(trim(b.label), '') not in ('QR','氏名','小計','合計')
  ),
  overall_stats as (
    select avg(c.total_score)::numeric as mean_score,
           stddev_pop(c.total_score)::numeric as sd_score
    from cohort c
  ),
  municipality_stats as (
    select avg(c.total_score)::numeric as mean_score,
           stddev_pop(c.total_score)::numeric as sd_score
    from cohort c
    join mine m on c.municipality = m.municipality
    where m.municipality is not null and btrim(m.municipality) <> ''
  ),
  school_stats as (
    select avg(c.total_score)::numeric as mean_score,
           stddev_pop(c.total_score)::numeric as sd_score
    from cohort c
    join mine m on c.school_name = m.school_name
    where m.school_name is not null and btrim(m.school_name) <> ''
  )
  select
    m.total_score,
    maximum.max_score,
    overall_stats.mean_score,
    overall_stats.sd_score,
    case when coalesce(overall_stats.sd_score, 0) > 0
      then round(50 + 10 * (m.total_score - overall_stats.mean_score) / overall_stats.sd_score, 1)
      else 50::numeric end,
    municipality_stats.mean_score,
    municipality_stats.sd_score,
    case when coalesce(municipality_stats.sd_score, 0) > 0
      then round(50 + 10 * (m.total_score - municipality_stats.mean_score) / municipality_stats.sd_score, 1)
      when municipality_stats.mean_score is not null then 50::numeric
      else null end,
    school_stats.mean_score,
    school_stats.sd_score,
    case when coalesce(school_stats.sd_score, 0) > 0
      then round(50 + 10 * (m.total_score - school_stats.mean_score) / school_stats.sd_score, 1)
      when school_stats.mean_score is not null then 50::numeric
      else null end
  from mine m
  cross join maximum
  cross join overall_stats
  left join municipality_stats on true
  left join school_stats on true;
end;
$function$;

revoke all on function public.get_student_test_standard_scores(uuid) from public, anon;
grant execute on function public.get_student_test_standard_scores(uuid) to authenticated;

commit;



-- =====================================================================
-- SOURCE: supabase/migrations/20261127_student_scope_and_score_integrity.sql
-- =====================================================================
-- Restrict student-visible tests to tests with that student's own published answer.
-- Keep teacher operations unchanged and preserve every existing row.
BEGIN;

-- Marking UI stores the chosen font with each annotation.
ALTER TABLE public.mark_objects
    ADD COLUMN IF NOT EXISTS font_family text NOT NULL DEFAULT 'sans-serif';

CREATE OR REPLACE FUNCTION public.student_has_published_answer(p_test_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
    SELECT
        public.my_role()::text = 'student'
        AND public.my_student_id() IS NOT NULL
        AND EXISTS (
            SELECT 1
            FROM public.answer_sheets AS a
            WHERE a.test_id = p_test_id
              AND a.student_id = public.my_student_id()
              AND a.status = 'published'
        );
$function$;

REVOKE ALL ON FUNCTION public.student_has_published_answer(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_has_published_answer(uuid)
TO authenticated;

-- A student may see only tests for which their own answer sheet is published.
DROP POLICY IF EXISTS student_published_tests ON public.tests;
DROP POLICY IF EXISTS student_published_tests ON public.tests;
CREATE POLICY student_published_tests
ON public.tests
FOR SELECT
TO authenticated
USING (
    public.my_role()::text = 'student'
    AND results_published = true
    AND public.student_has_published_answer(id)
);

-- The layout of a test is visible to a student only after that student's
-- answer sheet has been published for that test.
DROP POLICY IF EXISTS student_published_test_layout ON public.layout_boxes;
DROP POLICY IF EXISTS student_published_test_layout ON public.layout_boxes;
CREATE POLICY student_published_test_layout
ON public.layout_boxes
FOR SELECT
TO authenticated
USING (
    public.my_role()::text = 'student'
    AND EXISTS (
        SELECT 1
        FROM public.tests AS t
        WHERE t.id = layout_boxes.test_id
          AND t.results_published = true
    )
    AND public.student_has_published_answer(layout_boxes.test_id)
);

-- Keep the student list view invoker-secured so the tests RLS policy applies.
CREATE OR REPLACE VIEW public.student_published_tests
WITH (security_invoker = true)
AS
SELECT
    t.id,
    t.name,
    t.subject,
    t.grade,
    t.class_name,
    t.max_score,
    t.results_published,
    t.results_published_at
FROM public.tests AS t
WHERE t.results_published = true;

-- Do not expose partial/in-progress scores in finalized test score summaries.
CREATE OR REPLACE VIEW public.test_score_summary
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    s.student_no,
    s.name AS student_name,
    COALESCE(SUM(sc.score), 0::numeric) AS total_score,
    COUNT(DISTINCT sc.layout_box_id) AS marked_count
FROM public.answer_sheets AS a
LEFT JOIN public.students AS s
    ON s.id = a.student_id
LEFT JOIN (
    SELECT
        sc.answer_sheet_id,
        sc.layout_box_id,
        sc.score
    FROM public.scores AS sc
    JOIN public.layout_boxes AS lb
        ON lb.id = sc.layout_box_id
    WHERE sc.status = 'marked'
      AND COALESCE(lb.box_role, 'answer') = 'answer'
      AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
      AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
) AS sc
    ON sc.answer_sheet_id = a.id
WHERE
    a.student_id IS NOT NULL
    AND a.status IN ('marked', 'published')
GROUP BY
    a.test_id,
    a.id,
    a.student_id,
    s.student_no,
    s.name;

REVOKE ALL PRIVILEGES ON TABLE public.student_published_tests, public.test_score_summary
FROM anon, authenticated;
GRANT SELECT ON TABLE public.student_published_tests, public.test_score_summary
TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261128_atomic_marking_and_canonical_scores.sql
-- =====================================================================
-- Atomic answer marking and one canonical score source for teacher/student results.
-- This migration preserves existing records and does not change publication state.
BEGIN;

-- Student-facing PDF download toggle. Existing tests remain enabled by default.
ALTER TABLE public.tests
    ADD COLUMN IF NOT EXISTS student_report_download_enabled boolean NOT NULL DEFAULT true;


CREATE OR REPLACE FUNCTION public.save_answer_marking(
    p_answer_sheet_id uuid,
    p_layout_box_id uuid,
    p_question_id uuid,
    p_score numeric,
    p_marks jsonb DEFAULT '[]'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_test_id uuid;
    v_answer_status text;
    v_results_published boolean;
    v_box_type text;
    v_box_role text;
    v_box_label text;
    v_max_points numeric;
    v_existing_score_id uuid;
BEGIN
    IF auth.uid() IS NULL OR public.my_role()::text <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    IF p_answer_sheet_id IS NULL OR p_layout_box_id IS NULL OR p_score IS NULL THEN
        RAISE EXCEPTION '答案・解答欄・点数を指定してください。';
    END IF;

    IF jsonb_typeof(COALESCE(p_marks, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION '採点記号データが不正です。';
    END IF;

    SELECT a.test_id, a.status, t.results_published
      INTO v_test_id, v_answer_status, v_results_published
      FROM public.answer_sheets AS a
      JOIN public.tests AS t ON t.id = a.test_id
     WHERE a.id = p_answer_sheet_id
     FOR UPDATE OF a, t;

    IF NOT FOUND THEN
        RAISE EXCEPTION '答案が見つかりません。';
    END IF;

    IF v_answer_status = 'published' OR COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みの答案は採点変更できません。先に公開を解除してください。';
    END IF;

    SELECT b.box_type, b.box_role, b.label, b.points
      INTO v_box_type, v_box_role, v_box_label, v_max_points
      FROM public.layout_boxes AS b
     WHERE b.id = p_layout_box_id
       AND b.test_id = v_test_id
     FOR UPDATE;

    IF NOT FOUND
       OR v_box_type <> 'answer'
       OR (COALESCE(v_box_role, 'answer') <> 'answer')
       OR COALESCE(BTRIM(v_box_label), '') IN ('QR', '氏名', '小計', '合計')
       OR COALESCE(BTRIM(v_box_label), '') ~ '^(大問|小問|問[0-9])' THEN
        RAISE EXCEPTION '採点対象の解答欄ではありません。';
    END IF;

    IF p_score < 0 OR p_score > COALESCE(v_max_points, 0) THEN
        RAISE EXCEPTION '点数は0点以上、配点以下で入力してください（配点: %）。', COALESCE(v_max_points, 0);
    END IF;

    SELECT sc.id
      INTO v_existing_score_id
      FROM public.scores AS sc
     WHERE sc.answer_sheet_id = p_answer_sheet_id
       AND sc.layout_box_id = p_layout_box_id
     ORDER BY sc.marked_at DESC NULLS LAST, sc.id DESC
     LIMIT 1
     FOR UPDATE;

    IF v_existing_score_id IS NULL THEN
        INSERT INTO public.scores (
            answer_sheet_id, layout_box_id, question_id,
            marked_by, score, status, marked_at
        ) VALUES (
            p_answer_sheet_id, p_layout_box_id, p_question_id,
            auth.uid(), p_score, 'marked', now()
        );
    ELSE
        UPDATE public.scores
           SET question_id = p_question_id,
               marked_by = auth.uid(),
               score = p_score,
               status = 'marked',
               marked_at = now()
         WHERE id = v_existing_score_id;
    END IF;

    DELETE FROM public.mark_objects
     WHERE answer_sheet_id = p_answer_sheet_id
       AND layout_box_id = p_layout_box_id;

    INSERT INTO public.mark_objects (
        id, answer_sheet_id, layout_box_id, question_id,
        object_type, text_value, color, font_size, font_family,
        stroke_width, x, y, width, height, points
    )
    SELECT
        COALESCE(m.id, gen_random_uuid()),
        p_answer_sheet_id,
        p_layout_box_id,
        p_question_id,
        m.object_type,
        m.text_value,
        COALESCE(m.color, '#d00000'),
        COALESCE(m.font_size, 32),
        COALESCE(m.font_family, 'sans-serif'),
        COALESCE(m.stroke_width, 3),
        COALESCE(m.x, 0),
        COALESCE(m.y, 0),
        COALESCE(m.width, 40),
        COALESCE(m.height, 40),
        m.points
    FROM jsonb_to_recordset(COALESCE(p_marks, '[]'::jsonb)) AS m(
        id uuid,
        object_type text,
        text_value text,
        color text,
        font_size numeric,
        font_family text,
        stroke_width numeric,
        x numeric,
        y numeric,
        width numeric,
        height numeric,
        points numeric
    );

    UPDATE public.answer_sheets
       SET status = 'marking'
     WHERE id = p_answer_sheet_id
       AND status <> 'published';
END;
$function$;

REVOKE ALL ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb)
TO authenticated;

CREATE OR REPLACE VIEW public.canonical_answer_scores
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    sc.id AS score_id,
    sc.layout_box_id,
    sc.question_id,
    sc.score,
    sc.status,
    sc.marked_at,
    lb.label,
    lb.points
FROM public.scores AS sc
JOIN public.answer_sheets AS a
  ON a.id = sc.answer_sheet_id
JOIN public.layout_boxes AS lb
  ON lb.id = sc.layout_box_id
 AND lb.test_id = a.test_id
WHERE lb.box_type = 'answer'
  AND COALESCE(lb.box_role, 'answer') = 'answer'
  AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
  AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])';

REVOKE ALL PRIVILEGES ON TABLE public.canonical_answer_scores FROM anon, authenticated;
GRANT SELECT ON TABLE public.canonical_answer_scores TO authenticated;

CREATE OR REPLACE VIEW public.test_score_summary
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    s.student_no,
    s.name AS student_name,
    COALESCE(SUM(cas.score) FILTER (WHERE cas.status = 'marked'), 0::numeric) AS total_score,
    COUNT(DISTINCT cas.layout_box_id) FILTER (WHERE cas.status = 'marked') AS marked_count
FROM public.answer_sheets AS a
LEFT JOIN public.students AS s ON s.id = a.student_id
LEFT JOIN public.canonical_answer_scores AS cas ON cas.answer_sheet_id = a.id
WHERE a.student_id IS NOT NULL
  AND a.status IN ('marked', 'published')
GROUP BY a.test_id, a.id, a.student_id, s.student_no, s.name;

CREATE OR REPLACE VIEW public.student_published_test_results
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    s.student_no,
    s.name AS student_name,
    COALESCE(SUM(cas.score) FILTER (WHERE cas.status = 'marked'), 0::numeric) AS total_score,
    COUNT(DISTINCT cas.layout_box_id) FILTER (WHERE cas.status = 'marked') AS marked_count
FROM public.answer_sheets AS a
JOIN public.students AS s ON s.id = a.student_id
JOIN public.tests AS t ON t.id = a.test_id
LEFT JOIN public.canonical_answer_scores AS cas ON cas.answer_sheet_id = a.id
WHERE s.auth_user_id = auth.uid()
  AND t.results_published = true
  AND a.status = 'published'
GROUP BY a.test_id, a.id, a.student_id, s.student_no, s.name;

CREATE OR REPLACE VIEW public.question_score_summary
WITH (security_invoker = true)
AS
SELECT
    cas.test_id,
    cas.layout_box_id,
    cas.label,
    lb.page_no,
    cas.points AS max_points,
    COUNT(*) FILTER (WHERE cas.status = 'marked') AS marked_count,
    COALESCE(SUM(cas.score) FILTER (WHERE cas.status = 'marked'), 0::numeric) AS score_sum,
    AVG(cas.score) FILTER (WHERE cas.status = 'marked') AS score_average,
    MIN(cas.score) FILTER (WHERE cas.status = 'marked') AS score_min,
    MAX(cas.score) FILTER (WHERE cas.status = 'marked') AS score_max
FROM public.canonical_answer_scores AS cas
JOIN public.layout_boxes AS lb ON lb.id = cas.layout_box_id
GROUP BY cas.test_id, cas.layout_box_id, cas.label, lb.page_no, cas.points;

REVOKE ALL PRIVILEGES ON TABLE
    public.test_score_summary,
    public.student_published_test_results,
    public.question_score_summary
FROM anon, authenticated;
GRANT SELECT ON TABLE
    public.test_score_summary,
    public.student_published_test_results,
    public.question_score_summary
TO authenticated;


CREATE OR REPLACE FUNCTION public.set_test_publication(
    p_test_id uuid,
    p_publish boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_answer_sheet_count integer;
    v_unmatched_count integer;
    v_nonfinal_count integer;
    v_answer_box_count integer;
    v_missing_score_count integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;

    IF public.my_role()::text IS DISTINCT FROM 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    PERFORM 1
      FROM public.tests AS t
     WHERE t.id = p_test_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;

    IF p_publish IS NULL THEN
        RAISE EXCEPTION '公開状態を指定してください。';
    END IF;

    IF p_publish THEN
        SELECT COUNT(*)
          INTO v_answer_sheet_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL;

        IF v_answer_sheet_count = 0 THEN
            RAISE EXCEPTION '生徒に紐付いた答案がありません。';
        END IF;

        SELECT COUNT(*)
          INTO v_unmatched_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND (a.student_id IS NULL OR a.status = 'unmatched');

        IF v_unmatched_count > 0 THEN
            RAISE EXCEPTION '未紐付けの答案が % 件あります。先に生徒へ紐付けてください。', v_unmatched_count;
        END IF;

        SELECT COUNT(*)
          INTO v_nonfinal_count
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
           AND a.status NOT IN ('marked', 'published');

        IF v_nonfinal_count > 0 THEN
            RAISE EXCEPTION '採点が完了していない答案が % 件あります。', v_nonfinal_count;
        END IF;

        SELECT COUNT(*)
          INTO v_answer_box_count
          FROM public.layout_boxes AS b
         WHERE b.test_id = p_test_id
           AND b.box_type = 'answer'
           AND COALESCE(b.box_role, 'answer') = 'answer'
           AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
           AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])';

        IF v_answer_box_count = 0 THEN
            RAISE EXCEPTION '採点対象の解答欄が登録されていません。';
        END IF;

        SELECT COUNT(*)
          INTO v_missing_score_count
          FROM public.answer_sheets AS a
          CROSS JOIN public.layout_boxes AS b
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
           AND a.status IN ('marked', 'published')
           AND b.test_id = p_test_id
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
            RAISE EXCEPTION '未採点の解答欄が % 件あります。', v_missing_score_count;
        END IF;

        UPDATE public.answer_sheets
           SET status = 'published'
         WHERE test_id = p_test_id
           AND student_id IS NOT NULL
           AND status = 'marked';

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
               status = CASE
                   WHEN status = 'published' THEN 'completed'
                   ELSE status
               END
         WHERE id = p_test_id;

        UPDATE public.answer_sheets
           SET status = 'marked'
         WHERE test_id = p_test_id
           AND status = 'published';
    END IF;
END;
$function$;


REVOKE ALL ON FUNCTION public.set_test_publication(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_publication(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_student_test_standard_scores(p_test_id uuid)
RETURNS TABLE (
    total_score numeric,
    max_score numeric,
    overall_mean numeric,
    overall_sd numeric,
    overall_standard_score numeric,
    municipality_mean numeric,
    municipality_sd numeric,
    municipality_standard_score numeric,
    school_mean numeric,
    school_sd numeric,
    school_standard_score numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_student_id uuid;
BEGIN
    IF public.my_role()::text IS DISTINCT FROM 'student' THEN
        RAISE EXCEPTION '生徒権限が必要です。';
    END IF;

    v_student_id := public.my_student_id();

    IF v_student_id IS NULL THEN
        RAISE EXCEPTION '生徒アカウントが紐付いていません。';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.tests AS t
        WHERE t.id = p_test_id
          AND t.results_published = true
    ) THEN
        RAISE EXCEPTION '公開済みのテストではありません。';
    END IF;

    RETURN QUERY
    WITH latest_answers AS (
        SELECT DISTINCT ON (a.student_id)
            a.id AS answer_sheet_id,
            a.student_id
        FROM public.answer_sheets AS a
        WHERE a.test_id = p_test_id
          AND a.status = 'published'
          AND a.student_id IS NOT NULL
        ORDER BY a.student_id, a.created_at DESC, a.id DESC
    ),
    eligible_scores AS (
        SELECT
            cas.answer_sheet_id,
            cas.score
        FROM public.canonical_answer_scores AS cas
        WHERE cas.test_id = p_test_id
          AND cas.status = 'marked'
    ),
    totals AS (
        SELECT
            la.student_id,
            COALESCE(SUM(es.score), 0::numeric) AS total_score
        FROM latest_answers AS la
        LEFT JOIN eligible_scores AS es
            ON es.answer_sheet_id = la.answer_sheet_id
        GROUP BY la.student_id
    ),
    cohort AS (
        SELECT
            totals.student_id,
            totals.total_score,
            st.municipality,
            st.school_name
        FROM totals
        JOIN public.students AS st
            ON st.id = totals.student_id
    ),
    mine AS (
        SELECT *
        FROM cohort
        WHERE student_id = v_student_id
    ),
    maximum AS (
        SELECT COALESCE(SUM(lb.points), 0::numeric) AS max_score
        FROM public.layout_boxes AS lb
        WHERE lb.test_id = p_test_id
          AND lb.box_type = 'answer'
          AND COALESCE(lb.box_role, 'answer') = 'answer'
          AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')
          AND COALESCE(BTRIM(lb.label), '') !~ '^(大問|小問|問[0-9])'
    ),
    overall_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
    ),
    municipality_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
        JOIN mine AS m
            ON c.municipality = m.municipality
        WHERE m.municipality IS NOT NULL
          AND BTRIM(m.municipality) <> ''
    ),
    school_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
        JOIN mine AS m
            ON c.school_name = m.school_name
        WHERE m.school_name IS NOT NULL
          AND BTRIM(m.school_name) <> ''
    )
    SELECT
        m.total_score,
        maximum.max_score,
        overall_stats.mean_score,
        overall_stats.sd_score,
        CASE
            WHEN COALESCE(overall_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - overall_stats.mean_score)
                    / overall_stats.sd_score,
                    1
                )
            ELSE 50::numeric
        END,
        municipality_stats.mean_score,
        municipality_stats.sd_score,
        CASE
            WHEN COALESCE(municipality_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - municipality_stats.mean_score)
                    / municipality_stats.sd_score,
                    1
                )
            WHEN municipality_stats.mean_score IS NOT NULL
                THEN 50::numeric
            ELSE NULL
        END,
        school_stats.mean_score,
        school_stats.sd_score,
        CASE
            WHEN COALESCE(school_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - school_stats.mean_score)
                    / school_stats.sd_score,
                    1
                )
            WHEN school_stats.mean_score IS NOT NULL
                THEN 50::numeric
            ELSE NULL
        END
    FROM mine AS m
    CROSS JOIN maximum
    CROSS JOIN overall_stats
    LEFT JOIN municipality_stats ON true
    LEFT JOIN school_stats ON true;
END;
$function$;


REVOKE ALL ON FUNCTION public.get_student_test_standard_scores(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_test_standard_scores(uuid) TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261128_fix_atomic_marking_score_order.sql
-- =====================================================================
-- Replace the atomic marking RPC without relying on scores.created_at.
BEGIN;

CREATE OR REPLACE FUNCTION public.save_answer_marking(
    p_answer_sheet_id uuid,
    p_layout_box_id uuid,
    p_question_id uuid,
    p_score numeric,
    p_marks jsonb DEFAULT '[]'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_test_id uuid;
    v_answer_status text;
    v_results_published boolean;
    v_box_type text;
    v_box_role text;
    v_box_label text;
    v_max_points numeric;
    v_existing_score_id uuid;
BEGIN
    IF auth.uid() IS NULL OR public.my_role()::text <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    IF p_answer_sheet_id IS NULL OR p_layout_box_id IS NULL OR p_score IS NULL THEN
        RAISE EXCEPTION '答案・解答欄・点数を指定してください。';
    END IF;

    IF jsonb_typeof(COALESCE(p_marks, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION '採点記号データが不正です。';
    END IF;

    SELECT a.test_id, a.status, t.results_published
      INTO v_test_id, v_answer_status, v_results_published
      FROM public.answer_sheets AS a
      JOIN public.tests AS t ON t.id = a.test_id
     WHERE a.id = p_answer_sheet_id
     FOR UPDATE OF a, t;

    IF NOT FOUND THEN
        RAISE EXCEPTION '答案が見つかりません。';
    END IF;

    IF v_answer_status = 'published' OR COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みの答案は採点変更できません。先に公開を解除してください。';
    END IF;

    SELECT b.box_type, b.box_role, b.label, b.points
      INTO v_box_type, v_box_role, v_box_label, v_max_points
      FROM public.layout_boxes AS b
     WHERE b.id = p_layout_box_id
       AND b.test_id = v_test_id
     FOR UPDATE;

    IF NOT FOUND
       OR v_box_type <> 'answer'
       OR (COALESCE(v_box_role, 'answer') <> 'answer')
       OR COALESCE(BTRIM(v_box_label), '') IN ('QR', '氏名', '小計', '合計')
       OR COALESCE(BTRIM(v_box_label), '') ~ '^(大問|小問|問[0-9])' THEN
        RAISE EXCEPTION '採点対象の解答欄ではありません。';
    END IF;

    IF p_score < 0 OR p_score > COALESCE(v_max_points, 0) THEN
        RAISE EXCEPTION '点数は0点以上、配点以下で入力してください（配点: %）。', COALESCE(v_max_points, 0);
    END IF;

    SELECT sc.id
      INTO v_existing_score_id
      FROM public.scores AS sc
     WHERE sc.answer_sheet_id = p_answer_sheet_id
       AND sc.layout_box_id = p_layout_box_id
     ORDER BY sc.marked_at DESC NULLS LAST, sc.id DESC
     LIMIT 1
     FOR UPDATE;

    IF v_existing_score_id IS NULL THEN
        INSERT INTO public.scores (
            answer_sheet_id, layout_box_id, question_id,
            marked_by, score, status, marked_at
        ) VALUES (
            p_answer_sheet_id, p_layout_box_id, p_question_id,
            auth.uid(), p_score, 'marked', now()
        );
    ELSE
        UPDATE public.scores
           SET question_id = p_question_id,
               marked_by = auth.uid(),
               score = p_score,
               status = 'marked',
               marked_at = now()
         WHERE id = v_existing_score_id;
    END IF;

    DELETE FROM public.mark_objects
     WHERE answer_sheet_id = p_answer_sheet_id
       AND layout_box_id = p_layout_box_id;

    INSERT INTO public.mark_objects (
        id, answer_sheet_id, layout_box_id, question_id,
        object_type, text_value, color, font_size, font_family,
        stroke_width, x, y, width, height, points
    )
    SELECT
        COALESCE(m.id, gen_random_uuid()),
        p_answer_sheet_id,
        p_layout_box_id,
        p_question_id,
        m.object_type,
        m.text_value,
        COALESCE(m.color, '#d00000'),
        COALESCE(m.font_size, 32),
        COALESCE(m.font_family, 'sans-serif'),
        COALESCE(m.stroke_width, 3),
        COALESCE(m.x, 0),
        COALESCE(m.y, 0),
        COALESCE(m.width, 40),
        COALESCE(m.height, 40),
        m.points
    FROM jsonb_to_recordset(COALESCE(p_marks, '[]'::jsonb)) AS m(
        id uuid,
        object_type text,
        text_value text,
        color text,
        font_size numeric,
        font_family text,
        stroke_width numeric,
        x numeric,
        y numeric,
        width numeric,
        height numeric,
        points numeric
    );

    UPDATE public.answer_sheets
       SET status = 'marking'
     WHERE id = p_answer_sheet_id
       AND status <> 'published';
END;
$function$;

REVOKE ALL ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb)
TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261128_fix_student_crop_storage_access.sql
-- =====================================================================
-- Permit students to read only their own published answer-region crop images.
-- Existing files and database rows are preserved.
BEGIN;
DROP POLICY IF EXISTS student_own_published_answer_storage ON storage.objects;
DROP POLICY IF EXISTS student_own_published_answer_storage ON storage.objects;
CREATE POLICY student_own_published_answer_storage
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id IN ('answer-files', 'student-answers', 'test-files')
  AND (
    EXISTS (
      SELECT 1 FROM public.answer_sheet_pages p
      JOIN public.answer_sheets a ON a.id = p.answer_sheet_id
      JOIN public.tests t ON t.id = a.test_id
      WHERE p.file_path = storage.objects.name
        AND a.student_id = public.my_student_id()
        AND a.status = 'published'
        AND t.results_published = true
    )
    OR (
      bucket_id = 'student-answers'
      AND EXISTS (
        SELECT 1 FROM public.answer_regions r
        JOIN public.answer_sheets a ON a.id = r.answer_sheet_id
        JOIN public.tests t ON t.id = a.test_id
        WHERE r.image_path = storage.objects.name
          AND a.student_id = public.my_student_id()
          AND a.status = 'published'
          AND t.results_published = true
      )
    )
  )
);
COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261128_fix_student_layout_visibility.sql
-- =====================================================================
-- Restrict student access to layout boxes to tests with their own published answer.
-- This corrects the earlier policy that checked only whether the test existed.
-- Existing rows and unrelated policies are preserved.
BEGIN;

DROP POLICY IF EXISTS student_published_test_layout
ON public.layout_boxes;

DROP POLICY IF EXISTS student_published_test_layout ON public.layout_boxes;
CREATE POLICY student_published_test_layout
ON public.layout_boxes
FOR SELECT
TO authenticated
USING (
    public.my_role()::text = 'student'
    AND EXISTS (
        SELECT 1
        FROM public.tests AS t
        WHERE t.id = layout_boxes.test_id
          AND t.results_published = true
    )
    AND public.student_has_published_answer(layout_boxes.test_id)
);

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261128_fix_test_page_preview_storage_access.sql
-- =====================================================================
-- Allow authenticated teachers to preview and reload registered test answer sheets.
-- Narrowly scoped to the private test-files bucket; no student access is granted.
begin;

drop policy if exists teacher_test_files_access on storage.objects;

DROP POLICY IF EXISTS teacher_test_files_access ON storage.objects;
create policy teacher_test_files_access
on storage.objects
for all
to authenticated
using (
  bucket_id = 'test-files'
  and public.my_role()::text = 'teacher'
)
with check (
  bucket_id = 'test-files'
  and public.my_role()::text = 'teacher'
);

commit;



-- =====================================================================
-- SOURCE: supabase/migrations/20261129_fix_answer_status_finalization.sql
-- =====================================================================
-- Finalize answer sheet statuses through a teacher-authorized SECURITY DEFINER RPC.
-- Score rows are already persisted by save_answer_marking; this function only
-- transitions fully scored, student-linked answer sheets to status='marked'.

BEGIN;

CREATE OR REPLACE FUNCTION public.finalize_test_answer_statuses(
    p_test_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_answer_count integer;
    v_box_count integer;
    v_missing_count integer;
    v_updated_count integer;
    v_results_published boolean;
BEGIN
    IF auth.uid() IS NULL OR public.my_role()::text IS DISTINCT FROM 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    SELECT t.results_published
      INTO v_results_published
      FROM public.tests AS t
     WHERE t.id = p_test_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;

    IF COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みテストの答案状態は変更できません。';
    END IF;

    SELECT COUNT(*)
      INTO v_answer_count
      FROM public.answer_sheets AS a
     WHERE a.test_id = p_test_id
       AND a.student_id IS NOT NULL
       AND a.status IN ('matched', 'marking', 'marked');

    IF v_answer_count = 0 THEN
        RAISE EXCEPTION '確定対象の答案がありません。';
    END IF;

    SELECT COUNT(*)
      INTO v_box_count
      FROM public.layout_boxes AS b
     WHERE b.test_id = p_test_id
       AND b.box_type = 'answer'
       AND COALESCE(b.box_role, 'answer') = 'answer'
       AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
       AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])';

    IF v_box_count = 0 THEN
        RAISE EXCEPTION '採点対象の解答欄がありません。';
    END IF;

    SELECT COUNT(*)
      INTO v_missing_count
      FROM public.answer_sheets AS a
      CROSS JOIN public.layout_boxes AS b
     WHERE a.test_id = p_test_id
       AND a.student_id IS NOT NULL
       AND a.status IN ('matched', 'marking', 'marked')
       AND b.test_id = p_test_id
       AND b.box_type = 'answer'
       AND COALESCE(b.box_role, 'answer') = 'answer'
       AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
       AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])'
       AND NOT EXISTS (
            SELECT 1
              FROM public.scores AS sc
             WHERE sc.answer_sheet_id = a.id
               AND sc.layout_box_id = b.id
               AND sc.status = 'marked'
       );

    IF v_missing_count > 0 THEN
        RAISE EXCEPTION '未採点の解答欄が % 件あります。答案状態は確定していません。', v_missing_count;
    END IF;

    UPDATE public.answer_sheets AS a
       SET status = 'marked'
     WHERE a.test_id = p_test_id
       AND a.student_id IS NOT NULL
       AND a.status IN ('matched', 'marking');

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    RETURN v_updated_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_test_answer_statuses(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_test_answer_statuses(uuid)
TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261129_fix_mark_objects_points_jsonb.sql
-- =====================================================================
-- Fix JSONB points in the marking RPC and provide automatic subtotal / total calculations.
-- This migration preserves existing answer sheets, scores, marks, and publication state.
BEGIN;

CREATE OR REPLACE FUNCTION public.jsonb_points_numeric(p_value numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $points$
    SELECT COALESCE(p_value, 0::numeric);
$points$;

CREATE OR REPLACE FUNCTION public.save_answer_marking(
    p_answer_sheet_id uuid,
    p_layout_box_id uuid,
    p_question_id uuid,
    p_score numeric,
    p_marks jsonb DEFAULT '[]'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_test_id uuid;
    v_answer_status text;
    v_results_published boolean;
    v_box_type text;
    v_box_role text;
    v_box_label text;
    v_points_json numeric;
    v_max_points numeric;
    v_existing_score_id uuid;
BEGIN
    IF auth.uid() IS NULL OR public.my_role()::text <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    IF p_answer_sheet_id IS NULL OR p_layout_box_id IS NULL OR p_score IS NULL THEN
        RAISE EXCEPTION '答案・解答欄・点数を指定してください。';
    END IF;

    IF jsonb_typeof(COALESCE(p_marks, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION '採点記号データが不正です。';
    END IF;

    SELECT a.test_id, a.status, t.results_published
      INTO v_test_id, v_answer_status, v_results_published
      FROM public.answer_sheets AS a
      JOIN public.tests AS t ON t.id = a.test_id
     WHERE a.id = p_answer_sheet_id
     FOR UPDATE OF a, t;

    IF NOT FOUND THEN
        RAISE EXCEPTION '答案が見つかりません。';
    END IF;

    IF v_answer_status = 'published' OR COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みの答案は採点変更できません。先に公開を解除してください。';
    END IF;

    SELECT b.box_type, b.box_role, b.label, b.points
      INTO v_box_type, v_box_role, v_box_label, v_points_json
      FROM public.layout_boxes AS b
     WHERE b.id = p_layout_box_id
       AND b.test_id = v_test_id
     FOR UPDATE;

    v_max_points := public.jsonb_points_numeric(v_points_json);

    IF NOT FOUND
       OR v_box_type <> 'answer'
       OR (COALESCE(v_box_role, 'answer') <> 'answer')
       OR COALESCE(BTRIM(v_box_label), '') IN ('QR', '氏名', '小計', '合計')
       OR COALESCE(BTRIM(v_box_label), '') ~ '^(大問|小問|問[0-9])' THEN
        RAISE EXCEPTION '採点対象の解答欄ではありません。';
    END IF;

    IF p_score < 0 OR p_score > COALESCE(v_max_points, 0) THEN
        RAISE EXCEPTION '点数は0点以上、配点以下で入力してください（配点: %）。', COALESCE(v_max_points, 0);
    END IF;

    SELECT sc.id
      INTO v_existing_score_id
      FROM public.scores AS sc
     WHERE sc.answer_sheet_id = p_answer_sheet_id
       AND sc.layout_box_id = p_layout_box_id
     ORDER BY sc.marked_at DESC NULLS LAST, sc.id DESC
     LIMIT 1
     FOR UPDATE;

    IF v_existing_score_id IS NULL THEN
        INSERT INTO public.scores (
            answer_sheet_id, layout_box_id, question_id,
            marked_by, score, status, marked_at
        ) VALUES (
            p_answer_sheet_id, p_layout_box_id, p_question_id,
            auth.uid(), p_score, 'marked', now()
        );
    ELSE
        UPDATE public.scores
           SET question_id = p_question_id,
               marked_by = auth.uid(),
               score = p_score,
               status = 'marked',
               marked_at = now()
         WHERE id = v_existing_score_id;
    END IF;

    DELETE FROM public.mark_objects
     WHERE answer_sheet_id = p_answer_sheet_id
       AND layout_box_id = p_layout_box_id;

    INSERT INTO public.mark_objects (
        id, answer_sheet_id, layout_box_id, question_id,
        object_type, text_value, color, font_size, font_family,
        stroke_width, x, y, width, height, points
    )
    SELECT
        COALESCE(m.id, gen_random_uuid()),
        p_answer_sheet_id,
        p_layout_box_id,
        p_question_id,
        m.object_type,
        m.text_value,
        COALESCE(m.color, '#d00000'),
        COALESCE(m.font_size, 32),
        COALESCE(m.font_family, 'sans-serif'),
        COALESCE(m.stroke_width, 3),
        COALESCE(m.x, 0),
        COALESCE(m.y, 0),
        COALESCE(m.width, 40),
        COALESCE(m.height, 40),
        m.points
    FROM jsonb_to_recordset(COALESCE(p_marks, '[]'::jsonb)) AS m(
        id uuid,
        object_type text,
        text_value text,
        color text,
        font_size numeric,
        font_family text,
        stroke_width numeric,
        x numeric,
        y numeric,
        width numeric,
        height numeric,
        points jsonb
    );

    UPDATE public.answer_sheets
       SET status = 'marking'
     WHERE id = p_answer_sheet_id
       AND status <> 'published';
END;
$function$;

REVOKE ALL ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb)
TO authenticated;

CREATE OR REPLACE VIEW public.answer_sheet_box_totals
WITH (security_invoker = true)
AS
SELECT
    a.test_id,
    a.id AS answer_sheet_id,
    a.student_id,
    summary.id AS layout_box_id,
    summary.box_role,
    summary.parent_box_id,
    summary.label,
    COALESCE(totals.calculated_score, 0::numeric) AS calculated_score,
    COALESCE(totals.max_points, 0::numeric) AS max_points
FROM public.answer_sheets AS a
JOIN public.layout_boxes AS summary
  ON summary.test_id = a.test_id
 AND summary.box_type = 'answer'
 AND summary.box_role IN ('subtotal', 'total')
LEFT JOIN LATERAL (
    SELECT
        SUM(latest.score) AS calculated_score,
        SUM(public.jsonb_points_numeric(child.points)) AS max_points
    FROM public.layout_boxes AS child
    LEFT JOIN LATERAL (
        SELECT sc.score
        FROM public.scores AS sc
        WHERE sc.answer_sheet_id = a.id
          AND sc.layout_box_id = child.id
          AND sc.status = 'marked'
        ORDER BY sc.marked_at DESC NULLS LAST, sc.id DESC
        LIMIT 1
    ) AS latest ON true
    WHERE child.test_id = a.test_id
      AND child.box_type = 'answer'
      AND child.box_role = 'answer'
      AND (
          summary.box_role = 'total'
          OR (summary.parent_box_id IS NOT NULL AND child.parent_box_id = summary.parent_box_id)
      )
) AS totals ON true
WHERE a.student_id IS NOT NULL
  AND a.status IN ('matched', 'marking', 'marked', 'published');

REVOKE ALL PRIVILEGES ON TABLE public.answer_sheet_box_totals FROM anon;
GRANT SELECT ON TABLE public.answer_sheet_box_totals TO authenticated;


-- ZIP/PDF/画像/Officeファイルを答案原本として保存できるようにする。
-- 既存の許可MIMEは保持し、必要な形式だけを追加する。
UPDATE storage.buckets
SET allowed_mime_types = ARRAY(
    SELECT DISTINCT mime
    FROM unnest(
        COALESCE(allowed_mime_types, ARRAY[]::text[])
        || ARRAY[
            'application/zip',
            'application/x-zip-compressed',
            'application/octet-stream',
            'application/pdf',
            'image/jpeg',
            'image/png',
            'image/webp',
            'image/gif',
            'image/bmp',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'text/csv',
            'text/plain'
        ]::text[]
    ) AS mime
)
WHERE id = 'test-files';

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261129_published_answer_images_and_report_download.sql
-- =====================================================================
-- Student answer images are visible only after publication.
-- Teachers may independently allow or deny student grade-report PDF downloads.
BEGIN;

ALTER TABLE public.tests
    ADD COLUMN IF NOT EXISTS student_report_download_enabled boolean
    NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.set_test_report_download_permission(
    p_test_id uuid,
    p_enabled boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;

    IF COALESCE(public.my_role()::text, '') <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    IF p_enabled IS NULL THEN
        RAISE EXCEPTION 'ダウンロード設定を指定してください。';
    END IF;

    UPDATE public.tests
       SET student_report_download_enabled = p_enabled
     WHERE id = p_test_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_test_report_download_permission(uuid, boolean)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_report_download_permission(uuid, boolean)
TO authenticated;

-- Replace the temporary pre-marking student policies with publication-only policies.
DROP POLICY IF EXISTS student_own_pre_marking_answer_sheets ON public.answer_sheets;
DROP POLICY IF EXISTS student_own_published_answer_sheets ON public.answer_sheets;
DROP POLICY IF EXISTS student_own_published_answer_sheets ON public.answer_sheets;
CREATE POLICY student_own_published_answer_sheets
ON public.answer_sheets
FOR SELECT TO authenticated
USING (
    public.my_role()::text = 'student'
    AND student_id = public.my_student_id()
    AND status = 'published'
    AND EXISTS (
        SELECT 1
        FROM public.tests AS t
        WHERE t.id = answer_sheets.test_id
          AND t.results_published = true
    )
);

DROP POLICY IF EXISTS student_own_pre_marking_answer_pages ON public.answer_sheet_pages;
DROP POLICY IF EXISTS student_own_published_answer_pages ON public.answer_sheet_pages;
DROP POLICY IF EXISTS student_own_published_answer_pages ON public.answer_sheet_pages;
CREATE POLICY student_own_published_answer_pages
ON public.answer_sheet_pages
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.answer_sheets AS a
        JOIN public.tests AS t ON t.id = a.test_id
        WHERE a.id = answer_sheet_pages.answer_sheet_id
          AND a.student_id = public.my_student_id()
          AND a.status = 'published'
          AND t.results_published = true
    )
);

-- Expose only the logged-in student's own published crop metadata.
DROP POLICY IF EXISTS student_own_pre_marking_answer_regions ON public.answer_regions;
DROP POLICY IF EXISTS student_own_published_answer_regions ON public.answer_regions;
DROP POLICY IF EXISTS student_own_published_answer_regions ON public.answer_regions;
CREATE POLICY student_own_published_answer_regions
ON public.answer_regions
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.answer_sheets AS a
        JOIN public.tests AS t ON t.id = a.test_id
        WHERE a.id = answer_regions.answer_sheet_id
          AND a.student_id = public.my_student_id()
          AND a.status = 'published'
          AND t.results_published = true
    )
);

-- Published question scores and marking symbols are limited to the student's own answer.
DROP POLICY IF EXISTS student_own_published_scores ON public.scores;
DROP POLICY IF EXISTS student_own_published_scores ON public.scores;
CREATE POLICY student_own_published_scores
ON public.scores
FOR SELECT TO authenticated
USING (
    status = 'marked'
    AND EXISTS (
        SELECT 1
        FROM public.answer_sheets AS a
        JOIN public.tests AS t ON t.id = a.test_id
        WHERE a.id = scores.answer_sheet_id
          AND a.student_id = public.my_student_id()
          AND a.status = 'published'
          AND t.results_published = true
    )
);

DROP POLICY IF EXISTS student_own_published_marks ON public.mark_objects;
DROP POLICY IF EXISTS student_own_published_marks ON public.mark_objects;
CREATE POLICY student_own_published_marks
ON public.mark_objects
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.answer_sheets AS a
        JOIN public.tests AS t ON t.id = a.test_id
        WHERE a.id = mark_objects.answer_sheet_id
          AND a.student_id = public.my_student_id()
          AND a.status = 'published'
          AND t.results_published = true
    )
);

-- Revoke access to unpublished test metadata even if an earlier migration
-- temporarily allowed students to see tests with a linked pre-marking answer.
DROP POLICY IF EXISTS student_published_tests ON public.tests;
DROP POLICY IF EXISTS student_published_tests ON public.tests;
CREATE POLICY student_published_tests
ON public.tests
FOR SELECT TO authenticated
USING (
    public.my_role()::text = 'student'
    AND results_published = true
    AND public.student_has_published_answer(id)
);

-- Only the final published original pages and published answer crops are readable.
DROP POLICY IF EXISTS student_own_published_answer_storage ON storage.objects;
DROP POLICY IF EXISTS student_own_published_answer_storage ON storage.objects;
CREATE POLICY student_own_published_answer_storage
ON storage.objects
FOR SELECT TO authenticated
USING (
    (
        bucket_id = 'test-files'
        AND EXISTS (
            SELECT 1
            FROM public.answer_sheet_pages AS p
            JOIN public.answer_sheets AS a ON a.id = p.answer_sheet_id
            JOIN public.tests AS t ON t.id = a.test_id
            WHERE p.file_path = storage.objects.name
              AND a.student_id = public.my_student_id()
              AND a.status = 'published'
              AND t.results_published = true
        )
    )
    OR
    (
        bucket_id = 'student-answers'
        AND EXISTS (
            SELECT 1
            FROM public.answer_regions AS r
            JOIN public.answer_sheets AS a ON a.id = r.answer_sheet_id
            JOIN public.tests AS t ON t.id = a.test_id
            WHERE r.image_path = storage.objects.name
              AND a.student_id = public.my_student_id()
              AND a.status = 'published'
              AND t.results_published = true
        )
    )
);

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261129_reconcile_completed_marking_state.sql
-- =====================================================================
-- Reconcile completed marking state with the same latest-answer-per-student
-- rule used by the teacher marking screen. Preserve all saved scores.
BEGIN;

CREATE OR REPLACE FUNCTION public.finalize_test_answer_statuses(
    p_test_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_answer_count integer;
    v_box_count integer;
    v_missing_count integer;
    v_updated_count integer;
    v_results_published boolean;
BEGIN
    IF auth.uid() IS NULL OR public.my_role()::text IS DISTINCT FROM 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    SELECT t.results_published
      INTO v_results_published
      FROM public.tests AS t
     WHERE t.id = p_test_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;

    IF COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みテストの答案状態は変更できません。';
    END IF;

    -- Marking UI also selects only the newest linked answer for each student.
    WITH latest_answers AS (
        SELECT DISTINCT ON (a.student_id)
               a.id, a.student_id
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
         ORDER BY a.student_id, a.created_at DESC, a.id DESC
    )
    SELECT COUNT(*) INTO v_answer_count
      FROM latest_answers;

    IF v_answer_count = 0 THEN
        RAISE EXCEPTION '確定対象の答案がありません。';
    END IF;

    SELECT COUNT(*)
      INTO v_box_count
      FROM public.layout_boxes AS b
     WHERE b.test_id = p_test_id
       AND b.box_type = 'answer'
       AND COALESCE(b.box_role, 'answer') = 'answer'
       AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
       AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])';

    IF v_box_count = 0 THEN
        RAISE EXCEPTION '採点対象の解答欄がありません。';
    END IF;

    WITH latest_answers AS (
        SELECT DISTINCT ON (a.student_id)
               a.id, a.student_id
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
         ORDER BY a.student_id, a.created_at DESC, a.id DESC
    )
    SELECT COUNT(*)
      INTO v_missing_count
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

    IF v_missing_count > 0 THEN
        RAISE EXCEPTION '未採点の解答欄が % 件あります。', v_missing_count;
    END IF;

    WITH latest_answers AS (
        SELECT DISTINCT ON (a.student_id)
               a.id, a.student_id
          FROM public.answer_sheets AS a
         WHERE a.test_id = p_test_id
           AND a.student_id IS NOT NULL
         ORDER BY a.student_id, a.created_at DESC, a.id DESC
    )
    UPDATE public.answer_sheets AS a
       SET status = 'marked'
      FROM latest_answers AS latest
     WHERE a.id = latest.id
       AND a.status <> 'published';

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    UPDATE public.tests
       SET status = 'completed'
     WHERE id = p_test_id
       AND COALESCE(results_published, false) = false
       AND status <> 'published';

    RETURN v_updated_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_test_answer_statuses(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_test_answer_statuses(uuid)
TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261129_student_pre_marking_answer_access.sql
-- =====================================================================
-- Automatically expose only each student's own linked, pre-marking answer.
-- Unmatched sheets remain teacher-only. Scores and mark objects stay publication-gated.
BEGIN;

CREATE OR REPLACE FUNCTION public.student_has_answer_for_test(p_test_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
    SELECT
        public.my_role()::text = 'student'
        AND public.my_student_id() IS NOT NULL
        AND EXISTS (
            SELECT 1
            FROM public.answer_sheets AS a
            WHERE a.test_id = p_test_id
              AND a.student_id = public.my_student_id()
              AND a.status IN ('matched', 'marking', 'marked', 'published')
        );
$function$;

REVOKE ALL ON FUNCTION public.student_has_answer_for_test(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_has_answer_for_test(uuid)
TO authenticated;

-- A student can read only their own linked answer metadata, including before marking.
DROP POLICY IF EXISTS student_own_published_answer_sheets ON public.answer_sheets;
DROP POLICY IF EXISTS student_own_pre_marking_answer_sheets ON public.answer_sheets;
DROP POLICY IF EXISTS student_own_pre_marking_answer_sheets ON public.answer_sheets;
CREATE POLICY student_own_pre_marking_answer_sheets
ON public.answer_sheets
FOR SELECT TO authenticated
USING (
    public.my_role()::text = 'student'
    AND student_id = public.my_student_id()
    AND status IN ('matched', 'marking', 'marked', 'published')
);

-- The student's own original answer pages become visible as soon as they are linked.
DROP POLICY IF EXISTS student_own_published_answer_pages ON public.answer_sheet_pages;
DROP POLICY IF EXISTS student_own_pre_marking_answer_pages ON public.answer_sheet_pages;
DROP POLICY IF EXISTS student_own_pre_marking_answer_pages ON public.answer_sheet_pages;
CREATE POLICY student_own_pre_marking_answer_pages
ON public.answer_sheet_pages
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.answer_sheets AS a
        WHERE a.id = answer_sheet_pages.answer_sheet_id
          AND a.student_id = public.my_student_id()
          AND a.status IN ('matched', 'marking', 'marked', 'published')
    )
);

-- Permit test metadata lookup only when the student has their own linked answer,
-- or when their own result is already published.
DROP POLICY IF EXISTS student_published_tests ON public.tests;
DROP POLICY IF EXISTS student_published_tests ON public.tests;
CREATE POLICY student_published_tests
ON public.tests
FOR SELECT TO authenticated
USING (
    public.my_role()::text = 'student'
    AND (
        (
            results_published = true
            AND public.student_has_published_answer(id)
        )
        OR public.student_has_answer_for_test(id)
    )
);

-- Before publication, only original answer page objects referenced by that
-- student's own answer_sheet_pages are readable. Published crops remain gated.
DROP POLICY IF EXISTS student_own_published_answer_storage ON storage.objects;
DROP POLICY IF EXISTS student_own_published_answer_storage ON storage.objects;
CREATE POLICY student_own_published_answer_storage
ON storage.objects
FOR SELECT TO authenticated
USING (
    (
        bucket_id = 'test-files'
        AND EXISTS (
            SELECT 1
            FROM public.answer_sheet_pages AS p
            JOIN public.answer_sheets AS a ON a.id = p.answer_sheet_id
            WHERE p.file_path = storage.objects.name
              AND a.student_id = public.my_student_id()
              AND a.status IN ('matched', 'marking', 'marked', 'published')
        )
    )
    OR
    (
        bucket_id = 'student-answers'
        AND EXISTS (
            SELECT 1
            FROM public.answer_regions AS r
            JOIN public.answer_sheets AS a ON a.id = r.answer_sheet_id
            JOIN public.tests AS t ON t.id = a.test_id
            WHERE r.image_path = storage.objects.name
              AND a.student_id = public.my_student_id()
              AND a.status = 'published'
              AND t.results_published = true
        )
    )
);

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261205_align_latest_answer_publication.sql
-- =====================================================================
-- Align database publication with latest-answer-per-student marking and UI readiness.
-- Run after 20261129_reconcile_completed_marking_state.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.set_test_publication(
    p_test_id uuid,
    p_publish boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_unmatched_count integer;
    v_nonfinal_count integer;
    v_answer_box_count integer;
    v_missing_score_count integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;
    IF public.my_role()::text IS DISTINCT FROM 'teacher' THEN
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

REVOKE ALL ON FUNCTION public.set_test_publication(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_publication(uuid, boolean) TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261206_admin_year_archive_reset.sql
-- =====================================================================
-- Teacher-wide operational access, academic-year archive, and guarded data reset.
-- Existing student and historical test data are preserved unless a teacher explicitly resets a test.
BEGIN;

CREATE TABLE IF NOT EXISTS public.academic_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  is_current boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT academic_years_date_order CHECK (start_date <= end_date)
);

ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS academic_year_id uuid
  REFERENCES public.academic_years(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tests_academic_year
  ON public.tests(academic_year_id, created_at DESC);

WITH current_year AS (
  SELECT id
  FROM public.academic_years
  WHERE is_current = true
  ORDER BY start_date DESC, created_at DESC
  LIMIT 1
)
UPDATE public.academic_years
SET is_current = false
WHERE is_current = true
  AND id NOT IN (SELECT id FROM current_year);

DO $$
DECLARE
  v_start_year integer;
  v_start date;
  v_end date;
  v_name text;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.academic_years WHERE is_current = true) THEN
    v_start_year := EXTRACT(YEAR FROM CURRENT_DATE)::integer
      - CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE)::integer < 4 THEN 1 ELSE 0 END;
    v_start := make_date(v_start_year, 4, 1);
    v_end := make_date(v_start_year + 1, 3, 31);
    v_name := v_start_year::text || '年度';
    INSERT INTO public.academic_years(name, start_date, end_date, is_current)
    VALUES (v_name, v_start, v_end, true)
    ON CONFLICT (name) DO UPDATE SET is_current = true
    RETURNING id INTO v_id;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_academic_years_single_current
  ON public.academic_years(is_current)
  WHERE is_current = true;

UPDATE public.tests
SET academic_year_id = (
  SELECT id FROM public.academic_years WHERE is_current = true LIMIT 1
)
WHERE academic_year_id IS NULL;

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT COALESCE(public.my_role()::text = 'teacher', false);
$function$;

REVOKE ALL ON FUNCTION public.is_teacher_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_or_admin() TO authenticated;

ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS academic_years_staff_all ON public.academic_years;
DROP POLICY IF EXISTS academic_years_staff_all ON public.academic_years;
CREATE POLICY academic_years_staff_all
ON public.academic_years FOR ALL TO authenticated
USING (public.is_teacher_or_admin())
WITH CHECK (public.is_teacher_or_admin());

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'answer_regions','answer_sheet_pages','answer_sheets','classes',
    'comment_templates','item_statistics','layout_boxes','mark_objects',
    'model_answer_pages','qr_sticker_batches','qr_stickers','questions',
    'scores','student_test_results','students','test_model_pages',
    'test_pages','test_publications','test_statistics','tests','viewpoint_results',
    'academic_years'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS teacher_only_data_access ON public.%I', v_table);
      EXECUTE format('CREATE POLICY teacher_only_data_access ON public.%I FOR ALL TO authenticated USING (public.is_teacher_or_admin()) WITH CHECK (public.is_teacher_or_admin())',v_table);
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS teacher_only_application_storage ON storage.objects;
DROP POLICY IF EXISTS teacher_only_application_storage ON storage.objects;
CREATE POLICY teacher_only_application_storage
ON storage.objects FOR ALL TO authenticated
USING (
  bucket_id IN ('answer-files','student-answers','test-files','model-answers')
  AND public.is_teacher_or_admin()
)
WITH CHECK (
  bucket_id IN ('answer-files','student-answers','test-files','model-answers')
  AND public.is_teacher_or_admin()
);

ALTER TABLE public.mark_objects
  ADD COLUMN IF NOT EXISTS font_family text NOT NULL DEFAULT 'sans-serif';

CREATE OR REPLACE FUNCTION public.save_answer_marking(
    p_answer_sheet_id uuid,
    p_layout_box_id uuid,
    p_question_id uuid,
    p_score numeric,
    p_marks jsonb DEFAULT '[]'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_test_id uuid;
    v_answer_status text;
    v_results_published boolean;
    v_box_type text;
    v_box_role text;
    v_box_label text;
    v_points_json numeric;
    v_max_points numeric;
    v_existing_score_id uuid;
BEGIN
    IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    IF p_answer_sheet_id IS NULL OR p_layout_box_id IS NULL OR p_score IS NULL THEN
        RAISE EXCEPTION '答案・解答欄・点数を指定してください。';
    END IF;

    IF jsonb_typeof(COALESCE(p_marks, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION '採点記号データが不正です。';
    END IF;

    SELECT a.test_id, a.status, t.results_published
      INTO v_test_id, v_answer_status, v_results_published
      FROM public.answer_sheets AS a
      JOIN public.tests AS t ON t.id = a.test_id
     WHERE a.id = p_answer_sheet_id
     FOR UPDATE OF a, t;

    IF NOT FOUND THEN
        RAISE EXCEPTION '答案が見つかりません。';
    END IF;

    IF v_answer_status = 'published' OR COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みの答案は採点変更できません。先に公開を解除してください。';
    END IF;

    SELECT b.box_type, b.box_role, b.label, b.points
      INTO v_box_type, v_box_role, v_box_label, v_points_json
      FROM public.layout_boxes AS b
     WHERE b.id = p_layout_box_id
       AND b.test_id = v_test_id
     FOR UPDATE;

    v_max_points := public.jsonb_points_numeric(v_points_json);

    IF NOT FOUND
       OR v_box_type <> 'answer'
       OR (COALESCE(v_box_role, 'answer') <> 'answer')
       OR COALESCE(BTRIM(v_box_label), '') IN ('QR', '氏名', '小計', '合計')
       OR COALESCE(BTRIM(v_box_label), '') ~ '^(大問|小問|問[0-9])' THEN
        RAISE EXCEPTION '採点対象の解答欄ではありません。';
    END IF;

    IF p_score < 0 OR p_score > COALESCE(v_max_points, 0) THEN
        RAISE EXCEPTION '点数は0点以上、配点以下で入力してください（配点: %）。', COALESCE(v_max_points, 0);
    END IF;

    SELECT sc.id
      INTO v_existing_score_id
      FROM public.scores AS sc
     WHERE sc.answer_sheet_id = p_answer_sheet_id
       AND sc.layout_box_id = p_layout_box_id
     ORDER BY sc.marked_at DESC NULLS LAST, sc.id DESC
     LIMIT 1
     FOR UPDATE;

    IF v_existing_score_id IS NULL THEN
        INSERT INTO public.scores (
            answer_sheet_id, layout_box_id, question_id,
            marked_by, score, status, marked_at
        ) VALUES (
            p_answer_sheet_id, p_layout_box_id, p_question_id,
            auth.uid(), p_score, 'marked', now()
        );
    ELSE
        UPDATE public.scores
           SET question_id = p_question_id,
               marked_by = auth.uid(),
               score = p_score,
               status = 'marked',
               marked_at = now()
         WHERE id = v_existing_score_id;
    END IF;

    DELETE FROM public.mark_objects
     WHERE answer_sheet_id = p_answer_sheet_id
       AND layout_box_id = p_layout_box_id;

    INSERT INTO public.mark_objects (
        id, answer_sheet_id, layout_box_id, question_id,
        object_type, text_value, color, font_size, font_family,
        stroke_width, x, y, width, height, points
    )
    SELECT
        COALESCE(m.id, gen_random_uuid()),
        p_answer_sheet_id,
        p_layout_box_id,
        p_question_id,
        m.object_type,
        m.text_value,
        COALESCE(m.color, '#d00000'),
        COALESCE(m.font_size, 32),
        COALESCE(m.font_family, 'sans-serif'),
        COALESCE(m.stroke_width, 3),
        COALESCE(m.x, 0),
        COALESCE(m.y, 0),
        COALESCE(m.width, 40),
        COALESCE(m.height, 40),
        m.points
    FROM jsonb_to_recordset(COALESCE(p_marks, '[]'::jsonb)) AS m(
        id uuid,
        object_type text,
        text_value text,
        color text,
        font_size numeric,
        font_family text,
        stroke_width numeric,
        x numeric,
        y numeric,
        width numeric,
        height numeric,
        points jsonb
    );

    UPDATE public.answer_sheets
       SET status = 'marking'
     WHERE id = p_answer_sheet_id
       AND status <> 'published';
END;
$function$;

REVOKE ALL ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answer_marking(uuid, uuid, uuid, numeric, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.finalize_test_answer_statuses(
    p_test_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_answer_count integer;
    v_box_count integer;
    v_missing_count integer;
    v_updated_count integer;
    v_results_published boolean;
BEGIN
    IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;

    SELECT t.results_published
      INTO v_results_published
      FROM public.tests AS t
     WHERE t.id = p_test_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;

    IF COALESCE(v_results_published, false) THEN
        RAISE EXCEPTION '公開済みテストの答案状態は変更できません。';
    END IF;

    SELECT COUNT(*)
      INTO v_answer_count
      FROM public.answer_sheets AS a
     WHERE a.test_id = p_test_id
       AND a.student_id IS NOT NULL
       AND a.status IN ('matched', 'marking', 'marked');

    IF v_answer_count = 0 THEN
        RAISE EXCEPTION '確定対象の答案がありません。';
    END IF;

    SELECT COUNT(*)
      INTO v_box_count
      FROM public.layout_boxes AS b
     WHERE b.test_id = p_test_id
       AND b.box_type = 'answer'
       AND COALESCE(b.box_role, 'answer') = 'answer'
       AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
       AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])';

    IF v_box_count = 0 THEN
        RAISE EXCEPTION '採点対象の解答欄がありません。';
    END IF;

    SELECT COUNT(*)
      INTO v_missing_count
      FROM public.answer_sheets AS a
      CROSS JOIN public.layout_boxes AS b
     WHERE a.test_id = p_test_id
       AND a.student_id IS NOT NULL
       AND a.status IN ('matched', 'marking', 'marked')
       AND b.test_id = p_test_id
       AND b.box_type = 'answer'
       AND COALESCE(b.box_role, 'answer') = 'answer'
       AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '小計', '合計')
       AND COALESCE(BTRIM(b.label), '') !~ '^(大問|小問|問[0-9])'
       AND NOT EXISTS (
            SELECT 1
              FROM public.scores AS sc
             WHERE sc.answer_sheet_id = a.id
               AND sc.layout_box_id = b.id
               AND sc.status = 'marked'
       );

    IF v_missing_count > 0 THEN
        RAISE EXCEPTION '未採点の解答欄が % 件あります。答案状態は確定していません。', v_missing_count;
    END IF;

    UPDATE public.answer_sheets AS a
       SET status = 'marked'
     WHERE a.test_id = p_test_id
       AND a.student_id IS NOT NULL
       AND a.status IN ('matched', 'marking');

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    RETURN v_updated_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_test_answer_statuses(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_test_answer_statuses(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_test_publication(
    p_test_id uuid,
    p_publish boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_unmatched_count integer;
    v_nonfinal_count integer;
    v_answer_box_count integer;
    v_missing_score_count integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;
    IF COALESCE(public.my_role()::text, '') <> 'teacher' THEN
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

REVOKE ALL ON FUNCTION public.set_test_publication(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_publication(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_test_report_download_permission(
    p_test_id uuid,
    p_enabled boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;
    IF COALESCE(public.my_role()::text, '') <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;
    IF p_enabled IS NULL THEN
        RAISE EXCEPTION 'ダウンロード許可を指定してください。';
    END IF;
    UPDATE public.tests
       SET student_report_download_enabled = p_enabled
     WHERE id = p_test_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_test_report_download_permission(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_report_download_permission(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_current_academic_year_to_test()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF NEW.academic_year_id IS NULL THEN
    SELECT id INTO NEW.academic_year_id
    FROM public.academic_years
    WHERE is_current = true
    ORDER BY start_date DESC
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tests_assign_academic_year ON public.tests;
CREATE TRIGGER trg_tests_assign_academic_year
BEFORE INSERT ON public.tests
FOR EACH ROW EXECUTE FUNCTION public.assign_current_academic_year_to_test();

CREATE OR REPLACE FUNCTION public.start_new_academic_year(
  p_name text,
  p_start_date date,
  p_end_date date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '管理者権限が必要です。';
  END IF;
  IF NULLIF(BTRIM(p_name), '') IS NULL OR p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
    RAISE EXCEPTION '年度名と正しい開始日・終了日を指定してください。';
  END IF;
  IF EXISTS (SELECT 1 FROM public.academic_years WHERE name = BTRIM(p_name)) THEN
    RAISE EXCEPTION '同じ年度名が既に登録されています。';
  END IF;
  UPDATE public.academic_years SET is_current = false WHERE is_current = true;
  INSERT INTO public.academic_years(name, start_date, end_date, is_current)
  VALUES (BTRIM(p_name), p_start_date, p_end_date, true)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_new_academic_year(text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_new_academic_year(text, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_current_academic_year(p_year_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '管理者権限が必要です。';
  END IF;
  PERFORM 1 FROM public.academic_years WHERE id = p_year_id;
  IF NOT FOUND THEN RAISE EXCEPTION '年度が見つかりません。'; END IF;
  UPDATE public.academic_years SET is_current = false WHERE is_current = true;
  UPDATE public.academic_years SET is_current = true WHERE id = p_year_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_current_academic_year(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_academic_year(uuid) TO authenticated;

-- Return the private Storage object paths before relational rows are reset.
CREATE OR REPLACE FUNCTION public.get_test_storage_paths(p_test_id uuid)
RETURNS TABLE(bucket_id text,object_path text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,storage AS $$
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tests WHERE id=p_test_id) THEN RAISE EXCEPTION 'テストが見つかりません。'; END IF;
 RETURN QUERY SELECT o.bucket_id,o.name FROM storage.objects o
 WHERE o.bucket_id IN ('answer-files','test-files','model-answers')
 AND o.name<>'qr-branding/qr-logo';
END; $$;
REVOKE ALL ON FUNCTION public.get_test_storage_paths(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_storage_paths(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_test_data(
  p_test_id uuid,
  p_confirmation text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_table text;
  v_deleted integer := 0;
  v_rows integer;
  v_child_tables text[] := ARRAY['answer_regions','answer_sheet_pages','mark_objects','scores'];
  v_test_tables text[] := ARRAY[
    'test_publications','test_statistics','item_statistics','student_test_results',
    'viewpoint_results','test_model_pages','model_answer_pages','test_pages','layout_boxes','questions',
    'qr_stickers','qr_sticker_batches','answer_sheets'
  ];
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '管理者権限が必要です。';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'RESET TEST DATA' THEN
    RAISE EXCEPTION '確認文字列が一致しません。';
  END IF;
  PERFORM 1 FROM public.tests WHERE id = p_test_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'テストが見つかりません。'; END IF;

  FOREACH v_table IN ARRAY v_child_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_table AND column_name='answer_sheet_id') THEN
      EXECUTE format(
        'DELETE FROM public.%I WHERE answer_sheet_id IN (SELECT id FROM public.answer_sheets WHERE test_id = $1)',
        v_table
      ) USING p_test_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_deleted := v_deleted + v_rows;
    END IF;
  END LOOP;

  IF to_regclass('public.qr_stickers') IS NOT NULL
     AND to_regclass('public.qr_sticker_batches') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='qr_stickers' AND column_name='batch_id') THEN
    EXECUTE 'DELETE FROM public.qr_stickers WHERE batch_id IN (SELECT id FROM public.qr_sticker_batches WHERE test_id = $1)' USING p_test_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_deleted := v_deleted + v_rows;
  END IF;

  FOREACH v_table IN ARRAY v_test_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_table AND column_name='test_id') THEN
      EXECUTE format('DELETE FROM public.%I WHERE test_id = $1', v_table) USING p_test_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_deleted := v_deleted + v_rows;
    END IF;
  END LOOP;

  DELETE FROM public.tests WHERE id = p_test_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_deleted := v_deleted + v_rows;

  RETURN jsonb_build_object('test_id', p_test_id, 'deleted_rows', v_deleted, 'message', 'テスト・答案・採点データを削除しました。生徒・クラス・ログイン情報・年度は保持されています。');
END;
$function$;

REVOKE ALL ON FUNCTION public.reset_test_data(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_test_data(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_all_test_data(p_confirmation text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_test_id uuid;
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '管理者権限が必要です。';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'RESET ALL TEST DATA' THEN
    RAISE EXCEPTION '確認文字列が一致しません。';
  END IF;
  FOR v_test_id IN SELECT id FROM public.tests LOOP
    PERFORM public.reset_test_data(v_test_id, 'RESET TEST DATA');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.reset_all_test_data(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_all_test_data(text) TO authenticated;

COMMIT;



-- =====================================================================
-- SOURCE: supabase/migrations/20261206_report_download_permission.sql
-- =====================================================================
-- Persist the student report download permission for one test.
-- Safe to apply repeatedly.
BEGIN;
CREATE OR REPLACE FUNCTION public.set_test_report_download_permission(
    p_test_id uuid,
    p_enabled boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ログインが必要です。';
    END IF;
    IF COALESCE(public.my_role()::text, '') <> 'teacher' THEN
        RAISE EXCEPTION '先生権限が必要です。';
    END IF;
    IF p_enabled IS NULL THEN
        RAISE EXCEPTION 'ダウンロード許可を指定してください。';
    END IF;
    UPDATE public.tests
       SET student_report_download_enabled = p_enabled
     WHERE id = p_test_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.set_test_report_download_permission(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_report_download_permission(uuid, boolean) TO authenticated;
COMMIT;



-- =====================================================================
-- FINAL SECURITY HARDENING (student isolation, staff permissions, Storage)
-- =====================================================================







begin;


alter table public.mark_objects
  add column if not exists font_family text not null default 'sans-serif';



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
      'create policy teacher_only_data_access on public.%I for all to authenticated using (COALESCE(public.my_role()::text, '''') = ''teacher'') with check (COALESCE(public.my_role()::text, '''') = ''teacher'')',
      t
    );
  end loop;
end $$;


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


drop policy if exists teacher_only_application_storage on storage.objects;
drop policy if exists student_own_published_answer_storage on storage.objects;


create policy teacher_only_application_storage
on storage.objects for all to authenticated
using (
  bucket_id in ('answer-files','student-answers','test-files','model-answers')
  and public.my_role()::text = 'teacher'
)
with check (
  bucket_id in ('answer-files','student-answers','test-files','model-answers')
  and public.my_role()::text = 'teacher'
);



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
    IF COALESCE(public.my_role()::text, '') <> 'teacher' THEN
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

commit;



select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;



-- =====================================================================
-- FINAL FUNCTION AND INDEX HARDENING
-- =====================================================================
BEGIN;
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
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assign_current_academic_year_to_test() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_student_no() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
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


-- CONSOLIDATED TEACHER-ONLY YEAR AND RESET FIX
-- Teacher-only academic year and reset permissions.
-- Japanese school year: April 1 through March 31.
BEGIN;
CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $ SELECT COALESCE(public.my_role()::text = 'teacher', false); $;
REVOKE ALL ON FUNCTION public.is_teacher_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_or_admin() TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.academic_years TO authenticated;
ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS academic_years_staff_all ON public.academic_years;
DROP POLICY IF EXISTS teacher_only_data_access ON public.academic_years;
CREATE POLICY academic_years_teacher_all ON public.academic_years FOR ALL TO authenticated
USING (public.is_teacher_or_admin()) WITH CHECK (public.is_teacher_or_admin());

CREATE OR REPLACE FUNCTION public.ensure_current_academic_year()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $
DECLARE v_start_year integer; v_start date; v_end date; v_name text; v_id uuid;
BEGIN
 v_start_year:=EXTRACT(YEAR FROM CURRENT_DATE)::integer-CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE)::integer<4 THEN 1 ELSE 0 END;
 v_start:=make_date(v_start_year,4,1); v_end:=make_date(v_start_year+1,3,31); v_name:=v_start_year::text||'年度';
 INSERT INTO public.academic_years(name,start_date,end_date,is_current) VALUES(v_name,v_start,v_end,true)
 ON CONFLICT(name) DO UPDATE SET is_current=true RETURNING id INTO v_id;
 UPDATE public.academic_years SET is_current=false WHERE is_current=true AND id<>v_id;
 RETURN v_id;
END; $;
REVOKE ALL ON FUNCTION public.ensure_current_academic_year() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ensure_current_academic_year() TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_current_academic_year_to_test()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $
BEGIN IF NEW.academic_year_id IS NULL THEN NEW.academic_year_id:=public.ensure_current_academic_year(); END IF; RETURN NEW; END; $;
DROP TRIGGER IF EXISTS trg_assign_current_academic_year_to_test ON public.tests;
CREATE TRIGGER trg_assign_current_academic_year_to_test BEFORE INSERT ON public.tests
FOR EACH ROW EXECUTE FUNCTION public.assign_current_academic_year_to_test();

CREATE OR REPLACE FUNCTION public.get_test_storage_paths(p_test_id uuid)
RETURNS TABLE(bucket_id text,object_path text) LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,storage AS $
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 RETURN QUERY SELECT 'test-files'::text,a.original_file_path::text FROM public.answer_sheets a WHERE a.test_id=p_test_id AND a.original_file_path IS NOT NULL;
 RETURN QUERY SELECT 'test-files'::text,p.file_path::text FROM public.answer_sheet_pages p JOIN public.answer_sheets a ON a.id=p.answer_sheet_id WHERE a.test_id=p_test_id AND p.file_path IS NOT NULL;
 RETURN QUERY SELECT 'student-answers'::text,r.image_path::text FROM public.answer_regions r JOIN public.answer_sheets a ON a.id=r.answer_sheet_id WHERE a.test_id=p_test_id AND r.image_path IS NOT NULL;
 RETURN QUERY SELECT 'test-files'::text,p.file_path::text FROM public.test_pages p WHERE p.test_id=p_test_id AND p.file_path IS NOT NULL;
 RETURN QUERY SELECT 'test-files'::text,p.file_path::text FROM public.test_model_pages p WHERE p.test_id=p_test_id AND p.file_path IS NOT NULL;
  RETURN QUERY SELECT 'model-answers'::text,p.image_path::text FROM public.model_answer_pages p WHERE p.test_id=p_test_id AND p.image_path IS NOT NULL;
END; $;
REVOKE ALL ON FUNCTION public.get_test_storage_paths(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_test_storage_paths(uuid) TO authenticated;

-- reset_test_data and reset_all_test_data are installed by the preceding live migration.
-- Their execution checks are changed from administrator to teacher in the same migration.


CREATE OR REPLACE FUNCTION public.reset_test_data(p_test_id uuid,p_confirmation text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $
DECLARE v_table text; v_deleted integer:=0; v_rows integer;
v_child_tables text[]:=ARRAY['answer_regions','answer_sheet_pages','mark_objects','scores','mark_objects_legacy_backup'];
v_test_tables text[]:=ARRAY['test_publications','test_statistics','item_statistics','student_test_results','viewpoint_results','test_model_pages','model_answer_pages','test_pages','layout_boxes','questions','qr_stickers','qr_sticker_batches','answer_sheets'];
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 IF p_confirmation IS DISTINCT FROM 'RESET TEST DATA' THEN RAISE EXCEPTION '確認文字列が一致しません。'; END IF;
 PERFORM 1 FROM public.tests WHERE id=p_test_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'テストが見つかりません。'; END IF;
 FOREACH v_table IN ARRAY v_child_tables LOOP
  IF to_regclass('public.'||v_table) IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_table AND column_name='answer_sheet_id') THEN
   EXECUTE format('DELETE FROM public.%I WHERE answer_sheet_id IN (SELECT id FROM public.answer_sheets WHERE test_id=$1)',v_table) USING p_test_id;
   GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
  END IF;
 END LOOP;
 IF to_regclass('public.qr_stickers') IS NOT NULL AND to_regclass('public.qr_sticker_batches') IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='qr_stickers' AND column_name='batch_id') THEN
  EXECUTE 'DELETE FROM public.qr_stickers WHERE batch_id IN (SELECT id FROM public.qr_sticker_batches WHERE test_id=$1)' USING p_test_id;
  GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
 END IF;
 FOREACH v_table IN ARRAY v_test_tables LOOP
  IF to_regclass('public.'||v_table) IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_table AND column_name='test_id') THEN
   EXECUTE format('DELETE FROM public.%I WHERE test_id=$1',v_table) USING p_test_id;
   GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
  END IF;
 END LOOP;
 DELETE FROM public.tests WHERE id=p_test_id;
 GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
 RETURN jsonb_build_object('test_id',p_test_id,'deleted_rows',v_deleted);
END; $;
REVOKE ALL ON FUNCTION public.reset_test_data(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reset_test_data(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_all_test_data(p_confirmation text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $
DECLARE v_test_id uuid; v_count integer:=0;
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 IF p_confirmation IS DISTINCT FROM 'RESET ALL TEST DATA' THEN RAISE EXCEPTION '確認文字列が一致しません。'; END IF;
 FOR v_test_id IN SELECT id FROM public.tests LOOP
  PERFORM public.reset_test_data(v_test_id,'RESET TEST DATA'); v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END; $;
REVOKE ALL ON FUNCTION public.reset_all_test_data(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reset_all_test_data(text) TO authenticated;

DROP FUNCTION IF EXISTS public.set_current_academic_year(uuid);
DROP FUNCTION IF EXISTS public.start_new_academic_year(text,date,date);

-- Restrict direct invocation of internal trigger helpers and remove duplicate indexes.
BEGIN;
ALTER FUNCTION public.generate_student_no() SET search_path=pg_catalog,public;
ALTER FUNCTION public.jsonb_points_numeric(numeric) SET search_path=pg_catalog,public;
ALTER FUNCTION public.set_student_no() SET search_path=pg_catalog,public;
ALTER FUNCTION public.set_updated_at() SET search_path=pg_catalog,public;
REVOKE ALL ON FUNCTION public.my_role() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.my_student_id() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.my_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_student_id() TO authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.set_student_no() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.assign_current_academic_year_to_test() FROM PUBLIC,anon,authenticated;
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
ALTER FUNCTION public.is_teacher_or_admin() SECURITY INVOKER;
ALTER FUNCTION public.ensure_current_academic_year() SECURITY INVOKER;
ALTER FUNCTION public.get_test_storage_paths(uuid) SECURITY INVOKER;
ALTER FUNCTION public.reset_test_data(uuid,text) SECURITY INVOKER;
ALTER FUNCTION public.reset_all_test_data(text) SECURITY INVOKER;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE
 public.item_statistics,public.student_test_results,public.test_publications,
 public.test_statistics,public.viewpoint_results,public.questions,
 public.mark_objects_legacy_backup TO authenticated;
ALTER TABLE public.mark_objects_legacy_backup ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS teacher_only_data_access ON public.mark_objects_legacy_backup;
CREATE POLICY teacher_only_data_access ON public.mark_objects_legacy_backup
 FOR ALL TO authenticated USING (public.is_teacher_or_admin())
 WITH CHECK (public.is_teacher_or_admin());

-- END OF SINGLE CONSOLIDATED SETUP

-- =====================================================================
-- SOURCE: supabase/migrations/20261207_unify_teacher_management_role.sql
-- =====================================================================
-- One account, one role: teacher. There is no separate administrator role.
-- Unify all application management under the existing teacher account.
-- There is no separate administrator account or administrator permission tier.
BEGIN;

UPDATE public.profiles
SET role = 'teacher'::public.user_role
WHERE role::text = 'admin';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_role_teacher_or_student_only'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_teacher_or_student_only
      CHECK (role::text IN ('teacher', 'student')) NOT VALID;
  END IF;
END
$$;
ALTER TABLE public.profiles
  VALIDATE CONSTRAINT profiles_role_teacher_or_student_only;

CREATE OR REPLACE FUNCTION public.my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN p.role::text = 'admin' THEN 'teacher'::public.user_role
    ELSE p.role
  END
  FROM public.profiles AS p
  WHERE p.id = auth.uid()
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE(public.my_role()::text = 'teacher', false);
$function$;
REVOKE ALL ON FUNCTION public.is_teacher_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_or_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_test_storage_paths(p_test_id uuid)
RETURNS TABLE(bucket_id text, object_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'storage'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF p_test_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tests WHERE id = p_test_id
  ) THEN
    RAISE EXCEPTION 'テストが見つかりません。';
  END IF;
  RETURN QUERY
  SELECT o.bucket_id, o.name
  FROM storage.objects AS o
  WHERE o.bucket_id IN ('answer-files', 'test-files', 'model-answers')
    AND o.name LIKE p_test_id::text || '/%'
    AND NOT (o.bucket_id = 'test-files' AND o.name = 'qr-branding/qr-logo');
END;
$function$;
REVOKE ALL ON FUNCTION public.get_test_storage_paths(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_storage_paths(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_test_data(p_test_id uuid, p_confirmation text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_table text;
  v_deleted integer := 0;
  v_rows integer;
  v_child_tables text[] := ARRAY[
    'answer_regions', 'answer_sheet_pages', 'mark_objects', 'scores',
    'mark_objects_legacy_backup'
  ];
  v_test_tables text[] := ARRAY[
    'test_publications', 'test_statistics', 'item_statistics',
    'student_test_results', 'viewpoint_results', 'test_model_pages',
    'model_answer_pages', 'test_pages', 'layout_boxes', 'questions',
    'qr_sticker_batches', 'answer_sheets'
  ];
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'RESET TEST DATA' THEN
    RAISE EXCEPTION '確認文字列が一致しません。';
  END IF;
  PERFORM 1 FROM public.tests WHERE id = p_test_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'テストが見つかりません。';
  END IF;

  FOREACH v_table IN ARRAY v_child_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = v_table
           AND column_name = 'answer_sheet_id'
       ) THEN
      EXECUTE format(
        'DELETE FROM public.%I WHERE answer_sheet_id IN (SELECT id FROM public.answer_sheets WHERE test_id = $1)',
        v_table
      ) USING p_test_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_deleted := v_deleted + v_rows;
    END IF;
  END LOOP;

  IF to_regclass('public.qr_stickers') IS NOT NULL
     AND to_regclass('public.qr_sticker_batches') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'qr_stickers'
         AND column_name = 'batch_id'
     ) THEN
    EXECUTE
      'DELETE FROM public.qr_stickers WHERE batch_id IN (SELECT id FROM public.qr_sticker_batches WHERE test_id = $1)'
      USING p_test_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_deleted := v_deleted + v_rows;
  END IF;

  FOREACH v_table IN ARRAY v_test_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = v_table
           AND column_name = 'test_id'
       ) THEN
      EXECUTE format('DELETE FROM public.%I WHERE test_id = $1', v_table)
        USING p_test_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_deleted := v_deleted + v_rows;
    END IF;
  END LOOP;

  DELETE FROM public.tests WHERE id = p_test_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_deleted := v_deleted + v_rows;

  RETURN jsonb_build_object(
    'test_id', p_test_id,
    'deleted_rows', v_deleted,
    'message', 'テスト・答案・採点データを削除しました。生徒・クラス・ログイン情報・年度は保持されています。'
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.reset_test_data(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_test_data(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_all_test_data(p_confirmation text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_test_id uuid;
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'RESET ALL TEST DATA' THEN
    RAISE EXCEPTION '確認文字列が一致しません。';
  END IF;
  FOR v_test_id IN SELECT id FROM public.tests LOOP
    PERFORM public.reset_test_data(v_test_id, 'RESET TEST DATA');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.reset_all_test_data(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_all_test_data(text) TO authenticated;

COMMIT;

