-- Bets already placed against a sportsbook can settle after its local balance
-- is hidden. Preserve those immutable events against the same owned association.
DO $migration$
DECLARE
  definition text;
  patched text;
  active_association_check text := $old$         AND association.user_id = v_user_id
         AND association.deleted_at IS NULL
     ) THEN
    RAISE EXCEPTION 'Transaction sportsbook association is missing or not owned by this account.'$old$;
  replacement text := $new$         AND association.user_id = v_user_id
         AND (
           association.deleted_at IS NULL
           OR (p_payload->>'entry_type' = 'wager'
               AND p_payload->>'source_type' = 'bet_wager')
           OR (p_payload->>'entry_type' = 'settlement'
               AND p_payload->>'source_type' IN (
                 'bet_settlement_win', 'bet_settlement_loss'
               ))
           OR (p_payload->>'entry_type' = 'refund'
               AND p_payload->>'source_type' IN (
                 'bet_settlement_push', 'bet_slip_deletion_refund'
               ))
           OR (p_payload->>'entry_type' = 'adjustment'
               AND p_payload->>'source_type' IN (
                 'bet_slip_deletion_win_reversal',
                 'bet_slip_deletion_push_reversal'
               ))
         )
     ) THEN
    RAISE EXCEPTION 'Transaction sportsbook association is missing or not owned by this account.'$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)'::regprocedure
  ) INTO definition;
  IF position(active_association_check IN definition) = 0 THEN
    RAISE EXCEPTION 'Phase 5 RPC differs from the expected ledger association contract.';
  END IF;
  patched := replace(definition, active_association_check, replacement);
  EXECUTE patched;
END
$migration$;
