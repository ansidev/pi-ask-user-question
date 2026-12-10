# Requirements Document

## Introduction

The Ask User Question form is an interactive panel that renders a title, a tab bar,
a question prompt, one option row per answer (each with an optional description),
and footer key hints. It currently renders every line it produces and relies on the
terminal to show the result. In a terminal shorter than the panel, the top of the
panel — title, tab bar, prompt and the first options — scrolls out of reach, and no
key reaches it: page keys are unused, up/down clamp at the ends, and there is no
jump to the first or last row.

This feature makes the panel fit the terminal. The panel bounds its own frame to the
terminal height, keeps the focused row and footer hints visible, scrolls long bodies
(option lists, long text input, and the review body) instead of overflowing, and
shows how much of the body is visible — while continuing to render all text in full.

## Boundary Context

- **In scope**: the interactive custom-component form only — frame height budget,
  focus-following scrolling of the body, page and jump navigation, wrap-around
  navigation, visible-range indicator, fitting of the panel's pinned regions,
  the developer preview tool's ability to render at a chosen terminal height, and
  regression coverage for all of it.
- **Out of scope**: the fallback `select` / `input` dialog flow (the host owns its
  layout), the tool's call/result rendering outside the panel, any form of
  truncation or ellipsis, mouse or drag scrolling, horizontal scrolling, in-panel
  search, and alt-screen or overlay presentation of the panel.
- **Adjacent expectations**: cancelled forms still resolve to a cancelled result,
  blank "Other" still requests a rephrase, `Space` still only toggles checkboxes,
  `Enter` still advances, and the blocked-status reports emitted when the form
  mounts (program status and the host event-bus announcement) are unchanged. The
  panel continues to work with the terminal height changing underneath it.

## Requirements

### Requirement 1: Bounded frame height

**Objective:** As someone answering questions in a short terminal, I want the panel
to fit the terminal, so that no part of it is pushed out of reach.

#### Acceptance Criteria

1. The Ask User Question panel shall render a frame whose line count never exceeds
   the terminal's current height minus one row.
2. While the panel is open, the panel shall derive its frame height from the
   terminal's current height, so that a height change is reflected on the next
   render.
3. If the terminal height is unavailable or reported as zero, then the panel shall
   fall back to a conservative fixed height and remain bounded.
4. When the terminal is too short to show the panel's pinned regions and any body
   content, the panel shall still render a non-empty frame within the height bound.

### Requirement 2: Focus and hints always visible

**Objective:** As someone navigating a long option list, I want the row I am on and
the key hints to stay on screen, so that I always know where I am and what I can press.

#### Acceptance Criteria

1. While body content is clipped, the panel shall keep the focused row inside the
   frame.
2. While body content is clipped, the panel shall keep the footer key hints inside
   the frame.
3. When the focused row's own rendered content is taller than the height available
   for the body, the panel shall show the beginning of that row and shall make the
   remainder reachable by scrolling.
4. When the focused row changes, the panel shall scroll the body so the focused row
   is brought back inside the frame.

### Requirement 3: No truncation

**Objective:** As someone reading a long question on a narrow terminal, I want every
line of text in full, so that I never have to guess at missing words.

#### Acceptance Criteria

1. The panel shall render every title, description, tab label, prompt, option label,
   option description, review value, comment and hint in full.
2. The panel shall not emit an ellipsis or any other truncation marker.
3. While body content is clipped, the panel shall scroll the window rather than
   shorten any rendered line.
4. The panel shall keep its existing wrapping behavior for narrow widths,
   over-long unbreakable words, and wide (CJK) glyphs.
5. When the window is scrolled, every rendered line of the body shall remain
   reachable.

### Requirement 4: List navigation

**Objective:** As someone answering a question with many options, I want to move
more than one row at a time and jump to either end, so that reaching the last option
costs a few keypresses instead of twenty.

#### Acceptance Criteria

1. When the user presses the configured page-down key while the body is clipped,
   the panel shall scroll the body down by one window's worth of content, clamped
   to the last body line.
2. When the user presses the configured page-up key while the body is clipped, the
   panel shall scroll the body up by one window's worth of content, clamped to the
   first body line.
3. When the user presses the configured up key while the first row is focused, the
   panel shall move focus to the last row.
4. When the user presses the configured down key while the last row is focused, the
   panel shall move focus to the first row.
5. When the user presses the configured home key, the panel shall move focus to the
   first row; when the user presses the configured end key, the panel shall move
   focus to the last row.
6. Where the user has remapped a navigation key, the panel shall honor the remapped
   binding for that navigation action.
7. When a page or jump key is pressed, the panel shall not toggle a checkbox, open an
   editor, confirm the question, or change tab.
8. Where the option list fits within the body height, the panel shall still support
   wrap-around and jump navigation between rows.
9. While the body is scrolled, the panel shall keep focus and view consistent by
   moving the focused row to a row visible in the window.

### Requirement 5: Visible-range indicator

**Objective:** As someone viewing a long list, I want to know how much of it I am
seeing, so that I can tell whether more content exists above or below.

#### Acceptance Criteria

1. While the body is clipped, the panel shall display a dim indicator reporting the
   visible range and the total number of body items, formatted as `(n-m of N)`,
   where an item is an option row for an option list, an answer for the review
   body, and a rendered line for any other body.
2. While the body fits entirely, the panel shall not display the indicator.
3. When the window moves, the indicator shall report the new visible range.

### Requirement 6: Long bodies other than option lists

**Objective:** As someone reviewing many answers or typing a long response, I want
the same bounded, scrollable behavior, so that the panel never exceeds the terminal
there either.

#### Acceptance Criteria

1. While a text question's editor content is taller than the available body height,
   the panel shall scroll the editor body and shall keep the line holding the text
   caret inside the frame.
2. When the Review & Submit tab's content is taller than the available body height,
   the panel shall apply the same height bound, scrolling keys and visible-range
   indicator to the review body.
3. While the review body is scrolled, the panel shall not omit or alter any answer,
   label, comment, or required-item hint.
4. Where the review body fits within the available height, the panel shall not
   scroll it and shall not show the indicator.

### Requirement 7: Fitting the panel's pinned regions

**Objective:** As someone on a small terminal, I want the panel to give up its least
useful regions in a predictable order, so that the question and its answers get the
space instead.

#### Acceptance Criteria

1. While the header, tab bar, prompt and footer fit within the height bound, the
   panel shall render all of them in full.
2. When the height bound cannot otherwise be met, the panel shall drop whole pinned
   regions — never part of one — in this order: form description, form title, tab
   bar, question prompt.
3. The panel shall reserve room for the bottom rule and footer key hints before
   allocating space to body content.
4. When a pinned region is dropped, the panel shall not render a partial version of
   it, a placeholder, or an ellipsis in its place.

### Requirement 8: Preserved form behavior

**Objective:** As an existing user of the form, I want every behavior I already rely
on to keep working, so that fitting the panel changes only what I could not see.

#### Acceptance Criteria

1. Where a question allows multiple selections, the panel shall continue to toggle
   an option only on `Space` and to advance only on `Enter`.
2. When the user submits a blank "Other" answer, the panel shall continue to return
   the rephrase signal with a rephrase note instead of an empty answer.
3. When the user cancels, the panel shall close and return a cancelled result.
4. Where the host provides no custom-component surface, the fallback dialog flow
   shall behave exactly as before this feature.
5. When the form mounts, the panel shall continue to emit the same blocked-status
   reports with the same message precedence, and shall clear them when it resolves.
6. When the window is scrolled or the panel drops a pinned region, the control keys
   required for the current question shall remain discoverable from the footer hints.
