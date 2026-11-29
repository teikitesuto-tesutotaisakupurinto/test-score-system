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
