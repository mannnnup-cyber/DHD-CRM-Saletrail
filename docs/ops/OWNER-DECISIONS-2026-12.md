# Owner decisions and approved policies

Recorded from the owner's instruction in chat on 2026-12-21 (Bogota). Development agents must follow these; they do not grant any release authorization.

## D1. Limited backup exception (temporary)
- The earlier requirement for a verified full Supabase backup before migrations is **temporarily waived** because FollOps is still in testing.
- The waiver is conditional on these protections, which remain mandatory:
  1. Existing settings, integration configurations (WhatsApp/Evolution, WooCommerce, BrightBean, email and similar), customer records and historical associations (contact/chat/deal/order/call links) **must be preserved**.
  2. **Destructive migrations are not authorized.** No DROP of tables/columns/constraints that hold data, no TRUNCATE, no DELETE or UPDATE that rewrites existing rows, no type changes that lose data, no reassigning or merging of customer records.
  3. Only additive, idempotent migrations (`CREATE ... IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS` with safe defaults, new tables, new indexes created without rewriting data, new triggers/functions on new objects) are in scope, and each is still applied only after separate owner authorization.
- The waiver is not a rollback guarantee. Without a backup, a data-affecting mistake is not recoverable, which is why destructive operations stay prohibited. See `MIGRATION-SAFETY-MATRIX-2026-12.md` for per-migration limits.
- The waiver ends when FollOps holds real production customer data in daily use, or when the owner withdraws it. At that point a verified backup (or paid-plan point-in-time recovery) is required again.

## D2. Standing policies (unchanged by this decision)
- Merge, deploy, hosted migration, credential or hosted-setting change, enabling any feature flag, live customer messaging, live social publishing, sending real customer content to external providers, and advertising spend each need separate explicit owner authorization.
- Autonomous AI messaging stays disabled; AI output is drafted for staff approval only.
- New code uses `SUPABASE_SECRET_KEY`, never the legacy service-role key; no secrets in commits.

## D3. What this decision does not decide
It does not approve applying any migration, merging any PR, setting `CRON_SECRET`, enabling `DEVICE_TOKEN_ENFORCE` or any other flag, or choosing the model provider and data policy for AI drafts. Those remain open owner items in the checkpoint.
