# Design Document

## Overview

**Purpose**: The full-screen question form reports program status `blocked` (kind `question`) while it waits for the user's answer, and announces the same block on the extension event bus, so status-aware terminals — including hosts that predate program status — show pi as "needs you" instead of busy.

**Users**: Developers running pi inside herdr-core (Herdr desktop), Rex, any terminal that renders program status, and herdr-tui 0.9.5, which reads agent state from its own integration asset instead.

**Impact**: Changes the current behavior of one call site — the form's custom component now opts into blocked reporting — and adds one announcement at the moment that component mounts, plus the tests and documentation that keep both there. The fallback dialog flow, question schema, answer storage, and result formatting are unchanged.

### Goals

- The form reports blocked with kind `question` and a message naming the pending question, for single- and multi-question forms.
- The same wait is announced on the extension event bus, so a host without program-status support can report it too.
- The report appears only while the form is displayed and unanswered; nothing is reported by the dialog fallback or by failed pre-render paths.
- Both reporting paths are asserted by the test suite so a refactor cannot silently drop either.

### Non-Goals

- Emitting or clearing program status ourselves; pi core owns that lifecycle.
- Performing the host-side socket call (`pane.report_agent`) that carries the announcement; the terminal's own integration asset owns it.
- Messages that follow tab navigation, or per-question blockers.
- Any change to `context.ui` dialog prompts, which already report blocked natively.

## Boundary Commitments

### This Spec Owns

- The `blocked` option passed to the form's `ctx.ui.custom()` call in `form.ts`.
- The announcement emitted on the extension event bus from the form's mount callback in `index.ts`.
- The message-derivation rule: trimmed title → first question prompt → first question label → `"Waiting for your answer"`.
- The unit tests that capture and assert both reporting paths, and the README/CHANGELOG note for the user-visible behavior.

### Out of Boundary

- Program-status transport, emission, replacement, and clearing — pi core.
- The host-side socket call that turns the announcement into a pane report — the terminal's integration asset.
- Terminal-side rendering of either status — the host terminal.
- The sequential dialog flow in `dialog.ts`, and its existing native blocked reporting.
- Question schema, answer normalization, result formatting, and the preview script.

### Allowed Dependencies

- `ctx.ui.custom(factory, options)` from `@earendil-works/pi-coding-agent` (peer dependency `*`, verified against pi 1.8.0 docs).
- `pi.events.emit` from the same `ExtensionAPI` (a host event bus; no consumer in this repo).
- `NormalizedQuestion` from `./schema.js` for message derivation input.
- `node:test` + `tsx` for the unit test; no new runtime or dev dependencies.

### Revalidation Triggers

- pi changes the `custom()` option shape, the `blocked` field, or the allowed `kind` values.
- pi changes or removes `pi.events`, or the `herdr:blocked` event contract changes.
- `NormalizedQuestion` stops guaranteeing `label` / `prompt`.
- A second custom UI surface is added to the extension and must decide whether it opts in.
- The extension starts supporting a third host with a different reporting mechanism.

## Architecture

### Existing Architecture Analysis

The extension is a single pi tool (`index.ts`) with four collaborators: `schema.ts` (parameters and normalization), `state.ts` (answers and formatting), `form.ts` (full-screen TUI), and `dialog.ts` (fallback prompts). `index.ts` tries `runTuiForm()` and falls back to `runDialogForm()` when the custom surface resolves `undefined`.

`form.ts` builds the whole panel inside one `ctx.ui.custom<FormResult>(factory)` call and resolves through `done()`; abort handling funnels through the same `finish()` path. There is no other custom UI surface, so one option covers the program-status half of the feature.

The second half lives one level up: `index.ts` owns the tool call, so it is the only place that knows when a wait starts and ends for both the TUI form and the dialog fallback. Timing is the subtle part, because `runTuiForm()` awaits a mount that happens later: announcing before the call would also fire for the dialog fallback that never mounts (req 3.1, 5.5), and announcing after the `await` returns would reach hosts only once the answer was already given (req 5.1, 5.2). So `runTuiForm()` takes an optional `onMount` callback, invoked as the first statement of the `ctx.ui.custom()` factory — the one point that runs if and only if a custom surface really mounted. The clear is emitted in `finally` around the mounted-result path so an abort or a throw cannot leave a host stuck on blocked.

