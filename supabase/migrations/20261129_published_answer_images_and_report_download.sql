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

    IF COALESCE(public.my_role()::text, '') NOT IN ('teacher', 'admin') THEN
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
