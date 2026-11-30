-- Validate without rewriting immutable ledger history. A legacy zero-delta
-- event cannot be reclassified safely without knowing its meaning.
DO $$
BEGIN
  LOCK TABLE public.bs_transactions IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1
    FROM public.bs_transactions
    WHERE (amount = 0 OR balance_delta = 0)
      AND NOT (
        kind = 'adjustment' AND amount = 0 AND balance_delta = 0
        AND (
          entry_type = 'opening_balance'
          OR (entry_type = 'settlement'
            AND source_type IS NOT DISTINCT FROM 'bet_settlement_loss')
        )
      )
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce ledger zero-event rules: existing zero events require explicit reconciliation.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.bs_transactions
    WHERE source_type = 'bet_settlement_loss'
      AND NOT (
        entry_type = 'settlement'
        AND kind = 'adjustment'
        AND amount = 0
        AND balance_delta = 0
      )
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce ledger loss rules: existing loss events require explicit reconciliation.';
  END IF;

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
$$;
