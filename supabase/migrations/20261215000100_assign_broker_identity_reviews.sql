BEGIN;

ALTER TABLE public.broker_verification_submissions
  ADD COLUMN IF NOT EXISTS assigned_reviewer_id uuid
  REFERENCES public.profiles(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS broker_verification_assigned_queue_idx
  ON public.broker_verification_submissions (assigned_reviewer_id, submitted_at, id)
  WHERE review_status = 'Pending'
    AND withdrawn_at IS NULL
    AND superseded_at IS NULL;

ALTER TABLE public.broker_verification_audit_events
  DROP CONSTRAINT IF EXISTS broker_verification_audit_events_type_check;
ALTER TABLE public.broker_verification_audit_events
  ADD CONSTRAINT broker_verification_audit_events_type_check
  CHECK (event_type = ANY (ARRAY[
    'upload_prepared', 'submission_finalized', 'pending_withdrawn',
    'review_url_requested', 'review_url_issued', 'approved', 'rejected',
    'cleanup_enqueued', 'cleanup_claimed', 'cleanup_completed', 'cleanup_failed',
    'reviewer_assigned'
  ]));

CREATE OR REPLACE FUNCTION public.can_review_broker_identity_submission(p_submission_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.broker_verification_submissions s
    JOIN public.profiles actor ON actor.id = auth.uid()
    WHERE s.id = p_submission_id
      AND s.review_status = 'Pending'
      AND s.withdrawn_at IS NULL
      AND s.superseded_at IS NULL
      AND (
        actor.role = 'Admin'
        OR (
          actor.role = 'Employee'
          AND actor.employee_type = 'Employee 2'
          AND s.assigned_reviewer_id = actor.id
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.get_broker_identity_reviewers()
RETURNS TABLE (reviewer_id uuid, reviewer_name text, reviewer_email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
  SELECT p.id, p.full_name, p.email
  FROM public.profiles p
  WHERE p.role = 'Employee'
    AND p.employee_type = 'Employee 2'
    AND EXISTS (
      SELECT 1 FROM public.profiles actor
      WHERE actor.id = auth.uid() AND actor.role = 'Admin'
    )
  ORDER BY p.full_name, p.id;
$$;

CREATE OR REPLACE FUNCTION public.assign_broker_identity_reviewer(
  p_submission_id uuid,
  p_reviewer_id uuid
)
RETURNS TABLE (submission_id uuid, assigned_reviewer_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
DECLARE submission_row public.broker_verification_submissions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'Admin'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_ADMIN_REQUIRED';
  END IF;

  SELECT * INTO submission_row
  FROM public.broker_verification_submissions
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND OR submission_row.review_status <> 'Pending'
     OR submission_row.withdrawn_at IS NOT NULL
     OR submission_row.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_SUBMISSION_STALE_OR_NOT_PENDING';
  END IF;

  IF p_reviewer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_reviewer_id AND role = 'Employee' AND employee_type = 'Employee 2'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_MUST_BE_EMPLOYEE_2';
  END IF;

  UPDATE public.broker_verification_submissions
  SET assigned_reviewer_id = p_reviewer_id
  WHERE id = p_submission_id;

  INSERT INTO public.broker_verification_audit_events (
    broker_id, submission_id, actor_id, event_type, metadata
  ) VALUES (
    submission_row.broker_id, submission_row.id, auth.uid(), 'reviewer_assigned',
    jsonb_build_object('assigned_reviewer_id', p_reviewer_id)
  );

  RETURN QUERY SELECT p_submission_id, p_reviewer_id;
END;
$$;

DROP FUNCTION IF EXISTS public.get_identity_review_queue();
CREATE FUNCTION public.get_identity_review_queue()
RETURNS TABLE (
  submission_id uuid,
  broker_id uuid,
  broker_name text,
  broker_avatar_url text,
  document_type text,
  submitted_at timestamptz,
  is_replacement boolean,
  assigned_reviewer_id uuid,
  assigned_reviewer_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
  SELECT s.id, s.broker_id, broker.full_name, broker.avatar_url,
         s.document_type, s.submitted_at,
         s.replaces_submission_id IS NOT NULL,
         s.assigned_reviewer_id, reviewer.full_name
  FROM public.broker_verification_submissions s
  JOIN public.profiles broker ON broker.id = s.broker_id
  LEFT JOIN public.profiles reviewer ON reviewer.id = s.assigned_reviewer_id
  WHERE s.review_status = 'Pending'
    AND s.withdrawn_at IS NULL
    AND s.superseded_at IS NULL
    AND (
      EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = auth.uid() AND actor.role = 'Admin')
      OR EXISTS (
        SELECT 1 FROM public.profiles actor
        WHERE actor.id = auth.uid()
          AND actor.role = 'Employee'
          AND actor.employee_type = 'Employee 2'
          AND s.assigned_reviewer_id = actor.id
      )
    )
  ORDER BY s.submitted_at ASC, s.id ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_broker_verification_history(p_broker_id uuid)
RETURNS TABLE (
  submission_id uuid,
  document_type text,
  review_status text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  rejection_reason text,
  is_current_approved boolean,
  is_superseded boolean,
  is_withdrawn boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
  SELECT s.id, s.document_type, s.review_status, s.submitted_at,
         s.reviewed_at, s.rejection_reason,
         vs.current_approved_submission_id = s.id,
         s.superseded_at IS NOT NULL, s.withdrawn_at IS NOT NULL
  FROM public.broker_verification_submissions s
  LEFT JOIN public.broker_verification_status vs ON vs.broker_id = s.broker_id
  WHERE s.broker_id = p_broker_id
    AND (
      public.is_broker_identity_owner(p_broker_id)
      OR EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = auth.uid() AND actor.role = 'Admin')
      OR EXISTS (
        SELECT 1 FROM public.broker_verification_submissions assigned
        WHERE assigned.broker_id = p_broker_id
          AND assigned.assigned_reviewer_id = auth.uid()
          AND EXISTS (
            SELECT 1 FROM public.profiles actor
            WHERE actor.id = auth.uid()
              AND actor.role = 'Employee'
              AND actor.employee_type = 'Employee 2'
          )
      )
    )
  ORDER BY s.submitted_at DESC, s.id DESC;
$$;

CREATE OR REPLACE FUNCTION public.approve_broker_identity_submission(p_submission_id uuid)
RETURNS TABLE (broker_id uuid, is_verified boolean, approved_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
DECLARE submission_row public.broker_verification_submissions%ROWTYPE;
DECLARE status_row public.broker_verification_status%ROWTYPE;
DECLARE obsolete_submission_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;
  SELECT * INTO submission_row FROM public.broker_verification_submissions
  WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR submission_row.review_status <> 'Pending'
     OR submission_row.withdrawn_at IS NOT NULL OR submission_row.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_SUBMISSION_STALE_OR_NOT_PENDING';
  END IF;
  IF NOT public.can_review_broker_identity_submission(p_submission_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;

  INSERT INTO public.broker_verification_status (broker_id)
  VALUES (submission_row.broker_id) ON CONFLICT (broker_id) DO NOTHING;
  SELECT * INTO status_row FROM public.broker_verification_status
  WHERE broker_id = submission_row.broker_id FOR UPDATE;
  UPDATE public.broker_verification_submissions
  SET review_status = 'Approved', reviewed_at = now(), reviewed_by = auth.uid()
  WHERE id = submission_row.id;
  UPDATE public.broker_verification_status
  SET current_approved_submission_id = submission_row.id
  WHERE broker_id = submission_row.broker_id;

  FOR obsolete_submission_id IN
    UPDATE public.broker_verification_submissions
    SET superseded_at = now(), superseded_by_submission_id = submission_row.id
    WHERE broker_id = submission_row.broker_id
      AND id <> submission_row.id
      AND superseded_at IS NULL
      AND (review_status IN ('Approved', 'Rejected') OR withdrawn_at IS NOT NULL)
    RETURNING id
  LOOP
    INSERT INTO public.broker_verification_cleanup_jobs (submission_id, job_type)
    VALUES (obsolete_submission_id, 'delete_obsolete_submission_document')
    ON CONFLICT (submission_id) DO NOTHING;
    INSERT INTO public.broker_verification_audit_events (broker_id, submission_id, actor_id, event_type)
    VALUES (submission_row.broker_id, obsolete_submission_id, auth.uid(), 'cleanup_enqueued');
  END LOOP;

  INSERT INTO public.broker_verification_audit_events (broker_id, submission_id, actor_id, event_type)
  VALUES (submission_row.broker_id, submission_row.id, auth.uid(), 'approved');
  RETURN QUERY SELECT submission_row.broker_id, true, now();
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_broker_identity_submission(
  p_submission_id uuid,
  p_rejection_reason text
)
RETURNS TABLE (broker_id uuid, is_verified boolean, rejected_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
DECLARE submission_row public.broker_verification_submissions%ROWTYPE;
DECLARE is_currently_verified boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;
  IF NULLIF(btrim(p_rejection_reason), '') IS NULL OR char_length(btrim(p_rejection_reason)) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REJECTION_REASON_REQUIRED';
  END IF;

  SELECT * INTO submission_row FROM public.broker_verification_submissions
  WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR submission_row.review_status <> 'Pending'
     OR submission_row.withdrawn_at IS NOT NULL OR submission_row.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_SUBMISSION_STALE_OR_NOT_PENDING';
  END IF;
  IF NOT public.can_review_broker_identity_submission(p_submission_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.broker_verification_status s
    WHERE s.broker_id = submission_row.broker_id
      AND s.current_approved_submission_id IS NOT NULL
  ) INTO is_currently_verified;
  UPDATE public.broker_verification_submissions
  SET review_status = 'Rejected', reviewed_at = now(), reviewed_by = auth.uid(),
      rejection_reason = btrim(p_rejection_reason)
  WHERE id = submission_row.id;
  INSERT INTO public.broker_verification_audit_events (broker_id, submission_id, actor_id, event_type)
  VALUES (submission_row.broker_id, submission_row.id, auth.uid(), 'rejected');
  RETURN QUERY SELECT submission_row.broker_id, is_currently_verified, now();
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_aadhaar_only_verification_upload()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog, public
AS $$
BEGIN
  IF NEW.document_type <> 'Aadhaar' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_DOCUMENT_TYPE_INVALID';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_aadhaar_only_verification_upload_session
  ON public.broker_verification_upload_sessions;
CREATE TRIGGER trg_aadhaar_only_verification_upload_session
  BEFORE INSERT ON public.broker_verification_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_aadhaar_only_verification_upload();

DROP TRIGGER IF EXISTS trg_aadhaar_only_verification_submission
  ON public.broker_verification_submissions;
CREATE TRIGGER trg_aadhaar_only_verification_submission
  BEFORE INSERT ON public.broker_verification_submissions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_aadhaar_only_verification_upload();

REVOKE ALL ON FUNCTION public.can_review_broker_identity_submission(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_broker_identity_reviewers() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.assign_broker_identity_reviewer(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_identity_review_queue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_review_broker_identity_submission(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_broker_identity_reviewers() TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_broker_identity_reviewer(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_identity_review_queue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_broker_identity_submission(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_broker_identity_submission(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
