---
name: interaction-design
description: Reusable UI/UX rules for FollOps CRM — continuity of place, accessible
  dropdowns/menus, honest upload/progress feedback, and never-lose-user-work.
  Apply when building or reviewing any screen, modal, menu, dropdown, or
  upload/flow in src/. Owned by the FRONTEND agent role.
---

# Interaction Design Skill — FollOps

## When to use

- Any new page, modal, drawer, dropdown, or menu in `src/pages/` or `src/components/`
- Any flow that moves the user between contexts (list → detail, card → page, menu open/close)
- Any file/media upload or long-running operation UI
- QA review of frontend work packets

## Rule 1 — Continuity of place ("nothing just appears")

- Navigations from a tappable element should visually originate from that element
  (shared-element / View Transitions where cheap; at minimum avoid hard cuts on
  primary flows).
- Menus and popovers position relative to, and point back to, their trigger.
- Back/close returns the user to exactly where they came from, scroll position preserved.

## Rule 2 — Dropdown and menu baseline

- Trigger: clear affordance, ≥44–48px touch target, visible focus state.
- Edge-flip: menus must not clip off-viewport (test at 390×844 mobile QA width).
- Full keyboard navigation: open/close, arrow keys, typeahead, Esc, focus trap +
  focus return on close.
- 10+ items → include search/filter.
- Open/close animation ≤150ms; no animation on hover intent.

## Rule 3 — Honest progress and uploads

- Never a bare spinner when duration is knowable: show percent or elapsed/remaining.
- Drop zones must give ≥3 feedback signals before drop (border, glow, copy change).
- Failure at any point must NEVER discard user work — inline retry keeps the payload
  staged; no start-over. (Already codified in F1 media work: uncertain responses are
  never auto-retried; users reconcile before retry.)
- Multi-file/multi-item operations: per-item progress and per-item retry; one
  failure never blocks the rest.
- A filename is not proof: show thumbnail/type/size of what was received.

## Rule 4 — Everything on screen came from somewhere

- New content entering a list animates in briefly; removal animates out; no layout
  jump without a transition (≤150–200ms).
- Loading, empty, error, and partial states are distinct and truthful — no fake data,
  no spinners over stale data pretending to be fresh.

## Non-goals (do not gold-plate)

- No marketing-style kinetic typography or heavy motion in an internal tool.
- Do not add animation to auth/security-critical flows without QA/security review.
- Do not introduce new animation libraries without lead approval (prefer CSS or
  existing deps).

## Acceptance checklist (per affected component)

- [ ] Touch target ≥44px, keyboard operable, Esc closes, focus returns
- [ ] No clipping at 390×844 and 1366×768
- [ ] Failure states preserve user input/work
- [ ] Progress is honest where duration is knowable
- [ ] Transitions ≤200ms and consistent with BRAND.md typography/colors
