# Design Document

## Overview

**Purpose**: This feature makes the interactive `ask_user_question` panel enforce
the `required` flag on every path that finishes the form, not only on the
multi-question Submit tab. A single-question form has no Submit tab, so `Enter`
on an unanswered required question closes the form with an empty answer and
`cancelled: false`. A refused finish keeps the panel open, names the still-required
questions inline, and lets the user answer them on the next keystroke.

**Users**: Anyone answering a question through the panel — in practice, an agent
runner on a short terminal answering a required checkbox or text question, or a
model interpreting the returned answer.

**Impact**: Adds one gate and one transient refusal state to `form.ts`, and one
trim-through change to `state.ts`'s default prefill. The answer rule itself
(`isAnswered`, `allRequiredAnswered`, `missingLabels`), the Submit-tab tail, the
rephrase path, cancel behavior, and the height budget are unchanged.

### Goals

- `Enter` that would finish a single-question form keeps it open while a required
  question is unanswered, and names every missing label in the same frame.
- `Enter` finishes as soon as every required question is answered, with the same
  answer shapes and keystroke count as today.
- A whitespace-only text answer, and a whitespace-only default, count as unanswered.
- A blank `Other` still finishes the form and returns the rephrase signal.
- Esc still cancels from every state.
- The panel never exceeds the frame-height bound while the warning is shown.

### Non-Goals

- Any change to `schema.ts` answer shapes or `result` rendering outside the panel.
- Truncation, ellipsis, horizontal scrolling, mouse/drag scrolling, or in-panel search.
- New keybindings; the existing `KeybindingsManager`-resolved keys stay.
- A second question rule duplicated in `form.ts`; `state.ts` stays the single
  source of truth for what counts as answered.

## Boundary Commitments

### This Spec Owns

- The "will finish" gate for single-question radio/checkbox/text forms, routing
  through a shared `tryFinish()` so `advance()` and `editor.onSubmit` behave
  identically.
- The transient `refused` state holding the labels of unanswered required
  questions after a refused attempt, and where it is cleared.
- The footer band that renders the refusal warning, budgeted through the existing
  `planFrame` footer line count.
- Pre-filling text defaults through `setText` so whitespace-only defaults obey
  the same trim rule as typed answers.

### Out of Boundary

- `dialog.ts` — the fallback `select`/`input` dialog flow keeps its `*` marker
  only; it cannot hold itself open the way a panel can.
- `index.ts` `renderCall`/`renderResult` (the host clips them).
- The submit-tab review tail `Required: …` — it stays exactly where it is; the
  new band is suppressed there (requirement 2.5).
- Blocked-status emission: `runTuiForm`'s mount callback, OSC 7501, and the
  `herdr:blocked` bus announcement.
- The height budget's drop order `DROP_ORDER`; the new band reuses footer space,
  not a new region.
- Answer semantics beyond the default prefill: `Other`, comments, rephrase.

### Allowed Dependencies

- `@earendil-works/pi-tui` 1.8.0: `wrapTextWithAnsi`, `visibleWidth`,
  `KeybindingsManager`, `Editor` (already imported).
- `@earendil-works/pi-coding-agent` 1.8.0: `ui.custom` factory and the `tui`
  handle (`terminal.rows`, `requestRender`).
- Project-internal: `schema.ts` types and `state.ts` `AnswerStore`.

### Revalidation Triggers

- A pi-tui release that changes `Terminal.rows`, the custom-component factory
  signature, or the select/editor keybinding ids used here.
- A change to `runTuiForm`'s signature or to `AnswerStore.allRequiredAnswered` /
  `missingLabels`.
- A change to the never-truncate contract or to `planFrame`'s footer accounting.

## Architecture

### Existing Architecture Analysis

