# Design Document

## Overview

This feature makes the Ask User Question panel render at the width the host gives
it, instead of clamping itself to 120 columns. On a wide terminal the panel
currently occupies a 120-column block and wraps long prompts, descriptions and
option labels far earlier than the available space requires; the fix removes that
ceiling so every region — rules, chrome, option rows, editor, review body, footer —
uses the full width.

**Purpose**: Give the user the horizontal space the terminal actually has, and stop
the panel from looking broken beside the host's own full-width rendering.
**Users**: Anyone answering questions in an interactive `pi` session, especially on
terminals wider than 120 columns.
**Impact**: The panel's layout width is derived from the host with no internal
maximum. Height budgeting, vertical windowing, paging, navigation, status reporting
and result formatting are untouched.

### Goals

- `maxW` is derived from the host-provided width with a `≥ 1` floor and no ceiling.
- Every rendered line stays within that width, at every tested width including
  200 columns, and a 200-column panel visibly exceeds 120 columns.
- The width contract is expressed as a two-sided test and documented in `AGENTS.md`
  so a re-introduced cap fails the suite instead of sliding through.
- `npm test` and `npm run typecheck` stay green, `viewport.test.ts` unchanged;
  `npm run preview -- --width 200` and a live `pi -e ./index.ts` session confirm the
  frame.

### Non-Goals

- Any readability limit on ultra-wide terminals. Removing an unjustified bound and
  replacing it with another one is not progress.
- Any change to height budgeting, chrome drop order, line-space windowing, paging,
  jump, wrap-around, or the `(n-m of N)` indicator — `form-viewport` owns those.
- Full-width focused-row highlight (AUQ-8), horizontal scrolling, collapsing to a
  multi-column layout, or re-wrapping policy for any region.
- `schema.ts`, `state.ts`, `dialog.ts`, tool result formatting, blocked-status
  reporting, fallback `select` / `input` dialogs.
- The `terminal.columns: 120` stubs in `__tests__/support.ts` and
  `scripts/preview.ts`; they set what the terminal *reports*, not the panel's cap.

## Boundary Commitments

### This Spec Owns

- **The layout width derivation**: the single place in `form.ts` where the panel
  decides how wide it may render, and its totality (a `≥ 1` floor).
- **The width invariant**: the test that no rendered line exceeds the given width
  at any width, plus the assertion that a wide render is actually wide.
- **The documented width contract**: the `AGENTS.md` bullet that makes full-width
  rendering a contract rather than an emergent property, and the `CHANGELOG.md`
  entry describing the user-visible change.

### Out of Boundary

- Height budget (`rows - 1`), chrome drop order, body windowing, scroll offset,
  page/jump bindings, the visible-range indicator — owned by `.kiro/specs/form-viewport`.
- Mount-time blocked-status reporting — owned by `.kiro/specs/blocked-status`.
- Required-answer enforcement — owned by `.kiro/specs/required-enforcement`.
- Focused-row highlight width (AUQ-8) and any ultra-wide readability policy.
- Anything the host does with the panel's lines after `render` returns.

### Allowed Dependencies

- The host-supplied `render(width: number)` argument (upstream contract, must not
  be re-derived from `tui.terminal.columns`).
- `@earendil-works/pi-tui` — `wrapTextWithAnsi` and `visibleWidth`, reached through
  `form.ts`'s existing `wrapText` / `wrapIndented` / `wrapHanging` helpers. Only
  `form.ts` and `dialog.ts` may import this package.
- `tui.terminal.rows` for the height budget — read, never modified by this spec.
- Node's built-in `node:test` via the existing `support.ts` harness.

### Revalidation Triggers

- Any change to the `render(width)` contract, or to how the host computes the
  component width.
- Any change to `wrapTextWithAnsi` / `visibleWidth` measurement semantics (CJK,
  ANSI, wide glyphs).
- A future introduction of a maximum width, a readability bound, or a two-width
  layout — that would supersede this spec.
- A change to the top/bottom rule emission (the only lines that fill the full
  width deterministically).
- Changes to `form-viewport`'s budget arithmetic, since the width invariant is
  asserted alongside the height bound at `rows = 24`.

## Architecture

### Existing Architecture Analysis

