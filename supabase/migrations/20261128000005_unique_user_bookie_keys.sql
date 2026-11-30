-- Keep tombstones in the uniqueness boundary: reusing a key must not silently
-- create a second association with a different identity.
-- Do not guess which existing duplicate owns related financial history.
DO $$
BEGIN
  LOCK TABLE public.bs_user_bookies IN SHARE ROW EXCLUSIVE MODE;

  IF EXISTS (
    SELECT 1 FROM public.bs_user_bookies WHERE bookie_key IS NULL
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce sportsbook association identity: null bookie keys require explicit reconciliation.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bs_user_bookies
    GROUP BY user_id, bookie_key
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce sportsbook association identity: duplicate owner/bookie keys require explicit reconciliation.';
  END IF;

  ALTER TABLE public.bs_user_bookies ALTER COLUMN bookie_key SET NOT NULL;
  CREATE UNIQUE INDEX bs_user_bookies_owner_bookie_key_unique
    ON public.bs_user_bookies (user_id, bookie_key);
END
$$;
