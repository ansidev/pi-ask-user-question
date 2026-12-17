# Design Document: markdown-text

## Overview

**Purpose**: Render the form title, form description and question prompt as styled
markdown instead of raw source, so a user answering a question reads the question
rather than `**markup**`.
**Users**: Anyone answering an `ask_user_question` form in a pi TUI session, and
the models that write markdown in the tool call.
**Impact**: Changes the three text regions of `form.ts` from plain wrapping to
markdown rendering through a panel-owned adapter over pi-tui's `Markdown`
component; every other region, contract and file stays as it is.

### Goals

- Markdown markers in the title, description and prompt render as styled text
  (emphasis, inline code, unordered lists, quotes, level ≤ 2 headings, links).
- Existing guarantees survive unchanged: full content (never truncated), no line
  wider than the host width, CJK width correct, frame within `rows - 1`, chrome
  dropped whole in `DROP_ORDER`, plain regions still plain.
- The diff stays reviewable: one adapter inside `form.ts`, one test harness
  update, one new suite, one changelog entry.

### Non-Goals

- Markdown in option labels/descriptions, placeholders, tabs, footer hints, review
  values, the required band, the terminal wait message, the `select`/`input`
  fallback, or `index.ts`'s call/result rows.
- Syntax highlighting inside fenced code.
- Changing the width, height, paging or blocked-status contracts; this feature
  consumes them.
- Removing the styled `#` prefix pi-tui emits for headings at depth 3 or more.

## Boundary Commitments

### This Spec Owns

- Converting markdown source to styled, wrapped lines for exactly three regions:
  form title, form description, question prompt.
- The adapter's theme derivation from the factory `Theme`, its marker policy
  (bullet glyph remap), its trailing-padding policy, its narrow-width fallback and
  its per-region line cache.
- The prompt's composition: markdown lines, type tag placement, `*required` line.
- The test and preview theme surface needed to mount the panel headlessly.

### Out of Boundary

- Width policy (`form-width`): the panel uses the host width, imposes no cap, and
  bounds zero/negative widths.
- Height policy (`form-viewport`): chrome measurement, `planFrame`, the drop order,
  body windowing, paging, jump keys, the range indicator.
- Blocked reporting (`blocked-status`): message precedence and the plain-text
  terminal message.
- Required enforcement (`required-enforcement`): the gate, the refusal band and
  the `*required` semantics.
- Option-row, placeholder, tab, footer, review and dialog rendering.

### Allowed Dependencies

- `@earendil-works/pi-tui` 1.8.0: `Markdown`, `MarkdownTheme`,
  `DefaultTextStyle`, `visibleWidth`, `wrapTextWithAnsi` — already a peer
  dependency, MIT.
- `@earendil-works/pi-coding-agent` `Theme` instance passed to the
  `ctx.ui.custom` factory (`fg`, `bold`, `italic`, `underline`, `strikethrough`,
  `md*` tokens).
- Existing `form.ts` helpers: `wrapText`, `wrapIndented`, `measureChrome`,
  `planFrame`.
- No new runtime dependency; no import from `form.ts` into `schema.ts`/`state.ts`.

### Revalidation Triggers

- A pi-tui bump that changes `Markdown` padding, marker rendering, block spacing,
  hyperlink output or `MarkdownTheme` shape.
- A `Theme` change to the `md*` tokens or the emphasis methods.
- A change to `form-width` (width bound) or `form-viewport` (chrome budget).
- Adding a fourth markdown-bearing region, or extending markdown to option rows.

## Architecture

### Existing Architecture Analysis

- `form.ts` builds chrome line arrays (`title`, `description`, `tabs`, `prompt`),
  feeds them to `planFrame`/`measureChrome`, then windows the body. Chrome height
  is derived from array length, so any extra markdown rows are budgeted
  automatically.
