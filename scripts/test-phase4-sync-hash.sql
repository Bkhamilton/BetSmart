\set ON_ERROR_STOP on

DO $$
BEGIN
  IF current_database() <> 'betsmart_phase4_test' THEN
    RAISE EXCEPTION 'This test requires the disposable betsmart_phase4_test database.';
  END IF;
  IF pg_catalog.to_regprocedure('extensions.digest(bytea,text)') IS NULL THEN
    RAISE EXCEPTION 'Install pgcrypto in the extensions schema for this test.';
  END IF;
END
$$;

BEGIN;
INSERT INTO auth.users (id) VALUES ('00000000-0000-4000-8000-000000000081');

INSERT INTO public.bs_sync_operations
  (user_id, operation_id, entity_type, entity_id, action, expected_revision, request_hash, response)
VALUES (
  '00000000-0000-4000-8000-000000000081',
  '10000000-0000-4000-8000-000000000081',
  'bet_slip',
  '20000000-0000-4000-8000-000000000081',
  'upsert',
  0,
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'entity_type', 'bet_slip',
      'entity_id', '20000000-0000-4000-8000-000000000081'::uuid,
      'action', 'upsert',
      'expected_revision', 0::bigint,
      'payload', pg_catalog.jsonb_build_object(
        'id', '20000000-0000-4000-8000-000000000081'::uuid,
        'user_id', '00000000-0000-4000-8000-000000000081'::uuid,
        'stake', '10.00',
        'currency_code', 'USD',
        'placed_at', '2026-01-01T00:00:00Z'
      )
    )::text, 'UTF8'), 'sha256'), 'hex'),
  '{"operation_id":"10000000-0000-4000-8000-000000000081","entity_type":"bet_slip","entity_id":"20000000-0000-4000-8000-000000000081","revision":1}'::jsonb
);

SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000081', true);

DO $$
DECLARE
  response jsonb;
BEGIN
  response := public.bs_apply_sync_batch('[
    {
      "operation_id":"10000000-0000-4000-8000-000000000081",
      "entity_type":"bet_slip",
      "entity_id":"20000000-0000-4000-8000-000000000081",
      "action":"upsert",
      "expected_revision":0,
      "payload":{
        "user_id":"00000000-0000-4000-8000-000000000081",
        "bet_slip_cloud_id":"20000000-0000-4000-8000-000000000081",
        "stake":"10.00",
        "currency_code":"USD",
        "placed_at":"2026-01-01T00:00:00Z"
      }
    }
  ]'::jsonb);
  IF response->0->>'revision' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'A receipt created with pgcrypto did not replay correctly.';
  END IF;
END
$$;
ROLLBACK;