- `form.ts` owns the whole panel: `render(width)` reads the terminal height,
  builds chrome (`title`, `description`, `tabs`, `prompt`), builds the body via
  `optionsLayout` / `textLayout` / `reviewLayout`, and assembles a bounded frame.
- A single local `maxW` is threaded into every region builder; the helpers
  (`wrapText:86`, `wrapIndented:94`, `wrapHanging:104`, `rowLines:627`,
  `optionsLayout:647`, `textLayout:714`, `reviewLayout:721`, `tabLines:766`,
  `promptLines`) subtract their own indent or prefix and floor at 1, so they are
  already width-generic.
- The render cache is keyed on `(width, rows)` (`form.ts:889`), so a width change
  rebuilds the frame; no cache work is required.
- Layering is load-bearing: `schema.ts` and `state.ts` stay TUI-free, so the width
  decision must live in `form.ts` and nowhere else.

### Architecture Pattern & Boundary Map

No new components. The change is a single derivation point feeding an unchanged
pipeline:

```mermaid
flowchart LR
    Host["Host render(width)"] --> MaxW["maxW derivation<br/>(form.ts) — ceiling removed"]
    MaxW --> Chrome["Chrome builders<br/>title · description · tabs · prompt"]
    MaxW --> Body["Body builders<br/>options · text · review"]
    MaxW --> Footer["Footer + required band"]
    MaxW --> Rules["Top / bottom rules<br/>'─'.repeat(maxW)"]
    Chrome --> Frame["Frame assembly<br/>budget = rows - 1"]
    Body --> Frame
    Footer --> Frame
    Rules --> Frame
    Frame --> Out["string[] at most `width` columns per line"]
```

**Architecture Integration**:
- Selected pattern: keep the existing single-width-parameter render pipeline; change
  only the argument. No new module, no new interface.
- Domain boundaries: width derivation stays in `form.ts`; `state.ts` / `schema.ts`
  remain TUI-free, so nothing about width leaks into form state.
- Existing patterns preserved: never-truncate via `wrapTextWithAnsi`;
  height budget via `rows - 1`; keybindings via `KeybindingsManager`.
- New components rationale: none — the design deliberately adds no abstraction for
  a one-line change.
- Steering compliance: the repo has no `.kiro/steering/` documents; `AGENTS.md`
  supplies the contracts, layering rules and test commands this design follows.

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Runtime | Node + `tsx` (dev) | Runs the suite and the preview | No build step; `pi` loads `./index.ts` directly |
| UI library | `@earendil-works/pi-tui` (peer `*`, dev `^1.8.0`) | `wrapTextWithAnsi`, `visibleWidth`, terminal height | Sole measurement path; no new API used |
| Language | TypeScript strict, ESM, `NodeNext` | Source + tests | No `any` on public surfaces |
| Tests | `node:test` via `tsx --test` | Width invariant + existing matrices | `__tests__/support.ts` mounts the panel at any height |

## File Structure Plan

### Directory Structure

```
.kiro/specs/form-width/     # This spec (brief, requirements, research, design, tasks)
form.ts                     # Panel renderer — width derivation lives here
__tests__/
├── wrapping.test.ts        # Never-truncate + width invariant assertions
├── viewport.test.ts        # Height-bound matrix at every width (must stay green, unedited)
└── support.ts              # mountForm() harness (unchanged)
scripts/preview.ts          # Frame preview at a chosen width (unchanged)
AGENTS.md                   # Behavioural contracts list gains the width contract
CHANGELOG.md                # Unreleased → patch entry
```

### Modified Files

- `form.ts` — the `render(width)` width derivation becomes
  `Math.max(1, width)`; no other change in this file.
- `__tests__/wrapping.test.ts` — four overflow bounds change from
  `Math.min(w, 120)` to `w` (lines 56, 57, 119, 120); one new test asserts the
  two-sided width contract at `w = 200`.
- `AGENTS.md` — one bullet in the "Behavioral contracts" list stating the panel
  renders at the host-provided width and no line exceeds it.
- `CHANGELOG.md` — one Unreleased/patch bullet describing the full-width panel.