- `wrapText`/`wrapIndented` already guarantee never-truncate via
  `wrapTextWithAnsi`; the adapter must not re-wrap lines `Markdown` already wrapped.
- `runTuiForm`'s factory receives `(tui, theme, kb, done)`; the `Theme` instance
  is available exactly where the markdown theme must be derived.
- The panel caches its frame on `(width, rows)` and clears it in `invalidate()`.

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Render[form.ts render] --> Chrome[Chrome assembly]
    Chrome --> ML[markdownLines adapter]
    ML --> Cache[Markdown instance cache]
    ML --> MD[pi-tui Markdown]
    Theme[Factory Theme] --> MT[markdownTheme adapter]
    MT --> ML
    MD --> ML
    ML --> Chrome
    Chrome --> Plan[measureChrome / planFrame]
```

**Architecture Integration**:

- Selected pattern: adapter over a vendored renderer, scoped to the panel closure.
- Boundaries: `form.ts` owns conversion and composition; pi-tui owns markdown
  parsing/wrapping; the host owns width, height and theme.
- Existing patterns preserved: `wrapTextWithAnsi`-based never-truncate, chrome
  arrays as the height source of truth, per-panel closure state with a frame cache.
- New components rationale: one adapter consolidates theme derivation, caching and
  the three adaptations so `promptLines`/`render` stay thin.
- Steering compliance: no `any`; `schema.ts`/`state.ts` remain TUI-free.

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend / CLI | `@earendil-works/pi-tui` 1.8.0 `Markdown` | Parse and width-wrap markdown | Already a peer dependency; MIT |
| Frontend / CLI | `@earendil-works/pi-coding-agent` `Theme` 1.8.0 | Source of colour/emphasis for markdown | Factory-provided instance |
| Runtime | Node + `tsx --test` | Tests and typecheck gates | No build step |

## File Structure Plan

### Directory Structure

```
AUQ-11/
├── form.ts                     # Panel; owns markdownLines adapter + composition
├── __tests__/
│   ├── support.ts              # Theme stub gains italic/underline/strikethrough
│   └── markdown.test.ts        # New: markdown rendering regression suite
├── scripts/
│   └── preview.ts              # Theme stub extended; markdown scenario
└── CHANGELOG.md                # Unreleased entry
```

### Modified Files

- `form.ts` — add markdown imports, `MIN_MARKDOWN_WIDTH`, `TextRegion`,
  `markdownTheme(theme)`, the per-panel `markdownLines` adapter with cache,
  trailing-padding trim, bullet remap and narrow fallback; route title,
  description and `promptLines` through it; clear the cache in `invalidate()`.
- `__tests__/support.ts` — `makeTheme()` gains pass-through `italic`,
  `underline`, `strikethrough`; add a token-tagging theme helper so a test can
  assert which style was applied.
- `scripts/preview.ts` — extend the inline theme stub the same way; add a
  `markdown` scenario whose prompt exercises emphasis, code, list, quote,
  heading and link.

### Unchanged Files

- `index.ts` (call/result rows, dialog dispatch), `dialog.ts` (fallback dialogs),
  `schema.ts`, `state.ts`, `package.json`, `README.md`.

## System Flows

```mermaid
flowchart TD
    A[Region text + maxW + region] --> B{maxW < 3?}
    B -- yes --> C[Plain wrap with region style]
    B -- no --> D{Cache hit for region text width?}
    D -- yes --> E[Cached Markdown render]
    D -- no --> F[Build Markdown instance]
    F --> E
    E --> G[Trim trailing padding]
    G --> H[Prompt composition]
    C --> H
    H --> I[Chrome line array]
    I --> J[measureChrome / planFrame]
