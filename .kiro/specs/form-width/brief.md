# Brief: form-width

## Problem

The panel refuses to use the terminal it is given. `render(width)` clamps the
host-provided component width at 120 columns, so on a wide terminal the form
renders as a 120-column block with a large dead zone to its right, and every long
prompt, description and option label wraps far earlier than it needs to.

The user-visible symptom is measured, not inferred: `npm run preview -- --width 200
--scenario options` prints a rule and panel 120 columns wide inside a 200-column
harness. A prompt that would fit on one line at 200 columns is broken across two
or three lines at 120.

## Current State

- `form.ts:892` — `const maxW = Math.min(width, 120);` is the only thing standing
  between the host width and the layout. `maxW` feeds **every** region: title,
  description, tab bar, prompt, option rows, editor block, review body, required
  warning, footer hints — and both full-width rules (`form.ts:972`, `form.ts:994`
  use `"─".repeat(maxW)`).
- The host already passes the real component width, and the render cache is keyed
  on `(width, rows)` (`form.ts:889`), so a wider width is not a cache hazard.
- `__tests__/wrapping.test.ts:56,57,119,120` — the "never overflows" assertions
  bound every line at `Math.min(w, 120)`, so the suite currently encodes the cap
  as expected behaviour while `WIDTHS` (`wrapping.test.ts:33`,
  `viewport.test.ts:28,498`) already includes `200`.
- Wrapping is already width-generic: every text region goes through
  `wrapTextWithAnsi` via `wrapText` / `wrapIndented` / `wrapHanging`
  (`form.ts:86,94,104`), so a wider `maxW` inherits the never-truncate contract
  without new code.
- Remaining `120` literals are unrelated defaults: `__tests__/support.ts:81`
  (stub `terminal.columns`) and `scripts/preview.ts:22` (preview terminal stub).
  `viewport.test.ts`'s width matrix is deliberate coverage, not a cap.
- `.kiro/specs/form-viewport` deliberately does **not** own width: it bounds frame
  *height*, its brief calls `maxW = Math.min(width, 120)` "a width cap only", and
  its only width requirement is to preserve wrapping at narrow widths
  (requirements.md, Requirement 3.4). No existing spec owns the width contract.

## Desired Outcome

The panel fills the terminal it is given:

- `render(w)` emits no line wider than `w` visible columns, at every tested width
  including those above 120, and at least one line is wider than 120 where the
  content allows it (the rules alone are enough).
- The 120 ceiling is gone from production code. No unexplained magic width
  replaces it.
- Never-truncate still holds at full width: long unbreakable words still break,
  CJK still measures correctly, nothing is clipped or ellipsized.
- Height, chrome-drop order, windowing, paging and indicator invariants are
  untouched: `npm test` and `npm run typecheck` stay green.
- A wide form is verified twice — `npm run preview -- --width 200` for the frame,
  and a live `pi -e ./index.ts` session for real host dispatch.

## Approach

**Chosen: drop the ceiling — `const maxW = Math.max(1, width)`.**

One line. The terminal width is the natural maximum: the host passes it, pi's own
components render at it, and `wrapTextWithAnsi` already makes any width safe. The
`Math.max(1, …)` floor mirrors the existing guard style (`wrapText` uses
`Math.max(1, maxWidth)`) so a degenerate zero width cannot reach the layout.

Rejected alternatives:

- **Raise the cap to a tuned constant (e.g. 240).** Keeps an unexplained number,
  just moves the dead zone to a different terminal size. Nothing measured argues
  for a specific value; the issue's notes explicitly reject an unjustified bound.
- **Hybrid: full-width geometry, capped text regions.** Two widths to reason
  about, and the "never truncate" story gets murkier — a 200-column option row
  that wraps its label at 120 looks like clipping next to a 200-column rule. Worth
  considering only if an ultra-wide readability limit is ever wanted, and that
  would be its own spec with measurements.

## Scope

