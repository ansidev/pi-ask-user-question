# Research & Design Decisions

## Summary

- **Feature**: `form-viewport`
- **Discovery Scope**: Extension (existing pi TUI extension, single panel component)
- **Key Findings**:
  - The overflow is real and permanent in both render modes: `TuiMainScreen`
    writes every returned line and pins the viewport to the bottom
    (`previousViewportTop = bufferLength - height`), and the default
    `tuiMode: "fullscreen"` (`TuiAltScreen`) clips to the **last** `height` rows.
    Neither mode can recover the top of an over-tall panel, so the panel must
    bound itself.
  - `tui.terminal.rows` is a live getter (`process.stdout.rows || $LINES || 24`)
    on `ProcessTerminal`, but the host's resize path calls `requestRender()`
    without `invalidate()`. Any render cache must therefore be keyed on
    `(width, rows)` — this is a correctness requirement, not an optimisation.
  - pi-tui 1.8.0 ships no reusable visible-range helper and no
    `tui.select.home` / `tui.select.end` binding. `SelectList` truncates and takes
    a fixed `maxVisible`, so it cannot be adopted under the never-truncate
    contract.

## Research Log

### How the host renders an over-tall custom component

- **Context**: Confirm the issue's root cause and whether the main screen clips.
- **Sources Consulted**: `pi-tui/dist/tui-main-screen.js` (`doRender`, line
  ~233–311), `pi-tui/dist/tui-alt-screen.js` (~1481), `pi-tui/dist/tui.js`
  (`Container.render`, `renderChildLines`, `requestRender`, `invalidate`).
- **Findings**:
  - `TuiMainScreen.doRender` writes every line returned by the root component
    into scrollback; there is no height slicing (only overlay content is sliced).
  - The viewport is pinned: `previousViewportTop = max(0, bufferLength - height)`.
  - Fullscreen mode clips the screen to the last `height` lines.
  - `render(width)` is re-invoked every frame; component caches are only cleared
    when a component is explicitly invalidated.
  - Resize: `terminal.start(..., () => this.requestRender())` →
    `contentChanged = true`; `invalidate()` is never called on resize.
  - `CURSOR_MARKER = "\u001B_pi:c\u0007"` is exported and searched by the host in
    the last `height` lines, so a caret above the viewport loses the hardware
    cursor — another reason to bound the frame.
- **Implications**: the panel must budget from `tui.terminal.rows` itself; the
  line cache must include `rows`; the caret's rendered line can be located by
  searching for `CURSOR_MARKER` in `Editor.render()` output.

### Paging and jump primitives available in pi-tui 1.8.0

- **Context**: Implement page keys and Home/End without hardcoded escapes.
- **Sources Consulted**: `pi-tui/dist/keybindings.{d.ts,js}`,
  `components/select-list.js`, `components/editor.d.ts`.
- **Findings**:
  - `getSelectPageIndex(kb, data, selectedIndex, itemCount, pageSize)` returns
    `clamp(selectedIndex ± pageSize, 0, itemCount - 1)`, `undefined` for non-page
    keys, and `0` for an empty list (caller must guard `itemCount > 0`). It steps
    by *rows*, so it cannot page rendered lines; the implementation detects page
    keys with `matches()` and scrolls content instead.
  - Defaults: `tui.select.pageUp` = pageUp, `tui.select.pageDown` = pageDown;
    `tui.editor.cursorLineStart` = `["home", "ctrl+a"]`,
    `tui.editor.cursorLineEnd` = `["end", "ctrl+e"]`; `tui.altScreen.top/bottom`
    = `ctrl+home`/`ctrl+end`. No `tui.select.home/end` exists.
  - No default collisions with `tui.select.up/down/confirm/cancel` or
    `tui.input.tab`.
  - `SelectList`'s indicator is cursor position `(i/total)`; no `(n-m of N)`
    visible-range helper exists. Range math (`getVisibleRange`) is duplicated as
    private methods in several selectors and is not exported.
  - `SelectList` wraps `up`/`down` at the ends; the panel currently clamps.
- **Implications**: reuse `tui.select.pageUp/pageDown` and
  `tui.editor.cursorLineStart/cursorLineEnd`; page by content with `matches()`;
  write the small range/indicator helper locally.

### Never-truncate contract vs. bounded height

- **Context**: The project forbids truncation, yet the frame must fit.
- **Sources Consulted**: `AGENTS.md` (never truncate), `form.ts`
  (`wrapText`, `addHanging`, `renderRow`), `__tests__/wrapping.test.ts`.
