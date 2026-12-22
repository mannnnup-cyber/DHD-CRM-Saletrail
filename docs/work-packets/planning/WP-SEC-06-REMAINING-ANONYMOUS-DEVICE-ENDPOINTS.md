# WP-SEC-06: remaining anonymous companion endpoints (PLANNED, not started)

Status: planning only. Follows WP-SEC-05 (PR #48), which gates `addGSMCall`, `addWhatsAppCall`, `getDeviceCommands`, `ackCommand` and `uploadRecording` with per-device tokens.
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
5. Update the companion patch (branches `feat/device-token-auth`) to send the token on `getForwardStatus`, `getInsights` and `sendForwardCommand`. This widens the set of calls that carry the token; the original patch did not send it on them. The companion branch has since been updated to send both `phone` and the token on `getForwardStatus` (and the token on `getInsights` and `sendForwardCommand`).
6. Tests: matrix per action (anonymous, rep, manager, device token matching phone, wrong phone, revoked token), 4+ mutation checks, no-new-api-file check (12 non-test api files held).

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
- Companion must send `Authorization: Bearer <device token>` on: `sendForwardCommand` (mandatory now), `getForwardStatus` (with a `phone` param; an unpatched companion sends neither and now gets 401), `getInsights` (needed before enforcement). Tests: `tests/device-endpoints-auth.test.ts`.

## Review fixes (2026-12-22)
- Target number validated whenever `command === 'forward_enable'` and whenever any command carries a target (e.g. `12+345*67#89` is 400). Non-scalar `devicePhone`/`command`/`targetNumber`/`simSlot`, non-object bodies and any repeated/array query parameter are 400 before the case body runs; token binding uses only validated scalar strings.
- `getGSMCalls` is explicitly session-only: anonymous (with or without `phone`/`rep`) is 401 in both enforcement modes.

## OPEN OWNER DECISION: premium-rate and international forwarding targets
The gate checks only the FORMAT of the target (7-15 digits). It does not restrict which numbers an authorised owner/manager or bound device may forward to, so a premium-rate or international number is accepted. No denylist has been invented. Options for the owner: (a) allowlist of permitted country prefixes; (b) deny device-issued `forward_enable` to non-local numbers while still allowing owner/manager sessions; (c) accept the current behaviour.

## Evidence labelling
`tests/device-endpoints-auth.test.ts` contains two different kinds of checks. "static guard" tests only pin the presence of source text and are NOT mutation evidence. The "behavioural mutation checks" suite loads 13 mutated copies of the gate and fails unless each mutant's observable outcomes differ from the real gate on a 70-call probe: this is the mutation evidence (13 mutants killed).
