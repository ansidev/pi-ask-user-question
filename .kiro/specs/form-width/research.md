# Research & Design Decisions

## Summary

- **Feature**: `form-width`
- **Discovery Scope**: Extension (existing panel renderer, existing test suite) —
  light discovery; no new dependency, no external research required.
- **Key Findings**:
  - `form.ts:892` is the single production source of the cap. `maxW` is threaded
    into every region builder, so nothing else in `form.ts` re-derives a width.
  - The render cache is already keyed on `(width, rows)` (`form.ts:889`), so a
    wider width is not a stale-cache hazard and no cache change is needed.
  - The test suite has internalized the cap: the "never overflows" assertions in
    `__tests__/wrapping.test.ts:56,57,119,120` bound lines at `Math.min(w, 120)`,
    so they currently pass at `w = 200` for the wrong reason (the panel never
    exceeded 120 at all). A bound-only fix would let the cap return unnoticed;
    a positive assertion is required.
  - `.kiro/specs/form-viewport` deliberately scopes width out — its requirements
    cover height only, and Requirement 3.4 asks only that narrow-width wrapping be
    preserved.

## Research Log

### Where the panel's width comes from

- **Context**: Confirm the cap is the only obstacle, and that the host really
  hands the panel a usable width.
- **Sources Consulted**: `form.ts` (`render(width)`, `resolveRows`, the region
  builders), `scripts/preview.ts`, `__tests__/support.ts`.
- **Findings**:
  - `render(width: number): string[]` receives the host's component width on every
    render; the panel never queries `tui.terminal.columns` for layout.
  - `maxW` feeds chrome (`title`, `description`, `tabs`, `prompt`), the body
    (`optionsLayout`, `textLayout`, `reviewLayout`), the footer (full and plain
    variants), the required-warning band, and both rules
    (`"─".repeat(maxW)`, `form.ts:972,994`).
  - `tui.terminal.columns` appears only in test/preview stubs (`support.ts:81`,
    `preview.ts:22`) and is not consulted by `form.ts`.
- **Implications**: One derivation point to change. No plumbing, no new
  parameter, no cache work.

### Call-site inventory for `maxW`

- **Context**: Confirm no consumer assumes `maxW <= 120` (e.g. centring, fixed
  padding, a hardcoded 120-column table).
- **Sources Consulted**: `grep -n "maxW" form.ts` (21 hits), `grep -n 120 form.ts
  index.ts scripts/preview.ts __tests__/*.ts`.
- **Findings**: Every hit is a width feed: `wrapIndented`/`wrapHanging`/`wrapText`
  (which subtract their own indent or prefix and floor at 1), `rowLines`,
  `optionsLayout`, `textLayout`, `reviewLayout`, `tabLines`, `promptLines`, plus
  `editor.render(maxW - 6)` / `editor.render(maxW - 4)` for the inline editor.
  No arithmetic assumes an upper bound. Remaining `120` literals outside
  `wrapping.test.ts` are the `terminal.columns` stubs and the `WIDTHS` / viewport
  width matrices.
- **Implications**: The layout helpers are already width-generic; they need no
  edits. The design is a one-line change plus test and documentation work.

### Why the existing assertions cannot catch a regression

- **Context**: Decide the shape of the width-invariant test.
- **Sources Consulted**: `__tests__/wrapping.test.ts` (bounds and `WIDTHS`),
  `__tests__/viewport.test.ts` (frame-height matrix).
- **Findings**: `visibleWidth(line) <= Math.min(w, 120)` is satisfied trivially at
  any `w > 120`, because the panel capped itself at 120. Changing the bound to `w`
  makes the assertion correct but still one-sided: a future re-introduced cap would
  pass it again.
- **Implications**: Pair the corrected upper bound with a lower bound — at a width
  above 120 the frame must contain at least one line wider than 120. The panel's
  top rule is emitted at exactly `maxW`, so this is satisfiable by geometry alone
  and needs no special-cased content.

