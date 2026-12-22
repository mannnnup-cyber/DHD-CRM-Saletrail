-- WP-WA-01 (NOT APPLIED; owner-gated). Additive only. Handler is gated by WA_RECEIPTS_ENABLED
-- and must stay off until this has been applied.
ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS delivery_status text
    CHECK (delivery_status IS NULL OR delivery_status IN ('pending','sent','delivered','read','failed')),
  ADD COLUMN IF NOT EXISTS delivery_status_at timestamptz;
