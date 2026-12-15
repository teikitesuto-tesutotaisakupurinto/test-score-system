-- Move authenticated SECURITY DEFINER implementations out of the exposed public schema.
-- Public RPC names remain SECURITY INVOKER wrappers. The private schema is not
-- included in PostgREST's exposed schema list.
BEGIN;
GRANT USAGE ON SCHEMA private TO authenticated;
ALTER FUNCTION public.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare v_user uuid:=auth.uid();v_points numeric;v_test_name text;v_count integer:=0;
begin
 if v_user is null or public.my_role()::text<>'teacher' then raise exception '先生権限が必要です。';end if;
 if p_adjustment_type not in ('full_credit','exclude') then raise exception '調整種別が不正です。';end if;
 if length(btrim(coalesce(p_reason,'')))<3 then raise exception '変更理由を3文字以上入力してください。';end if;
 select t.name into v_test_name from public.tests t where t.id=p_test_id and t.created_by=v_user and not coalesce(t.results_published,false) for update;
 if not found then raise exception '未公開かつ自分が作成したテストのみ変更できます。';end if;
 select q.points into v_points from public.questions q where q.id=p_question_id and q.test_id=p_test_id;
 if not found then select max(b.points) into v_points from public.layout_boxes b where b.test_id=p_test_id and b.question_id=p_question_id and b.box_type='answer';end if;
 if p_adjustment_type='full_credit' and coalesce(v_points,0)<=0 then raise exception '満点の配点が確認できません。';end if;
 insert into public.question_score_adjustments(test_id,question_id,adjustment_type,reason,applied_points,changed_by,applied_at)
 values(p_test_id,p_question_id,p_adjustment_type,btrim(p_reason),case when p_adjustment_type='full_credit' then v_points else 0 end,v_user,now());
 with target as (
  select s.id,s.answer_sheet_id,s.layout_box_id,s.question_id,s.score old_score,s.status,a.student_id,
   coalesce(lb.points,v_points,0) max_points,coalesce(q.question_no,lb.label,'') question_label
  from public.scores s join public.answer_sheets a on a.id=s.answer_sheet_id
  left join public.layout_boxes lb on lb.id=s.layout_box_id
  left join public.questions q on q.id=coalesce(s.question_id,lb.question_id)
  where a.test_id=p_test_id and coalesce(s.question_id,lb.question_id)=p_question_id
   and s.status='marked' and a.status<>'published'
 ), changed as (
  update public.scores s set score=case when p_adjustment_type='full_credit' then target.max_points else 0 end,
   marked_by=v_user,marked_at=now(),updated_at=now()
  from target where s.id=target.id
  returning s.id,s.answer_sheet_id,s.layout_box_id,s.question_id,s.score,s.status
 )
 insert into public.score_change_history(score_id,answer_sheet_id,test_id,student_id,layout_box_id,question_id,
  action_type,old_score,new_score,old_status,new_status,changed_by,changed_at,test_name,question_label,max_points)
 select c.id,c.answer_sheet_id,p_test_id,t.student_id,c.layout_box_id,c.question_id,'bulk_'||p_adjustment_type,
  t.old_score,c.score,t.status,c.status,v_user,now(),v_test_name,t.question_label,t.max_points
 from changed c join target t on t.id=c.id;
 get diagnostics v_count=row_count;
 return v_count;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.apply_question_score_adjustment($1, $2, $3, $4); END; $function$