`form.ts` holds one closure per mounted form. It owns `currentTab`, `cursorIdx`,
`editMode`, `scrollOffset`, `refused` (added by this feature), and `cached`, and
returns `{ render, invalidate, handleInput, capturesViewportInput }`. Every
keystroke resolves through `KeybindingsManager`; no escape sequences are hardcoded.
`render(width)` assembles `chrome` regions plus a body window and a footer; the
footer's line count feeds `planFrame`, so anything drawn in the footer is budgeted
by construction. `state.ts` is pure and TUI-free: it owns all answer state and
the answer rule, and it must stay that way (AGENTS.md layering rule).

### Architecture Pattern & Boundary Map

```mermaid
stateDiagram-v2
  [*] --> Unanswered
  Unanswered --> Unanswered: state-changing keystroke
  Unanswered --> Attempting: finish keystroke pressed
  Attempting --> [*]: all required answered -> submit(false)
  Attempting --> Refused: missing required questions
  Refused --> Unanswered: last missing question answered
  Refused --> Unanswered: user changes an answer
  Refused --> [*]: cancel key -> submit(true)
```

**Architecture Integration**

- Selected pattern: guard at the finish intent (the `tryFinish` closure), plus a
  transient refusal flag carried by the panel closure — same shape as `cursorIdx`
  or `scrollOffset`.
- Domain/feature boundary: the gate and refusal state live only inside
  `runTuiForm`; `form.ts` imports nothing new from `state.ts` beyond the queries
  it already uses (`allRequiredAnswered`, `missingLabels`, `getText`, `setText`,
  `setChecked`, `setComment`, `isAnswered`).
- Existing patterns preserved: `refresh()` invalidates the render cache, the
  submit-tab tail `Required: …` prints on review, `commitEditor()` is idempotent,
  `submit(true)` (cancel) bypasses the gate entirely.
- New components rationale: none required beyond one closure function and one
  flag; no new file, no new module.
- Steering compliance: `state.ts` stays TUI-free; every key resolves through
  `KeybindingsManager`; wrapping stays on `wrapTextWithAnsi`; no `any` on new
  surfaces.

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| CLI / TUI | `@earendil-works/pi-tui` 1.8.0 | Terminal size, wrapping, keybindings, `Editor` | No new API surface |
| Extension host | `@earendil-works/pi-coding-agent` 1.8.0 | `ui.custom` factory, live `tui.terminal.rows` | Read each frame |
| Runtime | Node ESM, TypeScript strict (`NodeNext`) | Types for refusal state and gate | No `any` |
| Tooling | `tsx` + `node:test` | Keystroke and layout tests | `node_modules` install before verifying |

## File Structure Plan

### Directory Structure

No new directories.

### Modified Files

- `form.ts` — Components C1 Finish Gate and C3 Refusal Band live here: add the
  `tryFinish()` gate, the `refused` state field, and the refusal footer band;
  route the single-question finish (`advance`), the Submit-tab confirm, and
  `editor.onSubmit` through `tryFinish`; clear `refused` on answer-changing input.
- `state.ts` — Component C2 Default Normalization lives here: prefill text
  defaults through `setText` (one-line constructor change) so whitespace-only
  defaults are treated as unanswered.
- `__tests__/keys.test.ts` — refused-finish cases: Enter on unanswered required
  checkbox/text keeps form open and names labels; Enter submits once answered;
  Esc cancels after refusal; whitespace-only text counts as unanswered; blank
  `Other` still rephrases; multi-question Submit tab still refuses.
- `__tests__/viewport.test.ts` — assert the footer band does not break the height
  bound at `rows = 24` and that the warning stays visible when shown.
- `__tests__/wrapping.test.ts` — assert long missing labels wrap instead of clip.
- `CHANGELOG.md` — one `Unreleased` / `### Patch Changes` bullet.
- `.kiro/specs/required-enforcement/tasks.md` — implementation task list (this spec).

## System Flows

```mermaid
flowchart TD
  A[finish keystroke pressed] --> B[tryFinish: commitEditor]
  B --> C{allRequiredAnswered?}
  C -- yes --> D[submit(false): finish, unchanged answer shapes]
  C -- no --> E[set refused to missingLabels]
  E --> F[render footer band warning in same frame]
  F --> G[form stays open; no result returned]
  G --> H[user answers last missing question]
  H --> I[refused cleared on mutation / next tryFinish]
```