### Adjacent spec boundary

- **Context**: Avoid duplicating or contradicting `form-viewport`.
- **Sources Consulted**: `.kiro/specs/form-viewport/{brief,requirements}.md`.
- **Findings**: `form-viewport` owns the height budget, chrome drop order,
  line-space windowing, paging/jump bindings, and the indicator. Its brief
  describes `maxW` as "a width cap only"; its requirements never mention panel
  width beyond preserving narrow-width wrapping.
- **Implications**: `form-width` is a genuinely separate boundary. It must not
  touch the budget arithmetic, and the height behaviour must keep passing
  `viewport.test.ts` unchanged.

### Rendering at exactly the terminal width

- **Context**: Assess whether emitting a line of exactly `width` columns is a new
  risk.
- **Sources Consulted**: `form.ts` rule emission, existing width matrix
  (`wrapping.test.ts:33`, `viewport.test.ts:28,498` render at 20…200).
- **Findings**: The top rule is already emitted at exactly `maxW` columns, and the
  current cap makes that equal to `width` for every terminal of 120 columns or
  narrower — a path already exercised hundreds of times in the suite and in real
  sessions. Widening simply applies the same, already-safe shape to wider
  terminals.
- **Implications**: No new clipping or padding risk is introduced; the change is a
  range extension of behaviour the panel already relies on.

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| Drop the ceiling | `maxW = Math.max(1, width)` | One line; terminal width is the natural maximum; host and pi's own components already render full width; wrapping stays in `wrapTextWithAnsi` | On very wide terminals prose lines get long | Chosen. Matches the issue's explicit decision not to keep an unexplained bound. |
| Tuned cap | Keep a ceiling but raise it (e.g. 240) with a measured justification | Bounds readability | Still an arbitrary number; dead zone merely moves | Rejected: no measurement supports a value, and the issue rejects unjustified bounds. |
| Hybrid | Full-width rules/rows, narrower text regions | Limits prose line length | Two widths to keep consistent; a wrapped 200-col row beside a 200-col rule reads as clipping | Rejected: complexity without a driver; belongs in its own spec if ever wanted. |
| Truncating to width | Clip over-long lines instead of wrapping | Cheap | Violates the never-truncate contract | Rejected outright. |

## Design Decisions

### Decision: Derive the layout width directly from the host with a floor, no ceiling

- **Context**: Requirement 1.1–1.5 and 2.1 — the panel must use the provided width
  and stay total for degenerate input.
- **Alternatives Considered**:
  1. Drop the ceiling entirely with a `≥ 1` floor.
  2. Raise the ceiling to a tuned constant.
  3. Split geometry width from text width.
- **Selected Approach**: `const maxW = Math.max(1, width);` — one derivation, one
  number, mirroring the existing `Math.max(1, maxWidth)` guard in `wrapText`.
- **Rationale**: The host owns the width; the panel's job is to render within it.
  The floor keeps the function total (no zero/negative width reaching
  `wrapTextWithAnsi` or `editor.render`), which is what Requirement 1.5 observes.
- **Trade-offs**: Very wide terminals produce very long prose lines. Accepted: no
  evidence says 120 is the right readability limit, and an unjustified cap is the
  defect being removed.
- **Follow-up**: If an ultra-wide readability limit is ever wanted, it gets its own
  spec with measurements, not a quiet constant.

### Decision: Test the width contract with a two-sided assertion

- **Context**: Requirement 2.1–2.2 — the bound alone cannot detect a re-introduced
  cap.
- **Alternatives Considered**:
  1. Only fix `Math.min(w, 120)` → `w`.
  2. Bound plus a "fills the width" assertion at a width above 120.
  3. Snapshot the rendered frame at 200 columns.
- **Selected Approach**: Correct the four bound expressions to `w`, and add one
  test that at `w = 200` no line exceeds 200 and at least one line exceeds 120.
