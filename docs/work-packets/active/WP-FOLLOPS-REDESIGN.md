# WP-FOLLOPS-REDESIGN

Status: Planned. Owner: frontend specialist; independent QA and security review required per phase. Owner-gated release.
Baseline: master @ 7d0ea266 (branch `wp/follops-redesign-phase0`).
Sources: `docs/context/BRAND.md`, `.claude/skills/interaction-design/SKILL.md`, 2026 UX research (Cluma CRM patterns, Glow CRM UX guide, Eleken CRM UX principles, fuselab dashboard design-system token architecture, dark-mode dashboard contrast rules).

## Goal

Apply the approved FollOps brand (`BRAND.md`: "Approved for future implementation") to the application UI via a token-based design system, plus the interaction rules in the interaction-design skill. This packet covers planning and Phase 0/1 only; each later phase is a separate packet.

## Findings driving this packet

- `src/index.css` contains only `@import "tailwindcss"` — no token layer. All colors are hardcoded Tailwind classes (`bg-gray-950`, `text-amber-500`, `border-gray-700`) scattered across 22 pages.
- The current UI does not match `BRAND.md`: brand specifies Navy `#123E6B` / Opportunity Gold `#F2B705` / Intelligence Blue `#2B72B8` with Montserrat headings + Inter body; the app renders generic gray surfaces with Tailwind amber accents.
- Visible branding remains "DHD SalesTrail" in `index.html` title, `Login.tsx`, `Documentation.tsx`, `CallLogs.tsx` copy, and `Reports.tsx` CSV filename.
- `BRAND.md` migration rule: visible product branding may become FollOps, but do NOT rename Git repositories, database tables, API routes, environment variables, Supabase/Vercel projects, or other technical identifiers.

## Design tokens (Phase 1 implementation)

Add to `src/index.css` using Tailwind 4 `@theme` so existing utility classes keep working:

```css
@import "tailwindcss";

@theme {
  /* Primitives — named for what they are */
  --color-navy: #123E6B;
  --color-navy-deep: #0C2B4B;
  --color-navy-ink: #081D33;
  --color-gold: #F2B705;
  --color-gold-soft: #FDD845;
  --color-iblue: #2B72B8;
  --color-surface-0: #081D33;
  --color-surface-1: #10294A;
  --color-surface-2: #16345C;
  --color-surface-3: #1C3F6E;
  --color-text-hi: #F4F7FB;
  --color-text-mid: #B9C6D6;
  --color-text-low: #7E90A6;
  --color-line: rgba(185,198,214,0.14);
  --color-ok: #34D399;
  --color-warn: #FBBF24;
  --color-danger: #F87171;
  --color-unknown: #94A3B8;

  --font-display: "Montserrat", system-ui, sans-serif;
  --font-body: "Inter", system-ui, sans-serif;

  --shadow-card: 0 1px 2px rgba(0,0,0,.35);
  --radius-card: 14px;
  --dur-motion: 150ms;
}
```

Contrast targets (dark-mode research rules): body text >=4.5:1 on surface-0/1; table body floor 13px with 1.5 line-height and 40px rows; badge text always carries its word, never color-only; `--color-unknown` used for no-data states, never `--color-ok`.

## Component rules

| Component | Rule |
|---|---|
| Cards | `surface-1` bg, `line` border, `radius-card`, `shadow-card`; one card answers one question |
| Tables | 13px body floor, `leading-relaxed`, 40px rows, sticky headers, hover = `surface-2` |
| Buttons | Primary = gold on `navy-ink` (single attention color); secondary = `surface-2` + `line` border; >=44px touch |
| Status | `ok/warn/danger/unknown` semantic tokens only |
| Motion | All route/menu transitions `--dur-motion` (<=150ms); nothing on hover intent |
| Brand surfaces | Login, Dashboard header, sidebar: navy gradient (`navy` to `navy-ink`); gold reserved for the primary next-action |
| Sidebar wordmark | "FollOps" with subtle "by Dirty Hand Designs" footer (per BRAND.md secondary-attribution rule) |

## Scope boundaries (BRAND.md migration rule)

In scope (visible branding only): `index.html` title, `Login.tsx` heading, `Documentation.tsx` copy, `CallLogs.tsx` empty-state copy, `Reports.tsx` CSV filename (`follops-sales-report-...`), sidebar wordmark, UI strings.

Out of scope — must NOT change: Git repos, database tables, API routes, env vars, Supabase/Vercel projects, localStorage keys (`dhd_auth`, `dhd_salestrail_state`, `dhd_crm_settings`, `dhd_last_sync` — renaming these logs users out and wipes saved state), companion app payload type (`dhd-crm-companion`), APK name, QR payload.

## Phases

| Phase | Scope | Risk | Gates |
|---|---|---|---|
| 0 (this branch) | This packet + interaction-design skill | None (docs only) | merge freely |
| 1 | Token layer in `src/index.css` + rebrand strings (`index.html`, Login, Documentation, CallLogs copy, Reports CSV) | Low — additive tokens; old classes keep working | type-check, build, full test suite, browser check 390x844 and 1366x768 |
| 2 | App shell restyle: Sidebar, top bar, Dashboard | Medium — every user sees it | QA + owner visual sign-off |
| 3 | Per-page conversion (Contacts, Pipeline, WhatsApp/Unified Inbox, tables) — one PR per 2–3 pages | Contained | per-PR QA |
| 4 | Accessibility pass (skill Rule 2: dropdowns, focus, 44px targets) + realtime polling to subscription swap | Independent value | separate packets |

## Acceptance criteria (Phase 1)

- [ ] Tokens render; existing `bg-gray-*` classes still function (no visual regression before Phase 2)
- [ ] `index.html` title reads "FollOps — Never Miss The Next Opportunity"
- [ ] Login heading, Documentation copy, CallLogs empty-state copy, Reports CSV filename updated
- [ ] No localStorage key, API route, env var, or repo name changed (diff audit)
- [ ] Full test suite, TypeScript, production build PASS
- [ ] Browser acceptance 390x844 and 1366x768 PASS
- [ ] Independent QA + security review (verify no auth-flow or credential-surface changes)

## Evidence limits

- This packet changes documentation only; no hosted change, no database schema, no provider interaction.
- Phase 1+ packets must carry their own impact analysis (GitNexus or manual caller inspection), per repo process.
- Dark-mode contrast guidance reflects general UX research (2026), not user testing with this team; owner may override token values after seeing Phase 2.
