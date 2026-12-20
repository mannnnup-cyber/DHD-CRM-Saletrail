-- WP-SEC-05: per-device bearer tokens for the Android companion app.
-- Additive only. NOT applied to any hosted database by this change; the owner applies it after review.
-- Only the SHA-256 of a 256-bit random token is stored. The raw token is shown once at creation.
BEGIN;

CREATE TABLE public.device_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label         text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  device_phone  text CHECK (device_phone IS NULL OR device_phone ~ '^[0-9]{7,15}$'),
  token_hash    text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix  text NOT NULL CHECK (char_length(token_prefix) = 8),
  created_by    uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  CONSTRAINT device_tokens_token_hash_key UNIQUE (token_hash)
);

-- Revocation is one-way and the credential can never be swapped on an existing row.
CREATE FUNCTION public.device_tokens_guard()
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
CREATE TRIGGER device_tokens_guard BEFORE UPDATE ON public.device_tokens
  FOR EACH ROW EXECUTE FUNCTION public.device_tokens_guard();
REVOKE ALL ON FUNCTION public.device_tokens_guard() FROM PUBLIC, anon, authenticated;

-- RLS on with no policies: browser roles can never read hashes. service_role (server only) bypasses RLS.
ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_tokens FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.device_tokens TO service_role;

COMMIT;
