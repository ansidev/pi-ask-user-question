# Requirements Document

## Project Description (Input)
The `ask_user_question` extension renders a full-screen TUI form while it waits for the user's answer. pi reports program status to the terminal only for custom UI components that opt in, and this form does not opt in, so status-aware surfaces (Herdr desktop on herdr-core, Rex, any terminal that renders OSC 7501) show pi as busy instead of blocked, and a pending question is easy to miss. The sequential dialog fallback already reports blocked natively, so only the full-screen form path is affected. This feature makes the form report blocked status with the question kind and a human-readable message derived from the form title or the first question, so the terminal shows "needs you" while the form waits and reverts once the form resolves or is cancelled.

## Introduction

The `ask_user_question` extension shows a full-screen interactive form while it waits for the user's answer. Terminals that render program status currently show pi as busy during that wait, because this form does not opt into blocked reporting; the sequential dialog fallback already reports blocked natively. This feature makes the full-screen form report blocked status, of the question kind, with a human-readable message derived from the form's title or first question, and stop reporting once the form resolves or is cancelled.

## Boundary Context

- **In scope**: the blocked report issued while the full-screen form is displayed and unanswered, including its kind and message text, for single-question and multi-question forms, plus the tests that assert the report is requested.
- **Out of scope**: rendering program status in the terminal, the legacy `herdr` 0.9.5 socket bridge, and any change to the sequential dialog fallback, question schema, answer storage, or result formatting.
- **Adjacent expectations**: the terminal or host is responsible for displaying the reported state; pi core is responsible for clearing the report when the form's UI element goes away. Hosts that show "waiting" for dialog prompts keep that behavior untouched.

## Requirements

### Requirement 1: Blocked Status While the Form Waits

**Objective:** As a developer running pi inside a status-aware terminal, I want pi to show as blocked while an interactive question form waits for my answer, so that I notice a pending question instead of reading a busy indicator.

#### Acceptance Criteria

1. When the full-screen question form is displayed and awaiting an answer, the extension shall report program status as blocked with the question kind.
2. While the form remains displayed and unanswered, the extension shall keep the blocked status in effect without interruption.
3. When the form is submitted with answers, the extension shall stop reporting blocked status for that form.
4. When the form is cancelled or aborted, the extension shall stop reporting blocked status for that form.
5. The extension shall report blocked status for both single-question and multi-question forms.

### Requirement 2: Message Describes the Pending Question

**Objective:** As a developer, I want the blocked status to name the question being asked, so that I can tell from the terminal which prompt is waiting without switching context.

#### Acceptance Criteria

1. When the form has a non-blank title, the extension shall report the title, with surrounding whitespace removed, as the blocked message.
2. When the form has no usable title and the first question has a prompt, the extension shall report that first prompt as the blocked message.
3. When the form has no usable title and the first question has no prompt but has a label, the extension shall report that label as the blocked message.
4. If the form has no title, prompt, or label to report, then the extension shall report the message "Waiting for your answer".
5. The extension shall report exactly one message for the displayed form; the message shall not change while the form stays open.

### Requirement 3: No Blocked Report When Nothing Waits

**Objective:** As an operator, I want blocked status to appear only while a question actually waits, so that the indicator stays trustworthy.

#### Acceptance Criteria

1. When the extension falls back to the sequential dialog flow because no custom form surface is available, the extension shall not add a blocked report of its own for the question kind.
2. If the form is cancelled before it renders, then the extension shall not report blocked status.
3. If the question input is rejected before the form renders (no questions supplied), then the extension shall not report blocked status.
4. The extension shall not report blocked status from any surface other than the displayed question form.

### Requirement 4: Report Is Covered by Automated Tests

**Objective:** As a maintainer of this fork, I want the blocked report asserted by the test suite, so that a future refactor cannot silently drop it.

#### Acceptance Criteria

1. When the test suite mounts the form through a stub UI host, the test suite shall assert that the blocked report was requested with the question kind.
2. When the test suite mounts a titled form, the test suite shall assert that the reported message equals the trimmed title.
3. When the test suite mounts an untitled form whose first question has a prompt, the test suite shall assert that the reported message equals that prompt.
4. When the test suite mounts a form with no title and no first prompt, the test suite shall assert that the fallback message is reported.
