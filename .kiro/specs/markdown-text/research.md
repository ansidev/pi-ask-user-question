# Research & Design Decisions

## Summary

- **Feature**: `markdown-text`
- **Discovery Scope**: Extension (existing panel renderer, existing peer dependency)
- **Key Findings**:
  - `@earendil-works/pi-tui` 1.8.0 (MIT) already ships a width-aware `Markdown`
    component, and it wraps through the same `wrapTextWithAnsi` the panel uses.
    Adopting it costs no new dependency and inherits the never-truncate path.
  - Raw component output does not drop into the panel unchanged: it pads every
    line to the region width, emits literal `- ` list markers, and overflows its
    own width below 3 columns. Each needs a small, explicit adaptation.
  - The panel factory already receives the `Theme` instance; deriving a
    `MarkdownTheme` from it keeps tests deterministic, unlike `getMarkdownTheme()`,
    which reads module-level interactive state.

## Research Log

### pi-tui Markdown component contract

- **Context**: Decide whether to adopt the component or hand-roll a markdown
  transformer.
- **Sources Consulted**: `node_modules/@earendil-works/pi-tui/dist/components/
  markdown.d.ts`, `markdown.js` (constructor, `render`, `renderBlock`,
  `renderList`, `renderToken`), `dist/index.d.ts` exports.
- **Findings**:
  - `new Markdown(text, paddingX, paddingY, theme, defaultTextStyle?, options?)`;
    `render(width)` returns `readonly string[]` and caches per width/text.
  - Content wraps at `width - paddingX * 2` via `wrapTextWithAnsi`, so CJK widths
    and over-long word breaking behave exactly as the panel's own wrapping.
  - Blocks are separated with blank lines (paragraph → list is suppressed, list →
    quote is not), so chrome line counts grow; the panel's `measureChrome` counts
    whatever `render` returns, so the height budget stays correct without new
    arithmetic.
  - Every rendered line is padded to exactly `width` columns (no background) with
    trailing spaces; blank block separators become width-wide space runs.
  - Unordered list markers render literally as `- ` (`1. ` for ordered); the
    theme's `listBullet` only styles the marker string, and marker width is
    measured from the returned string, so replacing the glyph is width-safe.
  - Headings at depth 1–2 render without the `#` run; depth 3+ keeps a styled
    `#`-run prefix.
  - Links render as OSC 8 hyperlinks when the terminal advertises support, and as
    `text (url)` otherwise; `setCapabilities()` is exported for deterministic
    tests.
  - At `width` 1–2 the component emitted 3-column lines in a probe: `paddingX = 1`
    with `contentWidth = max(1, width - 2)` cannot stay inside the width.
- **Implications**: Adopt the component, but own three adaptations: trailing
  padding trim, `listBullet` glyph remap, and a plain-wrap fallback below width 3.

### Empirical probe of the component

- **Context**: Confirm the source reading against real output before designing
  around it.
- **Sources Consulted**: Local probe with `npx tsx` against the installed
  component and a pass-through `MarkdownTheme` whose `listBullet` remapped `- `
  to `• `.
- **Findings**:
  - Widths 8/20/40: every line measured exactly the requested width; `• first
    option` and `│ quoted` replaced `- ` and `> `; emphasis and inline-code
    markers disappeared; `## Details` rendered as `Details`.
  - Widths 1/2: lines measured 3 columns, confirming the overflow.
  - Hyperlinks rendered as OSC 8 in the probe environment, proving link output
    depends on runtime capabilities.
- **Implications**: Requirements 2.5 (narrow fallback), 1.6 (bullet glyph) and
  1.10 (capability-dependent links) are real, not hypothetical.

### Theme derivation

- **Context**: The panel must style markdown with the active theme, and the test
  and preview harnesses need the same surface.
- **Sources Consulted**: `pi-coding-agent/dist/modes/interactive/theme/theme.d.ts`
  (`Theme`, `getMarkdownTheme`), `theme.js` (`getMarkdownTheme`),
  `theme-tokens.d.ts` (`md*` tokens), `__tests__/support.ts`,
  `scripts/preview.ts`.
- **Findings**:
  - `Theme` exposes `fg`, `bold`, `italic`, `underline`, `strikethrough` and the
    `md*` colour tokens; the factory receives this instance.
  - `getMarkdownTheme()` reads the module-level interactive `theme`, which the
    test and preview harnesses never initialise — using it would break both.
  - The existing theme stubs implement only `fg` and `bold`; the component calls
    `italic` (`em`, quotes), `underline` (links) and `strikethrough`, so an
    unextended stub throws.
- **Implications**: Build the `MarkdownTheme` from the factory `Theme` inside the
  panel, and extend both stubs with pass-through `italic`/`underline`/
  `strikethrough` so the component can run headlessly.

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| Adopt pi-tui `Markdown` | Render each region through the bundled component, then trim and remap | No new dependency; proven width/CJK/long-word handling; maintained with pi | Padded lines, blank block separators, literal bullets, narrow-width overflow; capability-dependent link output | Chosen |
| Hand-rolled inline transformer | Regex-replace `**`, `*`, backticks and links inside the existing `wrapText` path | Total control of line shape; no padding to trim | Re-implements parsing; still leaves lists/quotes/headings raw, failing 1.6–1.8; duplicate of upstream capability | Rejected |
| Render markdown in a subprocess/pre-render at build time | Precompute styled text | No runtime cost | Prompt text is user/model input at runtime; not applicable | Rejected |

## Design Decisions

### Decision: Adopt the bundled `Markdown` component with a panel-owned adapter

