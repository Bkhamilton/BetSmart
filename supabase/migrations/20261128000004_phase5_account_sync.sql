-- Phase 5 account data transport. This is additive and must be applied after
-- 20261128000003_fix_sync_hash_schema.sql.

ALTER TABLE public.bs_user_bookies
  ADD COLUMN IF NOT EXISTS bookie_key text;

UPDATE public.bs_user_bookies
SET bookie_key = 'legacy-association:' || id::text
WHERE bookie_key IS NULL;

ALTER TABLE public.bs_transactions
  ADD COLUMN IF NOT EXISTS entry_type text,
  ADD COLUMN IF NOT EXISTS balance_delta numeric,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS source_type text,
  ADD COLUMN IF NOT EXISTS source_id text,
  ADD COLUMN IF NOT EXISTS legacy_currency_code text,
  ADD COLUMN IF NOT EXISTS legacy_initial_balance text,
  ADD COLUMN IF NOT EXISTS legacy_final_balance text;

-- Preserve existing rows; do not infer missing currency. New writers must
-- supply NULL explicitly when the source currency is unknown.
ALTER TABLE public.bs_transactions
  ALTER COLUMN currency_code DROP NOT NULL,
  ALTER COLUMN currency_code DROP DEFAULT,
  ALTER COLUMN amount TYPE numeric USING amount::numeric;

UPDATE public.bs_transactions
SET entry_type = CASE WHEN kind = 'adjustment' THEN 'adjustment' ELSE 'cash' END,
    balance_delta = CASE
      WHEN kind = 'withdrawal' THEN -amount
      WHEN kind = 'adjustment' THEN 0
      ELSE amount
    END,
    idempotency_key = COALESCE(idempotency_key, 'legacy:' || id::text),
    source_type = CASE WHEN kind = 'adjustment'
      THEN 'legacy_remote_adjustment_unresolved'
      ELSE COALESCE(source_type, 'legacy_remote_transaction')
    END,
    source_id = COALESCE(source_id, id::text),
    legacy_currency_code = COALESCE(legacy_currency_code, currency_code),
    currency_code = NULL
WHERE entry_type IS NULL
   OR balance_delta IS NULL
   OR idempotency_key IS NULL
   OR source_type IS NULL
   OR source_id IS NULL;

ALTER TABLE public.bs_transactions
  ADD CONSTRAINT bs_transactions_balance_delta_check
  CHECK (
    (entry_type = 'cash' AND (
      (kind = 'deposit' AND balance_delta >= 0 AND amount = balance_delta)
      OR (kind = 'withdrawal' AND balance_delta <= 0 AND amount = -balance_delta)
    ))
    OR (entry_type = 'opening_balance' AND kind = 'adjustment'
        AND amount = abs(balance_delta))
    OR (entry_type = 'adjustment' AND kind = 'adjustment' AND (
        (source_type = 'legacy_remote_adjustment_unresolved' AND balance_delta = 0)
        OR (source_type IS DISTINCT FROM 'legacy_remote_adjustment_unresolved'
            AND amount = abs(balance_delta))
    ))
    OR (entry_type = 'wager' AND kind = 'adjustment'
        AND balance_delta <= 0 AND amount = -balance_delta)
    OR (entry_type IN ('settlement', 'refund') AND kind = 'adjustment'
        AND balance_delta >= 0 AND amount = balance_delta)
  );
ALTER TABLE public.bs_transactions
  ALTER COLUMN entry_type SET NOT NULL,
  ALTER COLUMN balance_delta SET NOT NULL,
  ALTER COLUMN idempotency_key SET NOT NULL,
  ADD CONSTRAINT bs_transactions_entry_type_check
    CHECK (entry_type IN (
      'cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'
    ));

CREATE UNIQUE INDEX IF NOT EXISTS bs_transactions_owner_idempotency_unique
  ON public.bs_transactions(user_id, idempotency_key);

ALTER TABLE public.bs_preferences
  ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE public.bs_preferences AS preference