- **Findings**: every consumer of the panel measures with `wrapTextWithAnsi` /
  `visibleWidth`; tests assert no ellipsis and no line wider than the panel.
  `wrapTextWithAnsi` breaks an unbreakable word across lines rather than clipping.
- **Implications**: height overflow is solved only by moving the window; a
  partially visible row at a window boundary is acceptable because every line
  stays reachable, but no rendered line may be shortened.

### Measured worst case at `rows = 24`

- **Context**: Decide whether row-atomic windowing can satisfy the height bound.
- **Sources Consulted**: `wrapTextWithAnsi` measured directly against the
  `wrapping.test.ts` fixtures; issue AUQ-5's rendered-line table.
- **Findings** (first option = label + description):

  | width | title | prompt | option 1 (label+desc) | unbreakable | cjk |
  | ----- | ----- | ------ | --------------------- | ----------- | --- |
  | 20    | 4     | 10     | 19                    | 8           | 7   |
  | 40    | 2     | 5      | 8                     | 4           | 3   |
  | 80    | 1     | 2      | 3                     | 2           | 2   |

- **Implications**: at width 20 the focused row alone (19 lines) is nearly the
  whole 23-line budget, so pinned chrome can never all survive and a row-atomic
  window cannot both fit and show the focused row. Line-space windowing plus a
  whole-block drop order is required. This is why the requirements were amended
  so page keys scroll the window by content and focus snaps into view.

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
| ------ | ----------- | --------- | ------------------- | ----- |
| In-place line-space windowing in `form.ts` | Panel keeps a full logical frame and windows the body against `rows - 1` | No new module; one place to read; matches existing single-file component | `form.ts` grows by roughly 150–200 lines | **Selected** (user choice A) |
| Separate pure viewport module | Extract budget/window math into a TUI-light file consumed by `form.ts` | Unit-testable math; smaller `form.ts` | New file in a layout documented as five modules; needs an `AGENTS.md` layering amendment | Rejected for now |
| Reuse `SelectList` | Delegate list rendering and paging | Battle-tested scrolling | Truncates (breaks never-truncate), fixed `maxVisible`, no `(n-m of N)` | Rejected |
| `ScrollView` + `overlay: true` | Let pi-tui scroll a viewport | Less custom code | Floats over the transcript; changes documented blocked-status behaviour | Rejected (also rejected in the issue) |
| Host-delegated scrolling (`capturesViewportInput`) | Ask the host to scroll the panel | No panel-side budget | Only honoured by alt-screen mode | Rejected |

## Design Decisions

### Decision: `(width, rows)` cache key

- **Context**: `cachedLines` short-circuits `render`, and the host never
  invalidates on resize.
- **Alternatives Considered**: 1) Call `invalidate()` from a resize listener the
  extension installs; 2) re-render unconditionally each frame.
- **Selected Approach**: store the cache together with the `width` and `rows` it
  was produced for; recompute when either differs.
- **Rationale**: the extension has no unambiguous resize hook that is also correct
  for both render modes; keying is local, cheap, and provably fresh because the
  host re-invokes `render` every frame.
- **Trade-offs**: a full re-render on every resize instead of none — negligible.
- **Follow-up**: test by rendering at `rows: 40`, then changing the stub to 24 and
  rendering again without touching key state.

### Decision: Whole-block chrome drops, line-space body window

- **Context**: A focused option row can consume nearly the whole budget at narrow
  widths, and pages of rows cannot make a tall row's remainder reachable.
- **Alternatives Considered**: 1) Row-atomic window over the option list; 2)
  line-space window over the whole body with pinned chrome; 3) allow overflow at
  extreme widths.
- **Selected Approach**: pinned chrome (top rule, title, description, tabs, prompt,
  bottom rule, footer) is dropped as **whole** regions in the order description →
  title → tab bar → prompt; the body — option rows including the inline editors,
  the text editor, and the review content — is windowed in rendered-line space.
- **Rationale**: satisfies no-truncation, keeps focus and hints visible, and keeps
  every line reachable; matches the user's chosen degradation policy.
- **Trade-offs**: a row can be partially visible at a window boundary; at very
  narrow widths the prompt can be dropped while answering.
- **Follow-up**: assert the drop order and the bound at widths 20–200, rows 24.

### Decision: Paging scrolls content, focus snaps into view

