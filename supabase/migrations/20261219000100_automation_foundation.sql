-- WP-AUTO-01 automation foundation. ADDITIVE, RERUNNABLE (IF NOT EXISTS / OR REPLACE / own-trigger DROP IF EXISTS), NOT APPLIED. Nothing here sends anything.
-- Durable run claims (one per rule + subject + window), stop conditions, a kill switch and a
-- transactional outbox. An automation may only ENQUEUE into the outbox; no sender exists.
-- PRIVACY/OWNER DECISION before enabling: automation_run_claims.subject_id may hold raw contact ids (and, for chat subjects, phone/chat ids).
-- Kept raw so uniqueness and stop-signal matching work unchanged; the tables are service_role only. Retention must be decided by the owner.
-- Depends on public.automation_rules (supabase/automation-schema.sql). RLS on, no policies, service_role only.
BEGIN;

CREATE TABLE IF NOT EXISTS public.automation_controls (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  kill_switch boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.automation_controls (id, kill_switch) VALUES (true, false) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.automation_stop_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (length(subject_type) BETWEEN 1 AND 40),
  subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 200),
  reason text NOT NULL CHECK (reason IN ('opt_out', 'human_reply')),
  created_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz
);
CREATE INDEX IF NOT EXISTS automation_stop_signals_subject_idx ON public.automation_stop_signals (subject_type, subject_id) WHERE cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS public.automation_run_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES public.automation_rules(id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (length(subject_type) BETWEEN 1 AND 40),
  subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 200),
  window_key text NOT NULL CHECK (length(window_key) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'completed', 'failed', 'stopped', 'exhausted')),
  attempts int NOT NULL DEFAULT 1 CHECK (attempts >= 0),
  max_attempts int NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  lease_expires_at timestamptz,
  claimed_by text,
  stop_reason text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Duplicate prevention: exactly one claim per rule + subject + window.
CREATE UNIQUE INDEX IF NOT EXISTS automation_run_claims_unique ON public.automation_run_claims (rule_id, subject_type, subject_id, window_key);