SET settings = COALESCE((
  SELECT pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('key', legacy.key, 'value', legacy.value)
    ORDER BY legacy.key, legacy.value
  )
  FROM (
    SELECT 'bankroll'::text AS key, preference.bankroll_limit::text AS value
      WHERE preference.bankroll_limit IS NOT NULL
    UNION ALL
    SELECT 'dailyLimit', preference.daily_limit::text
      WHERE preference.daily_limit IS NOT NULL
    UNION ALL
    SELECT 'unitSize', preference.unit_size::text
      WHERE preference.unit_size IS NOT NULL
    UNION ALL
    SELECT 'oddsFormat', preference.odds_format
      WHERE preference.odds_format IS NOT NULL
    UNION ALL
    SELECT 'preferredLeagues', league.value
    FROM pg_catalog.unnest(preference.preferred_leagues) AS league(value)
    UNION ALL
    SELECT 'preferredBetTypes', bet_type.value
    FROM pg_catalog.unnest(preference.preferred_bet_types) AS bet_type(value)
  ) AS legacy
), '[]'::jsonb)
WHERE preference.settings = '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.bs_record_preference_sync_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.user_id::text, 52052)
  );
  INSERT INTO public.bs_sync_change_log
    (user_id, entity_type, entity_id, revision, deleted_at)
  VALUES (NEW.user_id, 'preferences', NEW.user_id, NEW.revision, NULL);
  RETURN NEW;
END
$$;

CREATE TRIGGER bs_user_bookies_record_sync_change
AFTER INSERT OR UPDATE ON public.bs_user_bookies
FOR EACH ROW EXECUTE FUNCTION public.bs_record_sync_change('user_bookie');
CREATE TRIGGER bs_transactions_record_sync_change
AFTER INSERT OR UPDATE ON public.bs_transactions
FOR EACH ROW EXECUTE FUNCTION public.bs_record_sync_change('transaction');
CREATE TRIGGER bs_preferences_record_sync_change
AFTER INSERT OR UPDATE ON public.bs_preferences
FOR EACH ROW EXECUTE FUNCTION public.bs_record_preference_sync_change();

-- Existing Phase 1 rows predate the change-feed triggers. Seed their current
-- images so a new device starting at cursor zero can restore them.
INSERT INTO public.bs_sync_change_log
  (user_id, entity_type, entity_id, revision, deleted_at)
SELECT user_id, 'user_bookie', id, revision, deleted_at
FROM public.bs_user_bookies;
INSERT INTO public.bs_sync_change_log
  (user_id, entity_type, entity_id, revision, deleted_at)
SELECT user_id, 'transaction', id, revision, deleted_at
FROM public.bs_transactions;
INSERT INTO public.bs_sync_change_log
  (user_id, entity_type, entity_id, revision, deleted_at)
SELECT user_id, 'preferences', user_id, revision, NULL
FROM public.bs_preferences;

-- Clients must use the revision-checked RPC. RLS policies remain defense in
-- depth but do not by themselves enforce receipts or conditional revisions.
REVOKE INSERT, UPDATE, DELETE ON public.bs_user_bookies,
  public.bs_transactions, public.bs_preferences FROM authenticated;
GRANT SELECT ON public.bs_user_bookies, public.bs_transactions,
  public.bs_preferences TO authenticated;

