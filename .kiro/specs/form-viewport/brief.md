# Brief: form-viewport

## Problem

The panel has no height budget. It renders every line and lets the host deal with
the overflow, which it does badly: `TuiMainScreen` keeps the viewport pinned to
the bottom (`previousViewportTop = bufferLength - height`), so the **top** of the
panel scrolls out of the terminal and the user cannot bring it back.

Measured on the real form:

| scenario                        | width | lines |
| ------------------------------- | ----- | ----- |
| 1 radio question, 3 described   | 40    | 25    |
| 1 radio question, 3 described   | 80    | 20    |
| 12-option checklist             | 60    | 32    |
| 20-option checklist             | 60    | 31    |

At a 24-row terminal the title, tab bar, prompt and the first options are lost.
Nothing pages either: `tui.select.pageUp` / `pageDown` are real bindings the form
never reads, up/down clamp instead of wrapping, so reaching `Other` in a
20-option list costs 20 keypresses. In fullscreen mode (`TuiAltScreen`, the
default `tuiMode`) the clip keeps the *last* `height` rows, so the same content
loses its top there too.

## Current State

- `form.ts:350` — `render(width)` takes width only. No height source, no scroll
  offset, no paging. `cachedLines` is the only cache and has no key.
- `form.ts:301,306` — `cursorIdx` clamps at both ends (`Math.max(0, …)` /
  `Math.min(rowCount - 1, …)`).
- Key handling (`form.ts:206-350`) matches only `tui.select.up` / `down`,
  `confirm`, `cancel`, `tui.input.tab`, and `tui.editor.cursorLeft` / `Right`.
- `form.ts:354` — `const maxW = Math.min(width, 120)` is a width cap only.
- Option rows are rendered straight into the output buffer (`renderOptions`,
  `renderRow`), so a row's rendered span is not addressable after the fact.
- Tests stub `tui.terminal = { rows: 40, columns: 120 }` and assert on frame text
  only; no test presses a page key or checks a line count. `scripts/preview.ts`
  has `--width` but no `--rows`.

## Desired Outcome

The panel always fits the terminal, at any width and any terminal height, with no
content truncated. The user can reach every row and every rendered line:

- `render(w).length <= rows - 1` for the whole `wrapping.test.ts` matrix at
  `terminal.rows = 24`.
- The focused row and the footer hints are always inside the frame.
- Wrapping is unchanged: nothing is clipped, no ellipsis, unbreakable words still
  break across lines, CJK still measures correctly.
- `PageUp` / `PageDown` move by a window, `Home` / `End` jump to the first / last
  row, and `↑` / `↓` wrap around the ends.
- A dim visible-range indicator appears only when the body is clipped.

## Approach

