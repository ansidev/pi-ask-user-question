# Requirements Document

## Introduction

The Ask User Question form is an interactive panel that renders a title, a tab bar, a
question prompt, one option row per answer (each with an optional description), and
footer key hints.

The panel currently refuses to use the terminal it is given: its frame is capped at
120 columns, so on a wide terminal it renders as a 120-column block with a large dead
zone to its right, and long prompts, descriptions and option labels wrap far earlier
than the available space requires. The user pays for that in reading effort — a
prompt that fits on one line at 200 columns is spread over two or three — and in a
panel that looks broken beside the rest of the host's full-width rendering.

This feature makes the panel fill the width the host provides. Nothing else about the
panel changes: it still renders all text in full, still fits the terminal height,
still pages, and still reports the same blocked status.

## Boundary Context

- **In scope**: the width the panel renders at — using the host-provided component
  width for every region, with no internal maximum smaller than it, and the
  accompanying guarantee that no rendered line exceeds that width at any width,
  including widths above 120 columns.
- **Out of scope**: the panel's height budget, its region-dropping order, vertical
  windowing, paging and jump navigation, the visible-range indicator, the focused-row
  highlight, the fallback `select` / `input` dialogs, the tool's call/result rendering
  outside the panel, and any maximum-line-length readability limit on very wide
  terminals.
- **Adjacent expectations**: the never-truncate contract (in full, at every width,
  with no ellipsis), the frame-height bound at `terminal rows - 1`, and the
  blocked-status reports emitted when the panel mounts. This feature relies on all
  three and must not alter any of them; the terminal height behaviour is owned by the
  `form-viewport` spec and the status reporting by the `blocked-status` spec.

## Requirements

### Requirement 1: The panel fills the width it is given

**Objective:** As someone answering questions on a wide terminal, I want the panel to
use the whole width, so that long prompts and options are readable at their natural
length and the panel does not look broken beside the host's own full-width output.

#### Acceptance Criteria

1. While the host provides a component width, the Ask User Question panel shall render
   its frame and every one of its regions at that width.
2. The Ask User Question panel shall not impose an internal maximum width smaller than
   the width the host provides.
3. Where the host provides a width greater than 120 columns, the Ask User Question
   panel shall extend its horizontal rule and its content regions to that width rather
   than retaining a narrower block.
4. When the host provides a greater width than on the previous render, the Ask User
   Question panel shall redraw at the new width on the next render.
5. If the host provides a width of zero or less, then the Ask User Question panel shall
   render a bounded, non-empty frame instead of failing.

### Requirement 2: No line exceeds the provided width

**Objective:** As someone reading long content, I want every line to stay inside the
panel, so that nothing is clipped at the right edge and I never have to guess at
missing words.

#### Acceptance Criteria

1. The Ask User Question panel shall render every line within the width the host
   provides, at every width it is asked to render.
2. When the panel is rendered wider than 120 columns, it shall emit at least one line
   wider than 120 columns wherever content allows, so that a panel narrower than its
   window is detectable from the frame alone.
3. The Ask User Question panel shall render every title, description, tab label,
   prompt, option label, option description, review value, comment, required warning
   and footer hint in full at any width.
4. The Ask User Question panel shall not emit an ellipsis or any other truncation
   marker at any width.
5. If a single word is longer than the width available to it, then the Ask User
   Question panel shall break that word across lines rather than clipping it.
6. Where content contains wide (CJK) glyphs, the Ask User Question panel shall measure
   and wrap them correctly at any width.

### Requirement 3: Preserved panel behavior at any width

**Objective:** As an existing user of the form, I want a wider panel to change only
how much horizontal room the form uses, so that navigation and everything I already
rely on keep working exactly as before.

#### Acceptance Criteria

1. While the panel is rendered at any width, the Ask User Question panel shall render
   a frame whose line count never exceeds the terminal's current height minus one row.
2. When a width change causes content to re-wrap, the Ask User Question panel shall
   re-budget the frame against the terminal height so the frame remains within the
   bound.
3. While the body content is clipped vertically, the Ask User Question panel shall
   keep its existing vertical scrolling, paging, jump, and wrap-around navigation
   behavior, and shall display the visible-range indicator in the `(n-m of N)` form.
4. When the terminal is too short to show the panel's pinned regions, the Ask User
   Question panel shall drop whole pinned regions in its existing order and shall not
   render a partial region in their place.
5. When the form mounts, the Ask User Question panel shall emit the same blocked-status
   reports, with the same message precedence, and shall clear them when it resolves.

### Requirement 4: The width contract is written down

**Objective:** As a maintainer of this panel, I want the full-width contract recorded
where contributors and agents read project rules, so that a future change cannot
quietly reintroduce a column cap and call it a layout tweak.

#### Acceptance Criteria

1. The project's agent-facing documentation shall state that the panel renders at the
   host-provided width and that no rendered line may exceed it.
2. The project's changelog shall record the removal of the fixed width cap as a
   user-visible change.
