# Design Document

## Overview

**Purpose**: This feature makes the interactive `ask_user_question` panel fit the
terminal it is drawn in, so nothing is pushed out of reach on short terminals,
long option lists can be paged, and the user can always see where they are in the
list.

**Users**: Anyone answering a question through the panel — in practice, an agent
runner on a 24-row terminal answering a 12- or 20-option checklist, or reviewing
many answers before submitting.

**Impact**: Changes the panel from an unbounded renderer into one that budgets
`render(width)` against the live terminal height, windows its body in
rendered-line space, and adds page, jump, and wrap-around navigation. The fallback
dialog flow, tool result formatting, and blocked-status reporting are untouched.

### Goals

- `render(w).length <= terminal rows - 1` for every panel state, at every width.
- Focused row and footer hints always visible; every rendered line reachable.
- Text never truncated — wrapping behaviour is unchanged.
- Page/Home/End/wrap navigation driven by the user's configured keybindings.
- A dim visible-range indicator while, and only while, the body is clipped.

### Non-Goals

- Any change to `schema.ts`, `state.ts`, `dialog.ts`, `index.ts` result rendering.
- Truncation, ellipsis, or horizontal scrolling.
- Mouse/drag scrolling or in-panel search.
- Alt-screen or `overlay: true` presentation.

## Boundary Commitments

### This Spec Owns

- The height budget of the custom-component panel and the layout that consumes it.
- The body window model: offset state, focus↔window consistency, clamping, and
  the visible-range indicator.
- Panel key routing for paging, row jumps and wrap-around, resolved through
  `KeybindingsManager`.
- The panel's render cache validity rule — lines are cached per `(width, rows)`.
- The developer preview's ability to render at a chosen terminal height.
- Test coverage for all of the above.

### Out of Boundary

- The fallback `select`/`input` dialog flow and its host-owned layout.
- `index.ts` `renderCall`/`renderResult` (the host clips them).
- Blocked-status emission: `runTuiForm`'s mount callback, the `blocked` option,
  OSC 7501 and the `herdr:blocked` bus announcement.
- Answer semantics: radio/checkbox/text selection, `Other`, comments, rephrase.
- Presentation mode changes (`overlay`, alt-screen).

### Allowed Dependencies

- `@earendil-works/pi-tui` 1.8.0: `wrapTextWithAnsi`, `visibleWidth`,
  `CURSOR_MARKER`, `KeybindingsManager`, `Editor`.
  (Already a peer + dev dependency; no new dependency is introduced.)
- `@earendil-works/pi-coding-agent` `ExtensionContext.ui.custom` and the `tui`
  handle it passes (`terminal.rows`, `requestRender`).
- Project-internal: `schema.ts` types (`NormalizedQuestion`, `OTHER_LABEL`),
  `state.ts` `AnswerStore`.

### Revalidation Triggers

- A pi-tui release that changes `Terminal.rows`, `CURSOR_MARKER`, the
  select/editor keybinding ids, or the custom-component factory signature.
- A host change that starts clipping, invalidating, or not re-rendering custom
  components per frame.
- A change to `runTuiForm`'s signature or the blocked-status wiring.
- A change to the never-truncate contract or the documented file layout in
  `AGENTS.md`.

## Architecture

### Existing Architecture Analysis

`form.ts` holds one closure per mounted form. It owns `currentTab`, `cursorIdx`,
`editMode`, and `cachedLines`, and returns `{ render, invalidate, handleInput }`.
`render(width)` builds the frame top-to-bottom by pushing lines through a wrapping
`add` helper; row rendering (`renderRow`) and the review/text bodies push directly
into that same buffer, so no row's rendered span is addressable afterwards.

Constraints preserved: `schema.ts`/`state.ts` stay TUI-free; only `form.ts` and
`dialog.ts` import pi-tui; all key handling goes through `KeybindingsManager`;
wrapping stays on `wrapTextWithAnsi`.

### Architecture Pattern & Boundary Map

