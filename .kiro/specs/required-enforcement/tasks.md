# Implementation Plan

## Task 1: Baseline — environment and green suite

- [x] 1.1 Provision the worktree test environment
  - Run `npm ci` in the worktree (`node_modules` is gitignored and absent); never
    substitute `npm install`, which can rewrite `package-lock.json`. If the install
    fails, report the registry error and stop rather than working around it.
  - Confirm `@earendil-works/pi-tui` 1.8.0 exports `wrapTextWithAnsi`,
    `visibleWidth` and `KeybindingsManager`, that `tui.terminal.rows` is a live
    getter, and that `Editor` construction and keybinding ids resolve to the
    expected default keys.
  - Capture the pre-change render of a fitting single-question body (a short
    option list at width 70) as the parity baseline for 4.3.
  - If the baseline suite is already red, record exactly which tests fail and
    confirm they are pre-existing before changing any code.
  - Observable: `npm test` and `npm run typecheck` exit 0 on the unmodified
    worktree, or a recorded list of pre-existing failures.
  - _Boundary: panel render_
  - _Requirements: 4.4_

## Task 2: Default normalization — state.ts (Component C2)

- [x] 2.1 Prefill text defaults through `setText`
  - Change the `AnswerStore` constructor so a text question's `default` is
    written via `store.setText(q.id, q.default)` instead of assigned verbatim,
    so a whitespace-only default is deleted and reads as unanswered, matching
    the trim rule `setText` already applies to typed answers.
  - Keep `isAnswered`, `allRequiredAnswered`, and `missingLabels` untouched —
    `state.ts` remains TUI-free and the single source of truth for the answer
    rule.
  - Observable: a text question defaulted to `"   "` reports `isAnswered`
    false; a text question defaulted to `" Bob "` reports `isAnswered` true
    with the stored value trimmed.
  - _Boundary: C2 Default Normalization_
  - _Requirements: 3.2, 3.3_

- [x] 2.2 Unit coverage for default normalization
  - Add unit assertions (in `__tests__/state.test.ts` if it does not exist, or
    within the existing store tests) for a whitespace-only default, a padded
    default, and a blank `Other` entry still counting as answered via
    `custom.has`.
  - Observable: each assertion passes and reverting the constructor change
    makes the whitespace-only default test fail.
  - _Boundary: C2 Default Normalization_
  - _Requirements: 3.1, 3.2, 3.3_

## Task 3: Finish gate — form.ts (Component C1)

- [x] 3.1 Add the `tryFinish()` gate
  - Add a `refused: string[] | null` field to the panel closure, initialized
    `null` at mount.
  - Add `tryFinish()` that (a) calls `commitEditor()` so an in-progress text
    answer is persisted before any check, (b) returns `false` (no finish) when
    `store.allRequiredAnswered()` is false after setting `refused` to
    `store.missingLabels()`, and (c) otherwise clears `refused` and calls the
    existing `submit(false)` body unchanged.
  - Route every successful-finish path through `tryFinish`: `advance()` for
    single-question radio/checkbox/text, the Submit-tab confirm branch, and
    `editor.onSubmit` via `advance`. `submit(true)` (cancel/abort) keeps
    bypassing the gate and remains unconditional.
  - Observable: `Enter` on an unanswered required checkbox/text returns no
    result; the same `Enter` after an answer returns the unchanged answer
    shape; Esc still returns `{ cancelled: true }` while refused.
  - _Boundary: C1 Finish Gate_
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 3.1, 3.4, 4.1, 4.2, 4.3, 4.4_

- [x] 3.2 Clear `refused` on answer-changing input
  - Clear `refused` (set to `null`) on the checkbox toggle branch, radio
    selection, text-question editor keystrokes, `Other` editor commit, comment
    editor commit, and tab switch — so the warning disappears once an answer
    changes, until the next refused attempt.
  - Observable: after a refused finish, toggling any checkbox clears the
    warning without a second attempt; the warning stays until such a change.
  - _Boundary: C1 Finish Gate_
  - _Requirements: 2.3, 2.4_

## Task 4: Refusal band — form.ts (Component C3)

