# Requirements Document

## Introduction

The Ask User Question panel renders a form title, a description and one question
prompt per question. Models routinely write that text as markdown — `**bold**`,
`` `code` ``, `- item`, `> note`, `## Heading`, `[link](https://…)` — and the panel
prints the source verbatim, so the user answering a question reads raw markup
where the question itself should be. This feature makes the panel render markdown
in those three regions as styled text, while keeping every existing readability and
layout guarantee: nothing is truncated, the panel fills the width it is given, and
the frame stays within the terminal height.

## Boundary Context

- **In scope**: rendering markdown from the form title, the form description and a
  question prompt as styled text; the emphasis, inline code, list, blockquote,
  heading and link markers those regions may carry; the question-type tag and the
  required marker that share the prompt's space; and the panel's existing
  never-truncate, full-width and height-bounded behaviours as they apply to
  markdown-sourced lines.
- **Out of scope**: markdown in option labels and descriptions, text-answer
  placeholders, tab labels, footer key hints, review values, the required-warning
  band, the message reported to the terminal while the form waits, and the
  non-interactive `select` / `input` fallback dialogs. Syntax highlighting inside
  fenced code is also out of scope.
- **Adjacent expectations**: the width guarantee (panel width, no internal cap,
  zero or negative width safety) is owned by the `form-width` spec; the height
  budget, whole-region drop order, paging and indicator are owned by the
  `form-viewport` spec; the plain-text wait message is owned by the
  `blocked-status` spec; the `*required` marker and refusal warning are owned by
  the `required-enforcement` spec. This feature relies on all four and shall not
  weaken any of them.

## Requirements

### Requirement 1: Markdown renders as styled text

**Objective:** As someone answering a question whose text was written in markdown,
I want the panel to render it as styled text, so that I read the question instead
of parsing markup.

#### Acceptance Criteria

1. When the form title contains markdown, the panel shall render it as styled text
   with no literal markdown markers left on the frame.
2. When the form description contains markdown, the panel shall render it as
   styled text with no literal markdown markers left on the frame.
3. When a question prompt contains markdown, the panel shall render it as styled
   text with no literal markdown markers left on the frame.
4. When text is emphasized with `**` or `*` markers, the panel shall display the
   emphasized text with a corresponding visual emphasis instead of the markers.
5. When text is marked as inline code, the panel shall display the code text in
   the theme's code style without the surrounding backticks.
6. When an unordered list is rendered, the panel shall display a bullet glyph in
   place of each source list marker.
7. When a blockquote is rendered, the panel shall display a quote indicator in
   place of the source `>` marker.
8. When a heading of level 2 or shallower is rendered, the panel shall display its
   text in the theme's heading style without the `#` marker run.
9. When a link is rendered, the panel shall display its text in the theme's link
   style without the source `[`, `]`, `(`, `)` syntax and without the raw URL
   syntax that produced it.
10. When the terminal supports clickable hyperlinks, the panel shall render link
    text as a clickable hyperlink; when it does not, the panel shall show the link
    target alongside the link text.
11. When a region contains no markdown syntax, the panel shall display every
    character of its text unchanged apart from the region's existing styling.

### Requirement 2: Markdown text keeps the never-truncate and width guarantees

**Objective:** As someone answering questions on any terminal width, I want
markdown text to stay fully readable, so that styling never costs content or
overflows the frame.

#### Acceptance Criteria

1. The panel shall render every markdown-sourced line in full, with no ellipsis
   and no clipped characters.
2. The panel shall not emit any line wider than the width the host provides, at
   any width including widths above 200 columns.
3. While markdown text wraps, the panel shall measure and preserve the display
   width of wide glyphs, including CJK characters.
4. If a single word is wider than the available width, then the panel shall break
   it across lines instead of clipping it.
5. If the available width is too narrow to lay out styled markdown, then the panel
   shall fall back to plain wrapped text, preserving all content and the width
   bound.
6. If the host provides a width of zero or less, then the panel shall still
   produce a bounded, non-empty frame.

### Requirement 3: The prompt's tag and required marker stay intact

**Objective:** As someone answering a question, I want the question-type hint and
the required marker to survive markdown rendering, so that I still know how to
answer and whether an answer is mandatory.

#### Acceptance Criteria

1. When a markdown prompt is rendered, the panel shall keep the question-type tag
   visible, on the prompt's last line when it fits there and on its own following
   line when it does not.
2. When a question is required, the panel shall render its `*required` marker as
   plain text below the prompt, unaffected by markdown interpretation.
3. When a prompt is plain text, the panel shall keep rendering it in the prompt's
   existing emphasised style.

### Requirement 4: Markdown respects the frame height and paging

**Objective:** As someone answering on a short terminal, I want markdown lines to
fit the same height budget as before, so that the panel never loses its top to an
over-tall frame.

#### Acceptance Criteria

1. The panel shall keep its whole frame at or below one line less than the
   terminal height, counting any extra lines that markdown block spacing adds.
2. While the height is too small for every region, the panel shall drop chrome
   regions whole in the existing order and never render a partial region.
3. While markdown makes the body overflow the available height, the panel shall
   keep paging, jump navigation and the visible-range indicator working as they do
   today, counting items rather than wrapped lines.
4. When a multi-line markdown title or description is dropped, the panel shall
   drop every line of it together.

### Requirement 5: Plain regions stay plain

**Objective:** As someone answering a question, I want the short labels and hints
around the markdown text to stay literal, so that option rows and key hints remain
predictable.

#### Acceptance Criteria

1. The panel shall render option labels, option descriptions, text-answer
   placeholders, tab labels, footer key hints and review values as plain text.
2. The panel shall render the required-warning band and the review tab's
   required summary as plain text.
3. The panel shall report the wait message to the terminal as the plain source
   text, not as markdown-rendered text.
4. The non-interactive `select` / `input` fallback shall continue to show prompt
   text exactly as written.

### Requirement 6: Markdown styling follows the active theme

**Objective:** As someone using a themed pi session, I want rendered markdown to
look like the rest of my terminal, so that the panel does not become a differently
styled island.

#### Acceptance Criteria

1. The panel shall take heading, link, inline-code, code-block, quote, rule and
   bullet styling from the active theme's markdown styling.
2. The panel shall take bold, italic, underline and strikethrough styling from the
   active theme.
3. When a region's text carries no markdown syntax, the panel shall preserve the
   region's existing appearance: accent and bold for the title, muted for the
   description, and bold for the prompt.