```mermaid
graph TB
  Host[pi TUI host] -->|width and terminal rows| Panel[Form panel]
  Keys[Keybindings manager] --> Router[Key router]
  Router -->|focus, page, jump| Panel
  Panel --> Budget[Frame budget]
  Panel --> Layout[Body layout]
  Layout --> Blocks[Body blocks with row starts]
  Budget --> Window[Body window]
  Blocks --> Window
  Window --> Indicator[Visible range indicator]
  Window --> Frame[Assembled frame]
  Budget --> Frame
  Frame --> Host
```

**Architecture Integration**

- Selected pattern: single-component viewport pipeline (budget → layout → window →
  assemble) inside the existing factory closure. No new module.
- Domain/feature boundary: everything below the frame assembly line is local to the
  panel; the host only sees `render(width)` and `handleInput(data)`.
- Existing patterns preserved: `addHanging`/`wrapText`, row model helpers
  (`otherRow`, `commentRow`, `rowCount`), `refresh()` cache invalidation, `finish`
  bookkeeping.
- New components rationale: the budget/layout/window split is the minimum needed to
  keep row rendering and height fitting from fighting over one buffer.
- Steering compliance: no new dependency, keybindings stay declarative, layout
  stays in `form.ts`.

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| CLI / TUI | `@earendil-works/pi-tui` 1.8.0 | Terminal size, wrapping, keybindings, `Editor` | No new API surface beyond what is already imported |
| Extension host | `@earendil-works/pi-coding-agent` 1.8.0 | `ui.custom` factory, live `tui.terminal.rows` | Read each frame; never cached across frames |
| Runtime | Node ESM, TypeScript strict (`NodeNext`) | Types for blocks, windows, plans | No `any` on the new surfaces |
| Tooling | `tsx` + `node:test` | Keystroke and layout tests, preview | `node_modules` absent in worktree — install before verifying |

## File Structure Plan

### Directory Structure

```
form.ts                       # panel: budget, layout, windowing, key routing, render
scripts/preview.ts            # standalone renderer; gains --rows
__tests__/support.ts          # NEW shared stubs: theme, tui(rows), kb, mount()
__tests__/viewport.test.ts    # NEW height bound, drop order, indicator, resize
__tests__/keys.test.ts        # extended: paging, jumps, wrap, remap
__tests__/wrapping.test.ts    # extended: bound + reachability at rows 24
AGENTS.md                     # layout/paging notes
CHANGELOG.md                  # user-visible entry
```

### Modified Files

- `form.ts` — add `FramePlan`, `BodyLayout`, `BodyWindow` types and the functions
  that produce them; replace direct body pushes with block building; add
  `scrollOffset` state, cache key, new key routes, and caret-aware windowing.
- `scripts/preview.ts` — `--rows` (default 24), a 20-option checklist scenario, and
  page/jump/home/end keys in the stub bindings so paging can be eyeballed; usage
  comment updated.
- `__tests__/keys.test.ts` — switch to `support.ts`; add page/jump/wrap/remap and
  "page keys do not toggle/confirm" cases.
- `__tests__/wrapping.test.ts` — same stubs via `support.ts`; assert the height
  bound at `rows = 24` across the existing width matrix and that no line is lost.
- `AGENTS.md` — document the height budget, the drop order, and the new test file.
- `CHANGELOG.md` — one `Unreleased` / `### Patch Changes` bullet.

## System Flows

```mermaid
stateDiagram-v2
  [*] --> Unclipped
  Unclipped --> Clipped: body taller than body budget
  Clipped --> Clipped: focus moves, window re-anchors to row start
  Clipped --> Clipped: page key scrolls one window, focus snaps into view
  Clipped --> Unclipped: terminal grows or tab content shrinks
  Unclipped --> Unclipped: focus moves, offset stays zero
```

