BEGIN;

CREATE OR REPLACE FUNCTION public.approve_broker_identity_submission(p_submission_id uuid)
RETURNS TABLE (broker_id uuid, is_verified boolean, approved_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
DECLARE
  submission_row public.broker_verification_submissions%ROWTYPE;
  status_row public.broker_verification_status%ROWTYPE;
  obsolete_submission_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;

  SELECT * INTO submission_row
  FROM public.broker_verification_submissions AS current_submission
  WHERE current_submission.id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND OR submission_row.review_status <> 'Pending'
     OR submission_row.withdrawn_at IS NOT NULL
     OR submission_row.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_SUBMISSION_STALE_OR_NOT_PENDING';
  END IF;
  IF NOT public.can_review_broker_identity_submission(p_submission_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;

  INSERT INTO public.broker_verification_status AS existing_status (broker_id)
  VALUES (submission_row.broker_id)
  ON CONFLICT (broker_id) DO NOTHING;

  SELECT * INTO status_row
  FROM public.broker_verification_status AS current_status
  WHERE current_status.broker_id = submission_row.broker_id
  FOR UPDATE;

  UPDATE public.broker_verification_submissions AS reviewed_submission
  SET review_status = 'Approved', reviewed_at = now(), reviewed_by = auth.uid()
  WHERE reviewed_submission.id = submission_row.id;

  UPDATE public.broker_verification_status AS current_status
  SET current_approved_submission_id = submission_row.id
  WHERE current_status.broker_id = submission_row.broker_id;

  FOR obsolete_submission_id IN
    UPDATE public.broker_verification_submissions AS prior_submission
    SET superseded_at = now(), superseded_by_submission_id = submission_row.id
    WHERE prior_submission.broker_id = submission_row.broker_id
      AND prior_submission.id <> submission_row.id
      AND prior_submission.superseded_at IS NULL
      AND (
        prior_submission.review_status IN ('Approved', 'Rejected')
        OR prior_submission.withdrawn_at IS NOT NULL
      )
    RETURNING prior_submission.id
  LOOP
    INSERT INTO public.broker_verification_cleanup_jobs (submission_id, job_type)
    VALUES (obsolete_submission_id, 'delete_obsolete_submission_document')
    ON CONFLICT (submission_id) DO NOTHING;

    INSERT INTO public.broker_verification_audit_events (
      broker_id, submission_id, actor_id, event_type
    ) VALUES (
      submission_row.broker_id, obsolete_submission_id, auth.uid(), 'cleanup_enqueued'
    );
  END LOOP;

  INSERT INTO public.broker_verification_audit_events (
    broker_id, submission_id, actor_id, event_type
  ) VALUES (
    submission_row.broker_id, submission_row.id, auth.uid(), 'approved'
  );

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
DECLARE
  submission_row public.broker_verification_submissions%ROWTYPE;
  is_currently_verified boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;
  IF NULLIF(btrim(p_rejection_reason), '') IS NULL
     OR char_length(btrim(p_rejection_reason)) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REJECTION_REASON_REQUIRED';
  END IF;

  SELECT * INTO submission_row
  FROM public.broker_verification_submissions AS current_submission
  WHERE current_submission.id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND OR submission_row.review_status <> 'Pending'
     OR submission_row.withdrawn_at IS NOT NULL
     OR submission_row.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_SUBMISSION_STALE_OR_NOT_PENDING';
  END IF;
  IF NOT public.can_review_broker_identity_submission(p_submission_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IDENTITY_REVIEWER_REQUIRED';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.broker_verification_status AS current_status
    WHERE current_status.broker_id = submission_row.broker_id
      AND current_status.current_approved_submission_id IS NOT NULL
  ) INTO is_currently_verified;

  UPDATE public.broker_verification_submissions AS reviewed_submission
  SET review_status = 'Rejected',
      reviewed_at = now(),
      reviewed_by = auth.uid(),
      rejection_reason = btrim(p_rejection_reason)
  WHERE reviewed_submission.id = submission_row.id;

  INSERT INTO public.broker_verification_audit_events (
    broker_id, submission_id, actor_id, event_type
  ) VALUES (
    submission_row.broker_id, submission_row.id, auth.uid(), 'rejected'
  );

  RETURN QUERY SELECT submission_row.broker_id, is_currently_verified, now();
END;
$$;

REVOKE ALL ON FUNCTION public.approve_broker_identity_submission(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_broker_identity_submission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_broker_identity_submission(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_broker_identity_submission(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