- **In**:
  - `form.ts` — remove the 120 ceiling from `maxW`; keep the `≥ 1` floor.
  - `__tests__/wrapping.test.ts` — overflow bounds become `w` (drop `Math.min(w, 120)`)
    so the assertion tests the real contract, including at `w = 200`.
  - New coverage that pins the width contract: no line exceeds `w` across the
    existing matrix **and** at least one line exceeds 120 at `w = 200`, so the
    cap cannot silently return.
  - `AGENTS.md` — record the width contract in the behavioral-contracts list next
    to the frame-height contract.
  - `CHANGELOG.md` — Unreleased/patch entry.
  - Verification evidence: `npm run preview -- --width 200`, and a live pi session
    following the AGENTS.md override recipe.
- **Out**:
  - Any change to the height budget, chrome drop order, windowing, paging,
    wrap-around, or the `(n-m of N)` indicator (`form-viewport` owns those).
  - Re-wrapping policy, indentation, or visual design of any region.
  - Focused-row highlight spanning the full width — that is AUQ-8, which lands
    after this.
  - `schema.ts`, `state.ts`, `dialog.ts`, tool result formatting, blocked-status
    reporting, fallback dialogs.
  - `__tests__/support.ts` and `scripts/preview.ts` `columns: 120` stubs — they
    set the terminal's reported columns, not the panel's cap.

## Boundary Candidates

- **The ceiling decision** — what `maxW` is derived from, and the floor that keeps
  it total. Where a future readability limit would live, if ever wanted.
- **The width invariant** — the test that says "no line exceeds `w`, and a wide
  panel is actually wide", replacing the cap-shaped assertion.
- **Documented contract** — the AGENTS.md line that makes full-width rendering a
  contract rather than an emergent property.

## Out of Boundary

- Truncation — never returns in any form; the never-truncate contract is
  unchanged and non-negotiable.
- Maximum-line-length readability limits on ultra-wide terminals. Explicitly not
  in this spec; the issue notes say such a bound needs its own measured
  justification.
- Horizontal scrolling, or collapsing the panel to a two-column layout on wide
  terminals.
- Coping with hosts that pass a width larger than the real terminal — the host
  owns that number.

## Upstream / Downstream

- **Upstream**: `form.ts`'s existing `render(width)` surface and pi-tui's
  `wrapTextWithAnsi` / `visibleWidth`. The host (`pi-coding-agent`) supplies
  `width` on every render.
- **Downstream**: AUQ-8 (full-width focused-row highlight) is the natural
  follow-on — the highlight can only span the terminal once the panel does.
  `AGENTS.md`'s contract list is consumed by future contributors and agents.

## Existing Spec Touchpoints

- **Extends**: none. This is a new boundary.
- **Adjacent**: `.kiro/specs/form-viewport` — same `render(width)` entry point, but
  height-only; this spec must not alter the budget, drop order, windowing, paging
  bindings, or indicator, and `viewport.test.ts` must stay green.
  `.kiro/specs/blocked-status` — same mount/render surface; the mount callback,
  OSC 7501 report, `herdr:blocked` announcement and message precedence are
  untouched.

## Constraints

- TypeScript strict, ESM, `NodeNext`. No `any` on public surfaces.
- Only `form.ts` / `dialog.ts` may import `@earendil-works/pi-tui`; `schema.ts`
  and `state.ts` stay TUI-free.
- Never truncate. All measurement goes through `wrapTextWithAnsi` /
  `visibleWidth`; no ellipsis, ever.
- The frame must stay bounded by `rows - 1` at every width — a wider panel must
  not cost height accommodation (`wrapping.test.ts` already asserts both
  together at `rows = 24`).
- A fresh worktree has no `node_modules`; run `npm ci` before `npm test`,
  `npm run typecheck` or `npm run preview`.
- Live verification must not reuse the parent session. Use the AGENTS.md recipe:

  ```bash
  env -u PI_SESSION_ID -u PI_SESSION_FILE -u PI_CODING_AGENT \
    pi --agent-dir ~/.pi/agent-dev --session-dir ~/.pi/sessions-dev -e ./index.ts
  ```

  and have the model echo the answer object, since the panel only renders the
  result. The proof of a full-width form is the frame, not a `/tools` listing.