- **Context**: Requirements 4.1/4.2 (as first approved) moved the focused row by a
  page of rows, which contradicts 2.3/3.5 for a row taller than a window.
- **Alternatives Considered**: 1) Row-stepping pages, accepting unreachable
  remainders; 2) line-space pages with focus snapping to a visible row.
- **Selected Approach**: page keys move `scrollOffset` by `bodyBudget` lines,
  clamped; the focused row is then set to the row intersecting the window top.
  Up/Down/Home/End move focus and re-anchor the window to the focused row's first
  line, clamped to `maxOffset`.
- **Rationale**: only line-space paging makes a tall row's remainder reachable; on
  single-line rows it is indistinguishable from page-of-rows stepping.
- **Trade-offs**: with wrapped rows, "a page" is a window of content rather than a
  fixed row count.
- **Follow-up**: requirements were amended (4.1, 4.2, new 4.9) and re-approved.

### Decision: Home/End via `tui.editor.cursorLineStart` / `cursorLineEnd`

- **Context**: pi-tui has no select-scoped home/end action.
- **Alternatives Considered**: 1) literal home/end keys via the editor bindings;
  2) `ctrl+home`/`ctrl+end` via `tui.altScreen.top/bottom`; 3) both.
- **Selected Approach**: `tui.editor.cursorLineStart` / `tui.editor.cursorLineEnd`,
  which default to `home` / `end` (and `ctrl+a` / `ctrl+e`).
- **Rationale**: user choice; keeps resolution inside `KeybindingsManager` so
  remaps are honoured.
- **Trade-offs**: `ctrl+a` / `ctrl+e` also jump rows outside the editor.
- **Follow-up**: a keystroke test that remaps the ids and confirms the jump follows.

## Risks & Mitigations

- **Stale frame after resize** — cache keyed on `(width, rows)`; regression test
  changes the stub height between renders.
- **Indicator eats the body budget** — the indicator replaces the existing blank
  spacer above the footer hint instead of adding a line; a test asserts the total
  line count stays within budget while clipped.
- **Extreme heights** (`rows` 1–4) — explicit degradation ladder and a hard
  post-assembly clamp; test at `rows = 1, 2, 3, 4`.
- **Regression of blocked-status behaviour** — the mount callback, `blocked`
  option and message precedence are untouched; the existing suite must stay green.
- **Tests cannot run in the worktree** (`node_modules` is gitignored and absent) —
  install or link before verification; recorded in the task plan.
- **`tui.terminal.rows` unreported** — fall back to 24 (pi's own default) rather
  than rendering unbounded.

## References

- `pi-tui/dist/tui-main-screen.js` — regular-mode renderer, viewport pinning.
- `pi-tui/dist/tui-alt-screen.js` — fullscreen clipping (last `height` rows).
- `pi-tui/dist/terminal.js:450` — `get rows()` with `process.stdout.rows || $LINES || 24`.
- `pi-tui/dist/tui.js` — `requestRender`, `invalidate`, `CURSOR_MARKER`.
- `pi-tui/dist/keybindings.js:238` — `getSelectPageIndex`.
- `pi-tui/dist/components/select-list.js:139` — `getVisibleRange` reference math.
- `AGENTS.md` — never-truncate contract, layering, testing conventions.
- Issue AUQ-5 — measured rendered-line table and rejected alternatives.
- `.kiro/specs/form-viewport/brief.md` — discovery decisions.

### Decision: the visible-range indicator counts items, not lines

- **Context**: The window moves in rendered-line space, so the first implementation
  reported `(start + 1-end of total)` lines. With descriptions, a 20-option list
  (21 rows) wraps onto 61 lines at width 60, and the frame read `(1-15 of 61)`.
  Users read `of 61` as 61 options and reported it as a bug.
- **Alternatives Considered**: keep lines and label the unit (`(lines 1-15 of 61)`);
  show both units; count items.
- **Selected Approach**: count items — option rows for lists, answers for the review
  body, lines only where there are no rows to count. `n`/`m` are the items owning
  the window's first and last visible line, via `rowAtLine`.
- **Rationale**: the number the user compares against is the number of things they
  can select; a row count matches that mental model and stays stable when the
  terminal gets narrower. Requirement 5.1 was amended for this.
- **Trade-offs**: an item taller than the window collapses the range to one item
  (`(3-3 of 21)`), so the tall-row reachability test proves completeness by content
  rather than by the range counter.

