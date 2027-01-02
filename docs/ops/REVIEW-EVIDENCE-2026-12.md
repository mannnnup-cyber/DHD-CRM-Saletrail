# Review evidence vs exact PR heads (2026-12-21)

All PRs are DRAFT and unmerged. "Reviewed at" is the exact commit an independent security or QA agent reviewed; reviewers never approved their own work. Heads were read from GitHub on 2026-12-21. Integration trial: `integration/2026-12b` at `ba886f0` (master + #37..#54, 1538 tests pass, 39 real-PG skipped in the normal run; PG suites ran separately: importer 13/13, automation 26/26; browser smoke with mocked API passed, see BROWSER-SMOKE note).

| PR | Current head | Security | QA | Delta after last full review |
|---|---|---|---|---|
| #37 docs | 085c8d6 | n/a | n/a | docs only |
| #38 studio | 960c060 | PASS @960c060 | PASS @960c060 | none |
| #39 cron lenient | 62ed97b | PASS @62ed97b | PASS @62ed97b | none |
| #40 importer | 6aaea3e | PASS @6aaea3e | PASS @6aaea3e | real-PG harness is an ancestor of head (verified) |
| #41 F4 contacts | 41487b4 | PASS @2e0e1c8 | PASS @2e0e1c8 | 2e0e1c8..41487b4 is one docs file (verified) |
| #42 cron strict | e4a2cd1 | PASS @e4a2cd1 | PASS @e4a2cd1 | none |
| #43 media attach | cede0ec | PASS @cede0ec | PASS @cede0ec | none |
| #44 api gating | e5d7b91 | PASS @e5d7b91 | PASS @e5d7b91 | none |
| #45 scraper SSRF | 49912c0 | PASS @49912c0 | PASS @49912c0 (first QA run 2026-12-21) | none |
| #46 analyze gate | cac83ed | PASS @cac83ed | PASS @cac83ed | none |
| #47 mediaProxy SSRF | a7c7db6 | PASS @ae4843a | PASS @ae4843a (disclosed regression R1) | ae4843a..a7c7db6 is one docs file (verified) |
| #48 device tokens | a514e5b | PASS @c7644b0; delta PASS 2026-12-21 | PASS @c7644b0 | delta reviewed by security only, not by QA; implementer reran 1222 tests |
| #49 run-now auth | ad277dc | PASS @ad277dc | PASS @ad277dc | none |
| #50 response time | 5d894a2 | PASS @5af6064 | PASS @5af6064; delta PASS 2026-12-21 | delta not re-reviewed by security (paging and truncation change, read-only) |
| #51 wa receipts | b964696 | PASS @b964696 | PASS @b964696 | none |
| #52 automation foundation | 950b300 | PASS @819bc01; delta PASS (caveats) 2026-12-21 | PASS @819bc01 | delta not re-reviewed by QA; implementer reran 689 + 26 real-PG |
| #53 attribution | 9a04ce8 | PASS @9a04ce8 | PASS @9a04ce8 | none |
| #54 AI drafts | 8322ce4 | PASS for merge with flag off @512202f; delta 512202f..8322ce4 PASS 2026-12-21; enabling still blocked by owner decisions | PASS @6f7f850 | QA not re-run on the later two fix rounds; implementer reran 730 tests |

## Open non-blocking findings from the 2026-12-21 reviews (not yet fixed; fixing changes reviewed heads)
- #45: no regression test for the 2001::/23 block (weakening it to /32 still passes); a response with no content-type is now rejected and the WP does not list that case.
- #48: `call_transcripts` read filters on call_id with `.single()`; duplicate call_id rows would turn a read into an error. Confirm uniqueness of call_id.
- #50: WP doc says 19 tests, suite has 22.
- #52: the outbox UPDATE guard does not compare rule_id, subject_id, subject_type on the cancel branch; DELETE/TRUNCATE and owner-role SQL bypass the guard (moot while no sender).
- #54: handle redaction misses handles after punctuation (`hi,@bob`); name redaction remains best-effort.
- #51 (earlier): `limit(1)` on non-unique provider_message_id; no logging on swallowed errors.

## Things no reviewer could verify
Live Supabase/RLS behaviour, hosted migration application, Evolution 2.3.7 payload shape, Vercel runtime behaviour (including `bodyParser:false` JSON handling in `api/recordings.ts`), Android builds (no SDK here).
