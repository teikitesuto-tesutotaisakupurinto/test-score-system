-- Immutable teacher-visible audit log for score inserts, edits and deletions.
BEGIN;
CREATE TABLE IF NOT EXISTS public.score_change_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  score_id uuid,
  answer_sheet_id uuid,
  test_id uuid,
  student_id uuid,
  layout_box_id uuid,
  question_id uuid,
  action_type text NOT NULL CHECK (action_type IN ('insert','update','delete')),
  old_score numeric,
  new_score numeric,
  old_status text,
  new_status text,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  test_name text,
  student_no text,
  student_name text,
  question_label text,
  max_points numeric
);
CREATE INDEX IF NOT EXISTS idx_score_change_history_test_date ON public.score_change_history(test_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_score_change_history_answer_date ON public.score_change_history(answer_sheet_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_score_change_history_student_date ON public.score_change_history(student_id, changed_at DESC);
ALTER TABLE public.score_change_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS score_change_history_teacher_select ON public.score_change_history;
CREATE POLICY score_change_history_teacher_select ON public.score_change_history FOR SELECT TO authenticated USING (public.is_teacher_or_admin());
REVOKE ALL ON TABLE public.score_change_history FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.score_change_history TO authenticated;
CREATE OR REPLACE FUNCTION public.capture_score_change_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_score_id uuid; v_answer_sheet_id uuid; v_layout_box_id uuid; v_question_id uuid;
  v_marked_by uuid; v_action_type text; v_old_score numeric; v_new_score numeric;
  v_old_status text; v_new_status text; v_test_id uuid; v_student_id uuid;
  v_test_name text; v_student_no text; v_student_name text; v_question_label text; v_max_points numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.score IS NOT DISTINCT FROM NEW.score AND OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
    v_action_type := 'update'; v_score_id := NEW.id; v_answer_sheet_id := NEW.answer_sheet_id;
    v_layout_box_id := NEW.layout_box_id; v_question_id := NEW.question_id; v_marked_by := NEW.marked_by;
    v_old_score := OLD.score; v_new_score := NEW.score; v_old_status := OLD.status; v_new_status := NEW.status;
  ELSIF TG_OP = 'INSERT' THEN
    v_action_type := 'insert'; v_score_id := NEW.id; v_answer_sheet_id := NEW.answer_sheet_id;
    v_layout_box_id := NEW.layout_box_id; v_question_id := NEW.question_id; v_marked_by := NEW.marked_by;
    v_new_score := NEW.score; v_new_status := NEW.status;
  ELSE
    v_action_type := 'delete'; v_score_id := OLD.id; v_answer_sheet_id := OLD.answer_sheet_id;
    v_layout_box_id := OLD.layout_box_id; v_question_id := OLD.question_id; v_marked_by := OLD.marked_by;
    v_old_score := OLD.score; v_old_status := OLD.status;
  END IF;
  SELECT a.test_id,a.student_id,t.name,s.student_no,s.name,b.label,b.points
    INTO v_test_id,v_student_id,v_test_name,v_student_no,v_student_name,v_question_label,v_max_points
    FROM public.answer_sheets a
    LEFT JOIN public.tests t ON t.id=a.test_id
    LEFT JOIN public.students s ON s.id=a.student_id
    LEFT JOIN public.layout_boxes b ON b.id=v_layout_box_id
   WHERE a.id=v_answer_sheet_id;
  INSERT INTO public.score_change_history(score_id,answer_sheet_id,test_id,student_id,layout_box_id,question_id,action_type,old_score,new_score,old_status,new_status,changed_by,test_name,student_no,student_name,question_label,max_points)
  VALUES(v_score_id,v_answer_sheet_id,v_test_id,v_student_id,v_layout_box_id,v_question_id,v_action_type,v_old_score,v_new_score,v_old_status,v_new_status,COALESCE(auth.uid(),v_marked_by),v_test_name,v_student_no,v_student_name,v_question_label,v_max_points);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_scores_change_history ON public.scores;
CREATE TRIGGER trg_scores_change_history AFTER INSERT OR UPDATE OR DELETE ON public.scores FOR EACH ROW EXECUTE FUNCTION public.capture_score_change_history();
REVOKE ALL ON FUNCTION public.capture_score_change_history() FROM PUBLIC,anon,authenticated;
COMMIT;