**Two transports, one wait.** Hosts differ in what they can read, so the same wait is reported twice, through channels that cost nothing when absent:

| Host | Reads | Extension side | Host side |
|------|-------|----------------|-----------|
| herdr-core 0.1.23 (`hc`), Rex, OSC 7501 terminals | program status (OSC 7501) | `blocked` option on `ctx.ui.custom()` | pi core emits, replaces, and clears |
| herdr 0.9.5 TUI | socket RPC `pane.report_agent` | `pi.events.emit("herdr:blocked", …)` | the host's own integration asset |

`herdr` 0.9.5 predates the program-status protocol (its binary contains no OSC 7501 support), and herdr-core never learned the socket RPC, so neither transport can substitute for the other. The extension supplies both and stays unaware of which host is listening.

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Index[index.ts tool entry] --> Form[form.ts runTuiForm]
    Form --> Custom[ctx.ui.custom factory]
    Custom --> Pi[pi core program status]
    Pi --> Terminal[status aware terminal]
    Index --> Dialog[dialog.ts fallback prompts]
    Dialog --> Pi
    Index --> Events[extension event bus herdr blocked]
    Events --> Asset[host integration asset]
    Asset --> Socket[host socket pane report agent]
    Socket --> TuiDash[event based terminal]
```

**Architecture Integration**:
- Selected pattern: direct opt-in at the single custom-UI call site for program status, plus one announcement from the form's mount callback for event-based hosts; no adapter, wrapper, or new layer.
- Domain/feature boundaries: the extension declares intent; pi core owns the program-status lifecycle; the host integration owns the socket call; the terminal owns presentation.
- Existing patterns preserved: single `runTuiForm()` entry, `finish()`/`settled` resolution, stubbed `ctx.ui` in tests.
- New components rationale: none — one helper function, one announcement, and test files.
- Steering compliance: no steering documents exist in this repo yet; the change follows existing file layout and test conventions.

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Extension runtime / UI | `@earendil-works/pi-coding-agent` 1.8.0 (peer `*`), `@earendil-works/pi-tui` 1.8.0 | Supplies `ctx.ui.custom()` and the `blocked` option | Documented in pi 1.8.0 `docs/tui.md` |
| Language | TypeScript 7 (`tsc --noEmit`) | Typed option literal and helper signature | No `any`; literal `kind` type |
| Tests | `tsx` + `node:test` (`npm run test`) | Captures the options argument through a stub `ctx.ui` | `npm install` required in a fresh worktree |

## File Structure Plan

### Directory Structure

```
.
├── form.ts                          # Modified: pass blocked option; message helper
├── index.ts                         # Modified: announce blocked on the event bus
├── __tests__/
│   ├── blocked-status.test.ts       # New: capturing stub, precedence + lifecycle assertions
│   └── blocked-announce.test.ts     # New: event-bus capture, active/clear assertions
├── README.md                        # Modified: user-visible behavior note
└── CHANGELOG.md                     # Modified: entry for the change
```

> Test stubs stay local to `__tests__/blocked-status.test.ts`; `__tests__/keys.test.ts` and `scripts/preview.ts` keep their own stubs unchanged (see `research.md`, decision 3).

### Modified Files

- `form.ts` — add an exported `blockedMessage()` helper near the top-level utilities, and pass `{ blocked: { kind: "question", message: blockedMessage(title, questions) } }` as the second argument of the existing `ctx.ui.custom()` call. `runTuiForm()` gains one optional trailing parameter, `onMount?: () => void`, called as the first statement inside the factory and before the component is built; every existing caller keeps working unchanged. The helper is exported so the constant fallback branch (unreachable through `runTuiForm`, because normalization always assigns a label) can be asserted directly.
- `index.ts` — pass an `onMount` callback to `runTuiForm()` that emits `herdr:blocked` with `{ active: true, label: blockedMessage(input.title, questions) }`, and emit `{ active: false }` in a `finally` around the mounted-result path, guarded by a flag so the clear is emitted only when the active announcement was. Announcing before the call (also fires for the dialog fallback) and announcing after the `await` (hosts learn only after the answer) are both wrong; see Architecture. The emit goes through one small helper that tolerates a host without `pi.events` and swallows a throwing listener, so the tool call never fails because a status announcement did. No other file changes.
- `README.md`, `CHANGELOG.md` — one short note each that pi reports blocked status while the form waits, naming both host families. These are outside the task graph: the task-generation rules exclude documentation tasks, so the note is handled at review time rather than as an executable task.

## System Flows

```mermaid
sequenceDiagram
    participant Tool as index.ts tool
    participant Form as runTuiForm
    participant Pi as pi core
    participant Term as terminal
    Tool->>Form: runTuiForm title questions signal
    Form->>Pi: ctx.ui.custom factory blocked question message
    Pi->>Term: status blocked kind question msg
    Note over Form,Pi: Form stays visible and unanswered
    Form->>Pi: done result on submit or cancel
    Pi->>Term: previous status restored
    Form-->>Tool: FormResult or undefined