`submit(true)` on Esc is drawn from every branch and never enters `tryFinish`, so
cancellation remains unconditional.

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1 | Finishing is gated by required answers — keep form open while required unanswered (1.1–1.4), count answers (1.5–1.7), Submit-tab refusal (1.8) | C1 Finish Gate | `tryFinish`, `allRequiredAnswered` | finish intent → refuse / submit |
| 2 | A refused finish names the missing questions inline — render in same frame (2.1–2.2), clear on answer (2.3–2.4), suppressed before attempt / on Submit tab (2.5), within height bound (2.6), wrap long labels (2.7) | C3 Refusal Band | footer band via `planFrame`, `wrapTextWithAnsi` | render |
| 3 | What counts as a text answer — whitespace-only typed answer (3.1), whitespace-only default (3.2), non-whitespace default (3.3), blank Other rephrases (3.4) | C1 Finish Gate + C2 Default Normalization | `getText`, `setText`, `customValue`, `needsRephrase` | — |
| 4 | Cancelling and unchanged outcomes — Esc cancels (4.1), no result while refused (4.2), answer shapes unchanged (4.3), answered forms identical (4.4) | C1 Finish Gate | `submit(true)` untouched, `submit(false)` output | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| C1 Finish Gate | Panel input | Single choke point for every successful finish; refuses with `missingLabels()` | 1.1–1.8, 3.1–3.4, 4.1–4.4 | `state.ts` `AnswerStore` (P0), `KeybindingsManager` (P0) | State |
| C2 Default Normalization | Panel state | Prefill text defaults through `setText` so one trim rule governs defaults | 3.2, 3.3 | `state.ts` `AnswerStore` (P0) | State |
| C3 Refusal Band | Panel layout | Render the refusal warning as a footer band, budgeted by the existing footer | 2.1–2.7 | pi-tui `wrapTextWithAnsi` (P0), `planFrame` (P0) | Service |

### Form Panel (runTuiForm factory)

| Field | Detail |
|-------|--------|
| Intent | Holds per-form transient state (`currentTab`, `cursorIdx`, `editMode`, `scrollOffset`, `refused`) and routes every keystroke through `KeybindingsManager`. |
| Requirements | All |
| Owner / Reviewers | — |

**Responsibilities & Constraints**
- `tryFinish()` is the only path to `submit(false)`: it commits the editor, checks
  `allRequiredAnswered()`, and either finishes or records `refused` and re-renders.
- `refused` is cleared by any answer-changing input (checkbox toggle, radio
  selection, text keystroke, `Other` editor commit, comment commit, tab switch)
  and by a successful `tryFinish`.
- `submit(true)` (cancel/abort) bypasses the gate entirely and stays unconditional.
- The footer band is appended to both footer variants (`footerPlain` and
  `footerFull`) so `planFrame` always receives an honest line count.
- The Submit tab keeps its review tail `Required: …`; the band is suppressed
  there (requirement 2.5).
- Long missing labels are wrapped with `wrapTextWithAnsi` (never clipped).

**Dependencies**
- Inbound: `state.ts` `AnswerStore` — answer queries (Criticality P0)
- Outbound: none beyond `submit()` / `done()` (Criticality P0)

**Contracts**
- State: `refused: string[] | null` held in the factory closure.

**Implementation Notes**
- Integration: call `tryFinish` from `advance()` (single-question path), from the
  Submit-tab confirm branch, and keep `editor.onSubmit` routing through `advance`.
- Validation: `tryFinish` must commit *before* reading `missingLabels()` so an
  in-progress typed answer counts.
- Risks: none — no new dependency, no frame-region change.

### AnswerStore (state.ts)

| Field | Detail |
|-------|--------|
| Intent | Single source of truth for answer state and the answer rule; stays TUI-free. |
| Requirements | 1.3, 1.5–1.7, 3.1–3.3 |
| Owner / Reviewers | — |

