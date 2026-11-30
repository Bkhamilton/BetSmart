\set ON_ERROR_STOP on

BEGIN;
-- Recreate the previously released stricter RPC guard without changing data.
DO $test$
DECLARE
  definition text;
  old_guard text := $old$           AND p_payload->>'source_type' IS NOT DISTINCT FROM 'bet_settlement_loss'
         )
       OR (p_payload->>'source_type' = 'bet_settlement_loss'$old$;
  new_guard text := $new$           AND p_payload->>'source_type' IS NOT DISTINCT FROM 'bet_settlement_loss'
         )
         AND NOT (
           p_payload->>'entry_type' = 'opening_balance'
           AND p_payload->>'kind' = 'adjustment'
           AND (p_payload->>'amount')::numeric = 0
           AND (p_payload->>'balance_delta')::numeric = 0
         )
       OR (p_payload->>'source_type' = 'bet_settlement_loss'$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)'::regprocedure
  ) INTO definition;
  IF position(new_guard IN definition) = 0 THEN
    RAISE EXCEPTION 'Cannot construct the old Phase 5 RPC fixture.';
  END IF;
  EXECUTE replace(definition, new_guard, old_guard);
END
$test$;
\ir ../supabase/migrations/20261128000007_allow_zero_opening_balance.sql
DO $test$
DECLARE definition text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)'::regprocedure
  ) INTO definition;
  IF position('p_payload->>''entry_type'' = ''opening_balance''' IN definition) = 0 THEN
    RAISE EXCEPTION 'The old RPC guard was not upgraded.';
  END IF;
END
$test$;
ROLLBACK;
