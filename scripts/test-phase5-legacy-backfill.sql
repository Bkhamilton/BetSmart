\set ON_ERROR_STOP on

-- Run once with -v seed=1 after migrations 20261123000000 through
-- 20261128000003, then again with -v seed=0 after the Phase 5 migration.
\if :seed
BEGIN;
INSERT INTO auth.users (id)
VALUES ('00000000-0000-4000-8000-000000000159');
INSERT INTO public.bs_user_bookies (id, user_id, display_name)
VALUES (
  '20000000-0000-4000-8000-000000000159',
  '00000000-0000-4000-8000-000000000159',
  'Legacy Remote Bookie'
);
INSERT INTO public.bs_transactions
  (id, user_id, user_bookie_id, kind, amount, currency_code, occurred_at)
VALUES
  ('30000000-0000-4000-8000-000000000159',
   '00000000-0000-4000-8000-000000000159',
   '20000000-0000-4000-8000-000000000159',
   'deposit', 25.50, 'USD', '2025-01-01T00:00:00Z'),
  ('30000000-0000-4000-8000-000000000160',
   '00000000-0000-4000-8000-000000000159',
   '20000000-0000-4000-8000-000000000159',
   'withdrawal', 7.50, 'USD', '2025-01-02T00:00:00Z'),
  ('30000000-0000-4000-8000-000000000161',
   '00000000-0000-4000-8000-000000000159',
   '20000000-0000-4000-8000-000000000159',
   'adjustment', 3.00, 'USD', '2025-01-03T00:00:00Z');
COMMIT;
\else
DO $$
DECLARE
  owner_id uuid := '00000000-0000-4000-8000-000000000159';
  adjustment_row public.bs_transactions%ROWTYPE;
BEGIN
  IF (SELECT count(*) FROM public.bs_transactions
      WHERE user_id = owner_id AND currency_code IS NULL
        AND legacy_currency_code = 'USD') <> 3 THEN
    RAISE EXCEPTION 'Legacy currency was not retained as metadata while active currency remained unknown.';
  END IF;
  IF (SELECT balance_delta FROM public.bs_transactions
      WHERE id = '30000000-0000-4000-8000-000000000159') <> 25.50
     OR (SELECT balance_delta FROM public.bs_transactions
         WHERE id = '30000000-0000-4000-8000-000000000160') <> -7.50 THEN
    RAISE EXCEPTION 'Legacy deposit or withdrawal direction was not preserved.';
  END IF;
  SELECT * INTO adjustment_row
  FROM public.bs_transactions
  WHERE id = '30000000-0000-4000-8000-000000000161';
  IF adjustment_row.entry_type <> 'adjustment'
     OR adjustment_row.balance_delta <> 0
     OR adjustment_row.source_type <> 'legacy_remote_adjustment_unresolved' THEN
    RAISE EXCEPTION 'Legacy adjustment direction was guessed instead of explicitly blocked from arithmetic.';
  END IF;
END
$$;
\endif