CREATE TABLE IF NOT EXISTS public.automation_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES public.automation_run_claims(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL REFERENCES public.automation_rules(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('task', 'whatsapp', 'email')),
  subject_type text NOT NULL,
  subject_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled', 'sent', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS automation_outbox_idempotency ON public.automation_outbox (idempotency_key);

ALTER TABLE public.automation_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_stop_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_run_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.automation_controls, public.automation_stop_signals, public.automation_run_claims, public.automation_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.automation_controls TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.automation_stop_signals TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.automation_run_claims TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.automation_outbox TO service_role;

-- Claim one (rule, subject, window). Outcomes: claimed | duplicate | busy | stopped | exhausted | killed.
-- Race safety: the unique index + ON CONFLICT DO NOTHING decides first insert; reclaiming an expired/failed
-- claim takes the row lock (FOR UPDATE) so exactly one worker wins the lease.
CREATE OR REPLACE FUNCTION public.automation_claim_run(
  p_rule uuid, p_subject_type text, p_subject_id text, p_window text,
  p_worker text DEFAULT NULL, p_lease_seconds int DEFAULT 300, p_max_attempts int DEFAULT 3
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE c public.automation_run_claims; v_id uuid; v_reason text;
BEGIN
  IF p_lease_seconds < 1 OR p_lease_seconds > 3600 THEN RAISE EXCEPTION 'invalid lease'; END IF;
  IF EXISTS (SELECT 1 FROM public.automation_controls WHERE kill_switch) THEN
    RETURN jsonb_build_object('outcome', 'killed');
  END IF;
  SELECT s.reason INTO v_reason FROM public.automation_stop_signals s
    WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id AND s.cleared_at IS NULL
    ORDER BY (s.reason = 'opt_out') DESC LIMIT 1;
  IF v_reason IS NOT NULL THEN
    INSERT INTO public.automation_run_claims (rule_id, subject_type, subject_id, window_key, status, attempts, max_attempts, stop_reason, claimed_by)
      VALUES (p_rule, p_subject_type, p_subject_id, p_window, 'stopped', 0, p_max_attempts, v_reason, p_worker)
      ON CONFLICT (rule_id, subject_type, subject_id, window_key) DO NOTHING;
    RETURN jsonb_build_object('outcome', 'stopped', 'reason', v_reason);
  END IF;

  INSERT INTO public.automation_run_claims (rule_id, subject_type, subject_id, window_key, status, attempts, max_attempts, lease_expires_at, claimed_by)
    VALUES (p_rule, p_subject_type, p_subject_id, p_window, 'claimed', 1, p_max_attempts, now() + make_interval(secs => p_lease_seconds), p_worker)
    ON CONFLICT (rule_id, subject_type, subject_id, window_key) DO NOTHING
    RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'claimed', 'claimId', v_id, 'attempts', 1);
  END IF;

  SELECT * INTO c FROM public.automation_run_claims
    WHERE rule_id = p_rule AND subject_type = p_subject_type AND subject_id = p_subject_id AND window_key = p_window
    FOR UPDATE;
  IF c.status IN ('completed', 'stopped') THEN RETURN jsonb_build_object('outcome', 'duplicate', 'claimId', c.id); END IF;
  IF c.status = 'exhausted' THEN RETURN jsonb_build_object('outcome', 'exhausted', 'claimId', c.id); END IF;
  IF c.status = 'claimed' AND c.lease_expires_at > clock_timestamp() THEN RETURN jsonb_build_object('outcome', 'busy', 'claimId', c.id); END IF;
  IF c.attempts >= c.max_attempts THEN
    UPDATE public.automation_run_claims SET status = 'exhausted', updated_at = now() WHERE id = c.id;
    RETURN jsonb_build_object('outcome', 'exhausted', 'claimId', c.id);
  END IF;
  UPDATE public.automation_run_claims
    SET status = 'claimed', attempts = c.attempts + 1, lease_expires_at = now() + make_interval(secs => p_lease_seconds), claimed_by = p_worker, updated_at = now()
    WHERE id = c.id;
  RETURN jsonb_build_object('outcome', 'claimed', 'claimId', c.id, 'attempts', c.attempts + 1);
END $$;

CREATE OR REPLACE FUNCTION public.automation_finish_run(p_claim uuid, p_ok boolean, p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE c public.automation_run_claims;
BEGIN
  SELECT * INTO c FROM public.automation_run_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim not found'; END IF;
  IF c.status <> 'claimed' THEN RETURN jsonb_build_object('outcome', 'ignored', 'status', c.status); END IF;
  UPDATE public.automation_run_claims
    SET status = CASE WHEN p_ok THEN 'completed' ELSE 'failed' END, lease_expires_at = NULL,
        last_error = left(p_error, 500), updated_at = now()
    WHERE id = p_claim;
  RETURN jsonb_build_object('outcome', CASE WHEN p_ok THEN 'completed' ELSE 'failed' END);
END $$;

-- Transactional outbox enqueue: re-checks kill switch and stop signals, inserts the outbox row (idempotent on key)
-- and completes the claim in ONE transaction. Rows are always 'pending'; there is no sender.
CREATE OR REPLACE FUNCTION public.automation_enqueue(
  p_claim uuid, p_channel text, p_payload jsonb, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE c public.automation_run_claims; v_id uuid; v_reason text;
BEGIN
  SELECT * INTO c FROM public.automation_run_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.automation_controls WHERE kill_switch) THEN RETURN jsonb_build_object('outcome', 'killed'); END IF;
  SELECT s.reason INTO v_reason FROM public.automation_stop_signals s
    WHERE s.subject_type = c.subject_type AND s.subject_id = c.subject_id AND s.cleared_at IS NULL LIMIT 1;
  IF v_reason IS NOT NULL THEN
    UPDATE public.automation_run_claims SET status = 'stopped', stop_reason = v_reason, lease_expires_at = NULL, updated_at = now() WHERE id = c.id;
    RETURN jsonb_build_object('outcome', 'stopped', 'reason', v_reason);
  END IF;
  IF c.status <> 'claimed' THEN RETURN jsonb_build_object('outcome', 'not_claimed', 'status', c.status); END IF;
  -- Payloads are references/metadata only: no PII, no message bodies. Hard cap 8 KB.
  IF octet_length(COALESCE(p_payload, '{}'::jsonb)::text) > 8192 THEN RAISE EXCEPTION 'payload too large'; END IF;
  PERFORM set_config('automation.enqueue', '1', true);
  INSERT INTO public.automation_outbox (claim_id, rule_id, channel, subject_type, subject_id, payload, idempotency_key)
    VALUES (c.id, c.rule_id, p_channel, c.subject_type, c.subject_id, COALESCE(p_payload, '{}'::jsonb), p_idempotency_key)
    ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_id;
  UPDATE public.automation_run_claims SET status = 'completed', lease_expires_at = NULL, updated_at = now() WHERE id = c.id;
  RETURN jsonb_build_object('outcome', CASE WHEN v_id IS NULL THEN 'duplicate' ELSE 'enqueued' END, 'outboxId', v_id);
END $$;

-- Outbox write guard: rows can only be CREATED (as 'pending') by automation_enqueue, and plain UPDATE may only cancel a
-- pending row. 'approved' and 'sent' are reserved for a future approved-sender role/WP and cannot be set by service_role here.
CREATE OR REPLACE FUNCTION public.automation_outbox_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(current_setting('automation.enqueue', true), '') <> '1' OR NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'outbox rows are created only by automation_enqueue';
    END IF;
    RETURN NEW;
  END IF;
  -- Cancel branch: every column except status/updated_at must be unchanged (whole-row comparison, so columns added later are covered too).
  IF OLD.status = 'pending' AND NEW.status = 'cancelled'
     AND (to_jsonb(NEW) - 'status' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'outbox rows may only be cancelled while pending; approval and sending are reserved';
END $$;
DROP TRIGGER IF EXISTS automation_outbox_guard ON public.automation_outbox;
CREATE TRIGGER automation_outbox_guard BEFORE INSERT OR UPDATE ON public.automation_outbox
  FOR EACH ROW EXECUTE FUNCTION public.automation_outbox_guard();

REVOKE ALL ON FUNCTION public.automation_claim_run(uuid, text, text, text, text, int, int), public.automation_finish_run(uuid, boolean, text), public.automation_enqueue(uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.automation_claim_run(uuid, text, text, text, text, int, int), public.automation_finish_run(uuid, boolean, text), public.automation_enqueue(uuid, text, jsonb, text) TO service_role;

COMMIT;