- **Context**: Markdown rendering must not weaken never-truncate, CJK width or the
  frame-height budget (requirements 2.1–2.6, 4.1–4.4).
- **Alternatives Considered**:
  1. Hand-rolled inline-only transformer.
  2. Adopt the component unchanged.
  3. Adopt the component plus a thin adapter.
- **Selected Approach**: Option 3. `form.ts` gets a `markdownLines(text, maxW,
  region)` helper that owns a derived `MarkdownTheme`, per-region
  `DefaultTextStyle`, a `(region, text, width)` instance cache, trailing-padding
  trim, and a plain-wrap fallback below 3 columns.
- **Rationale**: The component already solves width-aware markdown wrapping with
  the same primitive the panel trusts. The adapter only fixes the three observed
  mismatches, keeping the diff small and reviewable.
- **Trade-offs**: Block spacing adds blank rows (budgeted by existing chrome
  accounting); depth-3+ headings keep a styled `#` prefix (requirements only
  constrain level 2 or shallower); link output varies with terminal capability
  (requirement 1.10 accommodates both).
- **Follow-up**: Assert the width matrix, CJK, long-word break and `rows - 1`
  bound in the new suite; pin capabilities for link assertions.

### Decision: Derive the markdown theme from the factory `Theme`

- **Context**: Styling must follow the active theme (6.1, 6.2) and must run in
  tests without interactive state.
- **Alternatives Considered**:
  1. `getMarkdownTheme()` from `pi-coding-agent`.
  2. Derive a `MarkdownTheme` from the `Theme` passed to the `ctx.ui.custom`
     factory.
- **Selected Approach**: Option 2, with `listBullet` remapping `- `/`+ `/`* `
  to `• ` and `bold`/`italic`/`underline`/`strikethrough` delegating to the
  `Theme`.
- **Rationale**: The factory theme is the one the host is actually rendering with,
  and it exists in every harness. `getMarkdownTheme()` reads module state that the
  test and preview harnesses never set.
- **Trade-offs**: The adapter duplicates pi's one-line token mapping; that is
  cheaper than making every test initialise the interactive theme.
- **Follow-up**: Keep the mapping in `form.ts` so the diff and test stub stay in
  one file each.

### Decision: Trim padded lines and own prompt tag placement

- **Context**: Requirement 3.1 keeps the question-type tag on the prompt's last
  line when it fits; padded markdown lines never leave room.
- **Alternatives Considered**:
  1. Render the prompt at `maxW - tagWidth` so the tag always fits somewhere.
  2. Trim trailing padding from markdown lines, then place the tag with the
     existing fit rule.
- **Selected Approach**: Option 2. `markdownLines` trims trailing spaces (the
  component's padding) and `promptLines` appends the tag when
  `visibleWidth(lastLine) + 1 + tagWidth <= maxW`, otherwise emits it on its own
  line.
- **Rationale**: It preserves the existing layout rule and keeps the wrap width of
  the prompt at the full region width, so text does not wrap earlier to reserve
  room for a hint that may not fit.
- **Trade-offs**: A prompt whose last line is nearly full shows the tag on the next
  line, exactly as today.
- **Follow-up**: Cover both placements in the new suite.

### Decision: Cache rendered markdown per region, text and width

- **Context**: The host re-renders on keystrokes; parsing markdown on every frame
  would be wasted work, but the frame cache already covers unchanged frames.
- **Alternatives Considered**:
  1. No cache beyond the component's own per-instance cache.
  2. Keep `Markdown` instances in a panel-closure map keyed by `(region, text,
     width)`.
- **Selected Approach**: Option 2. `invalidate()` clears the map alongside the
  frame cache.
- **Rationale**: Instances keep their parsed token cache alive across width
  changes, and clearing on `invalidate()` respects a theme change.
- **Trade-offs**: A map entry per distinct text/width; bounded by the form's few
  regions.
- **Follow-up**: No measurable performance requirement; correctness only.

## Risks & Mitigations

- **Markdown block spacing inflates chrome height** — `measureChrome` counts
  whatever line arrays it receives, so the budget stays correct; assert
  `render(w).length <= rows - 1` in the new suite at `rows = 24`.
- **Depth-3+ headings keep a `#` prefix** — requirements 1.8 scope marker removal
  to level 2 or shallower; record the limitation in the design and changelog.
- **Capability-dependent link output** — tests pin capabilities with
  `setCapabilities()` and assert both forms.
- **Theme stubs throw on `italic`/`underline`/`strikethrough`** — extend
  `__tests__/support.ts` and `scripts/preview.ts` in the same change; the existing
  suites mount the panel and would fail immediately otherwise.
- **CommonMark transformations on plain text** (e.g. a line starting `1. `) — this
  is the intended feature; plain prompts without syntax render unchanged
  (requirement 1.11).
- **Zero/negative width** — `markdownLines` falls back to plain wrapping below 3
  columns, keeping the panel bounded (2.6).

## References

- `node_modules/@earendil-works/pi-tui/dist/components/markdown.d.ts` — component,
  `MarkdownTheme`, `DefaultTextStyle` contracts.
- `node_modules/@earendil-works/pi-tui/dist/components/markdown.js` — wrapping,
  padding, list-marker and hyperlink rendering behavior.
- `node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.d.ts`
  — `Theme` surface and `getMarkdownTheme()`.
- `AGENTS.md` — panel contracts (never-truncate, full width, height bound, plain
  blocked message) and module layering.
- `.kiro/specs/form-width/requirements.md`, `.kiro/specs/form-viewport/spec.json`
  — adjacent contracts this feature must preserve.
