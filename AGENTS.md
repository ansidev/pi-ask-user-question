# AGENTS.md

Working notes for AI coding agents in this repository. Read this before touching
code. It describes what the extension is, how the modules fit together, and the
rules that keep the panel testable.

## What this project is

A standalone fork of the `ask-user-question` extension from
[emanuelcasco/pi-mono-extensions](https://github.com/emanuelcasco/pi-mono-extensions)
(path `extensions/ask-user-question`), extracted with `git subtree split`.

It is a **pi** extension that registers a single tool, `ask_user_question`. The
LLM calls it with a list of typed questions; the extension renders an interactive
TUI form (radio / checkbox / text) and returns structured answers. In UIs without
a custom-component surface it degrades to sequential `select` / `input` dialogs.

Attribution and license terms live in [NOTICE.md](./NOTICE.md) and
[LICENSE.md](./LICENSE.md). Upstream is still available as the `upstream` remote.

## Commands

```bash
npm test        # tsx --test '__tests__/**/*.test.ts' — real keystrokes, layout invariants
npm run typecheck   # tsc --noEmit (strict, NodeNext, no emit)
npm run preview     # render the panel to stdout without launching pi
npm run preview -- --width 40 --scenario checkbox --keys " ,down, "
```

`npm run preview` is the fastest way to eyeball a layout change: it steps the panel
one key at a time and prints a frame after each press. Reach for it before
launching a full pi session.

A fresh worktree has no `node_modules`; run `npm ci` once before `npm test` or
`npm run preview` (a bare checkout fails with `tsx: command not found`).

No build step, no bundler. `pi` loads `./index.ts` directly (see `package.json →
pi.extensions`). Imports use `./x.js` specifiers even though the sources are `.ts` —
that is `NodeNext` resolution, not a typo.

## Module layout

| File         | Role                                                              |
| ------------ | ----------------------------------------------------------------- |
| `index.ts`   | Tool registration, result formatting, `renderCall`/`renderResult`  |
| `schema.ts`  | Typebox params, types, `normalize()`, rephrase signal             |
| `state.ts`   | `AnswerStore` — all mutable form state; `formatAnswer()`          |
| `form.ts`    | Interactive TUI panel; `runTuiForm()`, `blockedMessage()`          |
| `dialog.ts`  | Fallback `select`/`input` dialog flow for non-TUI hosts           |
| `__tests__/` | Keystroke, viewport, wrapping, and program-status tests           |
| `__tests__/support.ts` | Shared stubs; mount the panel at any terminal height     |
| `scripts/`   | `preview.ts`, the standalone renderer                             |
| `.kiro/`     | Spec-driven artifacts (`blocked-status`, `form-viewport`)         |

**The layering is load-bearing.** `schema.ts` and `state.ts` must stay free of TUI
imports so they unit-test in isolation. Only `form.ts` and `dialog.ts` may import
from `@earendil-works/pi-tui`. If you need a TUI type in `state.ts`, you are
putting logic in the wrong file.

## Behavioral contracts

These are the things users and tests depend on. Changing them is a breaking change,
not a refactor.

- **Never truncate.** Prompts, option labels, descriptions, tab labels, review
  values, and comments render in full. Content wider than the panel wraps onto
  continuation lines that inherit the leading indent. Wrapping goes through
  pi-tui's `wrapTextWithAnsi` so ANSI colors survive line breaks and CJK glyphs
  measure correctly; a single over-long word is broken, not clipped.
- **The panel fills the width it is given.** `render(width)` uses the host's
  component width directly — there is no internal column cap. Nothing exceeds
  `width` visible columns, and a wider terminal yields a wider panel (a 200-column
  terminal gets a 200-column rule). Never reintroduce a maximum without a measured
  justification: `wrapping.test.ts` asserts both directions, so a returning cap
  fails the suite rather than sliding through as a layout tweak.
- **The frame never exceeds the terminal.** `render` budgets `terminal.rows - 1`
  lines. Chrome (description → title → tab bar → prompt) is dropped in that order,
  whole regions at a time; the body is windowed in rendered-line space, so a row
  taller than the window stays scrollable instead of vanishing. The line cache is
  keyed on `(width, rows)` because the host's resize path calls `requestRender()`
  without `invalidate()`. The budget reserves the footer that will actually print:
  the plain hints first, the longer clipped hints only once the body overflows, so
  a clipping list never costs a chrome region one band too early. The budget is an
  upper bound, not a fill target: rows no whole region can fill stay blank.
- **Paging never truncates.** `PgUp`/`PgDn` move the window by one body height,
  `Home`/`End` jump between rows, and `↑`/`↓` wrap at the ends. Page keys resolve
  through `tui.select.pageUp`/`pageDown`, Home/End through
  `tui.editor.cursorLineStart`/`cursorLineEnd`. A dim `(n-m of N)` indicator
  appears only while the body is clipped, and `N` counts items — option rows,
  review answers — never wrapped lines.
- **The panel claims viewport input.** In fullscreen mode pi's alt-screen
  shadow-binds `PgUp`/`PgDn` to transcript scrolling and consumes them before focus
  dispatch, unless the focused component sets `capturesViewportInput`. Removing that
  flag silently turns paging into transcript scroll. Mouse wheel is dispatched before
  the deferral check, so it still scrolls the transcript.
- **`Space` is the only toggle on checkbox questions.** `Enter` always means
  "done here" and advances — it never toggles the focused option. On `Other` and
  `✎` rows, `Enter` opens the editor instead of advancing.
- **Required answers are enforced on every finish path.** `tryFinish()` in
  `form.ts` is the only route to a successful `submit(false)`: a single-question
  `Enter`, the Submit-tab confirm, and the editor's defensive submit all pass
  through it. While a required question is unanswered the panel stays open and
  names the labels in a footer warning (`Required: …`); a whitespace-only text
  answer, typed or pre-filled as a default, is not an answer. `submit(true)`
  (cancel/abort) deliberately bypasses the gate.
- **Blank `Other` is a rephrase request, not an empty answer.** It returns
  `REPHRASE_SIGNAL`, sets `needsRephrase: true` on the answer, and appends a
  trailing note telling the LLM to reformulate instead of re-asking.
- **Keybindings resolve through pi's `KeybindingsManager`**, never hardcoded
  escape sequences. Tests and `preview.ts` stub the manager with pi's defaults.
- **Cancellation is real.** The panel subscribes to the turn's `AbortSignal`;
  aborting closes it and returns a cancelled result rather than blocking the
  terminal. Cancelling any fallback dialog cancels the whole form.
- **`executionMode: "sequential"`** on the tool is intentional — the form owns the
  terminal, so concurrent calls would fight over it.

## Program status / blocked reporting

While the full-screen form waits, the extension reports `blocked` twice to cover
both families of status-aware terminals:

1. Program status `blocked`, kind `question` (OSC 7501) — read by herdr-core, Rex,
   and other modern terminals. `pi` clears it when the form resolves.
2. `herdr:blocked` on pi's extension event bus — herdr 0.9.5 predates program
   status and reads agent state from its bundled integration instead.

Message precedence: form title → first question's prompt → its label
(`blockedMessage()` in `form.ts`).

Both reports are emitted from the **mount callback** passed to `runTuiForm`, not
before or after the `await` — announcing earlier would also fire for the dialog
fallback, announcing later would reach hosts after the answer was already given.
Both are best-effort: a host without the bus, or a listener that throws, must never
break the question. The `finally` clears the bus announcement.

## Testing

Tests import `form.ts` directly (`runTuiForm`) and drive it with real escape
sequences through a stubbed `ctx.ui.custom`, a pass-through theme, and fixed
terminal dimensions. There is no snapshot harness and no DOM — assertions read the
rendered frame text.

- `support.ts` — shared theme/tui/keybinding stubs and `mountForm()`, which takes
  `rows` and exposes `setRows()` so a test can simulate a resize.
- `keys.test.ts` — navigation, selection, `Enter` vs `Space`, editors, cancel,
  paging/jump bindings and remaps.
- `viewport.test.ts` — height bound, footer-dependent budget, chrome drop order,
  indicator ranges, focused row visibility, tall-row reachability, inline-edit
  mode, and the review body.
- `wrapping.test.ts` — no truncation, hanging indent, CJK width, long words, and
  the same width matrix bounded at `rows = 24`.
- `blocked-status.test.ts` / `blocked-announce.test.ts` — both reports, message
  precedence, and that both clear. They keep their own harness.

When you fix a panel bug, add a keystroke test that reproduces it. When you change
a layout constant, `wrapping.test.ts` and `viewport.test.ts` are where it will show
up. `npm run preview -- --rows 24 --scenario options` renders the clipped list.

### End-to-end in a real pi session

`npm test` stubs the host, so it cannot catch a registration or host-dispatch
problem. Load the extension into pi and drive the real panel instead:

```bash
pi -e ./index.ts          # from this repo; pass an absolute path elsewhere
```

When you launch from inside another pi session, clear the inherited session
identity first — otherwise the child pi reuses the parent's session file:

```bash
env -u PI_SESSION_ID -u PI_SESSION_FILE -u PI_CODING_AGENT \
  pi --agent-dir ~/.pi/agent-dev --session-dir ~/.pi/sessions-dev -e ./index.ts
```

There is no `/tools` command that proves the load; the proof is the model calling
`ask_user_question` and the panel rendering. The panel only renders the result —
it never prints the returned JSON — so ask the model to echo the answer object
when you need to see `value`, `cancelled`, or `needsRephrase`.

Walk the same contracts the tests pin, with real key dispatch:

| Scenario | Keys | Expected |
| --- | --- | --- |
| required checkbox, unanswered | `Enter` | stays open, `Required: <label>` |
| required checkbox, then answered | `Space`, `Enter` | warning clears, then returns the selection |
| required text, empty and spaces | `Enter`, then `"   "`, `Enter` | stays open both times |
| required text, real answer | type, `Enter` | returns the trimmed string |
| blank `Other` | `↓` to Other, `Enter`, `Enter` | returns `needsRephrase: true` |
| `required: false` | `Enter` | returns immediately, unanswered |
| multi-question Submit tab | `Tab` to Submit, `Enter` | stays open; review lists missing labels |
| cancel from any state | `Esc` | returns `cancelled: true` |

Inside Herdr, spawn this in its own tab and drive it without switching focus:
`herdr agent prompt <pane> "…"` to make the model call the tool,
`herdr agent send-keys <pane> enter|space|esc|down|tab` for the panel, and
`herdr pane read <pane> --source recent` to read the frame.

Record the run as a results table, one row per test case, with exactly these
columns:

- `#` — test-case number (`TC-1`, `TC-2`, …)
- `Name` — short description of the case
- `Actions` — the keystrokes or steps performed
- `Expected` — what the contract requires
- `Actual` — the text observed on the frame, quoted, not paraphrased
- `Verdict` — `Pass` or `Fail`

A verdict without the observed `Actual` text is not evidence. One row per case,
including the cases that fail — a table with every row `Pass` and no quoted frame
text proves nothing.

## Conventions

- TypeScript strict, ESM, `NodeNext`. No `any` in public surfaces; the typebox
  schema and the matching `interface`s in `schema.ts` must stay in sync.
- Node's built-in `node:test`, not a framework. `describe` / `test` / `assert`.
- Comments explain *why* a non-obvious decision was made, not what the line does.
- `CHANGELOG.md` follows changesets style (Unreleased → patch/minor). Add an entry
  for anything user-visible.
- Treat `@earendil-works/pi-*` as peer dependencies that move with pi's releases;
  bump them together, never one in isolation.

## Fork maintenance

`git subtree split` means history before `b950442` (upstream v1.8.0) carries the
original authors — do not rewrite it. To pull upstream changes:

```bash
git fetch upstream
git subtree split -P extensions/ask-user-question -b upstream-standalone
git log --oneline upstream-standalone
```

Keep `NOTICE.md` accurate when you rebase onto a newer upstream tag, and never
strip Emanuel Casco's copyright from `LICENSE.md`.
