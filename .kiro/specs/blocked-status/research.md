# Research & Design Decisions

---
**Purpose**: Capture discovery findings, architectural investigations, and rationale that inform the technical design.

**Usage**:
- Log research activities and outcomes during the discovery phase.
- Document design decision trade-offs that are too detailed for `design.md`.
- Provide references and evidence for future audits or reuse.
---

## Summary

- **Feature**: `blocked-status`
- **Discovery Scope**: Simple Addition (one option on one existing call site, plus tests)
- **Key Findings**:
  - pi only reports program status for custom UI components that opt in by passing `blocked: { kind, message }` as the second argument to `ctx.ui.custom()` (pi `docs/tui.md`, `docs/extensions.md`).
  - The repo has exactly one `ctx.ui.custom()` call site (`form.ts:81`), so the change has a single seam.
  - The existing test harness stubs `ui.custom` with one parameter and drops the options object, so no current test can observe the report.

## Research Log

### pi custom-component program status

- **Context**: The form never told the terminal it was waiting, so status-aware surfaces showed pi as busy.
- **Sources Consulted**:
  - pi 1.8.0 `docs/tui.md` — custom components, `blocked` option, kinds `question` / `permission` / `auth`.
  - pi 1.8.0 `docs/extensions.md` — `ctx.ui.custom()` factory signature, overlay options, and the notification-only `ui_prompt_start` / `ui_prompt_end` events.
  - Program status protocol: https://www.superlogical.com/rex/docs/build/program-status
- **Findings**:
  - pi owns emission and clearing: an inline component reports blocked while it is visible and stops when it disposes; a newer dialog in the same slot reports its own status.
  - `kind` is a closed set; `message` is free text used as the status `msg`.
  - `ui_prompt_start` / `ui_prompt_end` exist for host integrations, but they are notifications, not a status API, and the extension needs nothing from them.
- **Implications**: The extension only supplies the option. No teardown code, no timers, no hand-written escape sequences.

### Existing code shape

- **Context**: Determine where the option belongs and how testable it is.
- **Sources Consulted**: `form.ts`, `index.ts`, `dialog.ts`, `schema.ts`, `__tests__/keys.test.ts`, `scripts/preview.ts`.
- **Findings**:
  - `runTuiForm(ctx, title, description, questions, signal)` already receives the title and normalized questions, so the message needs no new parameters.
  - `index.ts` calls `runTuiForm` first and falls back to `runDialogForm` when it resolves `undefined`; the dialog path is separate and already reports blocked natively.
  - `__tests__/keys.test.ts` mounts the panel by stubbing `ctx.ui.custom` as `async (factory) => …`; extending that stub to capture the second argument is enough to assert the report without touching pi internals.
  - `NormalizedQuestion` always carries a `label` (defaults to `Q<n>`), so a label fallback is always available.
- **Implications**: One production file changes; tests can observe the contract at the extension boundary.

### pi type surface without installed dependencies

- **Context**: `node_modules` is absent in a fresh worktree, so the design cannot read the exported option type.
- **Sources Consulted**: pi 1.8.0 docs; repo `package.json` peer dependencies.
- **Findings**: The option is documented structurally (`{ blocked: { kind, message } }`). The repo already relies on structural typing and casts for pi handles (`as never` stubs in tests).
- **Implications**: Build the option as a typed literal (`kind: "question"` as a literal type), not with a guessed imported type name; a `tsc --noEmit` run after `npm install` confirms compatibility.

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| Opt in at the call site | Pass `blocked` to the existing `ctx.ui.custom()` | Smallest diff, pi owns lifecycle, matches documented API | Message is static per form | Selected |
| Extension-level status reporter | Wrap every UI surface in a component that reports status itself | Uniform status across surfaces | Duplicates pi's behavior, risks double reporting and OSC 7501 hand-rolling | Rejected |
| Herdr 0.9.5 socket bridge | Report blocked through `herdr pane report-agent` | Supports the legacy TUI | Out of scope per issue; requires env gating and process spawning | Rejected |

## Design Decisions

### Decision: Report blocked through the existing `ctx.ui.custom()` option

- **Context**: The form is the only surface that never told the terminal it was waiting.
- **Alternatives Considered**:
  1. Emit program status directly (OSC 7501) from the extension.
  2. Wrap the form in a status-reporting adapter layer.
  3. Pass the documented `blocked` option to the existing call.
- **Selected Approach**: Option 3, plus a small message-derivation helper in `form.ts`.
- **Rationale**: pi already owns emission, replacement, and clearing; duplicating it would risk double reports and drift from the documented contract.
- **Trade-offs**: The message cannot follow tab navigation, and the feature inherits pi's inline-component visibility rules.
- **Follow-up**: Verify against a real herdr-core terminal during implementation (`hc get <terminal>` shows `status.state == "blocked"` while the form waits).

### Decision: Message precedence from data already on hand

- **Context**: The terminal needs a short label for the pending prompt.
- **Alternatives Considered**:
  1. Generic constant message.
  2. Title, then first prompt, then first label, then a constant fallback.
  3. Current tab's prompt, updated as the user navigates.
- **Selected Approach**: Option 2.
- **Rationale**: The title is the most descriptive, the first prompt always exists for untitled forms, and the label is a guaranteed last resort because normalization assigns one. Dynamic per-tab messaging would need a second pi mechanism for no user benefit.
- **Trade-offs**: A multi-question form shows the first question, not the active tab.
- **Follow-up**: Assert each branch in the unit test.

### Decision: Add a self-contained test file rather than refactoring the existing harness

- **Context**: `keys.test.ts` and `scripts/preview.ts` each carry their own stubs.
- **Alternatives Considered**:
  1. Extract a shared mount helper used by both existing tests and the new one.
  2. Add `__tests__/blocked-status.test.ts` with its own capturing stub.
- **Selected Approach**: Option 2.
- **Rationale**: The new test needs a different stub (it must capture the options argument), and refactoring shared fixtures would widen the diff beyond the feature boundary.
- **Trade-offs**: A little stub duplication stays in the test suite.
- **Follow-up**: Revisit extraction only if a third consumer appears.

## Risks & Mitigations

- Risk: pi renames or reshapes the `blocked` option in a later release — Mitigation: the unit test asserts the option shape; a pi bump that breaks it fails `npm run typecheck` or the test.
- Risk: report leaks or lingers after the form closes — Mitigation: rely on pi's documented clearing for inline components; manually verify revert after answering.
- Risk: message becomes noisy or empty for odd titles — Mitigation: trim, then fall through prompt → label → constant, asserted in tests.
- Risk: contributors add new custom surfaces without opting in — Mitigation: document the requirement in the design and README note.

## References

- pi 1.8.0 `docs/tui.md` — custom components and the `blocked` option.
- pi 1.8.0 `docs/extensions.md` — `ctx.ui.custom()` contract, lifecycle events.
- [Program status protocol](https://www.superlogical.com/rex/docs/build/program-status) — `state=blocked`, `kind`, `msg` fields.
