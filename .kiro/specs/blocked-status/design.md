# Design Document

## Overview

**Purpose**: The full-screen question form reports program status `blocked` (kind `question`) while it waits for the user's answer, so status-aware terminals show pi as "needs you" instead of busy.

**Users**: Developers running pi inside herdr-core (Herdr desktop), Rex, or any terminal that renders program status.

**Impact**: Changes the current behavior of one call site — the form's custom component now opts into blocked reporting — and adds the tests and documentation that keep it there. The fallback dialog flow, question schema, answer storage, and result formatting are unchanged.

### Goals

- The form reports blocked with kind `question` and a message naming the pending question, for single- and multi-question forms.
- The report appears only while the form is displayed and unanswered; nothing is reported by the dialog fallback or by failed pre-render paths.
- The report contract is asserted by the test suite so a refactor cannot silently drop it.

### Non-Goals

- Emitting or clearing program status ourselves; pi core owns both.
- Legacy `herdr` 0.9.5 support via `herdr pane report-agent`.
- Messages that follow tab navigation, or per-question blockers.
- Any change to `context.ui` dialog prompts, which already report blocked natively.

## Boundary Commitments

### This Spec Owns

- The `blocked` option passed to the form's `ctx.ui.custom()` call in `form.ts`.
- The message-derivation rule: trimmed title → first question prompt → first question label → `"Waiting for your answer"`.
- The unit tests that capture and assert the option, and the README/CHANGELOG note for the user-visible behavior.

### Out of Boundary

- Program-status transport, emission, replacement, and clearing — pi core.
- Terminal-side rendering of the status — the host terminal.
- The sequential dialog flow in `dialog.ts`, and its existing native blocked reporting.
- Legacy `herdr` 0.9.5 socket bridging; deferred to a separate spec/issue if ever required.
- Question schema, answer normalization, result formatting, and the preview script.

### Allowed Dependencies

- `ctx.ui.custom(factory, options)` from `@earendil-works/pi-coding-agent` (peer dependency `*`, verified against pi 1.8.0 docs).
- `NormalizedQuestion` from `./schema.js` for message derivation input.
- `node:test` + `tsx` for the unit test; no new runtime or dev dependencies.

### Revalidation Triggers

- pi changes the `custom()` option shape, the `blocked` field, or the allowed `kind` values.
- `NormalizedQuestion` stops guaranteeing `label` / `prompt`.
- A second custom UI surface is added to the extension and must decide whether it opts in.
- The extension starts supporting a host that needs a different reporting mechanism (for example the legacy herdr socket bridge).

## Architecture

### Existing Architecture Analysis

The extension is a single pi tool (`index.ts`) with four collaborators: `schema.ts` (parameters and normalization), `state.ts` (answers and formatting), `form.ts` (full-screen TUI), and `dialog.ts` (fallback prompts). `index.ts` tries `runTuiForm()` and falls back to `runDialogForm()` when the custom surface resolves `undefined`.

`form.ts` builds the whole panel inside one `ctx.ui.custom<FormResult>(factory)` call and resolves through `done()`; abort handling funnels through the same `finish()` path. There is no other custom UI surface, so one option covers the feature.

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Index[index.ts tool entry] --> Form[form.ts runTuiForm]
    Form --> Custom[ctx.ui.custom factory]
    Custom --> Pi[pi core program status]
    Pi --> Terminal[status aware terminal]
    Index --> Dialog[dialog.ts fallback prompts]
    Dialog --> Pi
```

**Architecture Integration**:
- Selected pattern: direct opt-in at the single custom-UI call site; no adapter, wrapper, or new layer.
- Domain/feature boundaries: the extension declares intent; pi core owns status lifecycle; the terminal owns presentation.
- Existing patterns preserved: single `runTuiForm()` entry, `finish()`/`settled` resolution, stubbed `ctx.ui` in tests.
- New components rationale: none — one helper function and one test file.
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
├── __tests__/
│   └── blocked-status.test.ts       # New: capturing stub, precedence + lifecycle assertions
├── README.md                        # Modified: user-visible behavior note
└── CHANGELOG.md                     # Modified: entry for the change
```

