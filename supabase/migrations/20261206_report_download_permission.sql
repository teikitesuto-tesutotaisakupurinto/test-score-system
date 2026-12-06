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
COMMIT;
