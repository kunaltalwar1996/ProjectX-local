-- Server-only OTP password reset. The OTP column contains an HMAC digest,
-- never the six-digit code itself. API verification enforces a hard 3-minute TTL.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS "resetOtp" text,
  ADD COLUMN IF NOT EXISTS "expireOtp" timestamptz,
  ADD COLUMN IF NOT EXISTS "resetOtpAttempts" smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "resetOtpLastSentAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "resetOtpWindowStartedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "resetOtpRequestCount" smallint NOT NULL DEFAULT 0;

-- Normalize legacy OTP field types. Values are discarded only when a type
-- conversion is required; old plain OTPs cannot match the new HMAC hashes.
DO $$
DECLARE otp_type text; expiry_type text;
BEGIN
  SELECT data_type INTO otp_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'resetOtp';
  IF otp_type IS DISTINCT FROM 'text' THEN
    -- Discard legacy OTP values during the conversion without issuing an
    -- UPDATE that would be blocked by the profile protection trigger.
    ALTER TABLE public.profiles ALTER COLUMN "resetOtp" TYPE text USING NULL::text;
  END IF;

  SELECT data_type INTO expiry_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'expireOtp';
  IF expiry_type IS DISTINCT FROM 'timestamp with time zone' THEN
    ALTER TABLE public.profiles ALTER COLUMN "expireOtp" TYPE timestamptz USING NULL::timestamptz;
  END IF;
END;
$$;

-- Prevent browser-authenticated users from setting their own OTP, expiry,
-- attempt counters, or resend-window fields through profile INSERT/UPDATE.
CREATE OR REPLACE FUNCTION public.protect_password_reset_otp_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW."resetOtp" := NULL;
    NEW."expireOtp" := NULL;
    NEW."resetOtpAttempts" := 0;
    NEW."resetOtpLastSentAt" := NULL;
    NEW."resetOtpWindowStartedAt" := NULL;
    NEW."resetOtpRequestCount" := 0;
    RETURN NEW;
  END IF;
  NEW."resetOtp" := OLD."resetOtp";
  NEW."expireOtp" := OLD."expireOtp";
  NEW."resetOtpAttempts" := OLD."resetOtpAttempts";
  NEW."resetOtpLastSentAt" := OLD."resetOtpLastSentAt";
  NEW."resetOtpWindowStartedAt" := OLD."resetOtpWindowStartedAt";
  NEW."resetOtpRequestCount" := OLD."resetOtpRequestCount";
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_password_reset_otp_fields() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_protect_password_reset_otp_fields ON public.profiles;
CREATE TRIGGER trg_protect_password_reset_otp_fields
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_password_reset_otp_fields();

