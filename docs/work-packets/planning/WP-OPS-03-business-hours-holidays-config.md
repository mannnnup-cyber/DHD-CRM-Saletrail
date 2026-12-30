# WP-OPS-03: Configurable business hours per weekday, holiday calendar and real timezone

## Metadata

- **Work Packet ID:** `WP-OPS-03`
- **Title:** Business hours per weekday, owner-confirmed holiday calendar, named timezone
- **Status:** `Planned` (draft written 2026-12-30; not approved, nothing started)
- **Priority:** `P3` (never ahead of security releases)
- **Owner:** Principal Architect (scope); follops-lead (orchestration)
- **Assigned Agent(s):** one implementation agent (follops-backend), independent follops-qa, follops-security (required: new owner-writable configuration endpoint and migration)
- **Branch (proposed):** `feat/ops-03-business-hours-config`. One WP = one branch = one implementation agent.
- **Dependencies:** PR #50 `feat/ops-response-time` @11c27a0 must land first, or this branch is based on it. Owner answers to Q1, Q2, Q3, Q4 in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md` before any configuration is entered. Serialise with WP-OPS-02 and WP-OPS-04 (shared file `src/lib/ops/response-time.ts`).

## Objective and problem

WP-OPS-01 can compute business-hours elapsed time only from four optional query parameters: `tzOffsetMinutes`, `openDays`, `startMinute`, `endMinute`. One start/end pair applies to all open days, there are no holidays, and the timezone is a fixed UTC offset. Nothing is stored, so every caller must re-supply the schedule and two people can quote different figures. This packet stores the schedule as configuration, supports different hours per weekday (including split shifts), holiday closures, and a named IANA timezone, and makes the report read that configuration. **No hours, holidays or default timezone are invented by this packet or by the code: the stored configuration starts empty, and the report says "business hours not configured" until the owner enters values.**

## Current behaviour (evidence)

