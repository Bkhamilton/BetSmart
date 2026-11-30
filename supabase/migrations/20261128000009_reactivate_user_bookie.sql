-- Reactivation is an explicit, revision-checked mutation of the same owned
-- association. Other entities and ordinary upserts cannot revive tombstones.
DO $migration$
DECLARE
  definition text;
  patched text;
  old_declaration text := $old$  v_payload jsonb;
BEGIN$old$;
  new_declaration text := $new$  v_payload jsonb;
  v_reactivate boolean := false;
BEGIN$new$;
  old_validation text := $old$  IF p_operation_id IS NULL OR p_entity_id IS NULL$old$;
  new_validation text := $new$  IF p_payload ? 'reactivate' THEN
    IF p_entity_type <> 'user_bookie' OR p_action <> 'upsert'
       OR p_payload->'reactivate' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'Invalid sportsbook reactivation request.';
    END IF;
    v_reactivate := true;
    p_payload := p_payload - 'reactivate';
  END IF;
  IF p_operation_id IS NULL OR p_entity_id IS NULL$new$;
  old_hash text := $old$        pg_catalog.jsonb_build_object(
          'entity_type', p_entity_type, 'entity_id', p_entity_id,
          'action', p_action, 'expected_revision', p_expected_revision,
          'payload', v_payload
        )::text, 'UTF8'$old$;
  new_hash text := $new$        (pg_catalog.jsonb_build_object(
          'entity_type', p_entity_type, 'entity_id', p_entity_id,
          'action', p_action, 'expected_revision', p_expected_revision,
          'payload', v_payload
        ) || CASE WHEN v_reactivate
             THEN pg_catalog.jsonb_build_object('reactivate', true)
             ELSE '{}'::jsonb END)::text, 'UTF8'$new$;
  old_delete text := $old$    IF p_action = 'delete' THEN
      IF v_current_revision IS NULL$old$;
  new_delete text := $new$    IF v_reactivate THEN
      IF v_current_revision IS NULL OR v_current_revision <> p_expected_revision
         OR v_current_deleted_at IS NULL THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.bs_user_bookies
        WHERE id = p_entity_id AND user_id = v_user_id
          AND bookie_key = p_payload->>'bookie_key'
      ) THEN
        RAISE EXCEPTION 'Sportsbook reactivation key does not match the stored association.';
      END IF;
      UPDATE public.bs_user_bookies SET deleted_at = NULL
      WHERE id = p_entity_id AND user_id = v_user_id
        AND revision = p_expected_revision AND deleted_at IS NOT NULL
      RETURNING revision, deleted_at INTO v_revision, v_deleted_at;
      IF v_revision IS NULL THEN
        RAISE EXCEPTION 'Sync revision conflict.' USING ERRCODE = '40001';
      END IF;
    ELSIF p_action = 'delete' THEN
      IF v_current_revision IS NULL$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)'::regprocedure
  ) INTO definition;
  IF position(old_declaration IN definition) = 0 OR position(old_validation IN definition) = 0
     OR position(old_hash IN definition) = 0 OR position(old_delete IN definition) = 0 THEN
    RAISE EXCEPTION 'Phase 5 RPC differs from the expected reactivation contract.';
  END IF;
  patched := replace(replace(replace(replace(definition, old_declaration, new_declaration),
                     old_validation, new_validation), old_hash, new_hash), old_delete, new_delete);
  EXECUTE patched;
END
$migration$;
