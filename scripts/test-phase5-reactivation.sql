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
  ('00000000-0000-4000-8000-000000000191'),
  ('00000000-0000-4000-8000-000000000192');
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000191',true);
DO $$
DECLARE
  association_id uuid := '20000000-0000-4000-8000-000000000191';
  restore_op uuid := '10000000-0000-4000-8000-000000000193';
  payload jsonb := '{"bookie_key":"test:reactivation","display_name":"Synthetic","reactivate":true}';
  receipt jsonb;
  page jsonb;
BEGIN
  PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000191',
    'user_bookie',association_id,'upsert',0,'{"bookie_key":"test:reactivation","display_name":"Synthetic"}');
  PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000192',
    'user_bookie',association_id,'delete',1,'{}');
  BEGIN
    PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000198',
      'user_bookie',association_id,'upsert',2,'{"bookie_key":"test:reactivation","display_name":"Synthetic"}');
    RAISE EXCEPTION 'Ordinary upsert revived a tombstone.';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000194',
      'user_bookie',association_id,'upsert',1,payload);
    RAISE EXCEPTION 'Stale reactivation accepted.';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000195',
      'user_bookie',association_id,'upsert',2,'{"bookie_key":"wrong","display_name":"Synthetic","reactivate":true}');
    RAISE EXCEPTION 'Wrong sportsbook key accepted.';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Wrong sportsbook key accepted.' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000196',
      'user_bonus','30000000-0000-4000-8000-000000000191','upsert',0,'{"reactivate":true}');
    RAISE EXCEPTION 'Reactivation flag accepted for another entity.';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Reactivation flag accepted for another entity.' THEN RAISE; END IF;
  END;
  receipt := public.bs_apply_phase5_change(restore_op,'user_bookie',association_id,'upsert',2,payload);
  IF receipt->>'revision' <> '3' OR receipt->>'deleted_at' IS NOT NULL
     OR (SELECT deleted_at FROM public.bs_user_bookies WHERE bs_user_bookies.id = association_id) IS NOT NULL
     OR public.bs_apply_phase5_change(restore_op,'user_bookie',association_id,'upsert',2,payload) <> receipt THEN
    RAISE EXCEPTION 'Restore revision, tombstone clearing, or replay failed.';
  END IF;
  PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000198',
    'user_bookie',association_id,'delete',3,'{}');
  PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000199',
    'transaction','30000000-0000-4000-8000-000000000198','upsert',0,
    jsonb_build_object(
      'user_bookie_id', association_id,
      'entry_type', 'settlement',
      'kind', 'adjustment',
      'amount', '5',
      'balance_delta', '5',
      'currency_code', NULL,
      'occurred_at', '2026-11-28T09:30:00Z',
      'idempotency_key', 'archived-association-settlement',
      'source_type', 'bet_settlement_win',
      'source_id', 'archived-source'
    ));
  BEGIN
    PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000200',
      'transaction','30000000-0000-4000-8000-000000000199','upsert',0,
      jsonb_build_object(
        'user_bookie_id', association_id,
        'entry_type', 'cash',
        'kind', 'deposit',
        'amount', '5',
        'balance_delta', '5',
        'currency_code', NULL,
        'occurred_at', '2026-11-28T09:31:00Z',
        'idempotency_key', 'archived-association-cash',
        'source_type', 'legacy_transaction',
        'source_id', 'archived-cash'
      ));
    RAISE EXCEPTION 'Cash event accepted for a removed sportsbook.';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM public.bs_transactions
    WHERE id = '30000000-0000-4000-8000-000000000198'
      AND user_id = '00000000-0000-4000-8000-000000000191'
      AND user_bookie_id = association_id
      AND amount = 5 AND balance_delta = 5
  ) THEN
    RAISE EXCEPTION 'A bet-related ledger event was rejected for the owner''s archived association.';
  END IF;
  BEGIN
    PERFORM public.bs_apply_phase5_change(restore_op,'user_bookie',association_id,'upsert',2,
      '{"bookie_key":"test:reactivation","display_name":"Synthetic"}');
    RAISE EXCEPTION 'Changed replay payload accepted.';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Changed replay payload accepted.' THEN RAISE; END IF;
  END;
  page := public.bs_get_sync_history_page('00000000-0000-4000-8000-000000000191',0,100);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(page->'changes') item
    WHERE item->>'entity_type' = 'user_bookie'
      AND item->>'revision' = '3' AND item->'record'->>'deleted_at' IS NULL) THEN
    RAISE EXCEPTION 'Restored association missing from feed.';
  END IF;
END
$$;
SELECT pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000192',true);
DO $$
BEGIN
  BEGIN
    PERFORM public.bs_apply_phase5_change('10000000-0000-4000-8000-000000000197',
      'user_bookie','20000000-0000-4000-8000-000000000191','upsert',2,
      '{"bookie_key":"test:reactivation","display_name":"Synthetic","reactivate":true}');
    RAISE EXCEPTION 'Cross-owner reactivation accepted.';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
END
$$;
ROLLBACK;
