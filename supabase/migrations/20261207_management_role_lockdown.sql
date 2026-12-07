-- Remove the final separate administrator-role allowance from management actions.
BEGIN;
CREATE OR REPLACE FUNCTION public.set_test_report_download_permission(p_test_id uuid, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
REVOKE ALL ON FUNCTION public.set_test_report_download_permission(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_report_download_permission(uuid, boolean) TO authenticated;

DROP POLICY IF EXISTS student_account_password_events_teacher_select ON public.student_account_password_events;
CREATE POLICY student_account_password_events_teacher_select
ON public.student_account_password_events
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role::text = 'teacher'
  )
);
COMMIT;
