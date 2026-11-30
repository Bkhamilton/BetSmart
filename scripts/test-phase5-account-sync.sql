\set ON_ERROR_STOP on

DO $$
BEGIN
  IF current_database() <> 'betsmart_phase4_test' THEN
    RAISE EXCEPTION 'This test requires the disposable betsmart_phase4_test database.';
  END IF;
END
$$;

BEGIN;
INSERT INTO auth.users (id) VALUES
  ('00000000-0000-4000-8000-000000000151'),
  ('00000000-0000-4000-8000-000000000152');
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config(
  'request.jwt.claim.sub', '00000000-0000-4000-8000-000000000151', true
);

DO $$
DECLARE
  association_id uuid := '20000000-0000-4000-8000-000000000151';
  transaction_id uuid := '30000000-0000-4000-8000-000000000151';
  preference_id uuid := '00000000-0000-4000-8000-000000000151';
  association_operation uuid := '10000000-0000-4000-8000-000000000151';
  transaction_operation uuid := '10000000-0000-4000-8000-000000000152';
  preference_operation uuid := '10000000-0000-4000-8000-000000000153';
  response jsonb;
  original jsonb;
  page jsonb;
BEGIN
  response := public.bs_apply_phase5_change(
    association_operation, 'user_bookie', association_id, 'upsert', 0,
    '{"bookie_key":"test:bookie","display_name":"Test Bookie","reference_bookie_id":null}'::jsonb
  );
  IF (response->>'revision')::int <> 1 THEN
    RAISE EXCEPTION 'Sportsbook association insert did not start at revision 1.';
  END IF;
  original := response;
  IF public.bs_apply_phase5_change(
    association_operation, 'user_bookie', association_id, 'upsert', 0,
    '{"bookie_key":"test:bookie","display_name":"Test Bookie","reference_bookie_id":null}'::jsonb
  ) IS DISTINCT FROM original THEN
    RAISE EXCEPTION 'Association replay did not return its original receipt.';
  END IF;

  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000159', 'user_bookie',
      '20000000-0000-4000-8000-000000000159', 'upsert', 0,
      '{"bookie_key":"test:bookie","display_name":"Duplicate"}'::jsonb
    );
    RAISE EXCEPTION 'Duplicate sportsbook key was accepted for the same owner.';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000165', 'user_bookie',
    '20000000-0000-4000-8000-000000000165', 'upsert', 0,
    '{"bookie_key":"test:tombstone","display_name":"Deleted bookie"}'::jsonb
  );
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000166', 'user_bookie',
    '20000000-0000-4000-8000-000000000165', 'delete', 1, '{}'::jsonb
  );
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000167', 'user_bookie',
      '20000000-0000-4000-8000-000000000167', 'upsert', 0,
      '{"bookie_key":"test:tombstone","display_name":"Replacement"}'::jsonb
    );
    RAISE EXCEPTION 'A tombstoned sportsbook key was reused.';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    PERFORM public.bs_apply_phase5_change(
      association_operation, 'user_bookie', association_id, 'upsert', 0,
      '{"bookie_key":"test:bookie","display_name":"Changed","reference_bookie_id":null}'::jsonb
    );
    RAISE EXCEPTION 'An operation ID with a changed payload was accepted.';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'An operation ID with a changed payload was accepted.' THEN RAISE; END IF;
  END;

  response := public.bs_apply_phase5_change(
    transaction_operation, 'transaction', transaction_id, 'upsert', 0,
    jsonb_build_object(
      'user_bookie_id', association_id,
      'entry_type', 'cash', 'kind', 'deposit', 'amount', '100.25',
      'balance_delta', '100.25', 'currency_code', NULL,
      'occurred_at', '2026-01-01T00:00:00Z',
      'idempotency_key', 'ledger-entry-151',
      'source_type', 'test', 'source_id', 'source-151',
      'legacy_initial_balance', '0.00', 'legacy_final_balance', '100.25'
    )
  );
  IF (response->>'revision')::int <> 1
     OR (SELECT currency_code FROM public.bs_transactions WHERE id = transaction_id) IS NOT NULL
     OR (SELECT balance_delta FROM public.bs_transactions WHERE id = transaction_id) <> 100.25 THEN
    RAISE EXCEPTION 'Ledger insert did not preserve signed amount or unknown currency.';
  END IF;

  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000160', 'transaction',
      '30000000-0000-4000-8000-000000000160', 'upsert', 0,
      jsonb_build_object(
        'user_bookie_id', association_id, 'entry_type', 'cash',
        'kind', 'deposit', 'amount', '100.25', 'balance_delta', '100.25',
        'currency_code', NULL, 'occurred_at', '2026-01-01T00:00:00Z',
        'idempotency_key', 'ledger-entry-151'
      )
    );
    RAISE EXCEPTION 'Duplicate transaction idempotency key was accepted.';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000156', 'transaction',
    '30000000-0000-4000-8000-000000000152', 'upsert', 0,
    jsonb_build_object(
      'user_bookie_id', association_id, 'entry_type', 'wager',
      'kind', 'adjustment', 'amount', '50', 'balance_delta', '-50',
      'currency_code', NULL, 'occurred_at', '2026-01-02T00:00:00Z',
      'idempotency_key', 'ledger-wager-151'
    )
  );
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000157', 'transaction',
    '30000000-0000-4000-8000-000000000153', 'upsert', 0,
    jsonb_build_object(
      'user_bookie_id', association_id, 'entry_type', 'settlement',
      'kind', 'adjustment', 'amount', '75', 'balance_delta', '75',
      'currency_code', NULL, 'occurred_at', '2026-01-03T00:00:00Z',
      'idempotency_key', 'ledger-settlement-151'
    )
  );
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000158', 'transaction',
    '30000000-0000-4000-8000-000000000154', 'upsert', 0,
    jsonb_build_object(
      'user_bookie_id', association_id, 'entry_type', 'refund',
      'kind', 'adjustment', 'amount', '25', 'balance_delta', '25',
      'currency_code', NULL, 'occurred_at', '2026-01-04T00:00:00Z',
      'idempotency_key', 'ledger-refund-151'
    )
  );
  IF (SELECT count(*) FROM public.bs_transactions
      WHERE entry_type IN ('wager', 'settlement', 'refund')) <> 3 THEN
    RAISE EXCEPTION 'Explicit wager, settlement, or refund event types were not accepted.';
  END IF;

  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000162', 'transaction',
    '30000000-0000-4000-8000-000000000162', 'upsert', 0,
    jsonb_build_object(
      'user_bookie_id', association_id, 'entry_type', 'settlement',
      'kind', 'adjustment', 'amount', '0', 'balance_delta', '0',
      'currency_code', NULL, 'occurred_at', '2026-01-05T00:00:00Z',
      'idempotency_key', 'ledger-loss-151', 'source_type', 'bet_settlement_loss'
    )
  );
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000170', 'transaction',
    '30000000-0000-4000-8000-000000000170', 'upsert', 0,
    jsonb_build_object(
      'user_bookie_id', association_id, 'entry_type', 'opening_balance',
      'kind', 'adjustment', 'amount', '0', 'balance_delta', '0',
      'currency_code', NULL, 'occurred_at', '2026-01-05T00:00:00Z',
      'idempotency_key', 'zero-opening-151', 'source_type', 'local_opening_balance'
    )
  );
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000163', 'transaction',
      '30000000-0000-4000-8000-000000000163', 'upsert', 0,
      jsonb_build_object(
        'user_bookie_id', association_id, 'entry_type', 'refund',
        'kind', 'adjustment', 'amount', '0', 'balance_delta', '0',
        'currency_code', NULL, 'occurred_at', '2026-01-05T00:00:00Z',
        'idempotency_key', 'zero-refund-151'
      )
    );
    RAISE EXCEPTION 'A zero refund was accepted.';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM = 'A zero refund was accepted.' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000164', 'transaction',
      '30000000-0000-4000-8000-000000000164', 'upsert', 0,
      jsonb_build_object(
        'user_bookie_id', association_id, 'entry_type', 'settlement',
        'kind', 'adjustment', 'amount', '0', 'balance_delta', '0',
        'currency_code', NULL, 'occurred_at', '2026-01-05T00:00:00Z',
        'idempotency_key', 'zero-nonloss-151', 'source_type', 'test'
      )
    );
    RAISE EXCEPTION 'A zero non-loss settlement was accepted.';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM = 'A zero non-loss settlement was accepted.' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000168', 'transaction',
      '30000000-0000-4000-8000-000000000168', 'upsert', 0,
      jsonb_build_object(
        'user_bookie_id', association_id, 'entry_type', 'cash',
        'kind', 'deposit', 'amount', '0', 'balance_delta', '0',
        'currency_code', NULL, 'occurred_at', '2026-01-05T00:00:00Z',
        'idempotency_key', 'zero-cash-151'
      )
    );
    RAISE EXCEPTION 'A zero deposit was accepted.';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM = 'A zero deposit was accepted.' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000169', 'transaction',
      '30000000-0000-4000-8000-000000000169', 'upsert', 0,
      jsonb_build_object(
        'user_bookie_id', association_id, 'entry_type', 'refund',
        'kind', 'adjustment', 'amount', '1', 'balance_delta', '-1',
        'currency_code', NULL, 'occurred_at', '2026-01-05T00:00:00Z',
        'idempotency_key', 'negative-refund-151'
      )
    );
    RAISE EXCEPTION 'A negative refund was accepted.';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM = 'A negative refund was accepted.' THEN RAISE; END IF;
  END;

  response := public.bs_apply_phase5_change(
    preference_operation, 'preferences', preference_id, 'upsert', 0,
    '{"settings":[{"key":"oddsFormat","value":"american"},{"key":"unitSize","value":"5"}]}'::jsonb
  );
  IF (response->>'revision')::int <> 1
     OR (SELECT jsonb_array_length(settings) FROM public.bs_preferences WHERE user_id = preference_id) <> 2 THEN
    RAISE EXCEPTION 'Full preference snapshot was not stored atomically.';
  END IF;

  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000154', 'user_bookie',
      association_id, 'upsert', 0,
      '{"bookie_key":"changed","display_name":"Changed"}'::jsonb
    );
    RAISE EXCEPTION 'A stale sportsbook revision was accepted.';
  EXCEPTION WHEN serialization_failure THEN
    NULL;
  END;

