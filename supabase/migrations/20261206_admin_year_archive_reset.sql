-- Administrator-wide operational access, academic-year archive, and guarded data reset.
-- Existing student and historical test data are preserved unless an admin explicitly resets a test.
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
  SELECT COALESCE(public.my_role()::text IN ('teacher', 'admin'), false);
$function$;

REVOKE ALL ON FUNCTION public.is_teacher_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_or_admin() TO authenticated;

ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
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
      EXECUTE format(
        'CREATE POLICY teacher_only_data_access ON public.%I FOR ALL TO authenticated USING (public.is_teacher_or_admin()) WITH CHECK (public.is_teacher_or_admin())',
        v_table
      );
    END IF;
  END LOOP;
END $$;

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
    IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') NOT IN ('teacher', 'admin') THEN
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
    IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') NOT IN ('teacher', 'admin') THEN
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
    IF COALESCE(public.my_role()::text, '') NOT IN ('teacher', 'admin') THEN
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
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'admin' THEN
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
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'admin' THEN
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
RETURNS TABLE(bucket_id text, object_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $function$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'admin' THEN
    RAISE EXCEPTION '管理者権限が必要です。';
  END IF;
  IF to_regclass('public.answer_sheets') IS NOT NULL THEN
    RETURN QUERY EXECUTE
      'SELECT ''test-files''::text, a.original_file_path::text FROM public.answer_sheets a WHERE a.test_id = $1 AND a.original_file_path IS NOT NULL'
      USING p_test_id;
  END IF;
  IF to_regclass('public.answer_sheet_pages') IS NOT NULL THEN
    RETURN QUERY EXECUTE
      'SELECT ''test-files''::text, p.file_path::text FROM public.answer_sheet_pages p JOIN public.answer_sheets a ON a.id = p.answer_sheet_id WHERE a.test_id = $1 AND p.file_path IS NOT NULL'
      USING p_test_id;
  END IF;
  IF to_regclass('public.answer_regions') IS NOT NULL THEN
    RETURN QUERY EXECUTE
      'SELECT ''student-answers''::text, r.image_path::text FROM public.answer_regions r JOIN public.answer_sheets a ON a.id = r.answer_sheet_id WHERE a.test_id = $1 AND r.image_path IS NOT NULL'
      USING p_test_id;
  END IF;
  IF to_regclass('public.test_pages') IS NOT NULL THEN
    RETURN QUERY EXECUTE
      'SELECT ''test-files''::text, p.file_path::text FROM public.test_pages p WHERE p.test_id = $1 AND p.file_path IS NOT NULL'
      USING p_test_id;
  END IF;
  IF to_regclass('public.test_model_pages') IS NOT NULL THEN
    RETURN QUERY EXECUTE
      'SELECT ''test-files''::text, p.file_path::text FROM public.test_model_pages p WHERE p.test_id = $1 AND p.file_path IS NOT NULL'
      USING p_test_id;
  END IF;
END;
$function$;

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
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'admin' THEN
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
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'admin' THEN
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