**In-place line-space windowing inside `form.ts`** (chosen over a separate
viewport module, and over reusing pi-tui's `SelectList` / `ScrollView`).

1. `render(width)` reads `tui.terminal.rows` (a live getter on `ProcessTerminal`;
   falls back to 24) and takes a budget of `rows - 1`, leaving the last row free
   for the host's own status/cursor line.
2. Chrome is built first — top rule, title, description, tab bar, prompt/type
   tag/`*required`, bottom rule and footer hint. These stay pinned when they fit;
   when they do not, blocks are dropped whole in priority order (description
   first), never clipped.
3. The body region (option rows for radio/checkbox, the review body for the
   Submit tab, the editor for a text question) is windowed in **rendered-line
   space**: the residual budget is applied to the wrapped lines of the body, so a
   row taller than the budget stays scrollable instead of disappearing. Rows are
   atomic when they fit; a partially visible row at a boundary is reachable by
   scrolling. No line is ever truncated.
4. The window starts at the first rendered line of the focused row and is pulled
   back only as far as needed to fill the budget, then clamped to bounds —
   `SelectList`-parity centring, adapted to line space.
5. A dim `(n-m of N)` indicator reports the **visible range** of the body's
   rendered lines when — and only when — the body is clipped. (`SelectList` shows
   cursor position `(i/total)`; the issue asks for the window range, so this is
   new, small code: no reusable helper exists in pi-tui 1.8.0.)
6. `cachedLines` is keyed on `(width, rows)`. This is mandatory, not an
   optimisation: the host's resize path calls `requestRender()` without
   `invalidate()`, so an unkeyed cache would keep a stale height budget after a
   resize.
7. Key handling adds `tui.select.pageUp` / `tui.select.pageDown` (via pi-tui's
   `getSelectPageIndex`, with `pageSize` = the current window height in rows) and
   a row jump on `Home` / `End`, resolved through `tui.editor.cursorLineStart` /
   `tui.editor.cursorLineEnd` — the only pi binding ids whose defaults are the
   home/end keys. Up/down wrap. `Space` stays the only checkbox toggle and
   `Enter` still advances.

Discovery decisions carried into the spec:

- **Tall row** — scroll inside the body and keep the pinned context; the focused
  row may be partially visible at a boundary, and every line stays reachable.
  (Rejected: collapsing title/prompt so the row is whole; relaxing the height
  cap.)
- **Submit tab** — same budget and the same page keys as the option list, with
  the same indicator. Nothing on the review body is dropped or truncated.

## Scope

- **In**:
  - Height budget derived from `tui.terminal.rows`, `(width, rows)` cache key.
  - Line-space windowing for radio/checkbox option rows, the text-question editor
    block, and the Submit tab review body.
  - Whole-block dropping of chrome when it cannot fit (description first).
  - `tui.select.pageUp` / `pageDown`, `Home` / `End`, wrapping `↑` / `↓`.
  - Dim `(n-m of N)` visible-range indicator while clipped.
  - Footer hints updated to advertise the new keys when they apply.
  - `scripts/preview.ts --rows` so a frame can be eyeballed at 24 rows.
  - Keystroke and layout tests for all of the above; `CHANGELOG.md` entry.
- **Out**:
  - Any change to `schema.ts`, `state.ts`, `dialog.ts` or the tool's
    result formatting.
  - Changing the fallback `select` / `input` dialogs (the host owns their
    height).
  - The blocked-status reporting path (mount callback, OSC 7501, `herdr:blocked`).
  - Mouse wheel / drag scrolling, horizontal scrolling, search inside the panel.
  - Alt-screen or `overlay: true` mounting.

## Boundary Candidates

- **Height budget + cache key** — where the panel learns its height and when it
  recomputes.
- **Chrome fitting** — which pinned blocks survive a tight budget and in what
  order.
- **Body windowing** — offset state, focus-following, clamping, indicator.
- **Key routing** — paging / jump / wrap, kept in the existing keybinding
  resolver, not scattered.

## Out of Boundary

- Truncation of any kind (ellipsis, `truncateToWidth`, clipping a wrapped line)
  is permanently out: it breaks the never-truncate contract documented in
  `AGENTS.md`.
- Reusing `SelectList`: it truncates and takes a fixed `maxVisible`.
- `ScrollView` / `overlay: true`: floats over the transcript and changes the
  documented blocked-status behaviour.
- Reworking how `index.ts` renders tool call/result text (the host clips those,
  and the issue does not cover them).

## Upstream / Downstream

- **Upstream**: `@earendil-works/pi-tui` 1.8.0 — `tui.terminal.rows`,
  `wrapTextWithAnsi`, `visibleWidth`, `getSelectPageIndex`, `KeybindingsManager`.
  `@earendil-works/pi-coding-agent` 1.8.0 — the `ui.custom` factory surface and
  the regular/fullscreen render paths.
- **Downstream**: nothing imports the panel; `index.ts` is the only caller. The
  documented blocked-status behaviour and the fallback dialog flow must keep
  working unchanged, and `AGENTS.md` layout/testing notes will need a small
  update once the new constants and paging contract exist.

## Existing Spec Touchpoints

- **Extends**: none.
- **Adjacent**: `.kiro/specs/blocked-status` — same `render`/mount surface; this
  spec must not alter the mount callback, message precedence, or either status
  report. `blocked-status.test.ts` / `blocked-announce.test.ts` must stay green.

## Constraints

- TypeScript strict, ESM, `NodeNext`; no `any` on public surfaces.
- Only `form.ts` / `dialog.ts` may import `@earendil-works/pi-tui`; `schema.ts`
  and `state.ts` stay TUI-free.
- Keybindings resolve through the `KeybindingsManager`; never hardcoded escape
  sequences.
- Text is never truncated — measurement goes through `wrapTextWithAnsi` /
  `visibleWidth`.
- `tui.terminal.rows` is live but can be `undefined`-ish in exotic hosts; the
  budget must clamp to a sane minimum (`Math.max(1, rows - 1)`).
- Terminals shorter than the pinned chrome plus one focused line are a legal
  input and must still produce a bounded, non-empty frame.
- `npm test` / `npm run preview` need `node_modules`, which the worktree does not
  have (gitignored); install or link before verifying.
