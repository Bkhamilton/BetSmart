\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'betsmart_phase4_test' THEN
    RAISE EXCEPTION 'This fixture requires the disposable betsmart_phase4_test database.';
  END IF;
END
$$;
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('00000000-0000-4000-8000-000000000181'),
  ('00000000-0000-4000-8000-000000000182');
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000181', true);
DO $$
DECLARE
  association_id uuid := '20000000-0000-4000-8000-000000000181';
  bonus_id uuid := '30000000-0000-4000-8000-000000000181';
  op uuid := '10000000-0000-4000-8000-000000000182';
  payload jsonb;
  receipt jsonb;
  page jsonb;
BEGIN
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000181', 'user_bookie', association_id,
    'upsert', 0, '{"bookie_key":"test:bonus","display_name":"Bonus Bookie"}'
  );
  payload := jsonb_build_object(
    'user_bookie_id', association_id, 'bonus_type', 'free-bet',
    'bonus_amount', '123456789012345.678901', 'occurred_at', 'legacy time',
    'description', 'synthetic bonus'
  );
  receipt := public.bs_apply_phase5_change(op, 'user_bonus', bonus_id, 'upsert', 0, payload);
  IF receipt->>'revision' <> '1'
     OR public.bs_apply_phase5_change(op, 'user_bonus', bonus_id, 'upsert', 0, payload) <> receipt
     OR (SELECT bonus_amount FROM public.bs_user_bonuses WHERE id = bonus_id)
        <> '123456789012345.678901' THEN
    RAISE EXCEPTION 'Bonus insert, retry, or exact amount failed.';
  END IF;
  page := public.bs_get_sync_history_page('00000000-0000-4000-8000-000000000181', 0, 100);
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(page->'changes') AS change(value)
    WHERE value->>'entity_type' = 'user_bonus'
      AND value->'record'->>'bonus_amount' = '123456789012345.678901'
  ) THEN
    RAISE EXCEPTION 'Bonus was missing from owned change feed.';
  END IF;
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000183', 'user_bonus', bonus_id, 'upsert', 0, payload
    );
    RAISE EXCEPTION 'Stale bonus update was accepted.';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    INSERT INTO public.bs_user_bonuses
      (id,user_id,user_bookie_id,bonus_type,bonus_amount,occurred_at)
    VALUES ('30000000-0000-4000-8000-000000000183',
            '00000000-0000-4000-8000-000000000181',association_id,'x','1','x');
    RAISE EXCEPTION 'Direct bonus write was accepted.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  payload := payload || '{"description":"updated bonus"}'::jsonb;
  receipt := public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000186', 'user_bonus', bonus_id, 'upsert', 1, payload
  );
  IF receipt->>'revision' <> '2'
     OR (SELECT description FROM public.bs_user_bonuses WHERE id = bonus_id) <> 'updated bonus' THEN
    RAISE EXCEPTION 'Bonus update or revision failed.';
  END IF;
END
$$;
SELECT pg_catalog.set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000182', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.bs_user_bonuses) <> 0 THEN
    RAISE EXCEPTION 'RLS exposed another owner''s bonus.';
  END IF;
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000184', 'user_bonus',
      '30000000-0000-4000-8000-000000000184', 'upsert', 0,
      '{"user_bookie_id":"20000000-0000-4000-8000-000000000181",
        "bonus_type":"free-bet","bonus_amount":"1","occurred_at":"x"}'
    );
    RAISE EXCEPTION 'Cross-owner bonus association was accepted.';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$$;
RESET ROLE;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.bs_user_bonuses(id,user_id,user_bookie_id,bonus_type,bonus_amount,occurred_at)
    VALUES ('30000000-0000-4000-8000-000000000187',
            '00000000-0000-4000-8000-000000000182',
            '20000000-0000-4000-8000-000000000181','test','1','x');
    RAISE EXCEPTION 'Composite ownership foreign key accepted a cross-owner association.';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$$;
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000181', true);
DO $$
DECLARE page jsonb;
BEGIN
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000185', 'user_bonus',
    '30000000-0000-4000-8000-000000000181', 'delete', 2, '{}'
  );
  page := public.bs_get_sync_history_page('00000000-0000-4000-8000-000000000181', 0, 100);
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(page->'changes') AS change(value)
    WHERE value->>'entity_type' = 'user_bonus' AND value->>'deleted_at' IS NOT NULL
  ) THEN RAISE EXCEPTION 'Bonus tombstone missing from feed.'; END IF;
END
$$;
ROLLBACK;
