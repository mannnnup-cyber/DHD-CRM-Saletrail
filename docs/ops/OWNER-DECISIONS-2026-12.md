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

## D4. Owner policies recorded 2026-12-30

Source: owner instruction attached 2026-12-30 (relayed with the independent review follow-up). The owner states these policies were approved previously. They are recorded here as **APPROVED (policy)**. They are not asked for again.

**These policies do not grant production release authorization.** Merge, deploy, hosted migration, credential or hosted-setting change, feature flag, live customer message, live social post, sending customer information to an external AI provider and advertising spend still each need separate explicit owner authorization (D2 is unchanged).

| # | Policy (as relayed) | Status | What it does NOT decide |
|---|---|---|---|
| P1 | Security fixes first, then controlled functional releases | APPROVED (policy) | Which group is authorized first, or when (R3). |
| P2 | Country-aware phone matching; an unqualified seven-digit number is treated as Jamaican | APPROVED (policy) | Backfill of legacy contacts without a raw `phone` still needs its own approval. |
| P3 | Ambiguous phone matches require manual review | APPROVED (policy) | Nothing automatic is merged or reassigned on an ambiguous match. |
| P4 | Preserve customer history and associations | APPROVED (policy) | |
| P5 | No destructive contact merging or deletion | APPROVED (policy) | |
| P6 | Deactivate staff rather than deleting historical records | APPROVED (policy) | The exact foreign-key handling for the Studio tables (R13) is still a separate choice. |
| P7 | Staff prepare social content; approved content may be scheduled; no unapproved automatic publishing | APPROVED (policy) | Does not enable `SOCIAL_PUBLISHING_WRITES_ENABLED` or authorize any live post (R16). Delegation of who may use Content Studio (R14) is still open. |
| P8 | AI prepares drafts; staff review and send | APPROVED (policy) | AI provider, data policy, retention, cost cap and sending customer data externally are NOT decided (R25). |
| P9 | No automatic AI sending initially | APPROVED (policy) | |
| P10 | Customer follow-up automation requires verified duplicate-send prevention, opt-out handling and security | APPROVED (policy, as a precondition) | `AUTOMATION_CLAIMS_ENABLED` is not authorized; retention, stop-signal source and kill-switch owner remain open (R24). |
| P11 | Two-hour response target during defined DHD business hours | APPROVED (policy) | **The business hours themselves are STILL PENDING owner input** (`RESPONSE-TIME-OWNER-INPUTS.md`). Holidays, timezone confirmation, out-of-hours handling and "first meaningful response" are also pending. No hours are invented. |
| P12 | Update and test every companion phone before enforcing device authentication | APPROVED (policy, as a precondition) | `DEVICE_TOKEN_ENFORCE=true` is not authorized (R19). |
| P13 | Database migrations are individual, ordered, additive and idempotent | APPROVED (policy) | No migration is authorized to be applied; each still needs its own authorization (D1, D2). Acceptance of the LOW caveats (R10) remains open. |
| P14 | Temporary full-backup exception during testing, conditional on preserving existing data and settings | APPROVED (policy; restates D1) | Same conditions and limits as D1. Not a rollback guarantee. |

Convention for later edits: if an owner policy changes, add a new dated section; do not delete earlier text. Mark replaced text `SUPERSEDED <date> by <reference>` (see the superseded-note convention in `FOLLOPS-CHECKPOINT.md`).
