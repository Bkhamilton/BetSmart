-- Upgrade projects that already installed the stricter Phase 5 RPC/check.
-- Replacing the exact old guard fails closed if the deployed RPC differs.
DO $migration$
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
    IF position(old_guard IN definition) = 0 THEN
      RAISE EXCEPTION 'Phase 5 RPC guard differs from the expected definition; review before migration.';
    END IF;
    EXECUTE replace(definition, old_guard, new_guard);
  END IF;

  ALTER TABLE public.bs_transactions
    DROP CONSTRAINT bs_transactions_zero_event_check;
  ALTER TABLE public.bs_transactions
    ADD CONSTRAINT bs_transactions_zero_event_check CHECK (
      (amount > 0 AND balance_delta <> 0
        AND source_type IS DISTINCT FROM 'bet_settlement_loss')
      OR (entry_type = 'settlement' AND kind = 'adjustment'
        AND amount = 0 AND balance_delta = 0
        AND source_type IS NOT DISTINCT FROM 'bet_settlement_loss')
      OR (entry_type = 'opening_balance' AND kind = 'adjustment'
        AND amount = 0 AND balance_delta = 0
        AND source_type IS DISTINCT FROM 'bet_settlement_loss')
    );
END
$migration$;
