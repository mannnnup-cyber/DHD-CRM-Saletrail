# WP-SEC-06: remaining anonymous companion endpoints (IMPLEMENTED-pending-review)

Status: IMPLEMENTED locally on branch `feat/device-endpoints` (based on PR #49 head ad277dc). Not merged, deployed or enabled; Security + QA review pending. Companion app patched separately. Follows WP-SEC-05 (PR #48), which gates `addGSMCall`, `addWhatsAppCall`, `getDeviceCommands`, `ackCommand` and `uploadRecording` with per-device tokens.

## Problem
Four actions in `api/whatsapp.ts` are still reachable with no credentials:

| Action | Risk | Callers found in code |
|---|---|---|
| `sendForwardCommand` (POST) | Creates a call-forwarding command that a phone later executes; anyone who can reach the URL can steer a phone's call forwarding | Settings.tsx (web, session available); companion `src/App.vue` (no credential) |
| `getForwardStatus` | Leaks forwarding state and device phone numbers | Settings.tsx (web); companion `useForwarding.ts` (no credential) |
| `getGSMCalls` | Bulk read of call logs (customer phone numbers, durations, reps) | CallLogs.tsx (web, session available) |
| `getInsights` | Reads per-phone call insights | companion `src/App.vue` (no credential) |

Note: the web pages that call these have a logged-in user and can send `authHeaders()`. The companion app calls three of them from its WebView without any credential, so gating them breaks the companion until it carries a token.

## Proposed approach (needs owner approval before implementation)
1. Split by caller. Web-only reads and writes (`getGSMCalls`, and `sendForwardCommand` when issued from Settings) require an owner/manager session via the canonical `authenticateRequest` (`src/lib/api-auth.ts`, PR #44). Reps see only their own phone's rows.
2. Companion-originated calls (`getForwardStatus`, `getInsights`, and companion `sendForwardCommand`) accept either a valid session or a valid per-device token bound to the same phone, using `src/lib/device-auth.ts` (PR #48). Token phone must match the `phone` parameter.
3. Reuse `DEVICE_TOKEN_ENFORCE` semantics: bad or revoked credential always 401; missing credential allowed and logged until the owner enables enforcement.
4. `sendForwardCommand` should additionally validate the target number format and be limited to owner/manager regardless of enforcement mode (it is the one action that changes phone behaviour); log who issued it.
5. Update the companion patch (branches `feat/device-token-auth`) to send the token on `getForwardStatus`, `getInsights` and `sendForwardCommand`. This widens the set of calls that carry the token; the current patch deliberately does not send it on them.
6. Tests: matrix per action (anonymous, rep, manager, device token matching phone, wrong phone, revoked token), 4+ mutation checks, no-new-api-file check (12 held).

## Dependencies and ordering
Depends on PR #44 (`api-auth.ts`) and PR #48 (`device-auth.ts`). Must ship before or together with `DEVICE_TOKEN_ENFORCE=true`, otherwise the forwarding controls stay open.

## Owner decisions
- Who may issue forwarding commands (owner only, or owner and manager).
- Whether reps may view their own call logs in the web app.
- Rollout: phones need the updated companion app before enforcement.

## Verification boundary
Development verification can be done with fakes and PGlite. Live acceptance (real phones, real forwarding) is owner-gated and must not be performed by development agents.

## Implementation and decisions (2026-12-21)
Gate: `src/lib/device-endpoint-auth.ts`, called once at the top of `api/whatsapp.ts` (case bodies untouched; no new api file). Owner policy applied: forwarding changes restricted to owners/managers or explicitly authorised devices.
- `sendForwardCommand`: owner/manager session, OR valid device token bound to the target `devicePhone`. Never anonymous, even with `DEVICE_TOKEN_ENFORCE` off (401). Rep 403. Unbound token 403. Target number must match `+?7-15 digits` after stripping spaces/dashes/parens (no USSD). `created_by` is now the server-verified email (session) or `device:<token id>`; the spoofable `x-user-email` header is overwritten. Logs `user=<id>` or `device=<id>`, no PII.
- `getForwardStatus`, `getInsights`: session (any active role; reps limited to phones of their own `devices` rows; forward status response filtered) OR device token bound to the `phone` param (forward status filtered to that phone). Anonymous: tolerated ONLY while enforcement is off AND a `phone` param is present and no Authorization header (counted in logs; forward status filtered to that phone); 401 when `DEVICE_TOKEN_ENFORCE=true` or no phone.
- `getGSMCalls`: session only, anonymous and device tokens always 401. Reps forced to their own `rep_phone` (403 if no device); owner/manager unrestricted.
- Bad/revoked credential 401; wrong-phone token 403.
- Companion must send `Authorization: Bearer <device token>` on: `sendForwardCommand` (mandatory now), `getForwardStatus` (mandatory now unless it adds a `phone` param; it currently sends none, so it gets 401), `getInsights` (needed before enforcement). Tests: `tests/device-endpoints-auth.test.ts`.