```

Key decisions: the option is supplied once, at mount; pi keeps the status in effect while the component is visible and restores the previous status when the component disposes, so the extension needs no teardown path. If the custom surface resolves `undefined` (non-interactive host), `index.ts` falls through to the dialog flow, which reports blocked through its own prompts.

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1, 1.2 | Blocked status while the form waits and stays visible | `runTuiForm` | `ctx.ui.custom(factory, { blocked })` | Mount → status shown |
| 1.3, 1.4 | Status stops on submit, cancel, or abort | `runTuiForm` (`finish`) + pi core | `done()` resolution | Done → previous status restored |
| 1.5 | Single- and multi-question forms | `runTuiForm` | same | same |
| 2.1 – 2.4 | Message precedence: title → prompt → label → constant | `blockedMessage` helper | `blockedMessage(title, questions): string` | Mount-time derivation |
| 2.5 | One static message per form | `runTuiForm` (single mount) | same | same |
| 3.1 | Dialog fallback adds no report | `dialog.ts` (unchanged) + `index.ts` fallthrough | — | Fallthrough flow |
| 3.2, 3.3 | No report on pre-render cancel / no questions | `index.ts` guards before `runTuiForm` | — | Guard flow |
| 3.4 | No report from other surfaces | File structure boundary | — | — |
| 4.1 – 4.4 | Automated assertions on option and message | `__tests__/blocked-status.test.ts` | stub `ctx.ui.custom` | Mount in test |
| 4.5 | Automated assertions on the announcement | `__tests__/blocked-announce.test.ts` | stub `pi.events` | Tool call in test |
| 5.1, 5.2 | Announce blocked once, carrying the derived message, while the form waits | `onMount` callback wired in `index.ts`, invoked by `runTuiForm` | `pi.events.emit("herdr:blocked", { active, label })` | Mount → announce → form waits |
| 5.3, 5.4 | Clear exactly once on submit, cancel, or abort | `index.ts` `finally` around the mounted-result path | same | Done → clear |
| 5.5 | No announcement when no form renders | `index.ts` early returns, reuse of existing guards | — | Guard flow |
| 5.6 | No event API or a throwing listener does not fail the call | `announceBlocked` guard | optional call, caught | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| `runTuiForm` | Extension UI | Mounts the form and now declares blocked status | 1.1 – 1.5, 2.5, 3.4 | pi `ctx.ui.custom` (P0), `NormalizedQuestion` (P0) | State |
| `blockedMessage` | Extension UI helper | Derives the reported message | 2.1 – 2.4 | `title`, `questions[0]` (P0) | Service |
| `announceBlocked` | Tool entry helper | Announces and clears the block on the event bus | 5.1 – 5.6 | `pi.events` (P1), `blockedMessage` (P0) | Event |
| `blocked-status.test.ts` | Tests | Captures the option and asserts precedence | 4.1 – 4.4 | stub `ctx.ui`, `runTuiForm` (P0) | — |
| `blocked-announce.test.ts` | Tests | Captures announcements and asserts they clear | 4.5 | stub `pi.events`, tool `execute` (P0) | — |

### Extension UI

#### runTuiForm

| Field | Detail |
|-------|--------|
| Intent | Render the interactive form and declare blocked status while it waits |
| Requirements | 1.1, 1.2, 1.3, 1.4, 1.5, 2.5, 3.4 |

**Responsibilities & Constraints**
- Owns the only `ctx.ui.custom()` invocation in the extension.
- Supplies a static `blocked` option at mount; performs no status emission, polling, or teardown.
- Accepts an optional `onMount?: () => void` and calls it as the first statement inside the factory, before the component is built. That callback is the form's only reporting hook: it runs exactly when the panel really mounts, which is neither before `ctx.ui.custom()` is called nor after it resolves. Existing callers that omit it are unaffected.

**Dependencies**
- Inbound: `index.ts` tool entry — invokes the form for interactive hosts (P0).
- Outbound: `blockedMessage()` — message text (P0); `normalize()` output via the caller (P0).
- External: `@earendil-works/pi-coding-agent` — `ctx.ui.custom`, `blocked` option (P0).

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### State Management
- State model: one mounted component per `runTuiForm()` call; the option is computed once at mount and never recomputed.
- Persistence & consistency: none; the option is transient UI state owned by pi core.
- Concurrency strategy: `executionMode: "sequential"` on the tool already prevents concurrent forms.

#### blockedMessage

| Field | Detail |
|-------|--------|
| Intent | Produce the blocked-status message from the form's own data |
| Requirements | 2.1, 2.2, 2.3, 2.4 |

**Responsibilities & Constraints**
- Pure function; no I/O, no state.
- Returns a non-empty string for every input, including empty question lists (falls through to the constant).

**Dependencies**
- Inbound: `runTuiForm` (P0).
- Outbound: `NormalizedQuestion` type (P0).

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

```typescript
type BlockedKind = "question" | "permission" | "auth";

