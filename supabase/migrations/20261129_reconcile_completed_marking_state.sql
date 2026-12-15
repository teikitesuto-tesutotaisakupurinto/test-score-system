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