The panel never scrolls a body that fits: when `total <= bodyBudget` the offset is
forced to `0` and the indicator disappears. Focus changes always re-anchor the
window to the focused row's first line, then clamp to `maxOffset`; page keys move
the window and then set the focused row to the row intersecting the window top, so
focus and view cannot disagree.

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1, 1.2 | Frame bound from live terminal rows | C1 Frame Budget, C6 Cache | `FramePlan`, `render` cache key | Frame assembly |
| 1.3 | Missing height falls back to a fixed height | C1 | `resolveRows` | Frame assembly |
| 1.4 | Non-empty bounded frame at any height | C1, C2 | `FramePlan.assemble` ladder | Degradation |
| 2.1, 2.4 | Focused row stays in frame | C3 Window, C4 Scroll State | `offsetForRow`, `clampOffset` | Focus → offset |
| 2.2 | Footer hints reserved | C1 | `FramePlan.footerReserved` | Frame assembly |
| 2.3 | Tall focused row reachable | C3, C4 | `windowBody`, page scroll | Clipped → clipped |
| 3.1–3.4 | No truncation, wrapping preserved | C2 Layout | `wrapText`, `addHanging` (unchanged) | — |
| 3.5 | Every body line reachable | C3, C4 | `windowBody`, `clampOffset` | Page scroll |
| 4.1, 4.2 | Page keys scroll one window | C4, C5 | `pageBy`, `KeybindingsManager.matches` | Page scroll |
| 4.3, 4.4 | Up/down wrap at ends | C4 | `moveFocus` | Focus → offset |
| 4.5 | Home/End jump to first/last row | C4, C5 | `moveFocus("first" \| "last")` | Focus → offset |
| 4.6 | Remapped keys honored | C5 | `KeybindingsManager.matches` | — |
| 4.7 | Page/jump never toggles or confirms | C5 | handler order | — |
| 4.8 | Wrap/jump when the list fits | C4 | `moveFocus` clamp-free wrap | — |
| 4.9 | Focus and view stay consistent | C4 | `rowAtLine` | Page scroll |
| 5.1–5.3 | Visible-range indicator | C3 | `indicatorText` | Frame assembly |
| 6.1 | Text editor keeps caret line visible | C2, C3 | `caretLine`, `CURSOR_MARKER` | Focus → offset |
| 6.2, 6.3 | Review body bound, scrollable, lossless | C2, C3, C4 | `reviewBody`, `windowBody` | Page scroll |
| 6.4 | Review fits → no scroll, no indicator | C3, C4 | `clipped` | Unclipped |
| 7.1–7.4 | Whole-region drop order | C1 | `DROP_ORDER`, `FramePlan.dropped` | Degradation |
| 8.1–8.3 | Answer semantics unchanged | — (unchanged paths) | `handleInput` | — |
| 8.4 | Fallback dialogs unaffected | — | `runDialogForm` (untouched) | — |
| 8.5 | Blocked-status reporting unchanged | — | mount callback (untouched) | — |
| 8.6 | Control keys discoverable | C5 | `footerHint` | Frame assembly |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| C1 Frame Budget | Panel layout | Decide frame budget and which chrome survives | 1.1–1.4, 2.2, 7.1–7.4 | pi-tui `Terminal.rows` (P0) | Service, State |
| C2 Body Layout | Panel layout | Build addressable body blocks with row starts | 3.1–3.4, 6.1–6.3 | `wrapText`/`addHanging` (P0), `AnswerStore` (P0) | Service |
| C3 Body Window | Panel layout | Window blocks to a budget, produce the indicator | 2.1, 2.3, 3.5, 5.1–5.3, 6.1–6.4 | C2 (P0), C1 (P0) | Service |
| C4 Scroll State | Panel state | Own `scrollOffset`, keep focus and view consistent | 2.1, 2.3, 2.4, 4.1–4.9, 6.4 | C3 (P0), C1 (P0) | State |
| C5 Key Routing | Panel input | Route page/jump/nav keys through the manager | 4.1–4.9, 8.1–8.3, 8.6 | `KeybindingsManager` (P0) | Service |
| C6 Render Cache | Panel render | Cache lines per `(width, rows)` | 1.2 | C1 (P0) | State |
| C7 Preview CLI | Tooling | Render a frame at a chosen height | 1.1 (verification aid) | `scripts/preview.ts` (P0) | Service |
| C8 Test Support | Testing | Shared stubs and a configurable mount helper | all (verification) | `node:test` (P0) | Service |

C2, C3, C4, C5, C6 live inside the `runTuiForm` factory in `form.ts`; they are
described as components for task boundaries, not as separate files.

### Panel Layout

#### C1 Frame Budget

| Field | Detail |
|-------|--------|
| Intent | Turn a terminal height plus measured chrome into a body budget and a drop list |
| Requirements | 1.1, 1.2, 1.3, 1.4, 2.2, 7.1, 7.2, 7.3, 7.4 |