-- A serialized per-account gate limits requests to once per minute and five
-- per hour, even across concurrent serverless requests.
CREATE OR REPLACE FUNCTION public.issue_password_reset_otp(
  p_email text, p_otp_hash text, p_now timestamptz DEFAULT now()
)
RETURNS TABLE (result text, user_id uuid, retry_after integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
DECLARE profile_row public.profiles%ROWTYPE; window_count integer; window_start timestamptz;
BEGIN
  SELECT * INTO profile_row FROM public.profiles p
    WHERE lower(p.email) = lower(trim(p_email)) FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text, NULL::uuid, 0; RETURN; END IF;

  IF profile_row."resetOtpLastSentAt" IS NOT NULL
     AND profile_row."resetOtpLastSentAt" > p_now - interval '60 seconds' THEN
    RETURN QUERY SELECT 'cooldown'::text, profile_row.id,
      GREATEST(1, ceil(extract(epoch FROM (profile_row."resetOtpLastSentAt" + interval '60 seconds' - p_now)))::integer);
    RETURN;
  END IF;

  window_start := profile_row."resetOtpWindowStartedAt";
  window_count := COALESCE(profile_row."resetOtpRequestCount", 0);
  IF window_start IS NULL OR window_start <= p_now - interval '1 hour' THEN
    window_start := p_now;
    window_count := 0;
  END IF;
  IF window_count >= 5 THEN
    RETURN QUERY SELECT 'rate_limited'::text, profile_row.id,
      GREATEST(1, ceil(extract(epoch FROM (window_start + interval '1 hour' - p_now)))::integer);
    RETURN;
  END IF;

  UPDATE public.profiles SET
    "resetOtp" = p_otp_hash,
    "expireOtp" = p_now + interval '3 minutes',
    "resetOtpAttempts" = 0,
    "resetOtpLastSentAt" = p_now,
    "resetOtpWindowStartedAt" = window_start,
    "resetOtpRequestCount" = window_count + 1
  WHERE id = profile_row.id;
  RETURN QUERY SELECT 'sent'::text, profile_row.id, 60;
END;
$$;

-- Wrong attempts are counted atomically. Five failures invalidate the OTP.
-- A correct OTP is consumed before the Auth Admin API changes the password.
CREATE OR REPLACE FUNCTION public.consume_password_reset_otp(
  p_email text, p_otp_hash text, p_now timestamptz DEFAULT now()
)
RETURNS TABLE (result text, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
DECLARE profile_row public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO profile_row FROM public.profiles p
    WHERE lower(p.email) = lower(trim(p_email)) FOR UPDATE;
  IF NOT FOUND OR profile_row."resetOtp" IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN;
  END IF;
  IF profile_row."expireOtp" IS NULL OR profile_row."expireOtp" <= p_now THEN
    UPDATE public.profiles SET "resetOtp" = NULL, "expireOtp" = NULL, "resetOtpAttempts" = 0
      WHERE id = profile_row.id;
    RETURN QUERY SELECT 'expired'::text, NULL::uuid; RETURN;
  END IF;
  IF profile_row."resetOtpAttempts" >= 5 THEN
    UPDATE public.profiles SET "resetOtp" = NULL, "expireOtp" = NULL, "resetOtpAttempts" = 0
      WHERE id = profile_row.id;
    RETURN QUERY SELECT 'locked'::text, NULL::uuid; RETURN;
  END IF;
  IF profile_row."resetOtp" IS DISTINCT FROM p_otp_hash THEN
    UPDATE public.profiles SET
      "resetOtpAttempts" = "resetOtpAttempts" + 1,
      "resetOtp" = CASE WHEN "resetOtpAttempts" + 1 >= 5 THEN NULL ELSE "resetOtp" END,
      "expireOtp" = CASE WHEN "resetOtpAttempts" + 1 >= 5 THEN NULL ELSE "expireOtp" END
      WHERE id = profile_row.id;
    IF profile_row."resetOtpAttempts" + 1 >= 5 THEN
      RETURN QUERY SELECT 'locked'::text, NULL::uuid;
    ELSE
      RETURN QUERY SELECT 'invalid'::text, NULL::uuid;
    END IF;
    RETURN;
  END IF;
  UPDATE public.profiles SET "resetOtp" = NULL, "expireOtp" = NULL, "resetOtpAttempts" = 0
    WHERE id = profile_row.id;
  RETURN QUERY SELECT 'verified'::text, profile_row.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_password_reset_otp(p_email text, p_otp_hash text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
  UPDATE public.profiles SET "resetOtp" = NULL, "expireOtp" = NULL, "resetOtpAttempts" = 0
    WHERE lower(email) = lower(trim(p_email)) AND "resetOtp" = p_otp_hash
$$;

REVOKE ALL ON FUNCTION public.issue_password_reset_otp(text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_password_reset_otp(text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_password_reset_otp(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_password_reset_otp(text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_password_reset_otp(text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_password_reset_otp(text, text) TO service_role;

-- Remove expired hashes at the database level. Verification also checks the
-- exact expiry timestamp, so cron's one-minute cadence never extends validity.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron could not be enabled automatically; enable it in Supabase Database > Extensions, then schedule the cleanup job.';
  END;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF to_regclass('cron.job') IS NOT NULL THEN
      PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'password-reset-otp-cleanup';
    END IF;
    PERFORM cron.schedule('password-reset-otp-cleanup', '* * * * *',
      'UPDATE public.profiles SET "resetOtp" = NULL, "expireOtp" = NULL, "resetOtpAttempts" = 0 WHERE "expireOtp" IS NOT NULL AND "expireOtp" <= now()');
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
