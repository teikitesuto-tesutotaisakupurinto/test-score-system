-- Persistent teacher-only log for answer files that fail QR identification or pre-registration parsing.
BEGIN;
CREATE TABLE IF NOT EXISTS public.qr_read_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by uuid NOT NULL,
  file_name text NOT NULL,
  file_size bigint,
  content_type text,
  original_file_path text,
  test_id uuid REFERENCES public.tests(id) ON DELETE SET NULL,
  subject_id uuid REFERENCES public.test_subjects(id) ON DELETE SET NULL,
  qr_values text[] NOT NULL DEFAULT '{}'::text[],
  error_code text NOT NULL DEFAULT 'QR_IDENTIFICATION_ERROR',
  error_message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','ignored')),
  resolved_at timestamptz,
  resolved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_qr_read_errors_status_created ON public.qr_read_errors(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_qr_read_errors_uploaded_by ON public.qr_read_errors(uploaded_by, created_at DESC);
ALTER TABLE public.qr_read_errors ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qr_read_errors_teacher_access ON public.qr_read_errors;
CREATE POLICY qr_read_errors_teacher_access ON public.qr_read_errors FOR ALL TO authenticated
  USING (public.is_teacher_or_admin()) WITH CHECK (public.is_teacher_or_admin());
REVOKE ALL ON TABLE public.qr_read_errors FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.qr_read_errors TO authenticated;
COMMIT;
