# Research & Design Decisions

## Summary

- **Feature**: `required-enforcement`
- **Discovery Scope**: Extension (integration-focused light discovery; no new dependency)
- **Key Findings**:
  - The store already implements the answer rule correctly (`setText` trims and
    deletes, `isAnswered` counts `custom.has`, `missingLabels` filters by
    `q.required`); the defect is purely that the single-question finish path never
    asks. The design therefore routes input through one gate instead of
    re-deriving the rule.
  - The panel already budgets its frame from `footerPlain.length` /
    `footerFull.length` (`planFrame(budget, chrome, footerLines)`), so a footer
    band that grows by one warning line is budgeted by construction — no new
    frame-plan parameter, no change to `DROP_ORDER`.
  - `commitEditor()` is idempotent (it reads the editor and writes the store), so a
    gate may call it again after a caller already has, without losing an
    in-progress text answer. Ordering matters: the gate must commit *before*
    reading `missingLabels()`, or the answer being typed is invisible.
  - Two call sites already funnel every successful finish through `submit(false)`
    (`advance()` for single-question forms, and the Submit-tab confirm), plus the
    defensive `editor.onSubmit`. `submit(true)` (cancel) is separate.

## Research Log

### Existing finish paths in the panel
- **Context**: Requirement 1 needs every "will finish" keystroke, not just the
  three the issue names.
- **Sources Consulted**: `form.ts` `advance()` (364), `submit()` (369),
  `handleInput` branches (edit mode 455, text 481, submit tab 496, option rows
  540-584), `editor.onSubmit` (383); `state.ts` `AnswerStore`.
- **Findings**:
  - Single-question radio/checkbox: `Enter` → `advance()` → `submit(false)`.
  - Single-question text: `Enter` → `commitEditor()` → `advance()` → `submit(false)`.
  - Edit-mode `Enter` (Other / comment): `commitEditor()`, `exitEditMode()`,
    then `advance()` (comment refreshes instead).
  - `editor.onSubmit` is a defensive duplicate that also ends in `advance()`.
  - Submit tab: `isConfirm && store.allRequiredAnswered()` → `submit(false)`;
    otherwise a silent no-op.
  - `Esc` always calls `submit(true)`, from every branch.
- **Implications**: `advance()` is the single choke point for single-question
  forms, and the Submit-tab confirm is the other. A gate called from both (plus
  `editor.onSubmit` via `advance`) covers every path, while `submit(true)` stays
  untouched.

### Frame budget interaction with a new footer band
- **Context**: Requirement 2.6 requires the panel to stay within its height bound
  while the warning is shown; `form-viewport` owns that bound.
- **Sources Consulted**: `planFrame` (162-193), `render` footer selection (926),
  `footerHint` (830-857), `wrapping.test.ts` / `viewport.test.ts` matrices at
  `rows = 24`.
- **Findings**:
  - `planFrame` takes a footer *line count*; `footerPlain` and `footerFull` are
    already arrays built with `wrapIndented`, so a multi-line footer is supported.
  - The budget reserves the plain footer first and only re-plans with the longer
    clipped footer when the body overflows.
  - An extra footer line reduces `bodyBudget` by one and can therefore flip a body
    from "fits" to "clipped" on a 24-row terminal — which changes which footer
    variant prints, not the frame height.
- **Implications**: build the footer as `[...noticeLines, ...hintLines]` for both
  variants so the count passed to `planFrame` is always truthful, and never push
  the warning as an unfunded line.

### Where the warning belongs: body tail vs footer band vs status field
- **Context**: Single-question forms have no review tail, so the existing
  `Required: …` message has no home there.
- **Sources Consulted**: `reviewLayout` tail (723-724), body windowing
  (`windowBody`, `scrollOffset`), footer rendering (926-941).
- **Findings**:
  - A body-tail block scrolls with the body: on a clipped list the warning can sit
    below the window and never be seen, which fails the intent of 2.1/2.2.
  - A footer line is reserved space: always drawn, never windowed, and already
    budgeted.
  - The Submit tab's review body already prints the same message, so the footer
    band must be suppressed there to avoid duplication (2.5).
- **Implications**: footer band chosen; body tail rejected; no new frame region.

### Text defaults and the answer rule
- **Context**: Requirement 3.2 needs a whitespace-only `default` to count as
  unanswered.
- **Sources Consulted**: `AnswerStore` constructor (34-46), `setText` (147-151),
  `isAnswered` (161-166).
- **Findings**: The constructor stores `q.default` verbatim
  (`this.text.set(q.id, q.default)`), bypassing the trim/delete rule that
  `setText` enforces. A default of `"   "` would therefore read as answered.
- **Implications**: prefill through `setText` so one rule governs typed answers and
  defaults; no second trimming path.

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| Gate at `submit()` | Validate inside `submit(false)` before `finish` | Fewest call-site edits | `submit()` is also the exit door; mixing validation with result assembly makes cancel/abort paths harder to reason about | Rejected |
| Gate at `advance()` only | Validate where the single-question path finishes | Small diff | Misses the Submit-tab confirm and any future finish path; the rule would live in a navigation helper | Rejected |
| Dedicated gate function (`tryFinish`) | One successful-finish path, callers keep their own navigation | Single owner, cancel stays separate, testable by keystroke | One more closure function inside `runTuiForm` | Selected |
| Re-derive the rule in `form.ts` | Check checked/text maps directly in the panel | No `state.ts` change | Duplicates the store's answer rule; two truths drift | Rejected |

