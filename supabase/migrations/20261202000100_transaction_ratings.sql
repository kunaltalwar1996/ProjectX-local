-- One rating per participant per confirmed deal. The deal_id makes every
-- rating traceable to a successful platform transaction.
CREATE TABLE IF NOT EXISTS public.transaction_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.listing_deals(id) ON DELETE CASCADE,
  rater_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  ratee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deal_id, rater_id),
  CHECK (rater_id <> ratee_id)
);
CREATE INDEX IF NOT EXISTS transaction_ratings_ratee_recent
  ON public.transaction_ratings (ratee_id, created_at DESC);

ALTER TABLE public.transaction_ratings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS transaction_ratings_participant_read ON public.transaction_ratings;
CREATE POLICY transaction_ratings_participant_read ON public.transaction_ratings
  FOR SELECT TO authenticated USING (
    rater_id = auth.uid() OR ratee_id = auth.uid()
  );

CREATE OR REPLACE FUNCTION public.submit_transaction_rating(p_deal_id uuid, p_rating smallint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public AS $$
DECLARE deal_row public.listing_deals%ROWTYPE; other_party uuid;
BEGIN
  IF auth.uid() IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Choose a rating from 1 to 5';
  END IF;
  SELECT * INTO deal_row FROM public.listing_deals
    WHERE id = p_deal_id AND status = 'confirmed' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a confirmed deal can be rated'; END IF;
  IF auth.uid() = deal_row.buyer_id THEN other_party := deal_row.broker_id;
  ELSIF auth.uid() = deal_row.broker_id THEN other_party := deal_row.buyer_id;
  ELSE RAISE EXCEPTION 'Only deal participants can submit a rating';
  END IF;
  INSERT INTO public.transaction_ratings (deal_id, rater_id, ratee_id, rating)
  VALUES (p_deal_id, auth.uid(), other_party, p_rating);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'You have already rated this deal';
END;
$$;
REVOKE ALL ON FUNCTION public.submit_transaction_rating(uuid, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_transaction_rating(uuid, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_profile_rating_summary(p_profile_id uuid)
RETURNS TABLE (average_rating numeric, total_ratings bigint, one_star bigint,
  two_star bigint, three_star bigint, four_star bigint, five_star bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
  SELECT COALESCE(round(avg(r.rating)::numeric, 1), 0), count(*)::bigint,
    count(*) FILTER (WHERE r.rating = 1)::bigint,
    count(*) FILTER (WHERE r.rating = 2)::bigint,
    count(*) FILTER (WHERE r.rating = 3)::bigint,
    count(*) FILTER (WHERE r.rating = 4)::bigint,
    count(*) FILTER (WHERE r.rating = 5)::bigint
  FROM public.transaction_ratings r WHERE r.ratee_id = p_profile_id
$$;
REVOKE ALL ON FUNCTION public.get_profile_rating_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_rating_summary(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
