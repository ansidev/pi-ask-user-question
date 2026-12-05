# Brief: blocked-status

## Problem

While `ask_user_question` waits for an answer, pi is reported to the terminal as working/idle instead of blocked. Status-aware surfaces — the Herdr desktop app on herdr-core, Rex, any terminal that renders OSC 7501 program status — therefore show pi as busy rather than "needs you", so a pending question is easy to miss.

## Current State

- `runTuiForm()` (`form.ts:81`) calls `ctx.ui.custom<FormResult>(factory)` with no options object.
- pi only reports program status for custom components when the extension opts in, by passing `blocked: { kind, message }` as the second argument (pi `docs/tui.md`, `docs/extensions.md`). Custom components default to reporting nothing because `ctx.ui.custom()` also hosts loaders and other non-blocking UI.
- The dialog fallback (`dialog.ts` via `ctx.ui.select/confirm/input`) already reports blocked natively, so only the full-screen form path is affected.
- Nothing in the repo tests the options argument: `__tests__/keys.test.ts` stubs `ui.custom` as `async (factory) => …` and ignores the second parameter.
- Legacy `herdr` 0.9.5 TUI renders no OSC 7501 and needs a separate socket bridge (`herdr pane report-agent --state blocked`). That is out of scope here.

## Desired Outcome

While the form is visible, pi emits program status `state=blocked`, `kind=question`, with a human-readable `msg`; pi replaces or clears that status once the component resolves or is cancelled. Single-question and multi-question forms behave identically, and no blocked status is reported when the form never renders (non-interactive host, aborted before show, dialog fallback).

## Approach

Pass the `blocked` option on the existing `ctx.ui.custom()` call in `runTuiForm()`:

- `kind: "question"` — the protocol's question kind.
- `message` precedence: `title?.trim()` → `questions[0]?.prompt` → `questions[0]?.label` → `"Waiting for your answer"`. The form already receives `title` and the normalized questions, so the message is derived from data in hand, no new inputs.
- The message is static for the lifetime of the form (a single `custom()` call). It does not track tab navigation; see Out of Boundary.
- pi owns the clear: an inline component reports blocked while it is visible and stops when it disposes, so no explicit teardown code is added.

Covered by a unit test that mounts the form through the existing stub harness and asserts `ctx.ui.custom` received `{ blocked: { kind: "question", message } }`, for a titled form and an untitled single-question form.

## Scope

- **In**:
  - The `blocked` option on the form's `ctx.ui.custom()` call.
  - Message derivation from title / first prompt / first label / fallback constant.
  - Unit tests asserting the option is passed with the expected `kind` and `message`.
- **Out**:
  - A Herdr 0.9.5 socket bridge or any `herdr pane report-agent` subprocess work.
  - Changes to `dialog.ts` (its prompts already report blocked natively).
  - Dynamic blocked messages that follow the active tab, or per-question messages.
  - OSC 7501 emission itself, and the `ui_prompt_start`/`ui_prompt_end` host lifecycle events — pi core owns both.

## Boundary Candidates

- `form.ts` — the single call site that gains the option; message derivation lives here.
- `__tests__/` — option-capture assertions using the existing stubbed `ctx.ui` harness.
- `README.md` / `CHANGELOG.md` — user-visible note that pi now shows as blocked while the form waits (repo keeps a changelog).

## Out of Boundary

- Terminal-side rendering of program status (pi core and the terminal).
- Legacy herdr 0.9.5 support; if it is ever required, it is its own spec.
- Any change to question schema, answer storage, or result formatting.

## Upstream / Downstream

- **Upstream**: pi's extension API `ctx.ui.custom(factory, { blocked })` and the program-status protocol (https://www.superlogical.com/rex/docs/build/program-status); pi docs `docs/tui.md`, `docs/extensions.md` in pi 1.8.0.
- **Downstream**: status dashboards (herdr-core, Rex) consume the emitted status; consumers need no change.

## Existing Spec Touchpoints

- **Extends**: none — first spec in this repo.
- **Adjacent**: the dialog fallback path in `dialog.ts` (native blocked reporting) must stay untouched so both paths remain consistent.

## Constraints

- pi API surface as of `@earendil-works/pi-coding-agent` 1.8.0 (peer dependency `*`); the `blocked` option exists in pi 1.8.0 docs.
- Tests run with `npm run test` (`tsx --test`); `node_modules` is not installed in a fresh worktree, so the verification step needs `npm install` first.
- No new runtime dependencies; the change is one options object plus tests.
- Repo uses tabs and the existing style; no formatting config to run.
