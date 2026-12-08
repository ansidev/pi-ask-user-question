# Implementation Plan

## Task 1: Foundation — environment and panel-test scaffolding

- [x] 1.1 Provision the worktree test environment and verify the pi-tui surface
  - Run `npm ci` in the worktree (`node_modules` is gitignored and absent); never
    substitute `npm install`, which can rewrite `package-lock.json`. If the install
    fails, report the registry error and stop rather than working around it.
  - Confirm `@earendil-works/pi-tui` 1.8.0 exports `wrapTextWithAnsi`,
    `visibleWidth` and `CURSOR_MARKER`, that `tui.terminal.rows` is a live getter,
    and that the select page and editor home/end keybinding ids resolve to the
    expected default keys.
  - Capture the pre-change render of a fitting body (a short option list at
    width 70) as the parity baseline for 2.3 and 4.3.
  - If the baseline suite is already red, record exactly which tests fail and
    confirm they are pre-existing before changing any code.
  - Observable: `npm test` and `npm run typecheck` exit 0 on the unmodified
    worktree, or a recorded list of pre-existing failures.
  - _Requirements: 1.1, 8.4_

- [x] 1.2 Extract reusable panel test support
  - Move the theme, tui (`rows` configurable, `setRows` exposed) and keybinding
    stubs plus the `ctx.ui.custom` mount into `__tests__/support.ts`, with
    `mountForm(questions, options)` returning `{ press, render, setRows, result }`.
  - Migrate `keys.test.ts` and `wrapping.test.ts` onto it without changing a single
    assertion; leave `blocked-status.test.ts` / `blocked-announce.test.ts` on their
    own promise/announce harness.
  - Observable: the suite stays green with identical assertions, and a new test can
    mount a panel at `rows: 24` and render one frame in three lines.
  - _Boundary: C8 Test Support_
  - _Requirements: 1.1, 1.2_

## Task 2: Bound the frame and window the panel body (`form.ts`)

- [x] 2.1 Height budget and reserved tail
  - Derive the frame budget from `tui.terminal.rows`: fall back to 24 when the host
    reports nothing usable, clamp to at least one row, and budget `rows - 1`.
  - Measure the wrapped chrome blocks for the current width, then reserve the
    bottom rule and the wrapped footer-hint lines before allocating body space.
  - Observable: a body taller than the budget yields
    `bodyBudget = budget - measured chrome - reserved tail`, and a body that fits is
    never clipped.
  - _Boundary: C1 Frame Budget_
  - _Requirements: 1.1, 1.2, 1.3, 2.2_

- [x] 2.2 Chrome drop ladder
  - Drop whole pinned regions in the fixed order description → title → tab bar →
    prompt while the budget cannot hold chrome plus at least one body line; never
    emit a partial region, placeholder, or ellipsis in its place.
  - Add the extreme ladder for heights that cannot hold the reserved tail: footer
    hint, then bottom rule, then the body — always emitting at least one line and
    never more than the budget.
  - Observable: at width 20 / rows 24 the description then the title disappear
    whole, and rows 1–4 render a non-empty frame within the budget.
  - _Boundary: C1 Frame Budget_
  - _Requirements: 1.4, 7.1, 7.2, 7.3, 7.4_

- [x] 2.3 Addressable body layout
  - Replace the direct body pushes with block builders for option rows (including
    `Other`, the comment row and the inline editor), the text-question editor, and
    the review tab, each recording which navigable row it renders.
  - Record `rowStarts[row]` as the first rendered line of that row so focus can be
    mapped to a line and back.
  - Observable: `rowStarts` maps the focused row to its first line, and flattening
    the blocks reproduces the recorded pre-change line sequence for a body that
    fits.
  - _Boundary: C2 Body Layout_
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 2.4 Window the body and render the visible-range indicator
  - Slice the flattened body to the body budget around the current offset, clamping
    the offset to `[0, total - budget]`; return the whole body when it fits.
  - Render a dim `(n-m of N)` range indicator in the spacer row above the footer
    hint, only while the body is clipped, so it costs no body line.
  - Observable: a long list renders a window starting at the given offset, the
    indicator appears only while clipped and reports the current range. Every body
    line becomes reachable once the scroll state in 2.6 lands.
  - _Boundary: C3 Body Window_
  - _Requirements: 2.1, 2.3, 3.5, 5.1, 5.2, 5.3, 6.4_

- [x] 2.5 Cache the frame per width and height
  - Store the rendered lines together with the `width` and resolved `rows` they
    were built for, and rebuild when either differs. `refresh()` /
    `invalidate()` keep clearing the cache.
  - Observable: changing the stubbed rows between two renders rebuilds the frame
    with the new bound without any key press, while a repeated render at the same
    size returns the cached lines.
  - _Boundary: C6 Render Cache_
  - _Requirements: 1.2_

