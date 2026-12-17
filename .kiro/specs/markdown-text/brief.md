# Brief: markdown-text

## Problem

Models routinely format the text they hand to `ask_user_question` as markdown:
`**Pick a color**`, `` `docs` ``, `- first option`, `## Details`, `> note`,
`[link](https://…)`. The panel prints that source verbatim, so the form's primary
content reads as raw markup exactly where the user is being asked to make a
decision. AUQ-11 reports this; the pain is on the answering side, in the panel.

## Current State

- `form.ts` renders every text region as plain text: form `title` and
  `description` go through `wrapIndented()`, the question `prompt` through
  `promptLines()` (plain `wrapText` + `theme.bold` on whole lines). Neither
  parses markdown.
- `@earendil-works/pi-tui` 1.8.0 (MIT, already a peer dependency) exports a
  width-aware `Markdown` component with `MarkdownTheme` and `DefaultTextStyle`.
  It wraps through `wrapTextWithAnsi`, so CJK width and long-word breaking match
  the panel's own never-truncate path. It is unused in this repo.
- `@earendil-works/pi-coding-agent` exposes `getMarkdownTheme()`, but it reads the
  module-level initialised interactive theme, which tests never set up.
- Existing, approved specs already own the width and height contracts:
  `form-width` (panel width, no cap, zero-width safety) and `form-viewport`
  (height budget, `measureChrome`/`planFrame`, `DROP_ORDER`). Both are
  `tasks-generated` and unchanged by this work.

## Desired Outcome

Panel text renders as styled text, not source: emphasis, inline code, links,
lists, blockquotes and headings lose their literal markers; plain prompts keep
rendering bold and lose no content; never-truncate, full-width and height-budget
contracts still hold; the blocked-status message stays plain.

## Approach

Chosen: **reuse pi-tui's `Markdown` with a panel-owned theme and small
post-processing** (user-approved direction).

- Build `Markdown` instances with `paddingX = 1`, `paddingY = 0` (the padded left
  margin is today's one-space indent), a `MarkdownTheme` derived from the `Theme`
  the `ctx.ui.custom` factory already receives, and a `DefaultTextStyle` that
  preserves today's look: accent + bold for the title, muted for the description,
  bold for the prompt.
- Do not call `getMarkdownTheme()`: it reads the interactive module-level theme
  and is not test-viable.
- Cache instances (or their rendered lines) per `(text, width)` in the panel
  closure; the existing `(width, rows)` frame cache and `invalidate()` still
  govern the outer frame.
- Post-process what the component returns, because three observed behaviours do
  not fit the panel as-is:
  1. **Padding.** Every markdown line is padded to the region width. The prompt's
     type tag (`[single-select]`) is appended to the last line only if it fits,
     so padded lines would push the tag onto its own row every time. Trim
     trailing padding before tag placement.
  2. **Bullets.** pi-tui emits literal `- ` list markers (and `1. ` for ordered
     lists); pi's own `getMarkdownTheme()` only colours them. The acceptance
     criterion forbids literal `- ` markers, so the theme's `listBullet` must
     remap the unordered marker to a bullet glyph (`• `). Width is measured from
     the returned marker string, so the remap stays width-correct.
  3. **Narrow widths.** `paddingX = 1` needs at least 3 columns; at width 1–2 the
     component emitted 3-column lines (measured) and would break the width
     bound. Fall back to the existing plain wrap below width 3.
- Route only the three markdown-bearing regions: form `title`, form `description`,
  question `prompt` (keeping `*required` as its own plain line).
- Leave option `label`/`description`, text `placeholder`, footer hints, review
  values, tab labels and `blockedMessage()` as plain text.

## Scope

- **In**: markdown parsing/rendering for the panel's `title`, `description` and
  question `prompt`; theme derivation from the factory `Theme`; per-region
  rendering cache; trailing-padding trim and prompt type-tag placement; unordered
  list bullet remap; width < 3 fallback; theme stubs extended with
  `italic`/`underline`/`strikethrough` pass-throughs (`makeMarkdownTheme()`-style
  helper shared by `__tests__/support.ts` and `scripts/preview.ts`); new
  markdown tests; CHANGELOG entry.
- **Out**: option labels/descriptions, placeholders, footer hints, review values,
  tab labels, the `*required` tag line, `blockedMessage()` / OSC 7501 message, the
  dialog fallback (`dialog.ts` renders through host `select`/`input`), and
  `index.ts` `renderCall`/`renderResult`.

## Boundary Candidates

- **Markdown text pipeline**: turning a markdown string into styled, wrapped lines
  at a given width, including the theme adapter and the narrow-width fallback.
- **Panel integration**: which chrome regions use that pipeline and how their line
  arrays feed `measureChrome`/`planFrame`.
- **Test/preview theme surface**: the stub theme must satisfy the markdown theme's
  method surface without weakening the existing `fg`/`bold` pass-throughs.

## Out of Boundary

- Rendering markdown inside option rows, descriptions, placeholders, footer hints,
  tab labels or review values — block markdown would fight the option row glyph
  prefix and these are short single-line strings. Non-goal to keep the diff
  reviewable.
- Changing the width, height, paging or blocked-status contracts; this spec
  consumes them.
- `getMarkdownTheme()`, `TruncatedText` (truncates), syntax highlighting of fenced
  code (the theme's optional `highlightCode` is left unset).
- Markdown in the non-TUI dialog fallback.

## Upstream / Downstream

- **Upstream**: `@earendil-works/pi-tui` `Markdown`/`MarkdownTheme`/
  `DefaultTextStyle` (v1.8.0, moved with pi releases), the factory `Theme`
  (`fg`, `bold`, `italic`, `underline`, `strikethrough`), and the existing
  `form-width` / `form-viewport` contracts.
- **Downstream**: AUQ-6 edits the same `promptLines()` region, so whichever lands
  second rebases. Future work on rich text in option rows or the dialog fallback
  would build on the same helper.

## Existing Spec Touchpoints

- **Extends**: none — new boundary.
- **Adjacent**: `form-width` (width bound, no cap, ≥200 columns, zero/negative
  width), `form-viewport` (height budget, whole-region drop order, `rows - 1`
  bound at `rows = 24`), `blocked-status` (plain-text blocked message),
  `required-enforcement` (`*required` line and refusal band stay plain).

## Constraints

- TypeScript strict, ESM, `NodeNext`; no `any` in public surfaces.
- `form.ts` is the only renderer touched; `schema.ts`/`state.ts` stay TUI-free.
- The `Markdown` component pads lines to width and inserts blank lines between
  blocks; `measureChrome` already counts chrome lines, so the height budget needs
  no new arithmetic, but the added blank lines are real rows and must be asserted
  against `rows - 1`.
- Hyperlink rendering is capability-dependent (`OSC 8` vs `" (url)"` suffix).
  Tests must pin capabilities for determinism rather than assert one form only.
- Test/preview theme stubs currently implement `fg` + `bold` only; `Markdown`
  calls `theme.italic`, `theme.underline` and `theme.strikethrough` for `em`,
  links and blockquotes, so an unextended stub throws.
- No build step; `npm test` (`tsx --test`) and `npm run typecheck` are the gates.