Files deliberately **not** modified: `__tests__/viewport.test.ts` (its width matrix
becomes a real test of the new behaviour without edits — strong evidence the height
contract survives), `__tests__/support.ts`, `scripts/preview.ts`, `index.ts`,
`state.ts`, `schema.ts`, `dialog.ts`.

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | Frame and every region render at the host width | `maxW` derivation in `form.ts` | `render(width)` | Render |
| 1.2 | No internal maximum smaller than the provided width | `maxW` derivation | `render(width)` | Render |
| 1.3 | Widths > 120 extend rule and content regions | `maxW` derivation, rule emission, region builders | `render(width)` | Render |
| 1.4 | A wider host width redraws at the new width | `maxW` derivation + `(width, rows)` cache key | `render(width)` | Render |
| 1.5 | Non-positive width still yields a bounded frame | `maxW` `≥ 1` floor | `render(width)` | Render |
| 2.1 | No line exceeds the provided width, any width | Region builders + `wrapTextWithAnsi`; width invariant test | `render(width)` | Render |
| 2.2 | At w > 120 at least one line exceeds 120 | Rule emission; width invariant test | `render(width)` | Render |
| 2.3 | All text still rendered in full | `wrapText`/`wrapIndented`/`wrapHanging`; existing wrapping tests | — | Render |
| 2.4 | No ellipsis at any width | `wrapTextWithAnsi` path; existing assertions | — | Render |
| 2.5 | Over-long word breaks instead of clipping | `wrapText`; existing `UNBREAKABLE` case | — | Render |
| 2.6 | CJK measured correctly at any width | `visibleWidth`; existing `CJK` cases | — | Render |
| 3.1 | Frame still bounded by `rows - 1` at any width | Frame assembly budget; `viewport.test.ts` | `render(width)` | Render |
| 3.2 | Re-wrapping re-budgets against height | `(width, rows)` cache key + budget computed per render | `render(width)` | Render |
| 3.3 | Paging, jump, wrap-around, indicator unchanged | Unedited navigation and windowing code; `viewport.test.ts` | — | Render |
| 3.4 | Pinned regions still dropped whole, in order | Unedited chrome fitting code | — | Render |
| 3.5 | Blocked-status reports unchanged | Unedited mount callback; `blocked-*.test.ts` | `runTuiForm` mount callback | Mount |
| 4.1 | Width contract recorded in agent docs | `AGENTS.md` | — | — |
| 4.2 | Change recorded in the changelog | `CHANGELOG.md` | — | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| Width derivation (`form.ts`) | Panel render | Derive the layout width from the host with a `≥ 1` floor and no ceiling | 1.1–1.5, 2.1, 3.2 | `render(width)` (P0), `tui.terminal.rows` (P1) | State (local) |
| Region builders (`form.ts`) | Panel render | Wrap and lay out every region against `maxW` | 2.1, 2.3–2.6, 3.4 | `wrapTextWithAnsi` (P0) | — |
| Width invariant tests (`__tests__/wrapping.test.ts`) | Test harness | Bound every line by `w` and assert a wide render is wide | 2.1, 2.2, 1.3 | `mountForm` (P0), `visibleWidth` (P0) | — |
| Height regression matrix (`__tests__/viewport.test.ts`) | Test harness | Keep every height/navigation invariant green at 20…200 columns, unedited | 3.1, 3.3, 3.4 | `mountForm` (P0) | — |
| Docs (`AGENTS.md`, `CHANGELOG.md`) | Documentation | Record the contract and the user-visible change | 4.1, 4.2 | — | — |

Only the width derivation introduces a decision; the rest is a regression surface.
No detailed component blocks are needed beyond the notes below.

### Panel render

#### Width derivation

| Field | Detail |
|-------|--------|
| Intent | Turn the host's component width into the one number every region is laid out against |
| Requirements | 1.1, 1.2, 1.3, 1.4, 1.5, 2.1 |

**Responsibilities & Constraints**
- Sole owner of the layout width. It must not consult `tui.terminal.columns`, and
  must not introduce a second width.
- Total for degenerate input: width ≤ 0 yields `1`, so no arithmetic downstream sees
  a non-positive budget.
- The value must remain a pure local derivation inside `render`, so the
  `(width, rows)` cache key stays authoritative and `state.ts` stays TUI-free.

