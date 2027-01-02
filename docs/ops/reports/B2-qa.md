# B2-rev QA report: security core stack (agent a74c1acc827b0361d; transcribed by orchestrator because the QA role has no write tool)

Verdict: **FAIL on packet accuracy (now corrected in PACKET-B2); code green at tips.**
Tips verified: #46 cac83ed, #48 d5455a7, #49 d3edf8f, #55 cd21b95 (all 8 heads match refs/pull/N/head and the packet).

- Code: tsc clean, build ok, 12 non-test api files at #46, #49, #55. Vitest passes: #46 1065; #48 1223; #49 1233 (+25 skipped); #55 1277 (+25 skipped). The 25 skipped are the real-PG suite.
- 1 HIGH: #46 is not an ancestor of #47/#48/#49/#55, so `crm?target=analyze` is anonymous at the #55 tip. Packet did not state the merge-order requirement. FIXED in packet (mandatory order: #46 before or with #47).
- 2 MEDIUM: #47 is based on 49912c0, not the #45 tip 667327b, so #45 is not carried by #47 and above; "#55 carries #41, #44-#49" was wrong. FIXED in packet.
- 3 LOW: packet counts included skipped tests (1248/1258/1302); actual passes 1223/1233/1277. FIXED.
- Versus previously reviewed heads (#48 bd8cce9, #49 ad277dc, #55 203bf47) the only non-doc differences are the repeatable migration (+103), its pg test (+227), and for #49/#55 device-token-auth.test.ts (+36) and the api/recordings.ts getTranscript change (benign, from #48 bd8cce9). docs/context at #55 tip has no conflict markers or duplicated sections. Flags, env var names and single-migration claims accurate.