**Responsibilities & Constraints**
- Owns `BUDGET_FALLBACK_ROWS = 24`, `MIN_FRAME_ROWS = 1`, and the canonical chrome
  order used for measurement.
- Budget is `max(1, resolveRows(tui) - 1)`; the reserved tail is the bottom rule
  (1 line) plus the wrapped footer hint lines (plus the indicator row, which
  replaces the existing blank spacer and therefore costs nothing extra).
- The footer it measures is the footer that will actually print. A clipped body
  shows the longer hint line (it gains the paging/jump keys), but whether the body
  clips depends on the budget being computed, so the plan is made in two phases:
  plan against the plain footer; if the body still overflows, re-plan against the
  clipped footer. Reserving the longer footer for every frame would drop a chrome
  region in the band where only the footer differs.
- Drops whole regions in `DROP_ORDER = ["description", "title", "tabs", "prompt"]`
  while `reserved + chrome + 1 > budget`; never emits a partial region.
- When even the minimum viable frame does not fit (`budget < reserved + 1`), applies
  the extreme ladder: drop the footer hint, then the bottom rule, then the body.
  The frame always contains at least one line and never more than `budget`.

**Dependencies**
- Inbound: panel factory — provides `tui` (P0)
- Outbound: C2 (chrome and body lines), C6 (cache) — measurement only (P0)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### Service Interface
```typescript
type ChromeRegion = "description" | "title" | "tabs" | "prompt";

/** The share of the budget the body gets, and which chrome regions survived. */
interface FramePlan {
  readonly kept: ReadonlySet<ChromeRegion>;
  readonly bodyBudget: number;
  readonly showFooter: boolean;
  readonly showRule: boolean;
}

declare function resolveRows(tui: TUI): number;
declare function measureChrome(
  chrome: Record<ChromeRegion, string[]>,
  kept: ReadonlySet<ChromeRegion>,
): number;
declare function planFrame(
  budget: number,
  chrome: Record<ChromeRegion, string[]>,
  footerLines: number,
): FramePlan;
```
- Preconditions: `chrome` is already wrapped for the current width; `footerLines`
  is the wrapped height of the footer that will print; `budget >= 1` (the renderer
  clamps it, so a rule line always fits).
- Postconditions: `bodyBudget >= 0`; `bodyBudget <= budget`; `kept` contains only
  the regions with content and survives as a suffix of `DROP_ORDER` (regions are
  only ever removed in that order); every kept region is emitted with all of its
  lines. Rows that no whole region can fill are left blank.
- Invariants: the bottom rule and footer are reserved before body space; the frame
  total never exceeds `budget`.
- Amendment: `FramePlan` exposes the kept set plus the tail flags instead of a
  separate `ChromeBlock` list and `dropped` array — the renderer needs to know what
  survived, not a second copy of the lines, and the measurement above moved into
  `measureChrome` so `planFrame` can be re-run for a second footer height. Both
  helpers are exported so the frame suites can assert the arithmetic directly.

#### C2 Body Layout

| Field | Detail |
|-------|--------|
| Intent | Render each body variant into addressable blocks, recording where each navigable row starts |
| Requirements | 3.1, 3.2, 3.3, 3.4, 6.1, 6.2, 6.3 |

**Responsibilities & Constraints**
- Owns the three body builders: option rows (including the `Other` row, comment row
  and the inline editor block when editing), the text-question editor block, and
  the review body (heading, per-question values, comments, required hint, nav hint).
- Produces `BodyLayout` with `rowStarts[row] = index of that row's first line`, so
  focus can be mapped to a line and back.
- Wrapping stays on `wrapText`/`addHanging`; block lines are final, already-wrapped
  strings. No builder may shorten a line.

