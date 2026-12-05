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
           AND (a.student_id IS NULL OR a.status = 'unmatched');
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
