-- Use PostgreSQL's built-in SHA-256 rather than assuming pgcrypto was
-- installed in public. The digest bytes and existing receipt hashes match.
DO $migration$
DECLARE
  function_id regprocedure := pg_catalog.to_regprocedure(
    'public.bs_apply_sync_change(uuid,text,uuid,text,bigint,jsonb)'
  );
  definition text;
  old_expression text := $old$public.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'entity_type', p_entity_type,
          'entity_id', p_entity_id,
          'action', p_action,
          'expected_revision', p_expected_revision,
          'payload', v_payload
        )::text,
        'UTF8'
      ),
      'sha256'
    )$old$;
  new_expression text := $new$pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'entity_type', p_entity_type,
          'entity_id', p_entity_id,
          'action', p_action,
          'expected_revision', p_expected_revision,
          'payload', v_payload
        )::text,
        'UTF8'
      )
    )$new$;
BEGIN
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'Phase 3 sync function is missing; apply earlier migrations first.';
  END IF;
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF pg_catalog.strpos(definition, old_expression) = 0 THEN
    RAISE EXCEPTION 'Sync hash expression is not the expected Phase 3 definition; inspect it before applying this migration.';
  END IF;
  EXECUTE pg_catalog.replace(definition, old_expression, new_expression);
END
$migration$;
