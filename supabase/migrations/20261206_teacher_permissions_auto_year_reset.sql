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
RETURNS TABLE(bucket_id text,object_path text) LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,storage AS $$
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'')<>'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
 RETURN QUERY SELECT 'test-files'::text,a.original_file_path::text FROM public.answer_sheets a WHERE a.test_id=p_test_id AND a.original_file_path IS NOT NULL;
 RETURN QUERY SELECT 'test-files'::text,p.file_path::text FROM public.answer_sheet_pages p JOIN public.answer_sheets a ON a.id=p.answer_sheet_id WHERE a.test_id=p_test_id AND p.file_path IS NOT NULL;
 RETURN QUERY SELECT 'student-answers'::text,r.image_path::text FROM public.answer_regions r JOIN public.answer_sheets a ON a.id=r.answer_sheet_id WHERE a.test_id=p_test_id AND r.image_path IS NOT NULL;
 RETURN QUERY SELECT 'test-files'::text,p.file_path::text FROM public.test_pages p WHERE p.test_id=p_test_id AND p.file_path IS NOT NULL;
 RETURN QUERY SELECT 'test-files'::text,p.file_path::text FROM public.test_model_pages p WHERE p.test_id=p_test_id AND p.file_path IS NOT NULL;
END; $$;
REVOKE ALL ON FUNCTION public.get_test_storage_paths(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_test_storage_paths(uuid) TO authenticated;

-- reset_test_data and reset_all_test_data are installed by the preceding live migration.
-- Their execution checks are changed from administrator to teacher in the same migration.
