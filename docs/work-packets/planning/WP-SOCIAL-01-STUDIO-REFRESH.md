# WP-SOCIAL-01 — Content Studio refresh onto current master

## Metadata

- **Work Packet ID:** `WP-SOCIAL-01`
- **Title:** Content Studio refresh onto current master (no release)
- **Status:** `Planned` — awaiting Principal Architect / owner approval to start
- **Priority:** `P1`
- **Owner:** Principal Architect (scope); follops-lead (orchestration)
- **Assigned Agent(s):** follops-integrations (implementation), follops-qa, follops-security (mandatory: credentials, privileged server operations, external integration, Supabase/RLS migration)
- **Dependencies:** None

## Objective

Make the existing, reviewed BrightBean Content Studio (BB-01..BB-07) available on a branch based on current master so the importer, staging and attribution packets can build on it. Nothing is released, migrated or enabled.

## Business Background

The social plan (`docs/DHD-Social-Media-Master-Plan.md`) needs operational publishing, approval, import, campaign planning and attribution. The publishing core already exists with approval snapshots, per-destination idempotent claims and uncertain-outcome handling, but sits 65 commits behind master with no PR to master. Re-building it would duplicate reviewed work; leaving it stranded blocks every later social packet.

## Current State

- `feat/brightbean-content-studio` (BB-01..BB-08): 9 commits; BB-08 is docs recording a blocked backup safeguard.
- A discarded trial applied BB-01..BB-07 to master `e0c4c55`: source applied without conflicts; conflicts only in `docs/context/{ARCHITECTURE,CHANGELOG,FILE_MAP,PROJECT_BRIEF,TASK_BOARD}.md` and `vercel.json`; `tsc` clean; 70 publishing/social tests pass in the trial (the branch's own reports: 244 total, 54 in the BB-08 focused run); full suite 692/701 with 9 environmental failures in `tests/settings-scope.test.ts` (needs full git history).
- Hosted database has none of the 13 tables or 6 functions (read-only catalog, 2026-11-02; not re-verified).
- 12 `api/*.ts` entry points; Studio dispatches inside `api/social.ts` via `module=publishing`.

## Scope

In scope:
- [ ] Branch `feat/content-studio-refresh` from current master; one implementation agent
- [ ] Cherry-pick source, tests and migration of BB-01..BB-07 (`d38b7e7`, `6ac7bac`, `ca8d86d`, `40429fc`, `3bbeb8a`, `c38d741`, `7315ec2`); resolve docs conflicts by hand-merging, not overwriting
- [ ] Truthful not-initialized state in the Studio when tables are absent; no writes
- [ ] Update `docs/context/` (ARCHITECTURE, FILE_MAP, TASK_BOARD, CHANGELOG, MILESTONES) and the Studio delivery doc to the refreshed commit
- [ ] Decide and document migration timestamp handling relative to `20261021172932_whatsapp_inbox_read_state.sql`
- [ ] Draft PR to master; no merge

Out of Scope:
- [ ] Importer (WP-SOCIAL-02), hosted migration, backup, staging, live publishing (WP-SOCIAL-03)
- [ ] BB-08 docs, the feature-branch `vercel.json` guard, pilot content (PR #15)
- [ ] Any change to Social Inbox behavior, WhatsApp, email, contacts or WooCommerce
- [ ] Dependency upgrades beyond the Studio's exact pins (`pngjs@7.0.0`, `jpeg-js@0.4.4`, dev `@electric-sql/pglite@0.5.10`)

## Functional Requirements

1. Studio behavior is identical to the reviewed branch: owner-only approval and scheduling, manager prepare/submit/verify, revision invalidation on any edit, per-destination claims, no automatic retry of uncertain writes.
2. `SOCIAL_PUBLISHING_WRITES_ENABLED` and `SOCIAL_AI_ENABLED` remain default off.
3. When the database objects are absent the route reports readiness failure clearly and creates nothing.

## UX Requirements

- [ ] Existing navigation retained; Studio visible to owner/manager only
- [ ] Not-ready state is visible text, not a tooltip; follows `.claude/skills/interaction-design`
- [ ] Rebrand tokens from #28/#29 applied where Studio components use fixed colors

## Technical Constraints

- [ ] No new `api/*.ts` file (project has twelve entry points; platform limit unconfirmed, treated as a working constraint)
- [ ] No `supabase.from()` in page components
- [ ] New code uses `SUPABASE_SECRET_KEY` only, never the legacy service-role key
- [ ] Migration file is added to the repository but never applied by this packet
- [ ] Run `gitnexus_impact` on touched existing symbols (`api/social.ts` handler, `App.tsx` routes, `Sidebar.tsx`); report risk; use `git diff/status` scope verification if `detect_changes` is unavailable

## Security Constraints

- [ ] Fresh JWT and active canonical role on every action; workspace and account scope enforced server-side
- [ ] No credentials in code, logs, docs or tests; provider responses bounded and projected
- [ ] No hosted, provider or configuration change
- [ ] `tests/settings-scope.test.ts` baseline preserved (SECURITY-001A/B controls untouched)

## Expected Files / Modules

- `api/social.ts` — publishing dispatch (+2 lines)
- `src/lib/publishing/*`, `src/pages/ContentStudio.tsx`, `src/components/{PublishingCalendar,ContentPlanning,PublishingAnalytics,PublishingPreview}.tsx`
- `src/App.tsx`, `src/components/Sidebar.tsx` — route and nav
- `supabase/migrations/20261018000100_brightbean_content_studio.sql` — authored, not applied
- `tests/publishing-*.test.ts*`, `tests/social-runtime.test.ts`
- `package.json`, `package-lock.json` — Studio pins only

## Testing Requirements

- [ ] Full suite, type-check and build in an environment with full git history
- [ ] Publishing SQL tests on real PostgreSQL (PGlite): grants, RLS metadata, duplicate claims, token fencing, manager denial, revision invalidation
- [ ] Social Inbox tests unchanged and passing
- [ ] Not-ready state test with absent tables
- [ ] Native emitted-module startup test still reaches the authentication guard
- Build verification (`npm run build`)

## Acceptance Criteria

1. Branch applies to current master with all Studio source, tests and migration present and no behavior change from the reviewed branch.
2. Type-check, build and full suite pass; the only tolerated failures are none (the settings-scope history dependency must pass in a full clone).
3. With the database absent, the Studio performs no writes and says why.
4. Independent QA and security review pass on the exact final commit.
5. No regressions in Social Inbox, WhatsApp, email, contacts, WooCommerce.

## Rollback

- [ ] Abandon the branch; nothing is merged, migrated or enabled
- [ ] If later merged: disable both gates, restore the prior application commit; additive tables and audit history are preserved; inspect any known BrightBean schedules separately

## Repository Baseline (recorded by Lead during mandatory preflight)

- **Authoritative Git Root:** `<to be recorded at start>`
- **Baseline origin/master SHA:** `e0c4c550cc4f33248f2ccd9cf492a0356deff13c` (planning baseline; re-verify at start)
- **Worktree / Branch / HEAD / Ahead-Behind / Nested Repo:** `<to be recorded at start>`
- **Preflight Verdict:** `<pending>`

## Definition of Done

- [ ] All acceptance criteria met
- [ ] Build passes
- [ ] Type checks pass
- [ ] QA review complete
- [ ] Security review complete
- [ ] Documentation updated
- [ ] CHANGELOG.md entry added
- [ ] FILE_MAP.md updated
- [ ] TASK_BOARD.md status updated

## Owner Decisions

- Approve starting the packet.
- Merge timing is a separate decision; merging deploys to production (AGENTS.md rule 5). Recommended: keep the PR draft until WP-SOCIAL-03 staging is authorized.

## Implementation Report

(To be filled by implementation agent upon completion)

## QA Review

(To be filled by QA agent)

## Security Review

(To be filled by Security agent)