- `src/lib/ops/response-time.ts` (#50): `BusinessHours { utcOffsetMinutes, openDays: number[], startMinute, endMinute }`; `validBusinessHours` requires one pair with `endMinute > startMinute` and `endMinute <= 1440`; `businessMsBetween` walks local days at a fixed offset (`dayStart += DAY`), checks only weekday membership, so a local day is always exactly 24 hours.
- `src/lib/ops/response-report.ts` (#50): `parseOptions` accepts the four parameters together or none (`business hours need tzOffsetMinutes, openDays, startMinute and endMinute together`). Notes say `business hours use a fixed UTC offset (no DST rules)`.
- `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md` Q1, Q2, Q3 record the gaps; Jamaica (America/Jamaica, UTC-05:00, no DST) is an **assumption from context, not owner-confirmed**.
- No settings table for ops exists on master. A generic settings mechanism exists (`app_settings` via `getSetting()` per AGENTS.md hard-won rule 2) but its schema for structured per-weekday data is not suited; whether to use it is a design option below (not verified at column level in this session).
- There is no holiday data anywhere in the repo, and this packet adds none.

## Scope

In scope:
- [ ] Storage for versioned schedules: weekday windows (multiple windows per weekday), holiday and closure dates, IANA timezone name.
- [ ] Pure library change: business-hours arithmetic over windows, closures and a named timezone with correct daylight-saving handling for zones that have it.
- [ ] Report reads the configuration by default; the four existing query parameters keep working as an explicit override (back-compat with #50), documented precedence.
- [ ] Owner-only write endpoint plus owner/manager read endpoint for the configuration, with an audit trail.
- [ ] Report states which schedule version and timezone produced the figures, and `not configured` when absent.

Out of scope:
- [ ] Choosing any hours, holidays or timezone (owner input only).
- [ ] Per-channel schedules beyond a nullable `channel` key reserved in the schema (email/calls are not in the report; #50 limitation 5).
- [ ] Staff rosters, per-agent shifts, on-call logic.
- [ ] A settings UI (an API plus documented request is enough; a UI is a separate FRONTEND WP under `interaction-design` rules).
- [ ] Out-of-hours semantics (Q4) beyond what the existing two clocks already do.

## Design

**Tables (new, additive; RLS enabled, no policies; `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT ... TO service_role`, the convention of `supabase/migrations/20261021172932_whatsapp_inbox_read_state.sql`):**

1. `ops_business_schedules`: `id uuid pk default gen_random_uuid()`, `timezone text NOT NULL` (IANA name, validated in application code against the runtime's `Intl.supportedValuesOf('timeZone')` or a try/`Intl.DateTimeFormat` probe, and again in real-PG tests), `channel text NULL` (NULL means all; reserved), `effective_from date NOT NULL` (local calendar date in that timezone), `note text NULL` (length-capped), `created_by uuid NULL REFERENCES public.user_profiles(id) ON DELETE SET NULL`, `created_at timestamptz NOT NULL default now()`, a unique index on `(COALESCE(channel, ''), effective_from)` (a plain UNIQUE would allow duplicates because channel may be NULL).
2. `ops_business_windows`: `schedule_id uuid NOT NULL REFERENCES ops_business_schedules(id) ON DELETE CASCADE`, `weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6)`, `start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439)`, `end_minute smallint NOT NULL CHECK (end_minute BETWEEN 1 AND 1440 AND end_minute > start_minute)`, `PRIMARY KEY (schedule_id, weekday, start_minute)`. Several rows per weekday give split shifts; a weekday with no rows is closed. Overlap between windows of the same weekday is rejected by application validation and by a real-PG test (an exclusion constraint would need `btree_gist`; not assumed available on hosted, not verified).
3. `ops_closures`: `schedule_id uuid NOT NULL REFERENCES ops_business_schedules(id) ON DELETE CASCADE`, `local_date date NOT NULL`, `name text NOT NULL` (length-capped), `kind text NOT NULL CHECK (kind IN ('closed','reduced'))`, `start_minute smallint NULL`, `end_minute smallint NULL`, `CHECK ((kind='closed' AND start_minute IS NULL AND end_minute IS NULL) OR (kind='reduced' AND start_minute IS NOT NULL AND end_minute > start_minute))`, `PRIMARY KEY (schedule_id, local_date)`. Whether `reduced` is needed at all is Q2; the column set is reserved, the endpoint can reject `reduced` until the owner says yes.

Versioning is append-only: a change creates a new schedule row with a later `effective_from`; old rows are never updated, so a past reporting window is reproducible with the schedule that was in force then. If no schedule is in force for part of a window, that part is reported with wall-clock only and a note, never filled with a guess.

**Alternative considered:** one JSON document in `app_settings`. Simpler, but no constraint checking, no history and no per-row audit; rejected unless the owner prefers minimal storage (decision below).

**Library.** New `src/lib/ops/hours.ts` (pure): `businessMsBetween(from, to, schedule)` where `schedule = { timezone, windows: Map<weekday, [start,end][]>, closures: Map<'YYYY-MM-DD', closure> }`. Local date and weekday of each instant are computed with `Intl.DateTimeFormat` in the named zone, per day, not by adding a fixed offset; a local day may be 23, 24 or 25 hours long, and window boundaries are local wall-clock minutes converted to UTC per day. Rules to test explicitly: nonexistent local times (spring-forward gap) and ambiguous times (fall-back overlap) resolve deterministically and documented; windows crossing midnight are not supported (split into two weekdays; rejected in validation); closure dates remove the whole day (or replace windows when `reduced`). Bound the walk (max window days) as #50 does. The #50 `BusinessHours` shape stays supported as an adapter (fixed offset, one window) so existing tests and parameters keep passing.

**Endpoints (inside the existing `api/crm.ts` dispatch, no new `api/*.ts` file: the project is held to 12 serverless entry points):** `GET target=ops&action=businessHours` (owner/manager) and `POST target=ops&action=setBusinessHours` (owner only). Strict validation, caps (max windows per weekday, max closures per schedule such as 400), body size limit, sanitised errors, `Cache-Control: private, no-store`. The server-verified role check follows the #50 `authenticateManager` pattern, or `authenticateRequest` if PR #44 has landed by then.

**Precedence in the report:** explicit query parameters (override, labelled `source: query`) over stored schedule (`source: stored`, with schedule id, `effective_from`, timezone) over nothing (`source: none`, wall-clock only, note `business hours not configured`).

## Owner inputs required (values are NOT proposed here)

From `RESPONSE-TIME-OWNER-INPUTS.md`: 
- **Q1:** per weekday Monday to Sunday: open, closed, or start and end local times; split shifts or lunch closure; same schedule for WhatsApp and email/calls?
- **Q2:** the closure dates (Jamaican public holidays plus DHD-specific closures) as an owner-confirmed list, for 2027 first; fully closed or reduced hours; fixed yearly or confirmed each year; who maintains it.
- **Q3:** confirm the business timezone (America/Jamaica is assumed, unconfirmed); any staff or customers on another timezone for reporting.
- **Q4:** when a customer writes out of hours, when the response clock starts and whether an out-of-hours first response is measured, excluded or reported separately.
- Who is allowed to edit the schedule (owner only is the proposed code default for authorization, not for values).
- Effective date of the first schedule, and whether past windows should be recomputed with it or stay wall-clock.

## Data and migration impact

- One migration creating three new tables with `CREATE TABLE IF NOT EXISTS`, constraints defined inside the table definitions, indexes with `IF NOT EXISTS`, RLS enable (idempotent by nature) and `REVOKE`/`GRANT`. No existing table is altered. No seed rows: the tables ship empty. No DML.
- Idempotent: re-running changes nothing. Policies, if any are ever added, go inside `DO $$ ... IF NOT EXISTS` blocks, matching the idempotence rework applied to the other migrations (OWNER-DECISIONS D1).
- Ordered: timestamp later than every migration in the integration stack (latest known `20261218000000`); allocated at branch time. Independent of WP-OPS-02 and WP-OPS-05 migrations (different tables), so order among them only needs unique timestamps.
- Hosted application is owner-gated and is NOT authorized here; code feature-detects missing tables (error code 42P01 / PostgREST `PGRST205`, same pattern as `missingTable` in `src/lib/attribution/report.ts`) and falls back to `source: none`.
- Rollback: tables are new and unreferenced by existing code; application rollback leaves them. `DROP TABLE` would delete the owner's configuration and is destructive: separate owner authorization.

## Testing requirements

Unit (vitest, `tests/ops-business-hours.test.ts` plus library tests):
- [ ] Per-weekday windows, split shifts, closed weekdays, window edges inclusive start and exclusive end.
- [ ] Holiday closure removes the day; `reduced` replaces windows; a closure on a closed weekday changes nothing.
- [ ] Timezone: a fixed-offset zone (as an adapter equivalence test against the #50 results), and a DST zone used **only as a test fixture** (it is not DHD's) covering spring-forward gap, fall-back overlap, 23 and 25 hour days, a wait spanning the change.
- [ ] Range edges: `to <= from` gives 0; span across year end and across multiple closures; very long spans bounded.
- [ ] Schedule versioning: window straddling two `effective_from` versions; window before any version (wall-clock plus note).
- [ ] Validation: overlapping windows, `end <= start`, minute out of range, bad weekday, invalid IANA name, too many rows, duplicate closure date, invalid date string.
- [ ] Endpoint: anonymous 401, rep 403, manager can read but not write, owner can write, non-GET/POST 405, oversized body rejected, response never includes user emails.
- [ ] Back-compat: all existing `tests/ops-response-time.test.ts` cases pass unchanged; query-parameter override still works and is labelled.

Real-PG: migration applies twice cleanly; CHECKs reject bad rows (`end_minute <= start_minute`, weekday 7, `reduced` without times, `closed` with times); `ON DELETE CASCADE` removes windows and closures with their schedule; `service_role` can read/write and `anon`/`authenticated` cannot; unique version constraint with NULL channel behaves as designed.

Mutation proofs (suite must fail; record each): (1) ignore closures; (2) apply the first window to all weekdays; (3) use a fixed offset instead of the named zone (DST test fails); (4) make window end inclusive; (5) let a manager POST; (6) allow overlapping windows; (7) drop `effective_from` selection so the newest schedule is applied to old windows; (8) default to a built-in schedule when none exists (the "not configured" test must fail).

Also tsc, full vitest, build, real-PG results with counts.

## Security and privacy review

Required: follops-security.
- New write path to configuration: owner-only authorization verified server-side from the session and active profile, never from client claims; reject unknown fields; no mass assignment.
- The schedule changes SLA figures: every change is attributable (`created_by`, `created_at`); append-only history; consider logging a count-only audit line.
- Input hardening: IANA name is validated against a fixed set before use in `Intl`; names and notes length-capped and rendered as text only; date strings parsed strictly.
- No personal data stored. Staff names are not part of the schedule.
- Migration review: new tables RLS-enabled, no anon/authenticated grants.
- Not verified: hosted default privileges on new tables (Supabase can grant to `anon`/`authenticated` by default); the explicit `REVOKE` in the migration is required and must be checked by the real-PG test and, later, a read-only hosted privilege query.

## Dependencies and sequencing

1. #50 landed or stacked.
2. No code default of any hours; owner values entered through the endpoint only after owner approval, as a separate action.
3. Serialise with OPS-02 and OPS-04 as described in OPS-02 (recommended order 02, 04, 03).
4. Query-parameter timezone handling stays until the owner confirms the named timezone, then the report may warn when the override differs from the stored zone.

## Estimate

**L**: three tables, a timezone-correct arithmetic rewrite with DST edge cases, two endpoints with authorization, migration, extensive tests. About 3 to 4 implementation days plus QA and security review.

## Owner decisions needed

Q1, Q2, Q3, Q4 above; storage choice (three tables with history versus a single settings document); who edits; effective-date policy for past windows; whether `reduced` days exist; approval to apply the migration on hosted (separate); approval to enter the first schedule (separate, after the values are written down by the owner).

## Acceptance criteria

1. With no stored schedule and no override parameters, the report shows wall-clock figures and the note `business hours not configured`; no hours appear anywhere in code, migrations, tests as defaults, or docs as DHD values.
2. With a stored schedule, per-weekday windows, split shifts and closure dates change the business-hours figures as the unit tests specify.
3. A DST fixture zone produces correct elapsed business time across a spring-forward and a fall-back change.
4. The report names the schedule version and timezone it used; the four legacy parameters still work and are labelled as an override.
5. Only the owner can change configuration; changes are append-only and attributable.
6. All unit, real-PG, tsc, build checks pass; all mutations fail the suite; QA and security PASS recorded; existing #50 tests unchanged and green.

## Rollback

- Code: revert the PR; reports fall back to query parameters and wall-clock.
- Data: new tables stay; they are inert. Removing them (destructive) needs separate owner authorization.

## Release constraint

This is reporting configuration only. It must not delay, block or be bundled with any security release. If it conflicts with a security branch, the security branch wins and this one rebases. No merge, migration, deploy or entry of business values is authorized by this document.

## Repository Baseline (to be recorded by Lead during mandatory preflight)

- **Authoritative Git Root / origin/master SHA / Worktree / Branch / HEAD / Ahead-Behind / Preflight Verdict:** to be filled at assignment (see `docs/work-packets/TEMPLATE.md`). Planning read: master `e0c4c55`, #50 head `11c27a0`.

## Definition of Done

- [ ] All acceptance criteria met; verification counts recorded
- [ ] Mutation proofs recorded
- [ ] Independent QA PASS; security PASS
- [ ] `docs/context/` updated (FILE_MAP, CHANGELOG, TASK_BOARD, ARCHITECTURE for new tables), migration matrix row added
- [ ] `RESPONSE-TIME-OWNER-INPUTS.md` Q1 to Q4 status updated with the owner's recorded answers (not assumptions)

## Implementation Report

(To be filled by the implementation agent.)

## QA Review

(To be filled by an independent QA agent.)

## Security Review

(To be filled by the security agent.)
