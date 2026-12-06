-- Enumerate every test-related Storage object, including orphaned files when no tests remain.
CREATE OR REPLACE FUNCTION public.get_all_test_storage_paths()
RETURNS TABLE(bucket_id text, object_path text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, storage
AS $$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;

  RETURN QUERY
  SELECT o.bucket_id, o.name
  FROM storage.objects AS o
  WHERE o.bucket_id IN ('answer-files', 'test-files', 'model-answers')
    AND NOT (o.bucket_id = 'test-files' AND o.name = 'qr-branding/qr-logo');
END;
$$;

REVOKE ALL ON FUNCTION public.get_all_test_storage_paths() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_all_test_storage_paths() TO authenticated;