```

Flow decisions:

- The narrow branch is the only path that does not parse markdown; it still applies
  the region's colour/bold so appearance degrades gracefully (2.5).
- Trimming happens after `Markdown.render` and before tag placement; lines are
  never re-wrapped (2.1–2.4).
- Prompt composition appends the type tag on the last line when
  `visibleWidth(last) + 1 + tagWidth <= maxW`, otherwise on its own line (3.1).
- The `*required` line is appended as a plain `wrapIndented` line (3.2).

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1, 1.2, 1.3 | Title, description and prompt render markdown without literal markers | MarkdownLineSource, PanelChrome | `markdownLines` | Flow A |
| 1.4, 1.5 | Emphasis and inline code lose their markers and gain style | MarkdownLineSource | `markdownTheme` bold/italic/code | Flow A |
| 1.6, 1.7, 1.8 | Unordered bullets, quote indicator, level ≤ 2 headings | MarkdownLineSource | `listBullet` remap, `quoteBorder`, `heading` | Flow A |
| 1.9, 1.10 | Link text styled without source syntax; clickable when supported, target shown otherwise | MarkdownLineSource | `link`, `linkUrl` | Flow A |
| 1.11, 3.3 | Plain text renders unchanged with its region styling | MarkdownLineSource, PanelChrome | `DefaultTextStyle` per region | Flow A |
| 2.1, 2.2, 2.3, 2.4 | Full content, width bound, CJK width, long-word break | MarkdownLineSource | `Markdown.render(width)` + `wrapTextWithAnsi` | Flow A |
| 2.5, 2.6 | Narrow fallback and zero/negative width bound | MarkdownLineSource | plain-wrap branch | Flow A |
| 3.1, 3.2 | Prompt type tag placement, plain `*required` line | PanelChrome | `promptLines` | Flow A |
| 4.1, 4.2, 4.3, 4.4 | Height bound, whole-region drop, paging, multi-line region drop | PanelChrome, planFrame (existing) | chrome line arrays | Flow A |
| 5.1, 5.2, 5.3, 5.4 | Option rows, placeholders, tabs, footer, review, required band, wait message, fallback stay plain | PanelChrome (unchanged paths), TestThemeHarness | none | — |
| 6.1, 6.2 | Markdown and emphasis styling from the active theme | MarkdownLineSource | `markdownTheme(theme)` | Flow A |
| 6.3 | Plain regions keep accent+bold / muted / bold | MarkdownLineSource | `REGION_STYLE` defaults | Flow A |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| MarkdownLineSource | Panel renderer (`form.ts`) | Turn markdown text into styled, width-bounded lines | 1.1–1.11, 2.1–2.6, 6.1–6.3 | pi-tui `Markdown` (P0), factory `Theme` (P0) | Service |
| PanelChrome | Panel renderer (`form.ts`) | Route the three regions and compose the prompt | 3.1–3.3, 4.1–4.4, 5.1–5.4 | MarkdownLineSource (P0) | Service |
| TestThemeHarness | `__tests__/support.ts`, `scripts/preview.ts` | Headless theme surface for markdown | 1.4–1.10, 6.1–6.2 | factory `Theme` shape (P1) | Service |

### Panel renderer

#### MarkdownLineSource

| Field | Detail |
|-------|--------|
| Intent | Owns the markdown theme, per-region default style, instance cache and the three adaptations |
| Requirements | 1.1–1.11, 2.1–2.6, 6.1–6.3 |

**Responsibilities & Constraints**

- Converts one region's text to lines at `maxW`, never re-wraps output, never
  returns a line wider than `maxW`.
- Empty text returns `[]` (an empty chrome region must stay droppable).
- The cache is per panel mount and is cleared by `invalidate()`.

**Dependencies**

- Inbound: `Theme` — colours/emphasis for markdown (P0).
- External: `@earendil-works/pi-tui` `Markdown` — parse/wrap/pad (P0).
- Outbound: none.

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

```typescript
type TextRegion = "title" | "description" | "prompt";

interface RegionStyle {
  color: "accent" | "muted" | "text";
  bold: boolean;
}

