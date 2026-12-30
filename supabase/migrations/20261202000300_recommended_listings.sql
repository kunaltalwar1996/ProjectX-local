-- Index active inventory for the recommendation endpoint. The coordinate index
-- supports the latitude/longitude bounding-box prefilter; exact distance is then
-- calculated only for the reduced candidate set.
CREATE INDEX IF NOT EXISTS listings_active_recommendation_geo_idx
  ON public.listings (lat, lng)
  WHERE status = 'Active' AND lat IS NOT NULL AND lng IS NOT NULL;

CREATE INDEX IF NOT EXISTS listings_active_recommendation_match_idx
  ON public.listings (lower(btrim(type)), lower(btrim(intent)), beds, price)
  WHERE status = 'Active';

CREATE INDEX IF NOT EXISTS listings_active_recommendation_recent_idx
  ON public.listings (created_at DESC)
  WHERE status = 'Active';

CREATE OR REPLACE FUNCTION public.get_recommended_listings(
  p_listing_id bigint,
  p_limit integer DEFAULT 6
)
RETURNS TABLE(listing jsonb, distance_km double precision)
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  base_listing public.listings%ROWTYPE;
  candidate record;
  match_stage integer;
  radius_km double precision;
  lat_delta double precision;
  lng_delta double precision;
  seen_ids bigint[] := ARRAY[]::bigint[];
  found_count integer := 0;
  max_results integer := LEAST(GREATEST(COALESCE(p_limit, 6), 1), 6);
BEGIN
  SELECT * INTO base_listing FROM public.listings WHERE id = p_listing_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Recommend only active listings with coordinates within 1 km.
  -- Similarity traits affect ranking only; they do not widen the radius.
  FOR match_stage IN 1..1 LOOP
    EXIT WHEN found_count >= max_results;
    radius_km := 1;
    lat_delta := CASE WHEN radius_km IS NULL OR base_listing.lat IS NULL THEN NULL ELSE radius_km / 110.574 END;
    lng_delta := CASE WHEN radius_km IS NULL OR base_listing.lat IS NULL THEN NULL
      ELSE LEAST(180.0, radius_km / (111.320 * GREATEST(ABS(COS(RADIANS(base_listing.lat))), 0.01))) END;

    FOR candidate IN
      SELECT l.id, l.title, l.location, l.price, l.intent, l.type, l.beds,
             l.sqft, l.img, l.created_at,
             CASE WHEN base_listing.lat IS NOT NULL AND base_listing.lng IS NOT NULL
                       AND l.lat IS NOT NULL AND l.lng IS NOT NULL
               THEN 6371.0 * 2 * ASIN(SQRT(LEAST(1.0,
                 POWER(SIN(RADIANS(l.lat - base_listing.lat) / 2), 2) +
                 COS(RADIANS(base_listing.lat)) * COS(RADIANS(l.lat)) *
                 POWER(SIN(RADIANS(l.lng - base_listing.lng) / 2), 2))))
               ELSE NULL END AS calculated_distance
      FROM public.listings l
      WHERE l.status = 'Active'
        AND l.id <> base_listing.id
        AND NOT (l.id = ANY(seen_ids))
        AND base_listing.lat IS NOT NULL AND base_listing.lng IS NOT NULL
        AND l.lat IS NOT NULL AND l.lng IS NOT NULL
        AND l.lat BETWEEN base_listing.lat - lat_delta AND base_listing.lat + lat_delta
        AND l.lng BETWEEN base_listing.lng - lng_delta AND base_listing.lng + lng_delta
        AND 6371.0 * 2 * ASIN(SQRT(LEAST(1.0,
          POWER(SIN(RADIANS(l.lat - base_listing.lat) / 2), 2) +
          COS(RADIANS(base_listing.lat)) * COS(RADIANS(l.lat)) *
          POWER(SIN(RADIANS(l.lng - base_listing.lng) / 2), 2)))) <= radius_km
      ORDER BY
        (lower(btrim(l.intent)) = lower(btrim(base_listing.intent))) DESC NULLS LAST,
        (lower(btrim(l.type)) = lower(btrim(base_listing.type))) DESC NULLS LAST,
        ABS(COALESCE(l.beds, 0) - COALESCE(base_listing.beds, 0)),
        CASE WHEN base_listing.price IS NULL OR base_listing.price = 0 OR l.price IS NULL THEN 1
             ELSE ABS(l.price - base_listing.price) / ABS(base_listing.price) END,
        calculated_distance NULLS LAST,
        l.created_at DESC NULLS LAST
      LIMIT max_results - found_count
    LOOP
      listing := jsonb_build_object(
        'id', candidate.id,
        'title', candidate.title,
        'location', candidate.location,
        'price', candidate.price,
        'intent', candidate.intent,
        'type', candidate.type,
        'beds', candidate.beds,
        'sqft', candidate.sqft,
        'img', candidate.img
      );
      distance_km := candidate.calculated_distance;
      RETURN NEXT;
      seen_ids := array_append(seen_ids, candidate.id);
      found_count := found_count + 1;
      EXIT WHEN found_count >= max_results;
    END LOOP;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.get_recommended_listings(bigint, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_recommended_listings(bigint, integer) TO anon, authenticated;