interface BlockedStatusOption {
	readonly kind: BlockedKind;
	readonly message: string;
}

/** Message precedence: trimmed title, first prompt, first label, fallback constant. Exported for tests. */
export function blockedMessage(title: string | undefined, questions: ReadonlyArray<NormalizedQuestion>): string;
```

- Preconditions: `questions` is normalized (every element has a `label`; `prompt` is a string).
- Postconditions: the returned string is non-empty and has no leading or trailing whitespace.
- Invariants: deterministic for the same inputs; never throws.

#### announceBlocked

| Field | Detail |
|-------|--------|
| Intent | Announce, then clear, the blocked wait on the extension event bus so event-based hosts can show it |
| Requirements | 5.1, 5.2, 5.3, 5.4, 5.5, 5.6 |

**Responsibilities & Constraints**
- Emits exactly one active announcement per tool call that reaches a waiting UI, and exactly one clear afterwards.
- Never fails the tool call: a host without the event API, or a listener that throws, is ignored.
- Carries no other state; the host side owns counting, reporting, and teardown.

**Dependencies**
- Inbound: `index.ts` tool `execute` (P0).
- Outbound: `blockedMessage()` for the label (P0); `pi.events` from the extension API (P1 — optional at runtime).

**Contracts**: Service [ ] / API [ ] / Event [x] / Batch [ ] / State [ ]

##### Event Contract

```typescript
// Emitted on the pi extension event bus.
pi.events.emit("herdr:blocked", { active: true, label: <blockedMessage> });
pi.events.emit("herdr:blocked", { active: false });
```

- Preconditions: the active announcement is emitted only from the form's mount callback, so the existing guards (`ctx.hasUI`, at least one question, signal not already aborted) plus an actual `ctx.ui.custom()` factory invocation all had to hold; a host that resolves `undefined` for the custom surface announces nothing.
- Postconditions: the clear is emitted exactly once on every path where the active announcement was emitted, including a throwing form or an abort; when no active announcement was emitted, no clear is either.
- Invariants: the label matches the message used for program status, so both hosts name the same question.

#### blocked-status.test.ts

| Field | Detail |
|-------|--------|
| Intent | Assert the form requests blocked status with the expected kind and message |
| Requirements | 4.1, 4.2, 4.3, 4.4 |

**Responsibilities & Constraints**
- Stubs `ctx.ui.custom` to capture the second argument and mount the panel with the same `tui` / `theme` / `keybindings` stubs used elsewhere.
- Asserts the option shape, `kind === "question"`, and each message branch.
- Does not assert pi-internal status emission or terminal output.

**Implementation Notes**
- Integration: import `runTuiForm` from `../form.js` and `normalize` from `../schema.js`, matching the existing test style.
- Validation: the stub's captured options must be typed structurally; avoid `any`, mirror the existing `as never` casts for the pi handles.
- Risks: if pi's option type tightens, `npm run typecheck` and this test's captured object are the first signals.

#### blocked-announce.test.ts

| Field | Detail |
|-------|--------|
| Intent | Assert the tool announces the block once and clears it once |
| Requirements | 4.5, 5.1 – 5.6 |

**Responsibilities & Constraints**
- Drives the tool's `execute` through a stub `pi` object (`registerTool` capture + `events.emit` capture) and a stub `ctx.ui` whose `custom` mounts the real panel.
- Asserts one `active: true` with the derived label, then one `active: false`, for submit, for cancel, and for an abort while the form waits.
- Asserts the announcement already exists while the panel is mounted and unanswered — after the mount and before any key is pressed — not merely that the pair appears once the tool call returns; that ordering is what requirement 5.1 and 5.2 mean in practice.
- Asserts a dialog-fallback host (custom surface resolves `undefined`, dialogs answer) announces nothing, so the mount-time wiring cannot regress into announcing for a wait the extension does not own.
- Asserts no announcement for `!ctx.hasUI`, empty questions, and a pre-aborted signal, and that a host without `pi.events` still completes.
- Does not assert terminal rendering or the host-side socket call.

**Implementation Notes**
- Integration: capture the registered tool definition from a fake `pi`, then call its `execute` with the standard stub `ctx`.
- Validation: press Enter / Esc through the mounted panel as `keys.test.ts` does, so the assertion covers real resolution paths instead of a simulated return.
- Risks: if `ExtensionAPI` changes `events`, typecheck flags the fake `pi`; the real-host guard is exercised by the no-events test.

## Data Models

Not applicable: the feature adds no persisted or in-memory data. The only value introduced is the transient `{ blocked: { kind, message } }` option passed to pi.

## Error Handling

- **Missing title or first prompt**: the helper falls through to the question label and then the constant, so the report is never empty (req 2.4).
- **Non-interactive host**: `ctx.ui.custom()` resolves `undefined`, `runTuiForm` returns `undefined`, and `index.ts` uses the dialog flow, which reports blocked natively (req 3.1).
- **Pre-render failures**: `index.ts` already returns early for `!ctx.hasUI`, empty `questions`, and an aborted signal before calling `runTuiForm`, so no report is mounted (req 3.2, 3.3).
- **Form abort while open**: the existing `finish()` → `done()` path disposes the component; pi restores the previous status (req 1.4). No extension-side error handling is added.
- **Announcement failure**: `announceBlocked` ignores a missing `pi.events` and catches a throwing listener, so a host that cannot report never breaks the question flow (req 5.6). The clear runs in `finally`, so a throwing form still unblocks the host (req 5.3, 5.4).

## Testing Strategy

### Unit Tests

- Captured option has `blocked.kind === "question"` for a titled single-question form (4.1).
- Message equals the trimmed title when the title has surrounding whitespace (4.2).
- Message equals the first question's prompt when no title is supplied (4.3).
- Message falls back through label to `"Waiting for your answer"` for an untitled, unprompted first question (4.4, 2.3, 2.4).
- Multi-question form still passes the same option (1.5).
- Announcements observed through a stub event bus: exactly one active announcement whose label equals the derived message, then exactly one clear (5.1 – 5.5, 4.5).
- The same pair is observed when the form is cancelled, and nothing at all is announced for the pre-render early returns (5.4, 5.5).
- A host without `pi.events`, and a listener that throws, both leave the tool call successful (5.6).

### Integration Tests

- `npm run test` runs the whole suite; existing keys/wrapping tests must still pass, proving neither the option nor the announcement disturbed mounting, key handling, or the tool's result shape.

### E2E / Manual

- herdr-core (`hc`): run the tool, confirm `hc get <terminal>` reports `status.state == "blocked"` with the expected `msg` while the form waits, and that the state reverts after answering and after cancelling. Prerequisite: `npm install` in the worktree before type-checking.
- herdr-tui 0.9.5: with `HERDR_ENV=1` and its integration asset installed (`~/.pi/agent/extensions/herdr-agent-state.ts`), run the tool in a pane and confirm `herdr agent list` shows `agent_status: "blocked"` while the form waits, reverting to `working` / `idle` after answering or cancelling. The asset must be present; without it nothing consumes the announcement.

### Performance / Load

Not applicable: one extra option object at mount time.