> Test stubs stay local to `__tests__/blocked-status.test.ts`; `__tests__/keys.test.ts` and `scripts/preview.ts` keep their own stubs unchanged (see `research.md`, decision 3).

### Modified Files

- `form.ts` — add an exported `blockedMessage()` helper near the top-level utilities, and pass `{ blocked: { kind: "question", message: blockedMessage(title, questions) } }` as the second argument of the existing `ctx.ui.custom()` call. No signature changes to `runTuiForm()`. The helper is exported so the constant fallback branch (unreachable through `runTuiForm`, because normalization always assigns a label) can be asserted directly.
- `README.md`, `CHANGELOG.md` — one short note each that pi reports blocked status while the form waits. These are outside the task graph: the task-generation rules exclude documentation tasks, so the note is handled at review time rather than as an executable task.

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

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| `runTuiForm` | Extension UI | Mounts the form and now declares blocked status | 1.1 – 1.5, 2.5, 3.4 | pi `ctx.ui.custom` (P0), `NormalizedQuestion` (P0) | State |
| `blockedMessage` | Extension UI helper | Derives the reported message | 2.1 – 2.4 | `title`, `questions[0]` (P0) | Service |
| `blocked-status.test.ts` | Tests | Captures the option and asserts precedence | 4.1 – 4.4 | stub `ctx.ui`, `runTuiForm` (P0) | — |

### Extension UI

#### runTuiForm

| Field | Detail |
|-------|--------|
| Intent | Render the interactive form and declare blocked status while it waits |
| Requirements | 1.1, 1.2, 1.3, 1.4, 1.5, 2.5, 3.4 |

**Responsibilities & Constraints**
- Owns the only `ctx.ui.custom()` invocation in the extension.
- Supplies a static `blocked` option at mount; performs no status emission, polling, or teardown.
- Keeps the existing signature: `(ctx, title, description, questions, signal)`.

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

## Data Models

Not applicable: the feature adds no persisted or in-memory data. The only value introduced is the transient `{ blocked: { kind, message } }` option passed to pi.

## Error Handling

- **Missing title or first prompt**: the helper falls through to the question label and then the constant, so the report is never empty (req 2.4).
- **Non-interactive host**: `ctx.ui.custom()` resolves `undefined`, `runTuiForm` returns `undefined`, and `index.ts` uses the dialog flow, which reports blocked natively (req 3.1).
- **Pre-render failures**: `index.ts` already returns early for `!ctx.hasUI`, empty `questions`, and an aborted signal before calling `runTuiForm`, so no report is mounted (req 3.2, 3.3).
- **Form abort while open**: the existing `finish()` → `done()` path disposes the component; pi restores the previous status (req 1.4). No extension-side error handling is added.

## Testing Strategy

### Unit Tests

- Captured option has `blocked.kind === "question"` for a titled single-question form (4.1).
- Message equals the trimmed title when the title has surrounding whitespace (4.2).
- Message equals the first question's prompt when no title is supplied (4.3).
- Message falls back through label to `"Waiting for your answer"` for an untitled, unprompted first question (4.4, 2.3, 2.4).
- Multi-question form still passes the same option (1.5).

### Integration Tests

- `npm run test` runs the whole suite; existing keys/wrapping tests must still pass, proving the option did not disturb mounting or key handling.

### E2E / Manual

- In a herdr-core terminal: run the tool, confirm `hc get <terminal>` reports `status.state == "blocked"` with the expected `msg` while the form waits, and that the state reverts after answering and after cancelling. Prerequisite: `npm install` in the worktree before type-checking.

### Performance / Load

Not applicable: one extra option object at mount time.