interface MarkdownLineSource {
  /** Styled, width-bounded lines for one region. Never wider than maxW. */
  lines(text: string, maxW: number, region: TextRegion): string[];
  /** Drop cached parses (theme/invalidate). */
  clear(): void;
}

function createMarkdownLineSource(theme: Theme): MarkdownLineSource;
function markdownTheme(theme: Theme): MarkdownTheme;
const MIN_MARKDOWN_WIDTH = 3;
const REGION_STYLE: Record<TextRegion, RegionStyle>;
```

- Preconditions: `theme` is the instance passed to the `ctx.ui.custom` factory;
  `maxW >= 1`.
- Postconditions: returned lines have `visibleWidth(line) <= Math.max(1, maxW)`;
  text content is preserved except markdown markers; trailing padding is trimmed.
- Invariants: no re-wrapping of markdown output; cache key is
  `(region, maxW, text)`; the instance cache never outlives `clear()`.

**Implementation Notes**

- Integration: `lines()` builds `new Markdown(text, 1, 0, markdownTheme(theme),
  defaultStyleFor(region))`, renders at `maxW`, trims `/[ \t]+$/` per line.
  `markdownTheme` maps `heading/link/linkUrl/code/codeBlock/codeBlockBorder/
  quote/quoteBorder/hr` to `theme.fg("md*", …)`, `bold/italic/underline/
  strikethrough` to the corresponding `Theme` method, and `listBullet` to
  `theme.fg("mdListBullet", marker.replace(/^[-+*] /, "• "))`.
- Validation: below `MIN_MARKDOWN_WIDTH` use `wrapText` plus the region style
  (colour + bold) instead of the component; this keeps zero/negative widths
  bounded.
- Risks: block spacing adds rows (budgeted by chrome length); depth-3+ headings
  keep a styled `#` prefix (out of requirements); link output depends on terminal
  capabilities (1.10 allows both).

#### PanelChrome

| Field | Detail |
|-------|--------|
| Intent | Feed the three regions through the adapter and compose the prompt's tag and required line |
| Requirements | 3.1, 3.2, 3.3, 4.1–4.4, 5.1–5.4 |

**Responsibilities & Constraints**

- `render` builds `chrome.title`/`chrome.description` with `markdownLines` when
  the text is non-empty; `tabs` and the rest are untouched.
- `promptLines(q, maxW)` renders the prompt markdown, appends the type tag with
  the existing fit rule, appends `*required` as a plain wrapped line.
- Chrome arrays keep their current shape, so `measureChrome`/`planFrame`/
  `DROP_ORDER` need no change.
- Out-of-boundary paths (option rows, footer, review body, refusal band, wait
  message) keep calling plain helpers.

**Dependencies**

- Inbound: `MarkdownLineSource` (P0), `AnswerStore` (P0).
- Outbound: `planFrame`/`measureChrome` (P0, unchanged).

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

```typescript
function promptLines(
  source: MarkdownLineSource,
  q: NormalizedQuestion,
  maxW: number,
): string[];

function chromeLines(
  source: MarkdownLineSource,
  title: string | undefined,
  description: string | undefined,
  maxW: number,
): { title: string[]; description: string[] };
```

- Preconditions: `maxW >= 1`; `source` created once per panel mount.
- Postconditions: the prompt's tag is visible; `*required` is plain; every line is
  within `maxW`.
- Invariants: the adapter is the only markdown entry point.

**Implementation Notes**

- Integration: `promptLines` keeps the existing `[single-select]`/`[multi-select]`/
  `[text]` tag and last-line fit check, measured after trimming; `render` reuses
  its existing chrome/plan path unchanged.
- Validation: existing `wrapping.test.ts`, `viewport.test.ts`, `keys.test.ts` must
  stay green; the new suite covers tag placement and required-line plainness.
- Risks: a full last prompt line pushes the tag to its own line (same as today's
  behavior when the tag does not fit).

#### TestThemeHarness