**Responsibilities & Constraints**
- `setText` trims and deletes empty entries — already the rule; typed whitespace
  is unanswered.
- Constructor now prefills text defaults through `setText` so a whitespace-only
  `default` is also unanswered (one-line change).
- `isAnswered`, `allRequiredAnswered`, `missingLabels` are unchanged.

**Dependencies**
- Inbound: none (pure module)

**Contracts**
- State: `text` map, `checked` map, `custom` map, `radio` map, `comments` map.

**Implementation Notes**
- Integration: constructor default handling.
- Validation: `setText` already trims; the constructor change reuses it.
- Risks: a default with leading/trailing whitespace is pre-filled trimmed —
  consistent with what a submitted answer would have been.

## Data Models

### Domain Model

- **`refused: string[] | null`** — labels of required questions unanswered at the
  most recent refused finish attempt. Initialized `null` per form mount; set by
  `tryFinish`, cleared by answer-changing input and by successful submission.
- **Answer rule (unchanged)** — radio answered when a selection exists; checkbox
  answered when `checked.size > 0` or a `custom` entry exists; text answered when
  `getText().length > 0` after trim/delete. A blank `Other` entry keeps its
  `needsRephrase` sentinel and still finishes the form.

### Logical Data Model

No persistent data; all state lives in the panel closure for the form's lifetime.

## Error Handling

### Error Strategy

There are no error conditions introduced by this feature. A refusal is user
feedback, not an error: the form stays open and names what is missing. Esc and
abort cancel cleanly through the existing `submit(true)` path, bypassing the gate.

### Error Categories and Responses

- **User Errors (4xx-style)**: refused finish → warning names missing labels;
  user answers → warning clears; form proceeds normally. No error result is ever
  produced.
- **Cancellation**: Esc / abort → `submit(true)` → `{ cancelled: true }`; never
  blocked by incomplete required answers.

### Monitoring

None — this feature produces no observable errors.

## Testing Strategy

Tests are keystroke-driven through `support.ts`'s `mountForm` (real escape
sequences, stubbed `ctx.ui.custom`, fixed terminal), matching `keys.test.ts`,
`viewport.test.ts`, and `wrapping.test.ts` conventions.

- **Unit Tests**: `state.ts` default normalization — whitespace-only default is
  unanswered (`isAnswered` false); non-whitespace default answered; blank `Other`
  entry still finishes.
- **Integration Tests**: `tryFinish` routes `advance()` and the Submit-tab
  confirm through one gate; `refused` clears on toggle, type, edit, and tab switch.
- **E2E / UI Tests**:
  1. required checkbox, no option checked, `Enter` → no result, warning naming
     the label visible in the same frame (at `rows = 24`).
  2. required text, typed `"   "`, `Enter` → refused; then `"Bob"`, `Enter` →
     submitted with `value: "Bob"`.
  3. required text, `Enter` empty → refused; `Esc` → `{ cancelled: true }`.
  4. blank `Other` editor submit → finishes with `needsRephrase: true`.
  5. multi-question form, Submit tab `Enter` while unanswered → refused; body
     tail `Required: …` shown, no footer band.
  6. all required answered → `Enter` finishes unchanged; whitespace-only warning
     band does not push the frame over `rows - 1`.

### Regression Tests (existing)
All 66 existing tests must continue to pass: `keys.test.ts`, `viewport.test.ts`,
`wrapping.test.ts`, `blocked-status.test.ts`, `blocked-announce.test.ts`.

## Supporting References

- `.kiro/specs/form-viewport/design.md` — `FramePlan`, `planFrame` footer
  accounting, the `(width, rows)` cache key, and footer-drop order this design
  extends without changing.
- `AGENTS.md` — behavioral contracts (never truncate, footer budget, sequential
  execution, `state.ts` TUI-free layering).
- `.kiro/specs/required-enforcement/research.md` — full discovery log, gate
  placement alternatives considered, and rejection rationale.
