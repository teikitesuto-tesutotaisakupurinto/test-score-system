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