END
$$;

SELECT pg_catalog.set_config(
  'request.jwt.claim.sub', '00000000-0000-4000-8000-000000000152', true
);

DO $$
DECLARE
  association_id uuid := '20000000-0000-4000-8000-000000000151';
  page jsonb;
BEGIN
  BEGIN
    PERFORM public.bs_apply_phase5_change(
      '10000000-0000-4000-8000-000000000155', 'transaction',
      '30000000-0000-4000-8000-000000000152', 'upsert', 0,
      jsonb_build_object(
        'user_bookie_id', association_id, 'entry_type', 'cash',
        'kind', 'deposit', 'amount', '1', 'balance_delta', '1',
        'currency_code', NULL, 'occurred_at', '2026-01-01T00:00:00Z',
        'idempotency_key', 'cross-owner'
      )
    );
    RAISE EXCEPTION 'Cross-account association reference was accepted.';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  page := public.bs_get_sync_history_page(
    '00000000-0000-4000-8000-000000000152', 0, 100
  );
  IF page->>'cloud_user_id' <> '00000000-0000-4000-8000-000000000152'
     OR jsonb_array_length(page->'changes') <> 0 THEN
    RAISE EXCEPTION 'The history page exposed another account''s Phase 5 data.';
  END IF;
  PERFORM public.bs_apply_phase5_change(
    '10000000-0000-4000-8000-000000000161', 'user_bookie',
    '20000000-0000-4000-8000-000000000161', 'upsert', 0,
    '{"bookie_key":"test:bookie","display_name":"Other account bookie"}'::jsonb
  );
END
$$;

ROLLBACK;