| Field | Detail |
|-------|--------|
| Intent | Let the panel mount headlessly with a theme surface that satisfies `Markdown` |
| Requirements | 1.4–1.10, 6.1, 6.2 |

**Responsibilities & Constraints**

- `makeTheme()` gains pass-through `italic`, `underline`, `strikethrough`, in
  addition to `fg`/`bold`, in both `__tests__/support.ts` and
  `scripts/preview.ts`.
- Add a token-tagging theme helper (e.g. `fg` returns `<token>text</token>`,
  emphasis wraps in `<b>`, `<i>`, `<u>`, `<s>`) so tests can assert style
  application without ANSI.
- The helper never changes panel behavior; it only records calls.

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

```typescript
interface ThemeStub {
  fg(token: string, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
  underline(text: string): string;
  strikethrough(text: string): string;
}

function makeTheme(): ThemeStub;
function makeTaggingTheme(): ThemeStub;
```

- Preconditions: none.
- Postconditions: a stub passed to `mountForm` supports every method `Markdown`
  calls; pass-throughs return text unchanged.
- Invariants: default stub stays visually inert so existing assertions keep
  matching rendered text.

**Implementation Notes**

- Integration: `mountForm` passes the stub to `runTuiForm` unchanged.
- Validation: link assertions pin capabilities via pi-tui's `setCapabilities()`
  so OSC 8 vs `text (url)` is deterministic.
- Risks: none for production code; forgetting `strikethrough` would throw inside
  `del` rendering only, so the tagging theme covers it explicitly.

## Error Handling

- **Too narrow to render markdown** → plain-wrap fallback; content preserved,
  width bound held (2.5, 2.6).
- **Empty region text** → `[]`, so the region stays absent and `measureChrome`
  does not count it.
- **Unknown/unrenderable markdown** → the component renders remaining plain text;
  the adapter does not throw and returns whatever lines it produced.
- **Theme missing an emphasis method** → a test-harness defect, not a runtime
  path; the extended stubs cover it.

## Testing Strategy

### Unit Tests (`__tests__/markdown.test.ts`)

- Marker removal: a prompt with `**bold**`, `*italic*`, `` `code` ``, `- item`,
  `> quote`, `## Heading`, `[link](https://…)` renders no `**`, `` ` ``, `- `,
  `> `, `##`, `[`, `](` markers.
- Style application: with the tagging theme, emphasis/code/heading/link/bullet
  tokens appear; with the inert stub, text is unchanged apart from markers.
- Plain regression: current plain prompts keep every word, stay bold in the
  tagging theme, and keep the same visual output as before markdown.
- Title and description: both render markdown; their default styles stay
  accent+bold and muted.
- Prompt composition: the type tag is on the last prompt line when it fits and on
  its own line when it does not; `*required` is plain text.
- Narrow widths: width 1 and 2 render bounded, non-empty frames; width 0 and
  negative widths keep the existing bounded-frame behavior; content is not lost.
- Width matrix `[20, 30, 40, 52, 60, 80, 100, 120, 200]`: no line exceeds the
  width; a long markdown paragraph preserves every word; CJK text keeps correct
  display width; one unbreakable word is split, not clipped.
- Height: at `rows = 24`, every tab renders `<= 23` lines with markdown chrome;
  a multi-line title/description is dropped whole, never partially.
- Scope guard: option labels/descriptions containing markdown remain literal;
  `blockedMessage()` returns the plain source text; the refusal band is plain.

### Integration Tests

- Existing `wrapping.test.ts`, `viewport.test.ts`, `keys.test.ts`, `state.test.ts`,
  `blocked-status.test.ts`, `blocked-announce.test.ts` stay green unchanged.
- `scripts/preview.ts --scenario markdown` renders a markdown-rich form outside pi.

### Gates

- `npm test` and `npm run typecheck` pass.
- `CHANGELOG.md` has an Unreleased entry describing markdown rendering and the
  level-3+ heading limitation.