**Dependencies**
- Inbound: host `render(width)` — the component width (Criticality P0).
- Outbound: chrome builders, `optionsLayout` / `textLayout` / `reviewLayout`,
  footer, rule emission — all already take `maxW` (P0).
- External: `@earendil-works/pi-tui` `wrapTextWithAnsi` — wrapping and measurement,
  reached via existing helpers (P0).

**Contracts**: State [x] — local render-scope value; no persistence, no interface
change.

**Implementation Notes**
- Integration: replace the capped expression with `Math.max(1, width)`. Keep the
  surrounding comment honest — the note about a "width cap" no longer applies; the
  floor is about totality, not readability.
- Validation: `npx tsc --noEmit` (strict), plus the width invariant test.
- Risks: a future contributor reintroducing a ceiling; mitigated by the two-sided
  test and the `AGENTS.md` contract bullet.

#### Region builders and frame assembly (unchanged)

- `wrapIndented` / `wrapHanging` / `wrapText` subtract their indent or prefix and
  floor at 1 — already width-generic, no edit.
- Rules are emitted at exactly `maxW` (`"─".repeat(maxW)`), which is what makes the
  "at least one line wider than 120" assertion satisfiable by geometry alone.
- `editor.render(maxW - 6)` / `editor.render(maxW - 4)` keep their existing shape;
  small-width behaviour is unchanged because the old expression was already
  `width` for every width at or below 120.
- Height budgeting, chrome dropping, windowing, and the indicator are untouched.

## Error Handling

- **Non-positive width**: the `≥ 1` floor keeps the frame total; no throw, no
  empty array. Covered by Requirement 1.5.
- **Width larger than the physical terminal**: not detectable by the panel and not
  its responsibility — the host supplies the number; the panel only guarantees it
  never exceeds it.
- **Errors in the width invariant test**: a failure must name the offending width
  and the measured `visibleWidth` so the diagnostic points at the layout, matching
  the existing assertion style (`overflow ${visibleWidth(line)} > ${w} at width ${w}`).
- No new error paths, logging, or user-facing error text.

## Testing Strategy

### Unit / keystroke tests (`npm test`)

1. **Width invariant, all tabs and widths** — for widths 20, 30, 40, 52, 60, 80,
   100, 120, 200: every line satisfies `visibleWidth(line) <= w` (replacing
   `Math.min(w, 120)`), with no `...` or `…`. Proves Requirements 2.1, 2.4.
2. **Wide render is actually wide** — at `w = 200`, at least one line has
   `visibleWidth > 120`, and no line exceeds 200. Proves 1.3 and 2.2; fails if the
   ceiling returns. Verify by temporarily restoring `Math.min(width, 120)` and
   confirming this test fails.
3. **Refusal band at full width** — the existing "warning stays inside the frame"
   loop keeps its height-bound assertion with the corrected width bound. Proves 3.1
   alongside 2.1.
4. **No-truncation matrix unchanged** — long prompts, unbreakable words and CJK
   content still render in full at every width, now genuinely at full width above
   120. Proves 2.3, 2.5, 2.6.
5. **Height matrix untouched** — `viewport.test.ts` runs unedited at 20…200 columns
   and `rows = 24`; green proves 3.1, 3.3, 3.4.
6. **Blocked-status tests untouched** — `blocked-status.test.ts` and
   `blocked-announce.test.ts` stay green, proving 3.5.

### Manual / integration verification

7. **Preview frame** — `npm run preview -- --width 200 --scenario options`: the
   panel's rule must match the harness rule at 200 columns; record the observed
   frame text as evidence (not a paraphrase).
8. **Live host dispatch** — from this worktree:

   ```bash
   env -u PI_SESSION_ID -u PI_SESSION_FILE -u PI_CODING_AGENT \
     pi --agent-dir ~/.pi/agent-dev --session-dir ~/.pi/sessions-dev -e ./index.ts
   ```

   Have the model call `ask_user_question` and echo the answer object. The panel
   must render full-width; a `/tools` listing is not proof.

### Gate

9. `npm run typecheck` and `npm test` both green, plus `node_modules` installed
   (`npm ci`) first — a bare worktree fails with `tsx: command not found`.
