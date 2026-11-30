-- Passive bonus information is not a cash ledger entry.
CREATE TABLE public.bs_user_bonuses (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_bookie_id uuid NOT NULL,
  bonus_type text NOT NULL,
  bonus_amount text NOT NULL CHECK (bonus_amount ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'),
  occurred_at text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  revision bigint NOT NULL DEFAULT 1,
  FOREIGN KEY (user_bookie_id, user_id)
    REFERENCES public.bs_user_bookies(id, user_id)
);
CREATE INDEX bs_user_bonuses_owner_bookie ON public.bs_user_bonuses(user_id, user_bookie_id);
ALTER TABLE public.bs_user_bonuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bs_user_bonuses FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bs_user_bonuses TO authenticated;
CREATE POLICY own_select ON public.bs_user_bonuses
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE TRIGGER bs_user_bonuses_touch BEFORE UPDATE ON public.bs_user_bonuses
  FOR EACH ROW EXECUTE FUNCTION public.bs_touch_revision();
CREATE TRIGGER bs_user_bonuses_record_sync_change AFTER INSERT OR UPDATE ON public.bs_user_bonuses
  FOR EACH ROW EXECUTE FUNCTION public.bs_record_sync_change('user_bonus');

-- Extend the guarded RPC without changing the Phase 4 aggregate RPC.
-- Replacements are checked to avoid installing a partially compatible contract.
DO $migration$
DECLARE
  definition text;
  patched text;
  old_case text := $old$    WHEN 'user_bookie' THEN 'bs_user_bookies'$old$;
  new_case text := $new$    WHEN 'user_bookie' THEN 'bs_user_bookies'
    WHEN 'user_bonus' THEN 'bs_user_bonuses'$new$;
  old_preference text := $old$  IF p_entity_type = 'preferences' THEN
    SELECT revision INTO v_current_revision$old$;
  new_preference text := $new$  IF p_entity_type = 'user_bonus' AND p_action = 'upsert' THEN
    IF jsonb_typeof(p_payload->'bonus_type') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_payload->'bonus_amount') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_payload->'occurred_at') IS DISTINCT FROM 'string'
       OR (p_payload ? 'description'
           AND jsonb_typeof(p_payload->'description') NOT IN ('string', 'null'))
       OR EXISTS (
         SELECT 1 FROM pg_catalog.jsonb_object_keys(p_payload) AS keys(key)
         WHERE key NOT IN ('id', 'user_id', 'user_bookie_id', 'bonus_type',
                           'bonus_amount', 'occurred_at', 'description')
       ) THEN
      RAISE EXCEPTION 'Invalid bonus snapshot.';
    END IF;
    PERFORM 1 FROM public.bs_user_bookies association
    WHERE association.id = (v_payload->>'user_bookie_id')::uuid
      AND association.user_id = v_user_id AND association.deleted_at IS NULL
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bonus sportsbook association is missing or not owned by this account.'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  IF p_entity_type = 'preferences' THEN
    SELECT revision INTO v_current_revision$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.bs_apply_phase5_change(uuid,text,uuid,text,bigint,jsonb)'::regprocedure
  ) INTO definition;
  patched := replace(replace(definition, old_case, new_case), old_preference, new_preference);
  IF patched = definition OR position(new_case IN patched) = 0
     OR position(new_preference IN patched) = 0 THEN
    RAISE EXCEPTION 'Phase 5 RPC differs from the expected bonus migration contract.';
  END IF;
  EXECUTE patched;
END
$migration$;

-- Add account-owned bonus snapshots to the existing single-cursor feed.
DO $migration$
DECLARE
  definition text;
  patched text;
  old_case text := $old$        WHEN page.entity_type = 'preferences' AND preferences.user_id IS NOT NULL THEN$old$;
  new_case text := $new$        WHEN page.entity_type = 'user_bonus' AND bonus.id IS NOT NULL THEN
          to_jsonb(bonus) || pg_catalog.jsonb_build_object('revision', bonus.revision::text)
        WHEN page.entity_type = 'preferences' AND preferences.user_id IS NOT NULL THEN$new$;
  old_join text := $old$    LEFT JOIN public.bs_preferences AS preferences$old$;
  new_join text := $new$    LEFT JOIN public.bs_user_bonuses AS bonus
      ON page.entity_type = 'user_bonus' AND bonus.id = page.entity_id
     AND bonus.user_id = v_user_id
    LEFT JOIN public.bs_preferences AS preferences$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.bs_get_sync_history_page(uuid,bigint,integer)'::regprocedure
  ) INTO definition;
  patched := replace(replace(definition, old_case, new_case), old_join, new_join);
  IF patched = definition OR position(new_case IN patched) = 0
     OR position(new_join IN patched) = 0 THEN
    RAISE EXCEPTION 'Phase 5 history page differs from the expected bonus migration contract.';
  END IF;
  EXECUTE patched;
END
$migration$;