CREATE OR REPLACE FUNCTION public.bs_apply_phase5_change(
  p_operation_id uuid,
  p_entity_type text,
  p_entity_id uuid,
  p_action text,
  p_expected_revision bigint,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_table text;
  v_request_hash text;
  v_prior public.bs_sync_operations%ROWTYPE;
  v_current_revision bigint;
  v_current_deleted_at timestamptz;
  v_revision bigint;
  v_deleted_at timestamptz;
  v_response jsonb;
  v_columns text;
  v_values text;
  v_assignments text;
  v_invalid_key text;
  v_payload jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '28000';
  END IF;
  IF p_operation_id IS NULL OR p_entity_id IS NULL
     OR p_action NOT IN ('upsert', 'delete')
     OR p_expected_revision IS NULL OR p_expected_revision < 0
     OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid account-data sync operation.';
  END IF;

  v_table := CASE p_entity_type
    WHEN 'user_bookie' THEN 'bs_user_bookies'
    WHEN 'transaction' THEN 'bs_transactions'
    WHEN 'preferences' THEN 'bs_preferences'
    ELSE NULL
  END;
  IF v_table IS NULL THEN
    RAISE EXCEPTION 'Unsupported account-data entity type.';
  END IF;
  IF p_entity_type = 'preferences' AND (
       p_action <> 'upsert' OR p_entity_id IS DISTINCT FROM v_user_id
       OR jsonb_typeof(p_payload->'settings') IS DISTINCT FROM 'array'
     ) THEN
    RAISE EXCEPTION 'Preferences must be an account-owned full snapshot.';
  END IF;
  IF p_entity_type = 'user_bookie' AND p_action = 'upsert'
     AND (COALESCE(p_payload->>'bookie_key', '') = ''
       OR COALESCE(p_payload->>'display_name', '') = '') THEN
    RAISE EXCEPTION 'Sportsbook key and name snapshot are required.';
  END IF;
  IF p_entity_type = 'transaction' AND p_action = 'upsert'
     AND (COALESCE(p_payload->>'idempotency_key', '') = ''
       OR COALESCE(p_payload->>'entry_type', '') = ''
       OR COALESCE(p_payload->>'balance_delta', '') = ''
       OR COALESCE(p_payload->>'amount', '') = '') THEN
    RAISE EXCEPTION 'Ledger identity and amount fields are required.';
  END IF;
  IF p_entity_type = 'transaction' AND p_action = 'upsert'
     AND (
       p_payload->>'entry_type' NOT IN (
         'cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'
       )
       OR (p_payload->>'entry_type' = 'cash'
           AND p_payload->>'kind' NOT IN ('deposit', 'withdrawal'))
       OR (p_payload->>'entry_type' <> 'cash'
           AND p_payload->>'kind' IS DISTINCT FROM 'adjustment')
     ) THEN
    RAISE EXCEPTION 'Ledger event classification is invalid.';
  END IF;
  IF p_entity_type = 'transaction' AND p_action = 'upsert'
     AND (
       ((p_payload->>'amount')::numeric = 0 OR (p_payload->>'balance_delta')::numeric = 0)
         AND NOT (
           p_payload->>'entry_type' = 'settlement'
           AND p_payload->>'kind' = 'adjustment'
           AND (p_payload->>'amount')::numeric = 0
           AND (p_payload->>'balance_delta')::numeric = 0
           AND p_payload->>'source_type' IS NOT DISTINCT FROM 'bet_settlement_loss'
         )
         AND NOT (
           p_payload->>'entry_type' = 'opening_balance'
           AND p_payload->>'kind' = 'adjustment'
           AND (p_payload->>'amount')::numeric = 0
           AND (p_payload->>'balance_delta')::numeric = 0
         )
       OR (p_payload->>'source_type' = 'bet_settlement_loss'
         AND NOT (
           p_payload->>'entry_type' = 'settlement'
           AND (p_payload->>'amount')::numeric = 0
           AND (p_payload->>'balance_delta')::numeric = 0
         ))
       OR (p_payload->>'entry_type' = 'refund'
         AND (p_payload->>'balance_delta')::numeric <= 0)
     ) THEN
    RAISE EXCEPTION 'Ledger event amount, direction, or loss source is invalid.';
  END IF;
  IF p_payload ? 'id' AND (p_payload->>'id')::uuid IS DISTINCT FROM p_entity_id THEN
    RAISE EXCEPTION 'Payload ID does not match the operation entity ID.';
  END IF;
  IF p_payload ? 'user_id' AND (p_payload->>'user_id')::uuid IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Payload owner does not match the authenticated user.' USING ERRCODE = '42501';
  END IF;
  IF p_payload ?| ARRAY['revision', 'updated_at', 'deleted_at', 'created_at'] THEN
    RAISE EXCEPTION 'Server-managed sync fields cannot be supplied by clients.';
  END IF;
  IF p_entity_type = 'preferences' AND EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_payload->'settings') AS item(value)
    WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'object'
       OR jsonb_typeof(item.value->'key') IS DISTINCT FROM 'string'
       OR jsonb_typeof(item.value->'value') IS DISTINCT FROM 'string'
  ) THEN
    RAISE EXCEPTION 'Preference snapshot must contain string key/value pairs.';
  END IF;

  v_payload := jsonb_set(
    jsonb_set(p_payload, '{id}', pg_catalog.to_jsonb(p_entity_id), true),
    '{user_id}', pg_catalog.to_jsonb(v_user_id), true
  );

  IF p_entity_type <> 'preferences' THEN
    SELECT key INTO v_invalid_key
    FROM pg_catalog.jsonb_object_keys(v_payload) AS payload_keys(key)
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute AS attributes
      WHERE attributes.attrelid = pg_catalog.to_regclass('public.' || v_table)
        AND attributes.attname = key
        AND attributes.attnum > 0
        AND NOT attributes.attisdropped
    )
    LIMIT 1;
    IF v_invalid_key IS NOT NULL THEN
      RAISE EXCEPTION 'Unsupported account-data field: %.', v_invalid_key;
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_object_keys(v_payload) AS payload_keys(key)
    WHERE key NOT IN ('id', 'user_id', 'settings')
  ) THEN
    RAISE EXCEPTION 'Unsupported preference snapshot field.';
  END IF;

  IF p_entity_type = 'transaction' AND p_action = 'upsert'
     AND NOT EXISTS (
       SELECT 1 FROM public.bs_user_bookies association
       WHERE association.id = (v_payload->>'user_bookie_id')::uuid
         AND association.user_id = v_user_id
         AND association.deleted_at IS NULL
     ) THEN
    RAISE EXCEPTION 'Transaction sportsbook association is missing or not owned by this account.'
      USING ERRCODE = '23503';
  END IF;

  v_request_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'entity_type', p_entity_type, 'entity_id', p_entity_id,
          'action', p_action, 'expected_revision', p_expected_revision,
          'payload', v_payload
        )::text, 'UTF8'
      )
    ), 'hex'
  );
  INSERT INTO public.bs_sync_operations
    (user_id, operation_id, entity_type, entity_id, action, expected_revision, request_hash)
  VALUES (v_user_id, p_operation_id, p_entity_type, p_entity_id, p_action,
          p_expected_revision, v_request_hash)
  ON CONFLICT (user_id, operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO v_prior
    FROM public.bs_sync_operations
    WHERE user_id = v_user_id AND operation_id = p_operation_id;
    IF v_prior.request_hash IS DISTINCT FROM v_request_hash THEN
      RAISE EXCEPTION 'Operation ID was already used with a different request.';
    END IF;
    RETURN v_prior.response;
  END IF;

  IF p_entity_type = 'preferences' THEN
    SELECT revision INTO v_current_revision
    FROM public.bs_preferences
    WHERE user_id = v_user_id FOR UPDATE;
    IF v_current_revision IS NULL THEN
      IF p_expected_revision <> 0 THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
      INSERT INTO public.bs_preferences(user_id, settings)
      VALUES (v_user_id, v_payload->'settings')
      RETURNING revision INTO v_revision;
    ELSE
      IF v_current_revision <> p_expected_revision THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
      UPDATE public.bs_preferences
      SET settings = v_payload->'settings'
      WHERE user_id = v_user_id AND revision = p_expected_revision
      RETURNING revision INTO v_revision;
      IF v_revision IS NULL THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
    END IF;
  ELSE
    EXECUTE pg_catalog.format(
      'SELECT revision, deleted_at FROM public.%I WHERE id = $1 AND user_id = $2 FOR UPDATE',
      v_table
    ) INTO v_current_revision, v_current_deleted_at USING p_entity_id, v_user_id;

    IF p_entity_type = 'transaction' AND p_action = 'upsert'
       AND v_current_revision IS NOT NULL THEN
      RAISE EXCEPTION 'Ledger entries are immutable; use a compensating event.';
    END IF;

    IF p_action = 'delete' THEN
      IF v_current_revision IS NULL OR v_current_revision <> p_expected_revision
         OR v_current_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
      EXECUTE pg_catalog.format(
        'UPDATE public.%I SET deleted_at = pg_catalog.clock_timestamp() ' ||
        'WHERE id = $1 AND user_id = $2 AND revision = $3 AND deleted_at IS NULL ' ||
        'RETURNING revision, deleted_at', v_table
      ) INTO v_revision, v_deleted_at USING p_entity_id, v_user_id, p_expected_revision;
    ELSIF v_current_revision IS NULL THEN
      IF p_expected_revision <> 0 THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
      SELECT
        pg_catalog.string_agg(pg_catalog.format('%I', attributes.attname), ', ' ORDER BY attributes.attnum),
        pg_catalog.string_agg(
          pg_catalog.format('(pg_catalog.jsonb_populate_record(NULL::public.%I, $1)).%I', v_table, attributes.attname),
          ', ' ORDER BY attributes.attnum
        )
      INTO v_columns, v_values
      FROM pg_catalog.pg_attribute AS attributes
      WHERE attributes.attrelid = pg_catalog.to_regclass('public.' || v_table)
        AND attributes.attname IN (SELECT key FROM pg_catalog.jsonb_object_keys(v_payload) AS keys(key))
        AND attributes.attname NOT IN ('id','user_id','revision','updated_at','deleted_at','created_at')
        AND attributes.attnum > 0 AND NOT attributes.attisdropped;
      EXECUTE pg_catalog.format(
        'INSERT INTO public.%I (id, user_id%s) SELECT $3, $2%s RETURNING revision, deleted_at',
        v_table,
        CASE WHEN v_columns IS NULL THEN '' ELSE ', ' || v_columns END,
        CASE WHEN v_values IS NULL THEN '' ELSE ', ' || v_values END
      ) INTO v_revision, v_deleted_at USING v_payload, v_user_id, p_entity_id;
    ELSE
      IF v_current_revision <> p_expected_revision OR v_current_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
      SELECT pg_catalog.string_agg(
        pg_catalog.format(
          '%I = (pg_catalog.jsonb_populate_record(NULL::public.%I, $1)).%I',
          attributes.attname, v_table, attributes.attname
        ), ', ' ORDER BY attributes.attnum
      )
      INTO v_assignments
      FROM pg_catalog.pg_attribute AS attributes
      WHERE attributes.attrelid = pg_catalog.to_regclass('public.' || v_table)
        AND attributes.attname IN (SELECT key FROM pg_catalog.jsonb_object_keys(v_payload) AS keys(key))
        AND attributes.attname NOT IN ('id','user_id','revision','updated_at','deleted_at','created_at')
        AND attributes.attnum > 0 AND NOT attributes.attisdropped;
      IF v_assignments IS NULL THEN
        RAISE EXCEPTION 'Sync update contains no mutable fields.';
      END IF;
      EXECUTE pg_catalog.format(
        'UPDATE public.%I SET %s WHERE id = $2 AND user_id = $3 ' ||
        'AND revision = $4 AND deleted_at IS NULL RETURNING revision, deleted_at',
        v_table, v_assignments
      ) INTO v_revision, v_deleted_at USING v_payload, p_entity_id, v_user_id, p_expected_revision;
      IF v_revision IS NULL THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
    END IF;
  END IF;

  v_response := pg_catalog.jsonb_build_object(
    'operation_id', p_operation_id, 'entity_type', p_entity_type,
    'entity_id', p_entity_id, 'revision', v_revision, 'deleted_at', v_deleted_at
  );
  UPDATE public.bs_sync_operations
  SET response = v_response
  WHERE user_id = v_user_id AND operation_id = p_operation_id;
  RETURN v_response;
END
$$;

REVOKE ALL ON FUNCTION public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.bs_get_sync_history_page(
  p_expected_user_id uuid,
  p_after bigint,
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_changes jsonb;
  v_missing_count bigint;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '28000';
  END IF;
  IF p_expected_user_id IS NULL OR p_expected_user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Expected cloud user does not match the authenticated user.'
      USING ERRCODE = '42501';
  END IF;
  IF p_after IS NULL OR p_after < 0 OR p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'Invalid sync cursor or page size.';
  END IF;

  WITH page AS MATERIALIZED (
    SELECT log.change_id, log.entity_type, log.entity_id, log.revision, log.deleted_at
    FROM public.bs_sync_change_log AS log
    WHERE log.user_id = v_user_id AND log.change_id > p_after
    ORDER BY log.change_id
    LIMIT LEAST(p_limit, 500)
  ),
  hydrated AS MATERIALIZED (
    SELECT page.change_id, page.entity_type, page.entity_id, page.revision,
      page.deleted_at,
      CASE
        WHEN page.deleted_at IS NOT NULL THEN NULL::jsonb
        WHEN page.entity_type = 'bet_slip' AND slip.id IS NOT NULL THEN
          to_jsonb(slip) || pg_catalog.jsonb_build_object(
            'stake', slip.stake::text, 'payout', slip.payout::text,
            'decimal_odds', slip.decimal_odds::text,
            'legacy_format_id', slip.legacy_format_id::text,
            'legacy_bookie_id', slip.legacy_bookie_id::text,
            'revision', slip.revision::text,
            'bookie_display_name_snapshot', to_jsonb(slip)->>'bookie_display_name_snapshot',
            'bookie_display_name', COALESCE(
              NULLIF(to_jsonb(slip)->>'bookie_display_name_snapshot', ''), bookie.display_name
            )
          )
        WHEN page.entity_type = 'participant_bet' AND participant.id IS NOT NULL THEN
          to_jsonb(participant) || pg_catalog.jsonb_build_object(
            'decimal_odds', participant.decimal_odds::text,
            'revision', participant.revision::text
          )
        WHEN page.entity_type = 'bet_leg' AND leg.id IS NOT NULL THEN
          to_jsonb(leg) || pg_catalog.jsonb_build_object(
            'odds_at_placement', leg.odds_at_placement::text,
            'line_at_placement', leg.line_at_placement::text,
            'legacy_market_id', leg.legacy_market_id::text,
            'legacy_bet_type_id', leg.legacy_bet_type_id::text,
            'legacy_target_id', leg.legacy_target_id::text,
            'bookie_reference_id', leg.bookie_reference_id::text,
            'revision', leg.revision::text
          )
        WHEN page.entity_type = 'user_bookie' AND user_bookie.id IS NOT NULL THEN
          to_jsonb(user_bookie) || pg_catalog.jsonb_build_object(
            'revision', user_bookie.revision::text
          )
        WHEN page.entity_type = 'transaction' AND transaction.id IS NOT NULL THEN
          to_jsonb(transaction) || pg_catalog.jsonb_build_object(
            'amount', transaction.amount::text,
            'balance_delta', transaction.balance_delta::text,
            'revision', transaction.revision::text
          )
        WHEN page.entity_type = 'preferences' AND preferences.user_id IS NOT NULL THEN
          pg_catalog.jsonb_build_object(
            'id', preferences.user_id, 'user_id', preferences.user_id,
            'settings', preferences.settings, 'revision', preferences.revision::text,
            'deleted_at', NULL
          )
        ELSE NULL::jsonb
      END AS record
    FROM page
    LEFT JOIN public.bs_bet_slips AS slip
      ON page.entity_type = 'bet_slip' AND slip.id = page.entity_id AND slip.user_id = v_user_id
    LEFT JOIN public.bs_user_bookies AS bookie
      ON bookie.id = slip.user_bookie_id AND bookie.user_id = v_user_id
    LEFT JOIN public.bs_participant_bets AS participant
      ON page.entity_type = 'participant_bet' AND participant.id = page.entity_id
     AND participant.user_id = v_user_id
    LEFT JOIN public.bs_bet_legs AS leg
      ON page.entity_type = 'bet_leg' AND leg.id = page.entity_id AND leg.user_id = v_user_id
    LEFT JOIN public.bs_user_bookies AS user_bookie
      ON page.entity_type = 'user_bookie' AND user_bookie.id = page.entity_id
     AND user_bookie.user_id = v_user_id
    LEFT JOIN public.bs_transactions AS transaction
      ON page.entity_type = 'transaction' AND transaction.id = page.entity_id
     AND transaction.user_id = v_user_id
    LEFT JOIN public.bs_preferences AS preferences
      ON page.entity_type = 'preferences' AND preferences.user_id = page.entity_id
  )
  SELECT
    COALESCE(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'change_id', hydrated.change_id::text,
        'entity_type', hydrated.entity_type, 'entity_id', hydrated.entity_id,
        'revision', hydrated.revision::text, 'deleted_at', hydrated.deleted_at,
        'record', hydrated.record
      ) ORDER BY hydrated.change_id
    ), '[]'::jsonb),
    count(*) FILTER (WHERE hydrated.deleted_at IS NULL AND hydrated.record IS NULL)
  INTO v_changes, v_missing_count
  FROM hydrated;

  IF v_missing_count > 0 THEN
    RAISE EXCEPTION 'A live account-data change has no current owned record; refusing an incomplete page.';
  END IF;
  RETURN pg_catalog.jsonb_build_object('cloud_user_id', v_user_id, 'changes', v_changes);
END
$$;

REVOKE ALL ON FUNCTION public.bs_get_sync_history_page(uuid,bigint,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bs_get_sync_history_page(uuid,bigint,integer)
  TO authenticated;
