# Implementation Plan

- [x] 1. Prepare the verification environment
  - Run `npm install` in the worktree so `tsx`, `typescript`, and the pi peer packages resolve.
  - Confirm the baseline passes before any change: `npm run test` and `npm run typecheck`.
  - Observable: both commands pass on the untouched worktree.

- [x] 2. Declare blocked status from the question form
  - Add an exported pure helper deriving the message: trimmed title, then first question prompt, then first question label, then `"Waiting for your answer"`.
  - Pass `{ blocked: { kind: "question", message } }` as the second argument of the form's existing `ctx.ui.custom()` call, computed once at mount.
  - Do not add status emission, timers, or teardown; pi core clears the status when the component disposes.
  - Single- and multi-question forms mount with the same option, and no other UI surface reports.
  - Observable: opening the form reports blocked with the derived message, and the form resolves through the existing completion path so pi disposes the component and restores the previous status.
  - _Boundary: form.ts runTuiForm + blockedMessage_
  - _Requirements: 1.1, 1.2, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 3.4_

- [x] 3. Cover the report with unit tests
  - New test file with a two-parameter `ui.custom` stub that captures the options argument, using locally re-created theme/tui/keybinding stubs (leave `__tests__/keys.test.ts` unchanged).
  - Assert kind `"question"` and the trimmed-title message for a titled single-question form; assert the form still resolves on submit and on cancel with the option present.
  - Assert the first-prompt message when untitled, and the label branch through the mount; assert the `"Waiting for your answer"` branch by calling the exported helper directly, since normalization always assigns a label.
  - Assert the multi-question form passes the same option.
  - Observable: `npm run test` passes, and fails if the blocked option is removed.
  - _Boundary: __tests__/blocked-status.test.ts_
  - _Requirements: 1.3, 1.4, 4.1, 4.2, 4.3, 4.4_

- [x] 4. Validate non-reporting paths and regressions
  - Verify by inspection that the fallback dialog path and the pre-render early returns never reach the form mount, and that the form is the only custom-UI surface.
  - Run the full suite and typecheck; confirm the existing keys and wrapping tests still pass.
  - Optional manual step, prerequisite: a herdr-core host plus its `hc` CLI — confirm `hc get <terminal>` reports `status.state == "blocked"` while the form waits and reverts after answering and after cancelling; record an explicit skip if no such host is available.
  - Observable: suite and typecheck green, non-reporting paths confirmed, manual check recorded or explicitly skipped.
  - _Manual E2E: skipped — this environment has no herdr-core host with `hc` and no herdr-tui 0.9.5. Both transports still need one manual confirmation: `hc get <terminal>` showing `status.state == "blocked"` while the form waits, and the 0.9.5 integration showing pi as blocked for the whole wait. The event-bus timing regression fixed in task 5 is exactly what only a real host would have caught._
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 5. Announce blocked status on the extension event bus
  - Add a small helper in the tool entry that emits `herdr:blocked` with `{ active: true, label }` using the same `blockedMessage()` output, from the form's mount callback (`runTuiForm`'s `onMount`, called as the first statement of the `ctx.ui.custom` factory), and `{ active: false }` in a `finally` around the mounted-result path.
  - Keep the helper tolerant: a host without `pi.events`, or a listener that throws, must not fail the tool call.
  - Leave the early returns untouched so nothing is announced when no form renders.
  - Add a test file that drives the registered tool through a stub event bus and asserts one active announcement with the derived label and one clear, for both submit and cancel, plus the no-announcement and no-events paths, plus one assertion that the active announcement is already present while the panel is mounted and unanswered.
  - Observable: `npm run test` passes, and fails if the active announcement, the clear, the no-announcement guard, or the mount-time ordering is removed.
  - _Implementation Notes: the announcement must not be emitted before `runTuiForm()` (it would also fire for the dialog fallback, breaking req 3.1 and 5.5) nor after its `await` resolves (hosts would learn only once the answer was given, breaking req 5.1 and 5.2). Both mistakes passed an assertion set that only compared the final pair, so the ordering assertion is part of the task, not a nicety._
  - _Boundary: index.ts announce helper + __tests__/blocked-announce.test.ts_
  - _Depends: 2_
  - _Requirements: 1.2, 2.5, 4.5, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_
