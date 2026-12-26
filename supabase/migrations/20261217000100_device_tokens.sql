-- WP-SEC-05: per-device bearer tokens for the Android companion app.
-- Additive and safely repeatable. NOT applied to any hosted database by this change; the owner applies it after review.
-- Only the SHA-256 of a 256-bit random token is stored. The raw token is shown once at creation.
-- Re-running never drops, truncates or rewrites data. If a device_tokens table already exists it must match the
-- expected shape; otherwise the verification blocks RAISE and the whole transaction rolls back with no change.
BEGIN;

-- Prerequisite: created_by references user_profiles.
DO $$
BEGIN
  IF to_regclass('public.user_profiles') IS NULL THEN
    RAISE EXCEPTION 'device_tokens migration: prerequisite table public.user_profiles does not exist';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.device_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label         text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  device_phone  text CHECK (device_phone IS NULL OR device_phone ~ '^[0-9]{7,15}$'),
  token_hash    text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix  text NOT NULL CHECK (char_length(token_prefix) = 8),
  created_by    uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

-- Verify an already-existing table is compatible (columns, types, nullability, primary key, checks).
-- Passes trivially on a table just created above. Raises (rolling back everything) when incompatible.
DO $$
DECLARE
  rel   oid := to_regclass('public.device_tokens');
  spec  text[][] := ARRAY[
    ['id','uuid','t'], ['label','text','t'], ['device_phone','text','f'], ['token_hash','text','t'],
    ['token_prefix','text','t'], ['created_by','uuid','f'], ['created_at','timestamp with time zone','t'],
    ['last_used_at','timestamp with time zone','f'], ['revoked_at','timestamp with time zone','f']];
  i     int;
  att   record;
  defs  text;
BEGIN
  FOR i IN 1 .. array_length(spec, 1) LOOP
    SELECT format_type(atttypid, atttypmod) AS typ, attnotnull AS nn INTO att
      FROM pg_attribute WHERE attrelid = rel AND attname = spec[i][1] AND NOT attisdropped;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'device_tokens incompatible: missing column %', spec[i][1];
    END IF;
    IF att.typ <> spec[i][2] THEN
      RAISE EXCEPTION 'device_tokens incompatible: column % has type % (expected %)', spec[i][1], att.typ, spec[i][2];
    END IF;
    IF (spec[i][3] = 't') AND NOT att.nn THEN
      RAISE EXCEPTION 'device_tokens incompatible: column % must be NOT NULL', spec[i][1];
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = rel AND contype = 'p'
                   AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = rel AND attname = 'id')]) THEN
    RAISE EXCEPTION 'device_tokens incompatible: primary key on id is missing';
  END IF;

  SELECT string_agg(pg_get_constraintdef(oid), ' | ') INTO defs
    FROM pg_constraint WHERE conrelid = rel AND contype = 'c';
  defs := coalesce(defs, '');
  IF strpos(defs, '[0-9a-f]{64}') = 0 OR strpos(defs, 'token_hash') = 0 THEN
    RAISE EXCEPTION 'device_tokens incompatible: token_hash sha-256 format check is missing';
  END IF;
  IF strpos(defs, '[0-9]{7,15}') = 0 THEN
    RAISE EXCEPTION 'device_tokens incompatible: device_phone format check is missing';
  END IF;
  IF strpos(defs, 'token_prefix') = 0 OR strpos(defs, '= 8') = 0 THEN
    RAISE EXCEPTION 'device_tokens incompatible: token_prefix length check is missing';
  END IF;
  IF strpos(defs, 'label') = 0 OR strpos(defs, '80') = 0 THEN
    RAISE EXCEPTION 'device_tokens incompatible: label length check is missing';
  END IF;
END $$;

-- Unique token_hash (a missing index in an otherwise compatible table is recreated; duplicates would raise here).
CREATE UNIQUE INDEX IF NOT EXISTS device_tokens_token_hash_key ON public.device_tokens (token_hash);

DO $$
DECLARE rel oid := to_regclass('public.device_tokens');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index
     WHERE indrelid = rel AND indisunique AND indpred IS NULL AND indexprs IS NULL AND indnatts = 1
       AND indkey[0] = (SELECT attnum FROM pg_attribute WHERE attrelid = rel AND attname = 'token_hash')) THEN
    RAISE EXCEPTION 'device_tokens incompatible: token_hash is not covered by a plain unique index';
  END IF;
END $$;

-- Foreign-object safety: refuse to adopt a table that carries RLS policies (a policy on a credential-hash table could
-- leak hashes if privileges are ever granted), and refuse to overwrite a same-named function or trigger that is not ours.
DO $$
DECLARE rel oid := to_regclass('public.device_tokens');
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = rel) THEN
    RAISE EXCEPTION 'device_tokens incompatible: unexpected RLS policy exists on the table (policies are not allowed)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'device_tokens_guard'
                AND (p.prosrc NOT LIKE '%device_tokens_immutable%' OR p.prosecdef
                     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""'])) THEN
    RAISE EXCEPTION 'device_tokens incompatible: a different public.device_tokens_guard() function already exists';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = rel AND t.tgname = 'device_tokens_guard' AND NOT t.tgisinternal
              AND t.tgfoid IS DISTINCT FROM to_regproc('public.device_tokens_guard')) THEN
    RAISE EXCEPTION 'device_tokens incompatible: trigger device_tokens_guard exists but calls a different function';
  END IF;
END $$;

-- Revocation is one-way and the credential can never be swapped on an existing row.
CREATE OR REPLACE FUNCTION public.device_tokens_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.device_phone IS DISTINCT FROM OLD.device_phone
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'device_tokens_immutable';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'device_tokens_revoked';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS device_tokens_guard ON public.device_tokens;
CREATE TRIGGER device_tokens_guard BEFORE UPDATE ON public.device_tokens
  FOR EACH ROW EXECUTE FUNCTION public.device_tokens_guard();
REVOKE ALL ON FUNCTION public.device_tokens_guard() FROM PUBLIC, anon, authenticated;

-- RLS on with no policies: browser roles can never read hashes. service_role (server only) bypasses RLS.
ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_tokens FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.device_tokens TO service_role;

COMMIT;