- **Rationale**: Two-sided and menu-independent — it fails whichever way the panel
  stops filling the width, and it does not pin frame content that unrelated layout
  work would churn.
- **Trade-offs**: Slightly weaker than a literal `maxLineWidth === w` assertion
  (which the top rule would satisfy today); chosen because a strict equality would
  couple the suite to the rule region surviving every future chrome decision.
- **Follow-up**: Verify by temporarily restoring `Math.min(width, 120)` and
  confirming the new test fails.

### Decision: Document the contract in AGENTS.md as a behavioural contract

- **Context**: Requirement 4.1 — a future change must not silently re-cap.
- **Alternatives Considered**: 1. AGENTS.md contract list. 2. Code comment only.
  3. README.
- **Selected Approach**: One bullet in the "Behavioral contracts" list, beside the
  frame-height contract.
- **Rationale**: That list is what contributors and agents are told to treat as
  breaking changes; the width invariant belongs there, not in a transient comment.
- **Trade-offs**: None material.
- **Follow-up**: Keep the wording user-observable ("renders at the width the host
  provides; no line exceeds it") rather than naming `maxW`.

### Decision: Verify a wide form twice — preview and a live pi session

- **Context**: Requirement 2.2 is only fully convincing when a real host passes a
  real width; the test suite stubs the host.
- **Alternatives Considered**: 1. Tests only. 2. Tests + `npm run preview -- --width
  200`. 3. Tests + preview + live `pi -e ./index.ts`.
- **Selected Approach**: All three. Preview proves the frame (`panel rule == 200`
  beside the harness rule); the live session proves host dispatch renders the same
  frame.
- **Rationale**: `npm test` stubs `ctx.ui.custom`, so it cannot catch a registration
  or dispatch problem; AGENTS.md already makes the live run the proof of load.
  The live run must clear the inherited session identity or the child pi reuses the
  parent's session file.
- **Trade-offs**: A live run is manual and not CI-checkable.
- **Follow-up**: Use the AGENTS.md recipe verbatim:

  ```bash
  env -u PI_SESSION_ID -u PI_SESSION_FILE -u PI_CODING_AGENT \
    pi --agent-dir ~/.pi/agent-dev --session-dir ~/.pi/sessions-dev -e ./index.ts
  ```

  and ask the model to echo the answer object, since the panel only renders the
  result.

## Risks & Mitigations

- **A wide terminal makes prose lines long** — accepted by design; no readability
  bound is introduced without measurements. If it becomes a complaint, it becomes
  its own spec (chosen from the hybrid/tuned-cap options).
- **The bound-only test fix passes even if a cap returns** — mitigated by the added
  "fills the width" lower bound, and verified by temporarily restoring the cap.
- **Height budget regressions disguised as width work** — `viewport.test.ts`
  already renders the full width matrix at `rows = 24`; it must stay green
  untouched, and `form-width` adds no change to budget arithmetic.
- **Wide-glyph miscounting at large widths** — existing CJK cases in
  `wrapping.test.ts` run across the whole width matrix including 200; they carry
  the coverage.
- **Fresh worktree cannot run the suite** — `node_modules` is gitignored and absent;
  run `npm ci` first, otherwise `npm test` fails with `tsx: command not found`.
- **Live proof is easy to fake** — a `/tools` listing does not prove the load; only
  the model calling `ask_user_question` and the panel rendering at 200 columns does.

## References

- `AGENTS.md` — behavioural contracts, acceptance-test recipes, live-session
  override command.
- `.kiro/specs/form-viewport/` — adjacent height spec; boundary and non-overlap.
- `.kiro/specs/blocked-status/` — adjacent mount/render reporting spec, untouched.
- Kanpal `AUQ-10` — issue with the measured symptom and the proposed change.
- `@earendil-works/pi-tui` `wrapTextWithAnsi` / `visibleWidth` — the sole width
  measurement and wrapping path.