- [x] 4.1 Render the refusal footer band
  - Build a warning-styled footer line `Required: <missingLabels joined>`,
    wrapped with `wrapTextWithAnsi`, appended to both `footerPlain` and
    `footerFull` only while `refused` is non-null and the tab is not the Submit
    tab (the Submit tab already prints `Required: …` in its review tail, so
    the band is suppressed there to avoid duplication).
  - Pass the notice line count into `planFrame` through the existing footer
    line count so the band is budgeted by construction and never pushes the
    frame over `rows - 1`.
  - Observable: the band appears in the same frame as the refusal, names every
    unanswered required label, wraps a wide label instead of clipping it, and
    is absent on the Submit tab and before any refused attempt.
  - _Boundary: C3 Refusal Band_
  - _Requirements: 2.1, 2.2, 2.5, 2.6, 2.7_

## Task 5: Keystroke tests — keys.test.ts

- [x] 5.1 Single-question refused finish
  - Add cases: required checkbox with no option checked → `Enter` returns no
    result and the warning names the label; required text with `""` or `"   "`
    → `Enter` returns no result; required text answered → `Enter` submits with
    the value; non-required question → `Enter` finishes unanswered.
  - _Boundary: C1 Finish Gate_
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 5.2 Answer counts and rephrase path
  - Add cases: checked option counts as answered; radio selection counts; a
    non-whitespace text answer counts; cleared selection does not count; blank
    `Other` via DOWN/ENTER/ENTER finishes with `needsRephrase: true`.
  - _Boundary: C1 Finish Gate_
  - _Requirements: 1.6, 1.7, 3.4_

- [x] 5.3 Cancel and cleared-warning
  - Add cases: Esc after a refused finish returns `{ cancelled: true }`; no
    result is returned while refused; toggling after refusal clears the
    warning.
  - _Boundary: C1 Finish Gate_
  - _Requirements: 4.1, 4.2, 2.3, 2.4_

- [x] 5.4 Multi-question Submit tab
  - Add case: Submit-tab `Enter` while unanswered refuses; Submit-tab `Enter`
    once all required are answered submits unchanged.
  - _Boundary: C1 Finish Gate_
  - _Requirements: 1.8_

## Task 6: Layout/viewport tests — viewport.test.ts

- [x] 6.1 Height bound with the refusal band visible
  - Mount at `rows: 24` with a refused finish so the band is on screen, and
    assert the frame never exceeds `rows - 1` lines, footer hints stay in
    frame, and the band is not dropped as an unfunded line.
  - Mount at `rows: 1–4` and assert the frame stays non-empty and bounded.
  - Observable: the extended suite passes and fails if the band breaks the
    bound or the footer is hidden while the band shows.
  - _Boundary: C3 Refusal Band, panel render_
  - _Requirements: 2.6_

- [x] 6.2 Refusal visibility and clearing
  - Assert the warning naming the missing labels renders without an extra
    keystroke after a refused `Enter`, and disappears after the last missing
    question is answered.
  - _Boundary: C3 Refusal Band, C1 Finish Gate_
  - _Requirements: 2.1, 2.2, 2.3_

## Task 7: Wrapping tests — wrapping.test.ts

- [x] 7.1 Long missing labels wrap instead of clip
  - At `rows: 24`, assert no ellipsis and no line wider than the panel across
    a scenario whose missing label exceeds panel width, and that the warning
    wraps onto continuation lines.
  - _Boundary: C3 Refusal Band_
  - _Requirements: 2.7_

## Task 8: Verification sweep and repo consistency

- [x] 8.1 Full suite and typecheck
  - Run `npm test` and `npm run typecheck`; confirm all suites including
    blocked-status and blocked-announce stay green with their own harness.
  - Observable: both commands exit 0 with no new failures.
  - _Boundary: panel render_
  - _Requirements: 4.4_

- [x] 8.2 Preview eyeball and CHANGELOG
  - Eyeball `npm run preview -- --rows 24 --scenario options --width 60`
    while stepping `Enter` on an unanswered required question; confirm the
    warning band appears in frame and disappears on answering.
  - Add one `Unreleased` / `### Patch Changes` bullet to `CHANGELOG.md`
    describing the required-answer gate for single-question forms, per the
    repo convention for user-visible changes.
  - Observable: the preview frames fit the budget, and CHANGELOG.md documents
    the shipped behavior.
  - _Boundary: panel render_
  - _Requirements: 4.4_
