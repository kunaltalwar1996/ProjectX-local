BEGIN;

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS about_listing text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.listings'::regclass
      AND conname = 'listings_about_listing_length_check'
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_about_listing_length_check
      CHECK (about_listing IS NULL OR char_length(about_listing) <= 2000);
  END IF;
END;
$$;

COMMENT ON COLUMN public.listings.about_listing IS
  'Broker-written public description of the home, limited to 2,000 characters.';

COMMIT;