- [x] 2.6 Scroll state and focus/view consistency
  - Own the scroll offset in the panel; re-anchor it to the focused row's first
    line on every focus move, clamped to the maximum offset.
  - Clamp the offset at the start of each render, reset it to zero when the body no
    longer overflows, and reset it on tab switch.
  - Observable: the focused row stays inside the frame for every focus move and the
    offset is always within bounds; a body that fits always renders from line 0.
  - _Boundary: C4 Scroll State_
  - _Requirements: 2.1, 2.4, 4.1, 4.2, 4.9, 6.4_

- [x] 2.7 Key routing for paging, jumps and wrap
  - Resolve page keys through the keybinding manager and move the offset by one
    window (clamped), then snap focus to the row visible at the window top.
  - Bind Home/End via the editor line-start/line-end keybindings, and wrap up/down
    at the ends. Keep page and jump keys ahead of the toggle/confirm branches so
    they never toggle a checkbox, open an editor, confirm a question, or change tab.
  - Extend the footer hints with the page and jump keys only while the body is
    clipped, keeping the existing per-question hints otherwise.
  - Observable: page, Home/End and wrap produce exactly those transitions, a
    remapped binding still acts, and `Space`/`Enter` semantics are unchanged.
  - _Boundary: C5 Key Routing_
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 8.1, 8.2, 8.3, 8.6_

- [x] 2.8 Caret-aware windowing for text questions and inline editors
  - Locate the caret's rendered line through the editor's cursor marker and prefer
    a window that contains it; when the editor is unfocused and emits no marker,
    window to the end of its content.
  - Observable: a long text answer or comment keeps the caret line inside a
    rows-24 frame while typing.
  - _Boundary: C3 Body Window, C4 Scroll State_
  - _Requirements: 6.1_

- [x] 2.9 Review tab bound and scroll
  - Apply the same budget, window and page/jump keys to the review body without
    dropping or rewriting any answer, label, comment, or required-item hint.
  - Observable: a 10-question review scrolls within the frame with all answers
    present in the body, and a review that fits neither scrolls nor shows the
    indicator.
  - _Boundary: C2 Body Layout, C3 Body Window_
  - _Requirements: 6.2, 6.3, 6.4_

## Task 3: Preview at a chosen height and a 20-option scenario

- [x] 3. Preview tooling for clipped frames
  - Add `--rows N` (default 24) feeding the preview's `tui` stub.
  - Add a 20-option checklist scenario and page/Home/End entries to the stub
    bindings, and document both in the usage comment.
  - Observable: `npm run preview -- --rows 24 --scenario options --width 60 --keys
    "pagedown,home,end"` prints frames of at most 23 lines and steps the window.
  - _Boundary: C7 Preview CLI_
  - _Requirements: 1.1_

## Task 4: Validation

- [x] 4.1 (P) Add the viewport regression suite
  - New `__tests__/viewport.test.ts` built on `support.ts`.
  - Assert the height bound for every `wrapping.test.ts` scenario at widths
    20–200 with `rows: 24`; resize refit via `setRows(24)` after rendering at 40;
    `rows: 0` falling back to 24; `rows: 1–4` non-empty and bounded.
  - Assert the focused label and footer hints stay in frame on a 20-option list at
    every row, that only whole chrome regions are dropped, that the indicator
    appears only while clipped and tracks the window, and that a focused row taller
    than the window is scrolled through to its last line.
  - Observable: the new suite passes and fails if the budget, drop order, or
    indicator regress.
  - _Boundary: C8 Test Support, panel render_
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 3.5, 5.1, 5.2, 5.3, 7.1, 7.2, 7.3, 7.4_

- [x] 4.2 (P) Extend the keystroke suite
  - Add cases to `__tests__/keys.test.ts` for page-down/page-up scroll and clamp,
    focus snapping into view, up/down wrap, Home/End including a short list,
    remapped bindings, and page keys not toggling, opening, confirming, or changing
    tab.
  - Add a long-text case proving the caret line stays inside a rows-24 frame, and a
    blank-`Other` case proving the rephrase signal still comes back.
  - Observable: every new keystroke case passes, and removing a key route makes its
    case fail.
  - _Boundary: C5 Key Routing, C4 Scroll State_
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 6.1, 8.2_

- [x] 4.3 (P) Extend the wrapping suite for the height bound
  - At `rows: 24`, assert no ellipsis and no line wider than the panel across the
    existing tab/width matrix.
  - At a height that shows the whole body (`rows: 200`), keep the existing word and
    unbreakable-fragment preservation assertions, and assert the flattened body
    matches the recorded pre-change line sequence.
  - Observable: the extended suite passes at both heights and fails if a line is
    clipped or the layout drifts.
  - _Boundary: C2 Body Layout, C3 Body Window_
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 4.4 Verification sweep and repo consistency
  - Run `npm test` and `npm run typecheck`; confirm the blocked-status suites are
    still green with their own harness.
  - Eyeball `npm run preview -- --rows 24 --scenario options --width 60` while
    stepping page, Home and End.
  - Write the `AGENTS.md` height-budget/paging notes and the `CHANGELOG.md`
    `Unreleased` patch entry the repo convention requires for a user-visible change.
  - Observable: both commands exit 0, the preview frames fit, and the two documents
    describe the shipped behavior.
  - _Requirements: 8.4, 8.5_