;
REVOKE ALL ON FUNCTION private.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text) TO authenticated;
REVOKE ALL ON FUNCTION public.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_question_score_adjustment(p_test_id uuid, p_question_id uuid, p_adjustment_type text, p_reason text) TO authenticated;
ALTER FUNCTION public.cancel_test_publication_schedule(p_schedule_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.cancel_test_publication_schedule(p_schedule_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.my_role()::text IS DISTINCT FROM 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  UPDATE public.test_publication_schedules
  SET status='cancelled',updated_at=now()
  WHERE id=p_schedule_id AND status='scheduled' AND created_by=auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION '取消可能な公開予約が見つかりません。実行中または公開済みの予約は取り消せません。';
  END IF;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.cancel_test_publication_schedule(p_schedule_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN PERFORM private.cancel_test_publication_schedule($1); RETURN; END; $function$
;
REVOKE ALL ON FUNCTION private.cancel_test_publication_schedule(p_schedule_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.cancel_test_publication_schedule(p_schedule_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.cancel_test_publication_schedule(p_schedule_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_test_publication_schedule(p_schedule_id uuid) TO authenticated;
ALTER FUNCTION public.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
  v_teacher uuid := auth.uid();
  v_shared boolean;
  v_box uuid;
begin
  if v_teacher is null or public.my_role()::text <> 'teacher' then
    raise exception '先生権限が必要です。';
  end if;

  select shared_marking_enabled into v_shared
  from public.tests where id=p_test_id;

  if coalesce(v_shared,false) is not true then
    raise exception 'このテストではみんなで採点モードが有効ではありません。';
  end if;

  select layout_box_id into v_box
  from public.shared_marking_assignments
  where test_id=p_test_id and subject_id=p_subject_id
    and assigned_teacher_id=v_teacher and completed_at is null
    and lease_expires_at > now()
  order by assigned_at
  limit 1;

  if v_box is not null then return v_box; end if;

  select b.id into v_box
  from public.layout_boxes b
  left join public.shared_marking_assignments a on a.layout_box_id=b.id
  where b.test_id=p_test_id and b.subject_id=p_subject_id
    and b.box_type='answer'
    and coalesce(b.box_role,'answer') in ('answer','minor')
    and coalesce(b.label,'') not in ('QR','氏名','生徒番号','小計','合計')
    and (a.id is null or (a.completed_at is null and a.lease_expires_at <= now()))
  order by b.page_no, coalesce(b.sort_order,0), b.id
  limit 1
  for update of b skip locked;

  if v_box is null then return null; end if;

  insert into public.shared_marking_assignments
    (test_id,subject_id,layout_box_id,assigned_teacher_id,assigned_at,lease_expires_at,completed_at)
  values (p_test_id,p_subject_id,v_box,v_teacher,now(),now()+interval '12 hours',null)
  on conflict (layout_box_id) do update
    set assigned_teacher_id=excluded.assigned_teacher_id,
        assigned_at=now(),
        lease_expires_at=now()+interval '12 hours',
        completed_at=null
    where shared_marking_assignments.completed_at is null
      and shared_marking_assignments.lease_expires_at <= now();

  if not exists (
    select 1 from public.shared_marking_assignments
    where layout_box_id=v_box and assigned_teacher_id=v_teacher
      and completed_at is null and lease_expires_at > now()
  ) then return null; end if;

  return v_box;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.claim_shared_marking_question($1, $2); END; $function$
;
REVOKE ALL ON FUNCTION private.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_shared_marking_question(p_test_id uuid, p_subject_id uuid) TO authenticated;
ALTER FUNCTION public.claim_shared_marking_review(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.claim_shared_marking_review(p_test_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare v_user uuid:=auth.uid(); v_case public.marking_review_cases%rowtype;
begin
 if v_user is null or public.my_role()::text<>'teacher' then raise exception '先生権限が必要です。'; end if;
 select r.* into v_case from public.marking_review_cases r
 join public.tests t on t.id=r.test_id
 where r.test_id=p_test_id and t.shared_marking_enabled=true
 and (
  (r.status='second_review' and r.primary_grader_id is distinct from v_user
   and (r.secondary_claimed_by is null or r.secondary_claimed_at<now()-interval '10 minutes' or r.secondary_claimed_by=v_user))
  or
  (r.status='third_review' and r.primary_grader_id is distinct from v_user and r.secondary_grader_id is distinct from v_user
   and (r.third_claimed_by is null or r.third_claimed_at<now()-interval '10 minutes' or r.third_claimed_by=v_user))
 )
 order by r.created_at asc for update of r skip locked limit 1;
 if not found then return null; end if;
 if v_case.status='second_review' then
  update public.marking_review_cases set secondary_claimed_by=v_user,secondary_claimed_at=now(),updated_at=now() where id=v_case.id;
 else
  update public.marking_review_cases set third_claimed_by=v_user,third_claimed_at=now(),updated_at=now() where id=v_case.id;
 end if;
 return v_case.id;
end; $function$
;
CREATE OR REPLACE FUNCTION public.claim_shared_marking_review(p_test_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.claim_shared_marking_review($1); END; $function$
;
REVOKE ALL ON FUNCTION private.claim_shared_marking_review(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.claim_shared_marking_review(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.claim_shared_marking_review(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_shared_marking_review(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.clone_test_configuration(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.clone_test_configuration(p_test_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_source public.tests%ROWTYPE;
  v_new_test_id uuid;
  v_subject record;
  v_new_subject_id uuid;
  v_question record;
  v_new_question_id uuid;
  v_box record;
  v_new_box_id uuid;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  SELECT * INTO v_source FROM public.tests WHERE id=p_test_id AND created_by=auth.uid() AND COALESCE(is_archived,false)=false AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION '複製元のテストが見つからないか、アーカイブ・削除済みです。'; END IF;

  INSERT INTO public.tests(name,subject,grade,class_name,test_date,max_score,status,created_by,
    results_published,student_report_download_enabled,academic_year_id,test_code,shared_marking_enabled,
    is_archived,cloned_from_test_id,deleted_at)
  VALUES(v_source.name || '（複製）',v_source.subject,v_source.grade,v_source.class_name,NULL,
    v_source.max_score,'draft',auth.uid(),false,false,v_source.academic_year_id,NULL,false,false,p_test_id,NULL)
  RETURNING id INTO v_new_test_id;

  CREATE TEMP TABLE IF NOT EXISTS _clone_subject_map(old_id uuid PRIMARY KEY,new_id uuid NOT NULL) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _clone_question_map(old_id uuid PRIMARY KEY,new_id uuid NOT NULL) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _clone_box_map(old_id uuid PRIMARY KEY,new_id uuid NOT NULL) ON COMMIT DROP;
  TRUNCATE _clone_subject_map,_clone_question_map,_clone_box_map;

  FOR v_subject IN SELECT * FROM public.test_subjects WHERE test_id=p_test_id ORDER BY sort_order LOOP
    INSERT INTO public.test_subjects(test_id,subject_name,sort_order,subject_code,qr_suffix,qr_value)
    VALUES(v_new_test_id,v_subject.subject_name,v_subject.sort_order,v_subject.subject_code,v_subject.qr_suffix,NULL)
    RETURNING id INTO v_new_subject_id;
    INSERT INTO _clone_subject_map VALUES(v_subject.id,v_new_subject_id);
  END LOOP;

  FOR v_question IN SELECT * FROM public.questions WHERE test_id=p_test_id ORDER BY sort_order LOOP
    INSERT INTO public.questions(test_id,question_no,points,correct_answer,rubric,viewpoint,page_no,x,y,width,height,
      sort_order,marking_mode,subject_id)
    VALUES(v_new_test_id,v_question.question_no,v_question.points,v_question.correct_answer,v_question.rubric,
      v_question.viewpoint,v_question.page_no,v_question.x,v_question.y,v_question.width,v_question.height,
      v_question.sort_order,v_question.marking_mode,
      (SELECT new_id FROM _clone_subject_map WHERE old_id=v_question.subject_id))
    RETURNING id INTO v_new_question_id;
    INSERT INTO _clone_question_map VALUES(v_question.id,v_new_question_id);
  END LOOP;

  FOR v_box IN SELECT * FROM public.layout_boxes WHERE test_id=p_test_id ORDER BY sort_order NULLS LAST,created_at LOOP
    INSERT INTO public.layout_boxes(test_id,page_no,box_type,label,x,y,width,height,question_id,points,parent_box_id,
      major_no,minor_no,box_role,sort_order,subtotal_group,subject_id)
    VALUES(v_new_test_id,v_box.page_no,v_box.box_type,v_box.label,v_box.x,v_box.y,v_box.width,v_box.height,
      (SELECT new_id FROM _clone_question_map WHERE old_id=v_box.question_id),v_box.points,NULL,
      v_box.major_no,v_box.minor_no,v_box.box_role,v_box.sort_order,v_box.subtotal_group,
      (SELECT new_id FROM _clone_subject_map WHERE old_id=v_box.subject_id))
    RETURNING id INTO v_new_box_id;
    INSERT INTO _clone_box_map VALUES(v_box.id,v_new_box_id);
  END LOOP;
  UPDATE public.layout_boxes target
     SET parent_box_id=map_parent.new_id
    FROM _clone_box_map map_child
    JOIN public.layout_boxes source_child ON source_child.id=map_child.old_id
    JOIN _clone_box_map map_parent ON map_parent.old_id=source_child.parent_box_id
   WHERE target.id=map_child.new_id;

  INSERT INTO public.test_pages(test_id,page_no,image_path,width_px,height_px,file_path,file_type,original_name,subject_id)
  SELECT v_new_test_id,p.page_no,p.image_path,p.width_px,p.height_px,p.file_path,p.file_type,p.original_name,
    (SELECT new_id FROM _clone_subject_map WHERE old_id=p.subject_id)
  FROM public.test_pages p WHERE p.test_id=p_test_id;

  INSERT INTO public.test_model_pages(test_id,page_no,file_path,original_name,width_px,height_px,subject_id)
  SELECT v_new_test_id,p.page_no,p.file_path,p.original_name,p.width_px,p.height_px,
    (SELECT new_id FROM _clone_subject_map WHERE old_id=p.subject_id)
  FROM public.test_model_pages p WHERE p.test_id=p_test_id;

  INSERT INTO public.model_answer_pages(test_id,page_no,image_path,original_name,width_px,height_px)
  SELECT v_new_test_id,p.page_no,p.image_path,p.original_name,p.width_px,p.height_px
  FROM public.model_answer_pages p WHERE p.test_id=p_test_id;

  RETURN v_new_test_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.clone_test_configuration(p_test_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.clone_test_configuration($1); END; $function$
;
REVOKE ALL ON FUNCTION private.clone_test_configuration(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.clone_test_configuration(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.clone_test_configuration(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clone_test_configuration(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare v_teacher uuid:=auth.uid(); v_subject uuid; v_total integer; v_done integer;
begin
 if v_teacher is null or public.my_role()::text<>'teacher' then raise exception '先生権限が必要です。'; end if;
 select subject_id into v_subject from public.shared_marking_assignments
 where test_id=p_test_id and layout_box_id=p_layout_box_id and assigned_teacher_id=v_teacher
 and completed_at is null and lease_expires_at>now() for update;
 if not found then raise exception 'この問題の担当権限がありません。'; end if;
 with latest as (
  select distinct on(student_id) id,status from public.answer_sheets
  where test_id=p_test_id and subject_id=v_subject and student_id is not null
  order by student_id,created_at desc,id desc
 ) select count(*) into v_total from latest where status in('matched','marking','marked');
 with latest as (
  select distinct on(student_id) id,status from public.answer_sheets
  where test_id=p_test_id and subject_id=v_subject and student_id is not null
  order by student_id,created_at desc,id desc
 ) select count(*) into v_done from latest a join public.scores s on s.answer_sheet_id=a.id
 where a.status in('matched','marking','marked') and s.layout_box_id=p_layout_box_id and s.status='marked';
 if v_total=0 or v_done<>v_total then return false; end if;
 if exists(select 1 from public.marking_review_cases r join public.answer_sheets a on a.id=r.answer_sheet_id
  where r.test_id=p_test_id and r.layout_box_id=p_layout_box_id and a.subject_id=v_subject
  and a.student_id is not null and r.status<>'resolved') then return false; end if;
 update public.shared_marking_assignments set completed_at=now(),lease_expires_at=now()
 where test_id=p_test_id and layout_box_id=p_layout_box_id and assigned_teacher_id=v_teacher and completed_at is null;
 return true;
end; $function$
;
CREATE OR REPLACE FUNCTION public.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.complete_shared_marking_question($1, $2); END; $function$
;
REVOKE ALL ON FUNCTION private.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_shared_marking_question(p_test_id uuid, p_layout_box_id uuid) TO authenticated;
ALTER FUNCTION public.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
 v_user uuid:=auth.uid(); v_test uuid; v_question uuid; v_score numeric; v_status text; v_grader uuid; v_id uuid;
begin
 if v_user is null or public.my_role()::text<>'teacher' then raise exception '先生権限が必要です。'; end if;
 select a.test_id,coalesce(s.question_id,b.question_id),s.score,s.status,s.marked_by
 into v_test,v_question,v_score,v_status,v_grader
 from public.answer_sheets a
 join public.tests t on t.id=a.test_id and t.shared_marking_enabled=true
 join public.scores s on s.answer_sheet_id=a.id and s.layout_box_id=p_layout_box_id
 join public.layout_boxes b on b.id=p_layout_box_id and b.test_id=a.test_id
 where a.id=p_answer_sheet_id
 order by s.marked_at desc limit 1;
 if not found or v_status<>'marked' then raise exception 'みんなで採点モードの採点済み答案が見つかりません。'; end if;
 insert into public.marking_review_cases(test_id,answer_sheet_id,question_id,layout_box_id,primary_score,primary_grader_id,status)
 values(v_test,p_answer_sheet_id,v_question,p_layout_box_id,v_score,v_grader,'second_review')
 on conflict(answer_sheet_id,layout_box_id) do update set
 question_id=excluded.question_id,primary_score=excluded.primary_score,primary_grader_id=excluded.primary_grader_id,
 secondary_score=null,secondary_grader_id=null,third_score=null,third_reviewer_id=null,
 secondary_claimed_by=null,secondary_claimed_at=null,third_claimed_by=null,third_claimed_at=null,
 status='second_review',resolution_note=null,updated_at=now()
 where public.marking_review_cases.status<>'resolved'
    or public.marking_review_cases.primary_score is distinct from excluded.primary_score
    or public.marking_review_cases.primary_grader_id is distinct from excluded.primary_grader_id
 returning id into v_id;
 if v_id is null then
  select id into v_id from public.marking_review_cases where answer_sheet_id=p_answer_sheet_id and layout_box_id=p_layout_box_id;
 end if;
 return v_id;
end; $function$
;
CREATE OR REPLACE FUNCTION public.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.create_marking_review_case($1, $2); END; $function$
;
REVOKE ALL ON FUNCTION private.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_marking_review_case(p_answer_sheet_id uuid, p_layout_box_id uuid) TO authenticated;
ALTER FUNCTION public.finalize_test_answer_statuses(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.finalize_test_answer_statuses(p_test_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare v_shared boolean; v_results_published boolean; v_owner uuid; v_answer_count integer; v_missing_count integer; v_invalid_points_count integer;
begin
 if auth.uid() is null or public.my_role()::text is distinct from 'teacher' then raise exception '先生権限が必要です。'; end if;
 select shared_marking_enabled,results_published,created_by into v_shared,v_results_published,v_owner from public.tests where id=p_test_id for update;
 if not found then raise exception 'テストが見つかりません。'; end if;
 if v_owner is distinct from auth.uid() then raise exception 'テスト作成者のみ成績処理を実行できます。'; end if;
 if coalesce(v_results_published,false) then raise exception '公開済みテストの答案状態は変更できません。'; end if;
 if coalesce(v_shared,false) and exists(select 1 from public.marking_review_cases where test_id=p_test_id and status<>'resolved') then
  raise exception '二重確認・第三者確認が残っています。すべての確認が終わるまで成績処理できません。';
 end if;
 with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id,a.status
  from public.answer_sheets a where a.test_id=p_test_id and a.student_id is not null
  order by a.student_id,a.subject_id,a.created_at desc,a.id desc)
 select count(*) into v_answer_count from latest_answers;
 if v_answer_count=0 then raise exception '確定対象の答案がありません。'; end if;
 if exists(select 1 from public.answer_sheets a where a.test_id=p_test_id and a.student_id is null) then return 0; end if;
 if exists(
  with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id from public.answer_sheets a
   where a.test_id=p_test_id and a.student_id is not null order by a.student_id,a.subject_id,a.created_at desc,a.id desc),
  students as(select distinct student_id from latest_answers),
  expected as(select distinct ts.id from public.test_subjects ts where ts.test_id=p_test_id and exists(
   select 1 from public.layout_boxes b where b.test_id=p_test_id and b.subject_id=ts.id and b.box_type='answer'
    and coalesce(b.box_role,'answer') in('answer','minor') and coalesce(btrim(b.label),'') not in('QR','氏名','生徒番号','小計','合計')))
  select 1 from students s cross join expected e where not exists(select 1 from latest_answers a where a.student_id=s.student_id and a.subject_id=e.id)
 ) then return 0; end if;
 with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id from public.answer_sheets a
  where a.test_id=p_test_id and a.student_id is not null order by a.student_id,a.subject_id,a.created_at desc,a.id desc)
 select count(*) into v_invalid_points_count from latest_answers a join public.layout_boxes b on b.test_id=p_test_id
  and b.subject_id is not distinct from a.subject_id and b.box_type='answer'
  and coalesce(b.box_role,'answer') in('answer','minor') and coalesce(btrim(b.label),'') not in('QR','氏名','生徒番号','小計','合計')
 where coalesce(b.points,0)<=0;
 if v_invalid_points_count>0 then return 0; end if;
 with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id from public.answer_sheets a
  where a.test_id=p_test_id and a.student_id is not null order by a.student_id,a.subject_id,a.created_at desc,a.id desc)
 select count(*) into v_missing_count from latest_answers a join public.layout_boxes b on b.test_id=p_test_id
  and b.subject_id is not distinct from a.subject_id and b.box_type='answer'
  and coalesce(b.box_role,'answer') in('answer','minor') and coalesce(btrim(b.label),'') not in('QR','氏名','生徒番号','小計','合計')
 where not exists(select 1 from public.canonical_answer_scores cas where cas.answer_sheet_id=a.id
  and cas.layout_box_id=b.id and cas.status='marked' and cas.score>=0 and cas.score<=b.points);
 if v_missing_count>0 then return 0; end if;
 if coalesce(v_shared,false) and exists(
  with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id from public.answer_sheets a
   where a.test_id=p_test_id and a.student_id is not null order by a.student_id,a.subject_id,a.created_at desc,a.id desc)
  select 1 from latest_answers a join public.layout_boxes b on b.test_id=p_test_id and b.subject_id is not distinct from a.subject_id
   and b.box_type='answer' and coalesce(b.box_role,'answer') in('answer','minor')
   and coalesce(btrim(b.label),'') not in('QR','氏名','生徒番号','小計','合計')
  left join public.marking_review_cases r on r.answer_sheet_id=a.id and r.layout_box_id=b.id and r.status='resolved'
  where r.id is null
 ) then raise exception '二重確認が完了していない採点があります。'; end if;
 with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id from public.answer_sheets a
  where a.test_id=p_test_id and a.student_id is not null order by a.student_id,a.subject_id,a.created_at desc,a.id desc)
 update public.answer_sheets target set status='marked' from latest_answers latest where target.id=latest.id and target.status<>'published';
 with latest_answers as(select distinct on(a.student_id,a.subject_id) a.id,a.student_id,a.subject_id from public.answer_sheets a
  where a.test_id=p_test_id and a.student_id is not null order by a.student_id,a.subject_id,a.created_at desc,a.id desc),
 totals as(select a.student_id,coalesce(sum(sc.score),0)::numeric total_score,coalesce(sum(bp.max_points),0)::numeric max_score
  from latest_answers a
  left join lateral(select sum(cas.score) score from public.canonical_answer_scores cas where cas.answer_sheet_id=a.id and cas.status='marked') sc on true
  left join lateral(select sum(b.points) max_points from public.layout_boxes b where b.test_id=p_test_id
   and b.subject_id is not distinct from a.subject_id and b.box_type='answer'
   and coalesce(b.box_role,'answer') in('answer','minor') and coalesce(btrim(b.label),'') not in('QR','氏名','生徒番号','小計','合計')) bp on true
  group by a.student_id)
 insert into public.student_test_results(test_id,student_id,total_score,max_score,published,updated_at)
 select p_test_id,student_id,total_score,max_score,false,now() from totals
 on conflict(test_id,student_id) do update set total_score=excluded.total_score,max_score=excluded.max_score,published=false,updated_at=now();
 update public.tests set status='completed' where id=p_test_id and coalesce(results_published,false)=false;
 return v_answer_count;
end; $function$
;
CREATE OR REPLACE FUNCTION public.finalize_test_answer_statuses(p_test_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.finalize_test_answer_statuses($1); END; $function$
;
REVOKE ALL ON FUNCTION private.finalize_test_answer_statuses(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.finalize_test_answer_statuses(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.finalize_test_answer_statuses(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_test_answer_statuses(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_my_profile() SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_my_profile()
 RETURNS TABLE(id uuid, role text, name text, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$

  select

    p.id,

    p.role::text,

    p.name,

    p.email

  from public.profiles p

  where

    p.id = auth.uid()

  limit 1;

$function$
;
CREATE OR REPLACE FUNCTION public.get_my_profile()
 RETURNS TABLE(id uuid, role text, name text, email text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_my_profile(); END; $function$
;
REVOKE ALL ON FUNCTION private.get_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_my_profile() TO authenticated;
REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated;
ALTER FUNCTION public.get_student_answer_template_pages(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_answer_template_pages(p_test_id uuid)
 RETURNS TABLE(page_no integer, width_px integer, height_px integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  select tp.page_no, tp.width_px, tp.height_px
  from public.test_pages tp
  where tp.test_id = p_test_id
    and exists (
      select 1
      from public.students st
      join public.answer_sheets a on a.student_id = st.id
      where st.auth_user_id = auth.uid()
        and a.test_id = p_test_id
        and a.status = 'published'
    )
  order by tp.page_no;
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_answer_template_pages(p_test_id uuid)
 RETURNS TABLE(page_no integer, width_px integer, height_px integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_student_answer_template_pages($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_answer_template_pages(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_answer_template_pages(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_answer_template_pages(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_answer_template_pages(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_multi_subject_report(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_multi_subject_report(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
WITH authorized_test AS (
 SELECT t.id,t.name,t.test_date,t.grade,t.class_name FROM public.tests t
 WHERE t.id=p_test_id AND t.results_published=true AND auth.uid() IS NOT NULL
 AND COALESCE(public.my_role()::text,'')='student' AND public.my_student_id() IS NOT NULL
),
latest AS (
 SELECT DISTINCT ON(a.student_id,a.subject_id) a.id answer_sheet_id,a.student_id,a.subject_id
 FROM public.answer_sheets a JOIN authorized_test t ON t.id=a.test_id
 WHERE a.status='published' AND a.student_id IS NOT NULL
 ORDER BY a.student_id,a.subject_id,a.created_at DESC,a.id DESC
),
per_student_subject AS (
 SELECT l.subject_id,l.student_id,
 COALESCE((SELECT SUM(s.score) FROM public.canonical_answer_scores s
   WHERE s.answer_sheet_id=l.answer_sheet_id AND s.status='marked'),0)::numeric score,
 COALESCE((SELECT SUM(b.points) FROM public.layout_boxes b
   JOIN authorized_test t ON t.id=b.test_id
   WHERE b.subject_id=l.subject_id AND b.test_id=t.id AND b.box_type='answer'
   AND COALESCE(b.box_role,'answer') IN ('answer','minor')
   AND COALESCE(BTRIM(b.label),'') NOT IN ('QR','氏名','生徒番号','小計','合計')),0)::numeric max_score
 FROM latest l
),
per_student_total AS (
 SELECT student_id,SUM(score)::numeric score,SUM(max_score)::numeric max_score
 FROM per_student_subject GROUP BY student_id
),
subject_stats AS (
 SELECT p.subject_id,ts.subject_name,p.score,p.max_score,
 AVG(a.score)::numeric average_score,COUNT(a.student_id)::integer examinee_count,
 CASE WHEN COUNT(a.student_id)>1 AND COALESCE(STDDEV_POP(a.score),0)>0
 THEN (50+10*(p.score-AVG(a.score))/STDDEV_POP(a.score))::numeric
 WHEN COUNT(a.student_id)=1 THEN 50::numeric ELSE NULL END standard_score,
 (1+COUNT(*) FILTER(WHERE a.score>p.score))::integer student_rank
 FROM per_student_subject p JOIN public.test_subjects ts ON ts.id=p.subject_id
 JOIN per_student_subject a ON a.subject_id=p.subject_id
 WHERE p.student_id=public.my_student_id()
 GROUP BY p.subject_id,ts.subject_name,p.score,p.max_score
),
own_total AS (SELECT score,max_score FROM per_student_total WHERE student_id=public.my_student_id()),
total_stats AS (
 SELECT o.score,o.max_score,AVG(a.score)::numeric average_score,COUNT(a.student_id)::integer examinee_count,
 CASE WHEN COUNT(a.student_id)>1 AND COALESCE(STDDEV_POP(a.score),0)>0
 THEN (50+10*(o.score-AVG(a.score))/STDDEV_POP(a.score))::numeric
 WHEN COUNT(a.student_id)=1 THEN 50::numeric ELSE NULL END standard_score,
 (1+COUNT(*) FILTER(WHERE a.score>o.score))::integer student_rank
 FROM own_total o CROSS JOIN per_student_total a GROUP BY o.score,o.max_score
)
SELECT jsonb_build_object(
 'test',(SELECT jsonb_build_object('id',id,'name',name,'test_date',test_date,'grade',grade,'class_name',class_name) FROM authorized_test),
 'subjects',COALESCE((SELECT jsonb_agg(jsonb_build_object('subject_id',subject_id,'subject_name',subject_name,'score',score,'max_score',max_score,'average_score',average_score,'standard_score',standard_score,'student_rank',student_rank,'examinee_count',examinee_count) ORDER BY (SELECT sort_order FROM public.test_subjects WHERE id=subject_stats.subject_id)) FROM subject_stats),'[]'::jsonb),
 'overall',(SELECT jsonb_build_object('score',score,'max_score',max_score,'average_score',average_score,'standard_score',standard_score,'student_rank',student_rank,'examinee_count',examinee_count) FROM total_stats)
) WHERE EXISTS(SELECT 1 FROM authorized_test);
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_multi_subject_report(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.get_student_multi_subject_report($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_multi_subject_report(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_multi_subject_report(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_multi_subject_report(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_multi_subject_report(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_report_download_permission(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_report_download_permission(p_test_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  select coalesce(t.student_report_download_enabled, true)
  from public.tests t
  where t.id = p_test_id
    and t.results_published = true
    and auth.uid() is not null
    and coalesce(public.my_role()::text, '') = 'student'
    and public.my_student_id() is not null;
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_report_download_permission(p_test_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.get_student_report_download_permission($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_report_download_permission(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_report_download_permission(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_report_download_permission(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_report_download_permission(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_test_page_dimensions(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_test_page_dimensions(p_test_id uuid)
 RETURNS TABLE(page_no integer, width_px integer, height_px integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  SELECT p.page_no, p.width_px, p.height_px
  FROM public.test_pages p
  JOIN public.tests t ON t.id = p.test_id
  WHERE p.test_id = p_test_id
    AND t.results_published = true
    AND auth.uid() IS NOT NULL
    AND COALESCE(public.my_role()::text, '') = 'student'
    AND public.my_student_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.answer_sheets a
      WHERE a.test_id = p_test_id
        AND a.student_id = public.my_student_id()
        AND a.status = 'published'
    )
  ORDER BY p.page_no;
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_test_page_dimensions(p_test_id uuid)
 RETURNS TABLE(page_no integer, width_px integer, height_px integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_student_test_page_dimensions($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_test_page_dimensions(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_test_page_dimensions(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_test_page_dimensions(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_test_page_dimensions(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_test_report_data(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_test_report_data(p_test_id uuid)
 RETURNS TABLE(average_score numeric, examinee_count integer, student_rank integer, score_distribution jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  WITH target_test AS (
    SELECT id, max_score
    FROM public.tests
    WHERE id = p_test_id
      AND results_published = true
  ),
  own_result AS (
    SELECT r.total_score
    FROM public.student_test_results r
    JOIN target_test t ON t.id = r.test_id
    WHERE r.student_id = public.my_student_id()
      AND r.published = true
    ORDER BY r.updated_at DESC
    LIMIT 1
  ),
  all_results AS (
    SELECT r.total_score
    FROM public.student_test_results r
    JOIN target_test t ON t.id = r.test_id
    WHERE r.published = true
  ),
  buckets AS (
    SELECT
      g.bucket_no,
      COUNT(r.total_score)::integer AS bucket_count
    FROM generate_series(0, 9) AS g(bucket_no)
    CROSS JOIN target_test t
    LEFT JOIN all_results r
      ON CASE
        WHEN COALESCE(t.max_score, 0) <= 0 THEN 0
        ELSE LEAST(9, GREATEST(0, FLOOR((r.total_score / t.max_score) * 10)::integer))
      END = g.bucket_no
    GROUP BY g.bucket_no
  )
  SELECT
    (SELECT AVG(total_score) FROM all_results),
    (SELECT COUNT(*)::integer FROM all_results),
    CASE
      WHEN EXISTS (SELECT 1 FROM own_result)
      THEN 1 + (
        SELECT COUNT(*)::integer
        FROM all_results r
        CROSS JOIN own_result o
        WHERE r.total_score > o.total_score
      )
      ELSE NULL
    END,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'bucket_no', bucket_no,
          'count', bucket_count
        )
        ORDER BY bucket_no
      )
      FROM buckets
    ), '[]'::jsonb)
  WHERE auth.uid() IS NOT NULL
    AND COALESCE(public.my_role()::text, '') = 'student'
    AND public.my_student_id() IS NOT NULL
    AND EXISTS (SELECT 1 FROM target_test);
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_test_report_data(p_test_id uuid)
 RETURNS TABLE(average_score numeric, examinee_count integer, student_rank integer, score_distribution jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_student_test_report_data($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_test_report_data(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_test_report_data(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_test_report_data(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_test_report_data(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_test_report_distributions(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_test_report_distributions(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
WITH authorized_test AS (
  SELECT t.id
  FROM public.tests t
  WHERE t.id = p_test_id
    AND t.results_published = true
    AND auth.uid() IS NOT NULL
    AND COALESCE(public.my_role()::text, '') = 'student'
    AND public.my_student_id() IS NOT NULL
),
latest AS (
  SELECT DISTINCT ON (a.student_id, a.subject_id)
    a.id AS answer_sheet_id, a.student_id, a.subject_id
  FROM public.answer_sheets a
  JOIN authorized_test t ON t.id = a.test_id
  WHERE a.status = 'published' AND a.student_id IS NOT NULL
  ORDER BY a.student_id, a.subject_id, a.created_at DESC, a.id DESC
),
per_student_subject AS (
  SELECT
    l.subject_id,
    l.student_id,
    COALESCE((SELECT SUM(s.score) FROM public.canonical_answer_scores s
      WHERE s.answer_sheet_id = l.answer_sheet_id AND s.status = 'marked'), 0)::numeric AS score,
    COALESCE((SELECT SUM(b.points) FROM public.layout_boxes b
      WHERE b.test_id = p_test_id AND b.subject_id = l.subject_id
        AND b.box_type = 'answer'
        AND COALESCE(b.box_role, 'answer') IN ('answer', 'minor')
        AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '生徒番号', '小計', '合計')), 0)::numeric AS max_score
  FROM latest l
),
subject_rows AS (
  SELECT
    p.subject_id,
    ts.subject_name,
    MAX(p.max_score) AS max_score,
    MAX(p.score) FILTER (WHERE p.student_id = public.my_student_id()) AS own_score,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object('bucket_no', g.bucket_no, 'count', COALESCE(x.bucket_count, 0)) ORDER BY g.bucket_no)
      FROM generate_series(0, 9) g(bucket_no)
      LEFT JOIN (
        SELECT LEAST(9, GREATEST(0, FLOOR((q.score / NULLIF(q.max_score, 0)) * 10)::integer)) AS bucket_no,
               COUNT(*)::integer AS bucket_count
        FROM per_student_subject q
        WHERE q.subject_id = p.subject_id AND q.max_score > 0
        GROUP BY 1
      ) x ON x.bucket_no = g.bucket_no
    ), '[]'::jsonb) AS distribution
  FROM per_student_subject p
  JOIN public.test_subjects ts ON ts.id = p.subject_id
  GROUP BY p.subject_id, ts.subject_name
),
totals AS (
  SELECT student_id, SUM(score)::numeric AS score, SUM(max_score)::numeric AS max_score
  FROM per_student_subject
  GROUP BY student_id
),
own_total AS (
  SELECT score, max_score FROM totals WHERE student_id = public.my_student_id()
),
total_distribution AS (
  SELECT COALESCE(jsonb_agg(jsonb_build_object('bucket_no', g.bucket_no, 'count', COALESCE(x.bucket_count, 0)) ORDER BY g.bucket_no), '[]'::jsonb) AS distribution
  FROM generate_series(0, 9) g(bucket_no)
  LEFT JOIN (
    SELECT LEAST(9, GREATEST(0, FLOOR((t.score / NULLIF(t.max_score, 0)) * 10)::integer)) AS bucket_no,
           COUNT(*)::integer AS bucket_count
    FROM totals t
    WHERE t.max_score > 0
    GROUP BY 1
  ) x ON x.bucket_no = g.bucket_no
)
SELECT jsonb_build_object(
  'subjects', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'subject_id', subject_id, 'subject_name', subject_name, 'max_score', max_score,
    'own_score', own_score, 'distribution', distribution
  ) ORDER BY (SELECT sort_order FROM public.test_subjects WHERE id = subject_rows.subject_id)) FROM subject_rows), '[]'::jsonb),
  'overall', (SELECT jsonb_build_object('max_score', max_score, 'own_score', score,
    'distribution', (SELECT distribution FROM total_distribution)) FROM own_total)
)
WHERE EXISTS (SELECT 1 FROM authorized_test);
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_test_report_distributions(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.get_student_test_report_distributions($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_test_report_distributions(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_test_report_distributions(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_test_report_distributions(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_test_report_distributions(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_test_report_history(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_test_report_history(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
WITH current_test AS (
  SELECT t.id
  FROM public.tests t
  WHERE t.id = p_test_id
    AND t.results_published = true
    AND auth.uid() IS NOT NULL
    AND COALESCE(public.my_role()::text, '') = 'student'
    AND public.my_student_id() IS NOT NULL
),
history_tests AS (
  SELECT t.id, t.name, t.test_date, t.grade, t.class_name
  FROM public.tests t
  WHERE t.results_published = true
    AND t.id <> p_test_id
    AND EXISTS (
      SELECT 1 FROM public.answer_sheets mine
      WHERE mine.test_id = t.id
        AND mine.student_id = public.my_student_id()
        AND mine.status = 'published'
    )
  ORDER BY t.test_date DESC NULLS LAST, t.created_at DESC
  LIMIT 4
),
latest AS (
  SELECT DISTINCT ON (a.test_id, a.student_id, a.subject_id)
    a.test_id, a.id AS answer_sheet_id, a.student_id, a.subject_id
  FROM public.answer_sheets a
  JOIN history_tests ht ON ht.id = a.test_id
  WHERE a.status = 'published' AND a.student_id IS NOT NULL
  ORDER BY a.test_id, a.student_id, a.subject_id, a.created_at DESC, a.id DESC
),
per_subject AS (
  SELECT
    l.test_id, l.student_id, l.subject_id, ts.subject_name,
    COALESCE((SELECT SUM(s.score) FROM public.canonical_answer_scores s
      WHERE s.answer_sheet_id = l.answer_sheet_id AND s.status = 'marked'), 0)::numeric AS score,
    COALESCE((SELECT SUM(b.points) FROM public.layout_boxes b
      WHERE b.test_id = l.test_id AND b.subject_id = l.subject_id
        AND b.box_type = 'answer'
        AND COALESCE(b.box_role, 'answer') IN ('answer', 'minor')
        AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '生徒番号', '小計', '合計')), 0)::numeric AS max_score
  FROM latest l
  JOIN public.test_subjects ts ON ts.id = l.subject_id
),
subject_stats AS (
  SELECT test_id, subject_id, MAX(subject_name) AS subject_name,
    AVG(score)::numeric AS avg_score,
    STDDEV_POP(score)::numeric AS sd_score,
    COUNT(*)::integer AS examinee_count
  FROM per_subject
  GROUP BY test_id, subject_id
),
mine_subject AS (
  SELECT p.*, s.avg_score, s.sd_score, s.examinee_count,
    (SELECT 1 + COUNT(*) FROM per_subject q
      WHERE q.test_id=p.test_id AND q.subject_id=p.subject_id AND q.score>p.score)::integer AS student_rank,
    CASE WHEN COALESCE(s.sd_score,0)>0 THEN ROUND(50+10*(p.score-s.avg_score)/s.sd_score,1)
         WHEN s.examinee_count=1 THEN 50::numeric ELSE NULL END AS standard_score
  FROM per_subject p
  JOIN subject_stats s ON s.test_id=p.test_id AND s.subject_id=p.subject_id
  WHERE p.student_id=public.my_student_id()
),
totals AS (
  SELECT test_id, student_id, SUM(score)::numeric AS score, SUM(max_score)::numeric AS max_score
  FROM per_subject GROUP BY test_id, student_id
),
total_stats AS (
  SELECT test_id, AVG(score)::numeric AS avg_score, STDDEV_POP(score)::numeric AS sd_score, COUNT(*)::integer AS examinee_count
  FROM totals GROUP BY test_id
),
mine_total AS (
  SELECT t.*, s.avg_score, s.sd_score, s.examinee_count,
    (SELECT 1+COUNT(*) FROM totals q WHERE q.test_id=t.test_id AND q.score>t.score)::integer AS student_rank,
    CASE WHEN COALESCE(s.sd_score,0)>0 THEN ROUND(50+10*(t.score-s.avg_score)/s.sd_score,1)
         WHEN s.examinee_count=1 THEN 50::numeric ELSE NULL END AS standard_score
  FROM totals t JOIN total_stats s ON s.test_id=t.test_id
  WHERE t.student_id=public.my_student_id()
),
per_test AS (
  SELECT ht.id, ht.name, ht.test_date, ht.grade, ht.class_name,
    COALESCE((SELECT jsonb_object_agg(ms.subject_name, jsonb_build_object(
      'score',ms.score,'max_score',ms.max_score,'standard_score',ms.standard_score,
      'student_rank',ms.student_rank,'examinee_count',ms.examinee_count
    )) FROM mine_subject ms WHERE ms.test_id=ht.id),'{}'::jsonb) AS subjects,
    (SELECT jsonb_build_object('score',mt.score,'max_score',mt.max_score,
      'standard_score',mt.standard_score,'student_rank',mt.student_rank,'examinee_count',mt.examinee_count)
     FROM mine_total mt WHERE mt.test_id=ht.id) AS overall
  FROM history_tests ht
  WHERE EXISTS (SELECT 1 FROM mine_total mt WHERE mt.test_id=ht.id)
)
SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'id',id,'name',name,'test_date',test_date,'grade',grade,'class_name',class_name,
  'subjects',subjects,'overall',overall
) ORDER BY test_date DESC NULLS LAST),'[]'::jsonb)
FROM per_test
WHERE auth.uid() IS NOT NULL
  AND COALESCE(public.my_role()::text,'')='student'
  AND public.my_student_id() IS NOT NULL
  AND EXISTS (SELECT 1 FROM current_test);
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_test_report_history(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.get_student_test_report_history($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_test_report_history(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_test_report_history(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_test_report_history(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_test_report_history(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_test_standard_scores(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_test_standard_scores(p_test_id uuid)
 RETURNS TABLE(total_score numeric, max_score numeric, overall_mean numeric, overall_sd numeric, overall_standard_score numeric, municipality_mean numeric, municipality_sd numeric, municipality_standard_score numeric, school_mean numeric, school_sd numeric, school_standard_score numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_student_id uuid;
BEGIN
    IF public.my_role()::text IS DISTINCT FROM 'student' THEN
        RAISE EXCEPTION '生徒権限が必要です。';
    END IF;

    v_student_id := public.my_student_id();

    IF v_student_id IS NULL THEN
        RAISE EXCEPTION '生徒アカウントが紐付いていません。';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.tests AS t
        WHERE t.id = p_test_id
          AND t.results_published = true
    ) THEN
        RAISE EXCEPTION '公開済みのテストではありません。';
    END IF;

    RETURN QUERY
    WITH latest_answers AS (
        SELECT DISTINCT ON (a.student_id)
            a.id AS answer_sheet_id,
            a.student_id
        FROM public.answer_sheets AS a
        WHERE a.test_id = p_test_id
          AND a.status = 'published'
          AND a.student_id IS NOT NULL
        ORDER BY a.student_id, a.created_at DESC, a.id DESC
    ),
    eligible_scores AS (
        SELECT
            cas.answer_sheet_id,
            cas.score
        FROM public.canonical_answer_scores AS cas
        WHERE cas.test_id = p_test_id
          AND cas.status = 'marked'
    ),
    totals AS (
        SELECT
            la.student_id,
            COALESCE(SUM(es.score), 0::numeric) AS total_score
        FROM latest_answers AS la
        LEFT JOIN eligible_scores AS es
            ON es.answer_sheet_id = la.answer_sheet_id
        GROUP BY la.student_id
    ),
    cohort AS (
        SELECT
            totals.student_id,
            totals.total_score,
            st.municipality,
            st.school_name
        FROM totals
        JOIN public.students AS st
            ON st.id = totals.student_id
    ),
    mine AS (
        SELECT *
        FROM cohort
        WHERE student_id = v_student_id
    ),
    maximum AS (
        SELECT COALESCE(SUM(lb.points), 0::numeric) AS max_score
        FROM public.layout_boxes AS lb
        WHERE lb.test_id = p_test_id
          AND lb.box_type = 'answer'
          AND COALESCE(lb.box_role, 'answer') IN ('answer', 'minor')
          AND COALESCE(BTRIM(lb.label), '') NOT IN ('QR', '氏名', '小計', '合計')

    ),
    overall_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
    ),
    municipality_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
        JOIN mine AS m
            ON c.municipality = m.municipality
        WHERE m.municipality IS NOT NULL
          AND BTRIM(m.municipality) <> ''
    ),
    school_stats AS (
        SELECT
            AVG(c.total_score)::numeric AS mean_score,
            STDDEV_POP(c.total_score)::numeric AS sd_score
        FROM cohort AS c
        JOIN mine AS m
            ON c.school_name = m.school_name
        WHERE m.school_name IS NOT NULL
          AND BTRIM(m.school_name) <> ''
    )
    SELECT
        m.total_score,
        maximum.max_score,
        overall_stats.mean_score,
        overall_stats.sd_score,
        CASE
            WHEN COALESCE(overall_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - overall_stats.mean_score)
                    / overall_stats.sd_score,
                    1
                )
            ELSE 50::numeric
        END,
        municipality_stats.mean_score,
        municipality_stats.sd_score,
        CASE
            WHEN COALESCE(municipality_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - municipality_stats.mean_score)
                    / municipality_stats.sd_score,
                    1
                )
            WHEN municipality_stats.mean_score IS NOT NULL
                THEN 50::numeric
            ELSE NULL
        END,
        school_stats.mean_score,
        school_stats.sd_score,
        CASE
            WHEN COALESCE(school_stats.sd_score, 0) > 0
                THEN ROUND(
                    50 + 10 * (m.total_score - school_stats.mean_score)
                    / school_stats.sd_score,
                    1
                )
            WHEN school_stats.mean_score IS NOT NULL
                THEN 50::numeric
            ELSE NULL
        END
    FROM mine AS m
    CROSS JOIN maximum
    CROSS JOIN overall_stats
    LEFT JOIN municipality_stats ON true
    LEFT JOIN school_stats ON true;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_test_standard_scores(p_test_id uuid)
 RETURNS TABLE(total_score numeric, max_score numeric, overall_mean numeric, overall_sd numeric, overall_standard_score numeric, municipality_mean numeric, municipality_sd numeric, municipality_standard_score numeric, school_mean numeric, school_sd numeric, school_standard_score numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_student_test_standard_scores($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_test_standard_scores(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_test_standard_scores(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_test_standard_scores(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_test_standard_scores(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_student_visible_tests() SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_student_visible_tests()
 RETURNS TABLE(id uuid, name text, subject text, grade text, class_name text, max_score numeric, results_published boolean, results_published_at timestamp with time zone, test_date date, has_uploaded_answer boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  SELECT
    t.id,
    t.name,
    t.subject,
    t.grade,
    t.class_name,
    t.max_score,
    t.results_published,
    t.results_published_at,
    t.test_date,
    true AS has_uploaded_answer
  FROM public.tests t
  WHERE auth.uid() IS NOT NULL
    AND COALESCE(public.my_role()::text, '') = 'student'
    AND public.my_student_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.answer_sheets a
      WHERE a.test_id = t.id
        AND a.student_id = public.my_student_id()
        AND a.status IN ('matched', 'marking', 'marked', 'published')
    )
  ORDER BY
    t.results_published_at DESC NULLS LAST,
    t.test_date DESC NULLS LAST,
    t.created_at DESC;
$function$
;
CREATE OR REPLACE FUNCTION public.get_student_visible_tests()
 RETURNS TABLE(id uuid, name text, subject text, grade text, class_name text, max_score numeric, results_published boolean, results_published_at timestamp with time zone, test_date date, has_uploaded_answer boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_student_visible_tests(); END; $function$
;
REVOKE ALL ON FUNCTION private.get_student_visible_tests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_student_visible_tests() TO authenticated;
REVOKE ALL ON FUNCTION public.get_student_visible_tests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_visible_tests() TO authenticated;
ALTER FUNCTION public.get_teacher_display_names(p_user_ids uuid[]) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_teacher_display_names(p_user_ids uuid[])
 RETURNS TABLE(id uuid, name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  RETURN QUERY
  SELECT p.id,COALESCE(NULLIF(p.name,''),'先生')
  FROM public.profiles p
  WHERE p.id = ANY(COALESCE(p_user_ids,ARRAY[]::uuid[]))
    AND p.role::text='teacher';
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_teacher_display_names(p_user_ids uuid[])
 RETURNS TABLE(id uuid, name text)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_teacher_display_names($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_teacher_display_names(p_user_ids uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_teacher_display_names(p_user_ids uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.get_teacher_display_names(p_user_ids uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_teacher_display_names(p_user_ids uuid[]) TO authenticated;
ALTER FUNCTION public.get_test_class_score_distribution(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_test_class_score_distribution(p_test_id uuid)
 RETURNS TABLE(class_id uuid, class_name text, grade text, student_count bigint, average_score numeric, median_score numeric, highest_score numeric, lowest_score numeric, max_score numeric, average_rate numeric, score_bands jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.my_role()::text IS DISTINCT FROM 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tests t WHERE t.id=p_test_id) THEN
    RAISE EXCEPTION 'テストが見つかりません。';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tests t WHERE t.id=p_test_id AND (t.created_by=auth.uid() OR t.shared_marking_enabled=true)) THEN
    RAISE EXCEPTION 'このテストの成績分布を閲覧する権限がありません。';
  END IF;

  RETURN QUERY
  WITH student_scores AS (
    SELECT
      s.id AS student_id,
      s.class_id,
      COALESCE(NULLIF(BTRIM(c.name),''),NULLIF(BTRIM(s.class_name),''),'クラス未設定') AS class_name,
      COALESCE(NULLIF(BTRIM(c.grade),''),NULLIF(BTRIM(s.grade),''),'学年未設定') AS grade,
      r.total_score::numeric AS total_score,
      r.max_score::numeric AS max_score,
      CASE WHEN r.max_score>0 THEN r.total_score*100.0/r.max_score ELSE NULL END AS rate
    FROM public.student_test_results r
    JOIN public.students s ON s.id=r.student_id AND s.active=true
    LEFT JOIN public.classes c ON c.id=s.class_id
    WHERE r.test_id=p_test_id
      AND r.max_score>0
  ),
  grouped AS (
    SELECT
      ss.class_id,ss.class_name,ss.grade,
      COUNT(*)::bigint AS student_count,
      ROUND(AVG(ss.total_score),1) AS average_score,
      ROUND((percentile_cont(0.5) WITHIN GROUP (ORDER BY ss.total_score))::numeric,1) AS median_score,
      MAX(ss.total_score) AS highest_score,
      MIN(ss.total_score) AS lowest_score,
      MAX(ss.max_score) AS max_score,
      ROUND(AVG(ss.rate),1) AS average_rate,
      jsonb_build_object(
        '0_19',COUNT(*) FILTER (WHERE ss.rate>=0 AND ss.rate<20),
        '20_39',COUNT(*) FILTER (WHERE ss.rate>=20 AND ss.rate<40),
        '40_59',COUNT(*) FILTER (WHERE ss.rate>=40 AND ss.rate<60),
        '60_79',COUNT(*) FILTER (WHERE ss.rate>=60 AND ss.rate<80),
        '80_100',COUNT(*) FILTER (WHERE ss.rate>=80 AND ss.rate<=100)
      ) AS score_bands
    FROM student_scores ss
    GROUP BY ss.class_id,ss.class_name,ss.grade
  )
  SELECT g.class_id,g.class_name,g.grade,g.student_count,g.average_score,g.median_score,
         g.highest_score,g.lowest_score,g.max_score,g.average_rate,g.score_bands
  FROM grouped g
  ORDER BY g.grade,g.class_name;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_test_class_score_distribution(p_test_id uuid)
 RETURNS TABLE(class_id uuid, class_name text, grade text, student_count bigint, average_score numeric, median_score numeric, highest_score numeric, lowest_score numeric, max_score numeric, average_rate numeric, score_bands jsonb)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_test_class_score_distribution($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_test_class_score_distribution(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_test_class_score_distribution(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_test_class_score_distribution(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_class_score_distribution(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid)
 RETURNS TABLE(layout_box_id uuid, question_label text, major_no integer, minor_no integer, sort_order integer, max_points numeric, marked_count bigint, correct_count bigint, correct_rate numeric, earned_points numeric, possible_points numeric, achievement_rate numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.my_role()::text IS DISTINCT FROM 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.tests t WHERE t.id=p_test_id AND (t.created_by=auth.uid() OR t.shared_marking_enabled=true)) THEN
    RAISE EXCEPTION 'このテストの問題別分析を閲覧する権限がありません。';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.test_subjects ts
    WHERE ts.id = p_subject_id AND ts.test_id = p_test_id
  ) THEN
    RAISE EXCEPTION '選択したテストと教科の組み合わせが正しくありません。';
  END IF;

  RETURN QUERY
  WITH latest_answers AS (
    SELECT DISTINCT ON (a.student_id)
      a.id AS answer_sheet_id,
      a.student_id
    FROM public.answer_sheets a
    WHERE a.test_id = p_test_id
      AND a.subject_id = p_subject_id
      AND a.student_id IS NOT NULL
    ORDER BY a.student_id, a.created_at DESC, a.id DESC
  ),
  latest_scores AS (
    SELECT DISTINCT ON (s.answer_sheet_id, s.layout_box_id)
      s.answer_sheet_id,
      s.layout_box_id,
      s.score,
      s.status
    FROM public.scores s
    JOIN latest_answers a ON a.answer_sheet_id = s.answer_sheet_id
    ORDER BY s.answer_sheet_id, s.layout_box_id, s.marked_at DESC NULLS LAST, s.id DESC
  ),
  stats AS (
    SELECT
      b.id AS layout_box_id,
      COUNT(ls.answer_sheet_id) FILTER (WHERE ls.status = 'marked') AS marked_count,
      COUNT(ls.answer_sheet_id) FILTER (
        WHERE ls.status = 'marked'
          AND ls.score >= b.points
      ) AS correct_count,
      COALESCE(SUM(ls.score) FILTER (WHERE ls.status = 'marked'), 0)::numeric AS earned_points,
      COALESCE(SUM(b.points) FILTER (WHERE ls.status = 'marked'), 0)::numeric AS possible_points
    FROM public.layout_boxes b
    LEFT JOIN latest_scores ls ON ls.layout_box_id = b.id
    WHERE b.test_id = p_test_id
      AND b.subject_id = p_subject_id
      AND b.box_type = 'answer'
      AND COALESCE(b.box_role, 'answer') IN ('answer', 'minor')
      AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '生徒番号', '小計', '合計')
      AND COALESCE(b.points, 0) > 0
    GROUP BY b.id
  )
  SELECT
    b.id,
    b.label,
    b.major_no,
    b.minor_no,
    b.sort_order,
    b.points,
    st.marked_count,
    st.correct_count,
    CASE WHEN st.marked_count > 0
      THEN ROUND(st.correct_count * 100.0 / st.marked_count, 1)
      ELSE NULL END,
    st.earned_points,
    st.possible_points,
    CASE WHEN st.possible_points > 0
      THEN ROUND(st.earned_points * 100.0 / st.possible_points, 1)
      ELSE NULL END
  FROM public.layout_boxes b
  JOIN stats st ON st.layout_box_id = b.id
  WHERE b.test_id = p_test_id
    AND b.subject_id = p_subject_id
    AND b.box_type = 'answer'
    AND COALESCE(b.box_role, 'answer') IN ('answer', 'minor')
    AND COALESCE(BTRIM(b.label), '') NOT IN ('QR', '氏名', '生徒番号', '小計', '合計')
    AND COALESCE(b.points, 0) > 0
  ORDER BY b.major_no NULLS LAST, b.minor_no NULLS LAST, b.sort_order, b.page_no, b.id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid)
 RETURNS TABLE(layout_box_id uuid, question_label text, major_no integer, minor_no integer, sort_order integer, max_points numeric, marked_count bigint, correct_count bigint, correct_rate numeric, earned_points numeric, possible_points numeric, achievement_rate numeric)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_test_question_accuracy($1, $2); END; $function$
;
REVOKE ALL ON FUNCTION private.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_question_accuracy(p_test_id uuid, p_subject_id uuid) TO authenticated;
ALTER FUNCTION public.get_test_storage_paths(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.get_test_storage_paths(p_test_id uuid)
 RETURNS TABLE(bucket_id text, object_path text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF p_test_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tests WHERE id = p_test_id AND (created_by=auth.uid() OR shared_marking_enabled=true)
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
$function$
;
CREATE OR REPLACE FUNCTION public.get_test_storage_paths(p_test_id uuid)
 RETURNS TABLE(bucket_id text, object_path text)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN QUERY SELECT * FROM private.get_test_storage_paths($1); END; $function$
;
REVOKE ALL ON FUNCTION private.get_test_storage_paths(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_test_storage_paths(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_test_storage_paths(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_storage_paths(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.my_role() SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.my_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p.role::text = 'admin' THEN 'teacher'::public.user_role
    ELSE p.role
  END
  FROM public.profiles AS p
  WHERE p.id = auth.uid()
  LIMIT 1;
$function$
;
CREATE OR REPLACE FUNCTION public.my_role()
 RETURNS user_role
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.my_role(); END; $function$
;
REVOKE ALL ON FUNCTION private.my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_role() TO authenticated;
REVOKE ALL ON FUNCTION public.my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_role() TO authenticated;
ALTER FUNCTION public.my_student_id() SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.my_student_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  select id
  from public.students
  where auth_user_id = auth.uid()
  limit 1;
$function$
;
CREATE OR REPLACE FUNCTION public.my_student_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.my_student_id(); END; $function$
;
REVOKE ALL ON FUNCTION private.my_student_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_student_id() TO authenticated;
REVOKE ALL ON FUNCTION public.my_student_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_student_id() TO authenticated;
ALTER FUNCTION public.reset_all_test_data(p_confirmation text) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.reset_all_test_data(p_confirmation text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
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
  FOR v_test_id IN SELECT id FROM public.tests WHERE created_by=auth.uid() LOOP
    PERFORM public.reset_test_data(v_test_id, 'RESET TEST DATA');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.reset_all_test_data(p_confirmation text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.reset_all_test_data($1); END; $function$
;
REVOKE ALL ON FUNCTION private.reset_all_test_data(p_confirmation text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.reset_all_test_data(p_confirmation text) TO authenticated;
REVOKE ALL ON FUNCTION public.reset_all_test_data(p_confirmation text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_all_test_data(p_confirmation text) TO authenticated;
ALTER FUNCTION public.reset_test_data(p_test_id uuid, p_confirmation text) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.reset_test_data(p_test_id uuid, p_confirmation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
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
    'answer_sheets'
  ];
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.my_role()::text, '') <> 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'RESET TEST DATA' THEN
    RAISE EXCEPTION '初期化要求の検証に失敗しました。';
  END IF;
  IF p_test_id IS NULL THEN
    RAISE EXCEPTION 'テストを選択してください。';
  END IF;

  PERFORM 1 FROM public.tests WHERE id = p_test_id AND created_by=auth.uid() FOR UPDATE;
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
    'message', 'テスト・答案・採点データを削除しました。生徒・クラス・ログイン情報・年度・生徒用QR情報は保持されています。'
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.reset_test_data(p_test_id uuid, p_confirmation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.reset_test_data($1, $2); END; $function$
;
REVOKE ALL ON FUNCTION private.reset_test_data(p_test_id uuid, p_confirmation text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.reset_test_data(p_test_id uuid, p_confirmation text) TO authenticated;
REVOKE ALL ON FUNCTION public.reset_test_data(p_test_id uuid, p_confirmation text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_test_data(p_test_id uuid, p_confirmation text) TO authenticated;
ALTER FUNCTION public.retention_candidates() SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.retention_candidates()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_cutoff date := (current_date - interval '2 years')::date; v_images bigint; v_grads bigint;
BEGIN
 IF auth.uid() IS NULL OR COALESCE(public.my_role()::text,'') <> 'teacher' THEN
  RAISE EXCEPTION '先生権限が必要です。';
 END IF;
 SELECT count(*) INTO v_images FROM public.answer_sheets a JOIN public.tests t ON t.id=a.test_id
 WHERE COALESCE(t.ended_at::date,t.test_date)<=v_cutoff AND a.original_file_path IS NOT NULL;
 SELECT count(*) INTO v_grads FROM public.students s WHERE s.graduated_at IS NOT NULL AND s.graduated_at<=current_date;
 RETURN jsonb_build_object('answer_images',v_images,'graduated_students',v_grads,'checked_at',now());
END; $function$
;
CREATE OR REPLACE FUNCTION public.retention_candidates()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.retention_candidates(); END; $function$
;
REVOKE ALL ON FUNCTION private.retention_candidates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.retention_candidates() TO authenticated;
REVOKE ALL ON FUNCTION public.retention_candidates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.retention_candidates() TO authenticated;
ALTER FUNCTION public.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb DEFAULT '[]'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
    v_test_id uuid;
    v_answer_status text;
    v_results_published boolean;
    v_box_type text;
    v_box_role text;
    v_box_label text;
    v_points_json numeric;
    v_max_points numeric;
    v_existing_score_id uuid;
    v_existing_marked_by uuid;
    v_existing_status text;
    v_shared boolean;
    v_test_owner uuid;
    v_assignment_teacher uuid;
begin
    if auth.uid() is null or public.my_role()::text <> 'teacher' then
        raise exception '先生権限が必要です。';
    end if;
    if p_answer_sheet_id is null or p_layout_box_id is null or p_score is null then
        raise exception '答案・解答欄・点数を指定してください。';
    end if;
    if jsonb_typeof(coalesce(p_marks, '[]'::jsonb)) <> 'array' then
        raise exception '採点記号データが不正です。';
    end if;

    select a.test_id,a.status,t.results_published,t.shared_marking_enabled,t.created_by
      into v_test_id,v_answer_status,v_results_published,v_shared,v_test_owner
      from public.answer_sheets a join public.tests t on t.id=a.test_id
     where a.id=p_answer_sheet_id for update of a,t;
    if not found then raise exception '答案が見つかりません。'; end if;
    if not coalesce(v_shared,false) and v_test_owner is distinct from auth.uid() then
        raise exception '自分が作成したテストのみ採点できます。';
    end if;
    if v_answer_status='published' or coalesce(v_results_published,false) then
      raise exception '公開済みの答案は採点変更できません。先に公開を解除してください。';
    end if;

    select b.box_type,b.box_role,b.label,b.points
      into v_box_type,v_box_role,v_box_label,v_points_json
      from public.layout_boxes b where b.id=p_layout_box_id and b.test_id=v_test_id for update;
    v_max_points := public.jsonb_points_numeric(v_points_json);
    if not found or v_box_type<>'answer'
       or coalesce(v_box_role,'answer') not in ('answer','minor')
       or coalesce(btrim(v_box_label),'') in ('QR','氏名','小計','合計') then
      raise exception '採点対象の解答欄ではありません。';
    end if;

    if coalesce(v_shared,false) then
      select assigned_teacher_id into v_assignment_teacher
      from public.shared_marking_assignments
      where test_id=v_test_id and layout_box_id=p_layout_box_id
        and completed_at is null and lease_expires_at>now()
      for update;
      if v_assignment_teacher is distinct from auth.uid() then
        raise exception 'この問題は別の先生の担当です。重複採点を防止しました。';
      end if;
    end if;

    if p_score<0 or p_score>coalesce(v_max_points,0) then
      raise exception '点数は0点以上、配点以下で入力してください（配点: %）。',coalesce(v_max_points,0);
    end if;

    select sc.id,sc.marked_by,sc.status
      into v_existing_score_id,v_existing_marked_by,v_existing_status
      from public.scores sc
     where sc.answer_sheet_id=p_answer_sheet_id and sc.layout_box_id=p_layout_box_id
     order by sc.marked_at desc nulls last,sc.id desc limit 1 for update;

    if coalesce(v_shared,false) and v_existing_status='marked'
       and v_existing_marked_by is distinct from auth.uid() then
      raise exception 'この答案は別の先生が採点済みです。既存の採点結果は変更できません。';
    end if;

    if v_existing_score_id is null then
      insert into public.scores(answer_sheet_id,layout_box_id,question_id,marked_by,score,status,marked_at)
      values(p_answer_sheet_id,p_layout_box_id,p_question_id,auth.uid(),p_score,'marked',now());
    else
      update public.scores set question_id=p_question_id,marked_by=auth.uid(),score=p_score,status='marked',marked_at=now()
      where id=v_existing_score_id;
    end if;

    delete from public.mark_objects where answer_sheet_id=p_answer_sheet_id and layout_box_id=p_layout_box_id;
    insert into public.mark_objects(
      id,answer_sheet_id,layout_box_id,question_id,object_type,text_value,color,font_size,font_family,
      stroke_width,x,y,width,height,points
    )
    select coalesce(m.id,gen_random_uuid()),p_answer_sheet_id,p_layout_box_id,p_question_id,m.object_type,m.text_value,
      coalesce(m.color,'#d00000'),coalesce(m.font_size,32),coalesce(m.font_family,'sans-serif'),
      coalesce(m.stroke_width,3),coalesce(m.x,0),coalesce(m.y,0),coalesce(m.width,40),coalesce(m.height,40),m.points
    from jsonb_to_recordset(coalesce(p_marks,'[]'::jsonb)) as m(
      id uuid,object_type text,text_value text,color text,font_size numeric,font_family text,
      stroke_width numeric,x numeric,y numeric,width numeric,height numeric,points jsonb
    );

    update public.answer_sheets set status='marking' where id=p_answer_sheet_id and status<>'published';
end;
$function$
;
CREATE OR REPLACE FUNCTION public.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb DEFAULT '[]'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN PERFORM private.save_answer_marking($1, $2, $3, $4, $5); RETURN; END; $function$
;
REVOKE ALL ON FUNCTION private.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answer_marking(p_answer_sheet_id uuid, p_layout_box_id uuid, p_question_id uuid, p_score numeric, p_marks jsonb) TO authenticated;
ALTER FUNCTION public.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_published boolean;
  v_owner uuid;
BEGIN
  IF auth.uid() IS NULL OR public.my_role()::text IS DISTINCT FROM 'teacher' THEN
    RAISE EXCEPTION '先生権限が必要です。';
  END IF;
  IF p_scheduled_at IS NULL OR p_scheduled_at <= now() + interval '1 minute' THEN
    RAISE EXCEPTION '公開予約日時は現在時刻より1分以上先に設定してください。';
  END IF;
  IF p_report_download_enabled IS NULL THEN
    RAISE EXCEPTION '成績表ダウンロード設定を指定してください。';
  END IF;

  SELECT results_published,created_by INTO v_published,v_owner
  FROM public.tests WHERE id=p_test_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'テストが見つかりません。'; END IF;
  IF v_owner IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'テスト作成者のみ公開予約できます。'; END IF;
  IF COALESCE(v_published,false) THEN RAISE EXCEPTION 'すでに公開済みのテストは予約できません。'; END IF;

  INSERT INTO public.test_publication_schedules(
    test_id,scheduled_at,report_download_enabled,status,created_by,updated_at,
    published_at,last_attempt_at,attempt_count,last_error
  )
  VALUES(p_test_id,p_scheduled_at,p_report_download_enabled,'scheduled',auth.uid(),now(),NULL,NULL,0,NULL)
  ON CONFLICT (test_id) WHERE status IN ('scheduled','processing')
  DO UPDATE SET
    scheduled_at=EXCLUDED.scheduled_at,
    report_download_enabled=EXCLUDED.report_download_enabled,
    status='scheduled',
    created_by=auth.uid(),
    updated_at=now(),
    published_at=NULL,
    last_attempt_at=NULL,
    attempt_count=0,
    last_error=NULL
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.schedule_test_publication($1, $2, $3); END; $function$
;
REVOKE ALL ON FUNCTION private.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_test_publication(p_test_id uuid, p_scheduled_at timestamp with time zone, p_report_download_enabled boolean) TO authenticated;
ALTER FUNCTION public.set_test_publication(p_test_id uuid, p_publish boolean) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.set_test_publication(p_test_id uuid, p_publish boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_ready_count integer;
  v_unmatched_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'ログインが必要です。'; END IF;
  IF public.my_role()::text IS DISTINCT FROM 'teacher' THEN RAISE EXCEPTION '先生権限が必要です。'; END IF;
  IF p_publish IS NULL THEN RAISE EXCEPTION '公開状態を指定してください。'; END IF;
  PERFORM 1 FROM public.tests WHERE id = p_test_id AND created_by=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'テストが見つかりません。'; END IF;

  IF p_publish THEN
    SELECT COUNT(*) INTO v_unmatched_count
    FROM public.answer_sheets a
    WHERE a.test_id = p_test_id AND a.student_id IS NULL;
    IF v_unmatched_count > 0 THEN
      RAISE EXCEPTION '未紐付けの答案が % 件あります。', v_unmatched_count;
    END IF;

    v_ready_count := public.finalize_test_answer_statuses(p_test_id);
    IF COALESCE(v_ready_count, 0) = 0 THEN
      RAISE EXCEPTION '公開準備が整っていません。教科別答案・配点・全解答欄の採点状況を確認してください。';
    END IF;

    UPDATE public.answer_sheets a
    SET status = 'published'
    WHERE a.test_id = p_test_id
      AND a.status = 'marked'
      AND EXISTS (
        SELECT 1 FROM public.student_test_results r
        WHERE r.test_id = p_test_id AND r.student_id = a.student_id
      );

    UPDATE public.student_test_results
    SET published = true, updated_at = now()
    WHERE test_id = p_test_id;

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

    UPDATE public.student_test_results
    SET published = false, updated_at = now()
    WHERE test_id = p_test_id;
  END IF;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.set_test_publication(p_test_id uuid, p_publish boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN PERFORM private.set_test_publication($1, $2); RETURN; END; $function$
;
REVOKE ALL ON FUNCTION private.set_test_publication(p_test_id uuid, p_publish boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_test_publication(p_test_id uuid, p_publish boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.set_test_publication(p_test_id uuid, p_publish boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_publication(p_test_id uuid, p_publish boolean) TO authenticated;
ALTER FUNCTION public.set_test_report_download_permission(p_test_id uuid, p_enabled boolean) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.set_test_report_download_permission(p_test_id uuid, p_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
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
     WHERE id = p_test_id AND created_by=auth.uid();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'テストが見つかりません。';
    END IF;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.set_test_report_download_permission(p_test_id uuid, p_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN PERFORM private.set_test_report_download_permission($1, $2); RETURN; END; $function$
;
REVOKE ALL ON FUNCTION private.set_test_report_download_permission(p_test_id uuid, p_enabled boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_test_report_download_permission(p_test_id uuid, p_enabled boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.set_test_report_download_permission(p_test_id uuid, p_enabled boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_report_download_permission(p_test_id uuid, p_enabled boolean) TO authenticated;
ALTER FUNCTION public.student_has_answer_for_test(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.student_has_answer_for_test(p_test_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  SELECT public.my_role()::text='student'
    AND public.my_student_id() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.answer_sheets a
      JOIN public.tests t ON t.id=a.test_id
      WHERE a.test_id=p_test_id AND a.student_id=public.my_student_id()
        AND a.status IN ('matched','marking','marked','published')
        AND t.deleted_at IS NULL
    );
$function$
;
CREATE OR REPLACE FUNCTION public.student_has_answer_for_test(p_test_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.student_has_answer_for_test($1); END; $function$
;
REVOKE ALL ON FUNCTION private.student_has_answer_for_test(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.student_has_answer_for_test(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.student_has_answer_for_test(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_has_answer_for_test(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.student_has_published_answer(p_test_id uuid) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.student_has_published_answer(p_test_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
  SELECT public.my_role()::text='student'
    AND public.my_student_id() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.answer_sheets a
      JOIN public.tests t ON t.id=a.test_id
      WHERE a.test_id=p_test_id AND a.student_id=public.my_student_id()
        AND a.status='published' AND t.deleted_at IS NULL
    );
$function$
;
CREATE OR REPLACE FUNCTION public.student_has_published_answer(p_test_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.student_has_published_answer($1); END; $function$
;
REVOKE ALL ON FUNCTION private.student_has_published_answer(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.student_has_published_answer(p_test_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.student_has_published_answer(p_test_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_has_published_answer(p_test_id uuid) TO authenticated;
ALTER FUNCTION public.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric) SET SCHEMA private;
CREATE OR REPLACE FUNCTION private.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare v_user uuid:=auth.uid(); r public.marking_review_cases%rowtype; v_max numeric; v_status text;
begin
 if v_user is null or public.my_role()::text<>'teacher' then raise exception '先生権限が必要です。'; end if;
 if p_score is null or p_score<0 then raise exception '0点以上の点数を入力してください。'; end if;
 select * into r from public.marking_review_cases where id=p_review_id for update;
 if not found or r.status='resolved' then raise exception '確認案件が見つからないか、すでに完了しています。'; end if;
 if not exists(select 1 from public.tests t where t.id=r.test_id and t.shared_marking_enabled=true) then raise exception 'みんなで採点モードの確認案件ではありません。'; end if;
 select points into v_max from public.layout_boxes where id=r.layout_box_id and test_id=r.test_id;
 if not found then raise exception '採点対象の解答欄がありません。'; end if;
 if p_score>coalesce(v_max,0) then raise exception '点数が配点範囲外です。'; end if;
 if p_stage='second' then
  if r.status<>'second_review' then raise exception '二次採点の段階ではありません。'; end if;
  if v_user=r.primary_grader_id then raise exception '一次採点者とは別の先生が確認してください。'; end if;
  if r.secondary_claimed_by is distinct from v_user then raise exception 'この確認案件を担当していません。再取得してください。'; end if;
  if abs(p_score-r.primary_score)<0.0001 then
   update public.marking_review_cases set secondary_score=p_score,secondary_grader_id=v_user,status='resolved',
    resolution_note='一次・二次採点一致',updated_at=now() where id=p_review_id;
   v_status:='resolved';
  else
   update public.marking_review_cases set secondary_score=p_score,secondary_grader_id=v_user,status='third_review',
    secondary_claimed_by=null,secondary_claimed_at=null,updated_at=now() where id=p_review_id;
   v_status:='third_review';
  end if;
 elsif p_stage='third' then
  if r.status<>'third_review' then raise exception '第三者確認の段階ではありません。'; end if;
  if v_user in (r.primary_grader_id,r.secondary_grader_id) then raise exception '一次・二次採点者とは別の先生が第三者確認してください。'; end if;
  if r.third_claimed_by is distinct from v_user then raise exception 'この第三者確認案件を担当していません。'; end if;
  update public.marking_review_cases set third_score=p_score,third_reviewer_id=v_user,status='resolved',
   resolution_note='第三者判定で確定',updated_at=now() where id=p_review_id;
  v_status:='resolved';
 else raise exception '確認段階が不正です。'; end if;
 if v_status='resolved' then
  update public.scores set score=p_score,marked_by=v_user,marked_at=now(),updated_at=now()
  where answer_sheet_id=r.answer_sheet_id and layout_box_id=r.layout_box_id;
 end if;
 return v_status;
end; $function$
;
CREATE OR REPLACE FUNCTION public.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'auth', 'extensions', 'pg_temp'
AS $function$ BEGIN RETURN private.submit_marking_review_score($1, $2, $3); END; $function$
;
REVOKE ALL ON FUNCTION private.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric) TO authenticated;
REVOKE ALL ON FUNCTION public.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_marking_review_score(p_review_id uuid, p_stage text, p_score numeric) TO authenticated;
COMMIT;
