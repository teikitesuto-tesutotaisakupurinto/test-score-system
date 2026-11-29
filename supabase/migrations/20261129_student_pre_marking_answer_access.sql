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
