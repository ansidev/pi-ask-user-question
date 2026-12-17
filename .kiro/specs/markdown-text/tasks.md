# Implementation Plan

- [x] 1. Foundation: headless theme surface for markdown rendering
- [x] 1.1 Extend the shared test and preview theme stubs with emphasis methods
  - Both stubs answer `italic`, `underline` and `strikethrough` as pass-throughs alongside the existing colour and bold calls.
  - Mounting the panel with a markdown prompt and running one preview frame no longer throws.
  - _Boundary: TestThemeHarness_
  - _Requirements: 6.1, 6.2_

- [x] 1.2 Add a token-tagging theme helper for style assertions
  - Colour calls return the token name with the text, and emphasis calls return marked text, so a test can tell bold from italic without ANSI.
  - A direct helper call returns the expected markers, proving the helper without depending on a rendered frame.
  - _Boundary: TestThemeHarness_
  - _Requirements: 1.4, 1.5, 6.1_

- [x] 1.3 Add a capability-pinning helper for link tests
  - The helper forces hyperlink support on and off, resets the cached capability state between cases, and restores defaults afterwards.
  - Two direct calls observe the clickable and target-appended link forms deterministically.
  - _Boundary: TestThemeHarness_
  - _Requirements: 1.9, 1.10_

- [x] 2. Core: markdown-to-lines adapter
- [x] 2.1 Derive the markdown style set from the active theme
  - Heading, link, link target, code, code block, quote, bullet and rule styles map to the theme's markdown tokens; emphasis maps to the theme's emphasis calls.
  - An unordered bullet renders as a bullet glyph rather than a literal `- `, while ordered markers and width calculation stay correct.
  - _Boundary: MarkdownLineSource_
  - _Requirements: 1.6, 1.7, 1.8, 1.9, 1.10, 6.1, 6.2_

- [x] 2.2 Render a region as styled, trimmed, width-bounded lines
  - Title defaults to accent+bold, description to muted, prompt to bold body text; inline markers disappear while their styling applies.
  - Trailing padding is trimmed, empty text produces no lines, and plain text without syntax is unchanged apart from its style.
  - Every returned line measures at most the region width.
  - _Boundary: MarkdownLineSource_
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.11, 2.1, 2.2, 2.3, 2.4, 6.3_

- [x] 2.3 Fall back to plain wrapping when the region is too narrow
  - Below the minimum markdown width the region renders wrapped plain text with its region style instead of parsed markdown.
  - Widths 1, 2, 0 and negative widths all produce a bounded frame with the text still present.
  - _Boundary: MarkdownLineSource_
  - _Requirements: 1.11, 2.5, 2.6_

- [x] 2.4 Reuse parsed markdown per region, text and width
  - Repeated renders at the same width return identical lines without re-parsing.
  - Invalidating the panel drops cached parses so a theme change is picked up.
  - _Boundary: MarkdownLineSource_
  - _Requirements: 2.1, 2.2_

- [x] 3. Integration: chrome regions
- [x] 3.1 Render the form title and description as markdown
  - Both regions pass through the adapter when present and stay absent when empty, so chrome measurement still drops them whole.
  - A panel with a markdown title and description shows styled text with no `**`, backtick or `#` source markers.
  - _Boundary: PanelChrome_
  - _Depends: 2.2_
  - _Requirements: 1.1, 1.2, 3.3, 6.3_

- [x] 3.2 Render the question prompt as markdown and keep its tag and required hint
  - The prompt is parsed as markdown; the type tag stays on the last prompt line when it fits and moves to its own line when it does not.
  - The required hint stays a plain warning line, and a long prompt keeps every word while no line exceeds the width.
  - _Boundary: PanelChrome_
  - _Depends: 2.2, 2.4_
  - _Requirements: 1.3, 3.1, 3.2, 3.3_

- [x] 4. Validation: regression suite, preview and gates
- [x] 4.1 Cover markdown semantics and styling in the new suite
  - Cases cover emphasis, inline code, unordered list, quote, level-2 heading and links, proving markers are gone and the theme's tokens were used.
  - Link cases use the capability helper so both the clickable and the target-appended forms are asserted.
  - Plain prompts, option labels and descriptions, the wait message and the required warning stay literal.
  - The new suite passes under the repository's test command.
  - _Boundary: markdown test suite_
  - _Depends: 1.2, 1.3, 3.1, 3.2_
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 3.1, 3.2, 3.3, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3_

- [x] 4.2 Assert the width and height contracts with markdown content
  - A width matrix from 20 through 240 columns holds every line inside the width, preserves each word of a long paragraph, measures CJK correctly and breaks an unbreakable word without clipping.
  - At 24 rows the frame stays within 23 lines on every tab, and a multi-line title or description is dropped whole rather than partially.
  - A markdown prompt stays scrollable and paged by item count.
  - _Boundary: markdown test suite_
  - _Depends: 4.1_
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 4.1, 4.2, 4.3, 4.4_

- [x] 4.3 Add a markdown preview scenario
  - The preview renders a form whose title, description and prompt use emphasis, code, list, quote, heading and a link.
  - Stepping keys through the scenario prints one frame per press like the existing scenarios.
  - _Boundary: TestThemeHarness_
  - _Depends: 1.1, 3.1, 3.2_
  - _Requirements: 1.11, 6.1_

- [x] 4.4 Pass the regression gates
  - The existing keystroke, viewport, wrapping, state and blocked suites pass unchanged, and typecheck is clean.
  - The changelog's Unreleased section notes the user-visible change and the depth-3+ heading limitation (repo convention for user-visible changes).
  - _Boundary: release gates_
  - _Depends: 4.1, 4.2_
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.4_