**Dependencies**
- Inbound: `AnswerStore` state, `currentTab`, `cursorIdx`, `editMode` (P0)
- Outbound: none

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface
```typescript
interface BodyBlock {
  readonly lines: readonly string[];
  /** Navigable row index when this block can hold focus (option rows only). */
  readonly row?: number;
}

interface BodyLayout {
  readonly blocks: readonly BodyBlock[];
  readonly rowStarts: readonly number[];
  readonly total: number;
}

declare function layoutOptions(/* panel state */): BodyLayout;
declare function layoutText(/* panel state */): BodyLayout;
declare function layoutReview(/* panel state */): BodyLayout;
```
- Preconditions: called after `commitEditor()`/state updates, once per render.
- Postconditions: `total === sum(blocks.lines.length)`; `rowStarts` is ascending and
  every entry is in `[0, total)`; `rowStarts.length === rowCount(q)` for options.
- Invariants: flattening blocks in order reproduces the pre-change line sequence
  for content that fits (no behavioural drift).

#### C3 Body Window

| Field | Detail |
|-------|--------|
| Intent | Map `(layout, bodyBudget, offset)` to the visible slice and the range indicator |
| Requirements | 2.1, 2.3, 3.5, 5.1, 5.2, 5.3, 6.1, 6.4 |

**Responsibilities & Constraints**
- Pure functions; no state.
- `clipped = total > budget`; when not clipped the returned window is the whole
  body and the indicator is empty.
- Indicator text: `(n-m of N)`, dim styled, rendered in the spacer row above the
  footer hint only while clipped. `N` counts body *items*, not lines: option rows
  for a list, answers for the review body (so a 20-option list wrapped onto 61
  lines still reads `of 21`). Lines are the unit only for bodies with no rows
  (`rowStarts.length === 0`), such as the text editor.
- `n`/`m` come from `rowAtLine(start)` / `rowAtLine(end - 1)`, so a window that
  starts or ends mid-item still reports the item it belongs to.
- Text questions: locates the caret line by finding `CURSOR_MARKER` in the editor's
  rendered lines (`Editor.render` emits it) and prefers a window that contains it.

**Dependencies**
- Inbound: C2 layout, C1 body budget (P0)
- Outbound: C4 offset state (P0)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface
```typescript
interface BodyWindow {
  readonly lines: readonly string[];
  readonly start: number;
  readonly end: number;
  readonly clipped: boolean;
}

declare function windowBody(layout: BodyLayout, budget: number, offset: number): BodyWindow;
declare function maxOffset(layout: BodyLayout, budget: number): number;
declare function clampOffset(layout: BodyLayout, budget: number, offset: number): number;
declare function indicatorText(layout: BodyLayout, view: BodyWindow): string | null;
```
- Preconditions: `budget >= 0`.
- Postconditions: `0 <= start <= end <= total`; `end - start <= budget`;
  `window.lines === flatten(blocks).slice(start, end)`; `clipped === total > budget`.
- Invariants: lines are returned verbatim — the window never rewrites a line.

#### C4 Scroll State

| Field | Detail |
|-------|--------|
| Intent | Own `scrollOffset` and the focus↔window transitions |
| Requirements | 2.1, 2.3, 2.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.8, 4.9, 6.1, 6.4 |

**Responsibilities & Constraints**
- State: `scrollOffset: number` (rendered lines). Reset to `0` on tab switch.
- Focus move (up/down/Home/End): `cursorIdx = wrapOrClamp(...)`, then
  `scrollOffset = min(rowStarts[cursorIdx], maxOffset)` — the focused row's first
  line becomes the window top unless the clamp pulls it in from the end.
- Page move: `scrollOffset = clampOffset(offset ± bodyBudget)`; then
  `cursorIdx = rowAtLine(offset)` when the question has rows, so focus snaps to the
  row intersecting the window top.
- Caret (text question / inline editor): `scrollOffset = clamp(caretLine - bodyBudget + 1, 0, maxOffset)`.
- If the body no longer overflows (height grew, tab content shrank), `scrollOffset = 0`.

