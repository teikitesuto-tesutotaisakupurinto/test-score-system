-- Teacher-only academic year and reset permissions.
-- Japanese school year: April 1 through March 31.
BEGIN;
CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ SELECT COALESCE(public.my_role()::text = 'teacher', false); $$;
REVOKE ALL ON FUNCTION public.is_teacher_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_or_admin() TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.academic_years TO authenticated;
ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS academic_years_staff_all ON public.academic_years;
DROP POLICY IF EXISTS teacher_only_data_access ON public.academic_years;
CREATE POLICY academic_years_teacher_all ON public.academic_years FOR ALL TO authenticated
USING (public.is_teacher_or_admin()) WITH CHECK (public.is_teacher_or_admin());

CREATE OR REPLACE FUNCTION public.ensure_current_academic_year()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_start_year integer; v_start date; v_end date; v_name text; v_id uuid;
BEGIN
 v_start_year:=EXTRACT(YEAR FROM CURRENT_DATE)::integer-CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE)::integer<4 THEN 1 ELSE 0 END;
 v_start:=make_date(v_start_year,4,1); v_end:=make_date(v_start_year+1,3,31); v_name:=v_start_year::text||'年度';
 INSERT INTO public.academic_years(name,start_date,end_date,is_current) VALUES(v_name,v_start,v_end,true)
 ON CONFLICT(name) DO UPDATE SET is_current=true RETURNING id INTO v_id;
 UPDATE public.academic_years SET is_current=false WHERE is_current=true AND id<>v_id;
 RETURN v_id;
END; $$;
REVOKE ALL ON FUNCTION public.ensure_current_academic_year() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ensure_current_academic_year() TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_current_academic_year_to_test()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN IF NEW.academic_year_id IS NULL THEN NEW.academic_year_id:=public.ensure_current_academic_year(); END IF; RETURN NEW; END; $$;
DROP TRIGGER IF EXISTS trg_assign_current_academic_year_to_test ON public.tests;
CREATE TRIGGER trg_assign_current_academic_year_to_test BEFORE INSERT ON public.tests
FOR EACH ROW EXECUTE FUNCTION public.assign_current_academic_year_to_test();

CREATE OR REPLACE FUNCTION public.get_test_storage_paths(p_test_id uuid)
RETURNS TABLE(bucket_id text,object_path text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,storage AS $$
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 RETURN QUERY SELECT o.bucket_id,a.original_file_path FROM public.answer_sheets a JOIN storage.objects o ON o.name=a.original_file_path WHERE a.test_id=p_test_id;
 RETURN QUERY SELECT o.bucket_id,a.rendered_file_path FROM public.answer_sheets a JOIN storage.objects o ON o.name=a.rendered_file_path WHERE a.test_id=p_test_id;
 RETURN QUERY SELECT o.bucket_id,p.file_path FROM public.answer_sheet_pages p JOIN public.answer_sheets a ON a.id=p.answer_sheet_id JOIN storage.objects o ON o.name=p.file_path WHERE a.test_id=p_test_id;
 RETURN QUERY SELECT o.bucket_id,r.image_path FROM public.answer_regions r JOIN public.answer_sheets a ON a.id=r.answer_sheet_id JOIN storage.objects o ON o.name=r.image_path WHERE a.test_id=p_test_id;
 RETURN QUERY SELECT o.bucket_id,p.image_path FROM public.test_pages p JOIN storage.objects o ON o.name=p.image_path WHERE p.test_id=p_test_id;
 RETURN QUERY SELECT o.bucket_id,p.file_path FROM public.test_pages p JOIN storage.objects o ON o.name=p.file_path WHERE p.test_id=p_test_id AND p.file_path IS NOT NULL;
 RETURN QUERY SELECT o.bucket_id,p.file_path FROM public.test_model_pages p JOIN storage.objects o ON o.name=p.file_path WHERE p.test_id=p_test_id;
 RETURN QUERY SELECT o.bucket_id,p.image_path FROM public.model_answer_pages p JOIN storage.objects o ON o.name=p.image_path WHERE p.test_id=p_test_id;
END; $$;
REVOKE ALL ON FUNCTION public.get_test_storage_paths(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_test_storage_paths(uuid) TO authenticated;

-- reset_test_data and reset_all_test_data are installed by the preceding live migration.
-- Their execution checks are changed from administrator to teacher in the same migration.


CREATE OR REPLACE FUNCTION public.reset_test_data(p_test_id uuid,p_confirmation text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_table text; v_deleted integer:=0; v_rows integer;
v_child_tables text[]:=ARRAY['answer_regions','answer_sheet_pages','mark_objects','scores','mark_objects_legacy_backup'];
v_test_tables text[]:=ARRAY['test_publications','test_statistics','item_statistics','student_test_results','viewpoint_results','test_model_pages','model_answer_pages','test_pages','layout_boxes','questions','qr_stickers','qr_sticker_batches','answer_sheets'];
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 IF p_confirmation IS DISTINCT FROM 'RESET TEST DATA' THEN RAISE EXCEPTION '確認文字列が一致しません。'; END IF;
 PERFORM 1 FROM public.tests WHERE id=p_test_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'テストが見つかりません。'; END IF;
 FOREACH v_table IN ARRAY v_child_tables LOOP
  IF to_regclass('public.'||v_table) IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_table AND column_name='answer_sheet_id') THEN
   EXECUTE format('DELETE FROM public.%I WHERE answer_sheet_id IN (SELECT id FROM public.answer_sheets WHERE test_id=$1)',v_table) USING p_test_id;
   GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
  END IF;
 END LOOP;
 IF to_regclass('public.qr_stickers') IS NOT NULL AND to_regclass('public.qr_sticker_batches') IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='qr_stickers' AND column_name='batch_id') THEN
  EXECUTE 'DELETE FROM public.qr_stickers WHERE batch_id IN (SELECT id FROM public.qr_sticker_batches WHERE test_id=$1)' USING p_test_id;
  GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
 END IF;
 FOREACH v_table IN ARRAY v_test_tables LOOP
  IF to_regclass('public.'||v_table) IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_table AND column_name='test_id') THEN
   EXECUTE format('DELETE FROM public.%I WHERE test_id=$1',v_table) USING p_test_id;
   GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
  END IF;
 END LOOP;
 DELETE FROM public.tests WHERE id=p_test_id;
 GET DIAGNOSTICS v_rows=ROW_COUNT; v_deleted:=v_deleted+v_rows;
 RETURN jsonb_build_object('test_id',p_test_id,'deleted_rows',v_deleted);
END; $$;
REVOKE ALL ON FUNCTION public.reset_test_data(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reset_test_data(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_all_test_data(p_confirmation text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_test_id uuid; v_count integer:=0;
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 IF p_confirmation IS DISTINCT FROM 'RESET ALL TEST DATA' THEN RAISE EXCEPTION '確認文字列が一致しません。'; END IF;
 FOR v_test_id IN SELECT id FROM public.tests LOOP
  PERFORM public.reset_test_data(v_test_id,'RESET TEST DATA'); v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END; $$;
REVOKE ALL ON FUNCTION public.reset_all_test_data(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reset_all_test_data(text) TO authenticated;

DROP FUNCTION IF EXISTS public.set_current_academic_year(uuid);
DROP FUNCTION IF EXISTS public.start_new_academic_year(text,date,date);