## Design Decisions

### Decision: gate the finish, not the keystroke
- **Context**: Requirements 1.1-1.8, 4.1-4.4. Some keystrokes both change an
  answer and would finish (radio `Enter`, edit-mode `Enter`).
- **Alternatives Considered**:
  1. Intercept `Enter` in `handleInput` before it reaches `advance()`.
  2. Validate inside `submit(false)`.
  3. Dedicated `tryFinish()` called by the paths that intend to finish.
- **Selected Approach**: `tryFinish()` commits the editor, evaluates
  `store.missingLabels()`, and either records the refusal (and re-renders) or
  finishes through the existing `submit(false)` body.
- **Rationale**: "Would finish" is a property of the path, not of the key; routing
  by intent keeps radio selection and checkbox `Space` semantics untouched.
- **Trade-offs**: `advance()` becomes "advance or finish", so its name no longer
  describes the single-question case; the design keeps it and documents the
  meaning.
- **Follow-up**: keystroke tests must prove `Enter` on an unanswered required
  checkbox neither finishes nor toggles.

### Decision: refusal state is a small closure value, cleared by input that changes an answer
- **Context**: Requirement 2.3/2.4 need the warning to disappear without a second
  refusal, and 2.5 forbids showing it before an attempt.
- **Alternatives Considered**:
  1. Derive the warning from `missingLabels()` every frame (always visible).
  2. Keep a `refused: string[] | null` cleared on the next mutating input.
  3. Auto-expire the warning after one render.
- **Selected Approach**: option 2. `tryFinish` sets `refused`; `switchTab`, the
  checkbox toggle branch, `startEdit`, editor keystrokes, and a successful
  `tryFinish` clear it.
- **Rationale**: A refusal is an event, not a state of the form; deriving it every
  frame would either nag before the attempt (2.5) or duplicate the prompt's
  `*required`. Auto-expiry would hide the reason while the user is still reading.
- **Trade-offs**: One more piece of transient state to keep in sync; the clearing
  sites are enumerable and each is covered by a test.
- **Follow-up**: `viewport.test.ts` / `wrapping.test.ts` must stay green at
  `rows = 24`, since the footer grows by at most one wrapped message.

### Decision: reuse the store's answer rule and prefill defaults through it
- **Context**: Requirement 3.1-3.4, and the store already trims typed text.
- **Alternatives Considered**:
  1. Leave the constructor as-is and special-case whitespace defaults in the gate.
  2. Prefill text defaults via `setText`.
- **Selected Approach**: option 2 (one-line change), leaving `isAnswered`,
  `allRequiredAnswered`, and `missingLabels` untouched.
- **Rationale**: A single rule for "is this text an answer" is what keeps the gate
  honest; a special case in the panel would be a second truth.
- **Trade-offs**: A default with leading/trailing whitespace is pre-filled trimmed
  — visible, but consistent with what a submitted answer would have been.
- **Follow-up**: unit-test `isAnswered` for a whitespace default and a padded
  default.

### Decision: no new dependency, no new frame region
- **Context**: Requirement 2.6 plus the `form-viewport` invariants.
- **Alternatives Considered**: a status/notice band with its own drop-order entry;
  a pi-tui notification component; the footer band.
- **Selected Approach**: footer band, budgeted through the existing
  `footerPlain` / `footerFull` line counts.
- **Rationale**: Adopting an existing, already-budgeted surface is smaller than a
  new region and cannot violate the height bound by construction.
- **Trade-offs**: The warning shares the footer's dim-hint real estate, so it is
  styled `warning` to stand apart, and it disappears when the footer itself is
  dropped on a terminal too short to hold it (the chrome ladder already owns that
  trade-off).

## Risks & Mitigations

- **A refused `Enter` looks like a dead key** — the warning renders in the same
  frame with the exact missing labels; keystroke tests assert both "no result" and
  "message visible".
- **Gate hides an in-progress text answer** — `tryFinish` commits before reading;
  tests type text then `Enter` with a second required question outstanding.
- **Footer growth breaks the height invariant** — the count passed to `planFrame`
  includes the notice; tests mount at `rows = 24` with the notice visible.
- **Clearing misses a path, leaving a stale warning** — clearing lives beside the
  answer mutation, and each site has a test (toggle, typing, tab switch, editor
  open).
- **Multi-question behaviour drifts** — the Submit-tab confirm now calls the same
  gate; tests cover its refusal (with the review tail, not the footer) and its
  successful submit.

## References

- `.kiro/specs/form-viewport/design.md` — `FramePlan`, footer reservation and the
  `(width, rows)` cache key this design extends.
- `AGENTS.md` — behavioral contracts (never truncate, footer budget, sequential
  execution) and the layering rule that keeps `state.ts` TUI-free.
- `.kiro/specs/blocked-status/` — owns the mount-time `blocked` reporting this
  feature must not disturb.