**Dependencies**
- Inbound: C3 helpers, C1 budget (P0)
- Outbound: `refresh()` to invalidate the frame cache (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### State Management
- State model: one integer offset plus `cursorIdx`; both are `render` inputs, not
  persisted anywhere.
- Persistence: none — the offset dies with the mounted form.
- Concurrency: single-threaded; all transitions happen in `handleInput` or at the
  start of `render`, never both.

#### C5 Key Routing

| Field | Detail |
|-------|--------|
| Intent | Add page, jump and wrap navigation without disturbing existing bindings |
| Requirements | 4.1–4.9, 8.1, 8.2, 8.3, 8.6 |

**Responsibilities & Constraints**
- Resolution only through `KeybindingsManager`: `tui.select.pageUp`,
  `tui.select.pageDown`, `tui.editor.cursorLineStart` (Home),
  `tui.editor.cursorLineEnd` (End), plus the existing `tui.select.up/down/confirm/
  cancel`, `tui.input.tab`, `tui.editor.cursorLeft/Right`.
- The mounted component declares `capturesViewportInput`, because in fullscreen
  mode the alt-screen's input listener shadow-binds `tui.altScreen.pageUp/pageDown`
  (same default keys) and consumes them before focus dispatch. Deferral only affects
  keyboard viewport input; mouse wheel is dispatched earlier in the same handler.
- Page keys are detected with `matches()` and scroll the window by content.
  `getSelectPageIndex` is deliberately not used: it steps by a row count, which
  cannot express a page of rendered lines and would strand a row taller than the
  window.
- Options-list handler order: cancel → tab/left/right → up → down → pageUp →
  pageDown → Home → End → `Space` (checkbox only) → confirm. Page and jump keys
  return before the toggle/confirm branches.
- Submit-tab order: cancel → confirm → tab switch → up/down (±1 line) → page
  (±bodyBudget) → Home/End (`0` / `maxOffset`).
- Edit mode and text questions keep forwarding input to `Editor` unchanged,
  including its own page-key handling for autocomplete; only the caret-aware
  window applies.
- `footerHint` gains page/jump hints when the body is clipped, and keeps the
  existing per-question control hints otherwise. The review body no longer repeats
  the nav hint; the footer owns it.

**Dependencies**
- Inbound: `kb` from the factory (P0)
- Outbound: C4 transitions (P0), `KeybindingsManager.matches` (P0)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface
```typescript
declare function pageBy(direction: -1 | 1): void;   // scrolls C4 by bodyBudget
declare function moveFocus(target: "first" | "last" | "prev" | "next"): void;
```
- Preconditions: not in edit mode; question has rows (`rowCount(q) > 0`) except for
  the Submit tab where focus is meaningless.
- Postconditions: focus stays within `[0, rowCount - 1]`; wrap applies only to
  prev/next; offset is clamped; store state is untouched.
- Invariants: page/jump keys never toggle a checkbox, open an editor, confirm, or
  change tab.

#### C6 Render Cache

| Field | Detail |
|-------|--------|
| Intent | Keep the frame cache correct across resizes |
| Requirements | 1.2 |

**Responsibilities & Constraints**
- `cached: { width: number; rows: number; lines: string[] } | undefined`; `render`
  recomputes when `width` or `resolveRows(tui)` differs from the cached key.
  `refresh()`/`invalidate()` clear it.

**Contracts**: State [x]

##### State Management
- State model: `{ width, rows, lines }` captured at render time.
- Invariants: a cached line array is only returned for the exact `(width, rows)` it
  was built for.

#### C7 Preview CLI

| Field | Detail |
|-------|--------|
| Intent | Render one frame at a chosen terminal height without launching pi |
| Requirements | 1.1 (verification aid) |

**Responsibilities & Constraints**
- `--rows N` (default 24) feeds the `tui` stub's `terminal.rows`.
- Adds a 20-option checklist scenario and the `tui.select.pageUp`/`pageDown`,
  `tui.editor.cursorLineStart`/`cursorLineEnd` entries to the stub bindings, so a
  clipped frame and its paging can be stepped through key by key.
- The usage header documents `--rows` and the new scenario. No behavioural code
  path is added or bypassed.

**Contracts**: Service [x]

#### C8 Test Support

| Field | Detail |
|-------|--------|
| Intent | One set of stubs and a configurable mount helper for panel tests |
| Requirements | all (verification) |

**Responsibilities & Constraints**
- Exports `makeTheme()`, `makeTui(rows)`, `makeKeybindings(overrides)`,
  `mountForm(questions, { rows, title, keys })` returning
  `{ press, render, setRows, result }`. `setRows` mutates the stub so the resize
  path can be tested.
- The panel-state suites (`keys.test.ts`, `wrapping.test.ts`) migrate onto it; the
  blocked-status suites keep their own promise/announce harness, which this feature
  does not touch. No assertion semantics change.

**Contracts**: Service [x]

##### Service Interface
```typescript
interface MountedForm {
  press(...keys: string[]): void;
  render(width: number): string[];
  setRows(rows: number): void;
  readonly result: FormResult | undefined;
}
declare function mountForm(questions: Question[], options?: MountOptions): Promise<MountedForm>;
```
- Preconditions: none.
- Postconditions: the returned panel is the one `ctx.ui.custom` captured; `render`
  invalidates before drawing so each call is a fresh frame.

## Error Handling

### Error Strategy

The panel has no I/O and no failure mode that can throw into the host; the error
strategy is degraded rendering plus explicit invariants.

### Error Categories and Responses

- **Unknown terminal height** (`rows` missing, `0`, `NaN`): fall back to 24, the same
  default `ProcessTerminal` uses. Frame stays bounded (1.3).
- **Terminal shorter than the minimum frame** (`rows <= 2`): apply the extreme
  ladder (footer → bottom rule → body) and emit at least one line (1.4).
- **Body taller than the budget**: window it; never clip a line (3.3).
- **Offset out of range** after a height or tab change: clamp at the start of
  `render`, then re-anchor focus if the window moved (4.9).
- **Editor caret marker absent** (unfocused editor): treat the caret as the last
  editor line and keep the window at `maxOffset`.
- **Rows left over after a drop**: emit nothing for them. Regions are never
  rendered in part, so when the next whole region does not fit the frame is simply
  shorter than `budget` (1.1 is an upper bound, not a fill target).

### Monitoring

None added. The panel is test-verified; no runtime logging is introduced (the
existing pi debug paths cover the host side).

## Testing Strategy

Derived from the acceptance criteria; all tests drive the real `runTuiForm` with
real escape sequences through stubbed `ui.custom`, and assert on frame text.

- **Unit Tests** (`__tests__/viewport.test.ts`)
  - Budget: every `wrapping.test.ts` scenario at widths 20/30/40/52/60/80/100/120/200
    with `rows = 24` satisfies `render(w).length <= 23` (1.1).
  - Resize: render at `rows = 40`, `setRows(24)`, render again; bound applies and
    the frame is rebuilt (1.2, C6).
  - Fallback: `rows = 0` uses 24; `rows = 1, 2, 3, 4` stay non-empty and bounded (1.3, 1.4).
  - Focus/hints: with a 20-option list at `rows = 24`, the focused label and footer
    hints are in the frame at every row (2.1, 2.2).
  - Drop order: narrow width + tiny height drops description, then title, then tabs,
    then prompt — each whole, never partial (7.1–7.4).
  - Indicator: `(n-m of N)` appears only while clipped and tracks the window; the
    frame stays within budget while it is shown (5.1–5.3).
  - Tall focused row: at width 20 the first option's description scrolls and every
    line is reachable (2.3, 3.5).
  - Review tab: long review body is bounded, scrolls, loses no answer (6.2, 6.3, 6.4).
- **Integration Tests** (`__tests__/keys.test.ts`)
  - `pageDown`/`pageUp` scroll one window and clamp; focus snaps into view (4.1, 4.2, 4.9).
  - `up` at row 0 wraps to the last row; `down` at the last wraps to row 0 (4.3, 4.4).
  - `Home`/`End` jump to first/last row, including when the list fits (4.5, 4.8).
  - Remapped page/Home ids still act (4.6); page keys never toggle a checkbox,
    open an editor, or advance a question (4.7).
  - Text question: a long value keeps the caret line visible in a bounded frame (6.1).
- **E2E/UI Tests** (`__tests__/wrapping.test.ts`)
  - Existing no-ellipsis / no-overflow assertions hold at `rows = 24` for every tab (3.1–3.4).
  - Flattened frame text still contains every word of long prompts/options (3.1).
- **Manual verification**
  - `npm run preview -- --rows 24 --scenario checkbox --keys " ,down, "` and the
    20-option scenario at widths 40/60/80, including page, Home and End steps.
  - `npm test` and `npm run typecheck` (install/link `node_modules` in the worktree first).
