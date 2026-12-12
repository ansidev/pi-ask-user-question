# Brief: required-enforcement

## Problem

`required` is advertised to the model as enforced, and it is — but only on the
multi-question **Submit** tab. A single-question form has no Submit tab, so its
"done here" keystroke calls `submit(false)` directly and the requirement is never
checked. Pressing `Enter` on an unanswered required question returns a
successful, non-cancelled result with an empty answer, and the model has no way to
tell it apart from a deliberate "none".

Measured against the real panel (`__tests__/support.ts` `mountForm`, then `Enter`):

| form | keystrokes | result today |
| ---- | ---------- | ------------ |
| required checkbox, 1 option | `Enter` | `{value: [], cancelled: false}` |
| required text | `"   "`, `Enter` | `{value: "", cancelled: false}` |
| required checkbox, 1 option | `Space`, `Enter` | `{value: ["x"], cancelled: false}` |
| required checkbox, 1 option (answered) | `Space`, `Enter` | `{value: ["x"]}` |
| 2-question form, unanswered | `Tab` to Submit, `Enter` | no result; body shows `Required: Q1, Q2` |

## Current State

- `form.ts:364` — `advance()` moves to the next tab, or, when `!isMulti`, calls
  `submit(false)` unconditionally. This is the defect: the single-question path
  finishes without consulting the store.
- `form.ts:369` — `submit(cancelled)` builds `FormResult` and resolves `done`. It
  does no validation; `cancelled: true` (Esc) must keep bypassing any gate.
- `form.ts:501` — the only enforcement point:
  `else if (isConfirm(data) && store.allRequiredAnswered()) submit(false);`
  On a missing answer this is a silent no-op — the footer/tail warning is already
  on screen, but nothing tells the user their keypress was refused.
- `form.ts:322` — `refresh()` clears the line cache and requests a render;
  `form.ts:328` — `commitEditor()` flushes the active editor into the store. Any
  validation has to run *after* a commit, or the answer being typed is invisible.
- `form.ts:723-724` — the Submit tab's tail renders
  `Required: <missingLabels()>` in `warning`. That is the message to reuse.
- `state.ts:134` — `allRequiredAnswered()` and `state.ts:138` — `missingLabels()`
  already implement the rule; `state.ts` also trims/deletes empty text in
  `setText`, so a whitespace-only typed answer is already unanswered there.
- `form.ts` has no transient UI state: everything rendered derives from the store,
  the focused row and the pending scroll. There is no "the last keypress was
  rejected" signal to render.
- `dialog.ts:19` only appends `*` to a required prompt; the fallback
  `select`/`input` flow has no validation either.

## Desired Outcome

- `Enter` that would finish a form while a required question is unanswered keeps
  the form open and names that question — on single-question forms too.
- `Enter` submits as soon as every required question is answered, with no extra
  keystroke, and the returned `FormResult` is unchanged for those forms.
- A whitespace-only text answer is treated as unanswered; a whitespace-only
  `default` string is treated the same way.
- A blank `Other` remains a valid answer: it returns `REPHRASE_SIGNAL` with
  `needsRephrase: true` and must never be blocked by this gate.
- `Esc` still cancels, from every state, and still returns `cancelled: true`.
- Answering the question clears the refusal notice; the panel state after a
  successful submit is byte-identical to today's.

## Approach

**Gate the finish choke point, render the existing warning inline (chosen).**

1. One `tryFinish()` (name TBD in design) becomes the only path from a keystroke
   to a successful `submit(false)`. It commits the editor, checks
   `allRequiredAnswered()`, and on failure records the rejected-question labels
   instead of finishing. Callers: the single-question `advance()`, the Submit-tab
   confirm, and `editor.onSubmit`.
2. The recorded labels render as one `warning` line in the body, matching the
   Submit tab's `Required: …` tail, and only when the current view does not
   already show it (the review tab does). Unexported, in-memory, cleared by the
   next state-changing keystroke.
3. `submit(cancelled)` stays untouched so Esc never routes through the gate.

Rejected alternatives:

- **Always-visible requirement line** — stateless and simpler, but duplicates the
  prompt's `*required`, permanently costs a body line (the `rows = 24` budget in
  `viewport.test.ts` / `wrapping.test.ts` is tuned against exact line counts), and
  leaves "did my keystroke do anything?" unanswered.
- **Footer warning variant + focus jump** — strongest affordance, but footer text
  feeds `planFrame`'s budget (`footerPlain` vs `footerFull`), so every variant is
  a new budget input, and stealing focus on a refused submit is a larger
  behavioural change than the issue asks for.

## Scope

In scope: `form.ts` (the gate, the notice, one body tail), `state.ts` (trim
string defaults so the answer rule has no bypass), tests under `__tests__/`.

Out of scope:

- `dialog.ts` — the fallback `select`/`input` flow keeps its `*` marker only. It
  cannot "stay open" the way a panel can, and re-asking belongs to a separate
  change.
- Changing the multi-question Submit tab behaviour beyond routing its confirm
  through the same gate: it already blocks and already shows the tail.
- Any new keybinding, or a `required` mode other than the existing boolean.
