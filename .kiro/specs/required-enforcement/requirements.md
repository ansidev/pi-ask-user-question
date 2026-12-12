# Requirements Document

## Introduction

The Ask User Question panel renders one typed question (radio, checkbox, or text)
or a tab per question plus a Submit tab. A question is `required` unless the model says otherwise, and the
panel is expected to hold the user to that.

Today it does so on exactly one surface: the multi-question Submit tab refuses to
submit while `allRequiredAnswered()` is false. A single-question form has no Submit
tab, so its "done here" keystroke resolves the form unconditionally — pressing
`Enter` on an unanswered required checkbox returns `{ value: [] }`, and on a
required text question `{ value: "" }`, both with `cancelled: false`. The model
cannot distinguish that from a deliberate empty answer, and the user is never told
why the form closed empty.

This feature makes the requirement hold on every path that finishes the form. A
refused finish keeps the panel open and names the questions that are still
required, in the same frame, using the warning the Submit tab already shows. A
whitespace-only text answer (typed or pre-filled) counts as unanswered. Cancelling
stays unconditional, and a blank `Other` — which is a request to rephrase, not an
empty answer — still finishes the form.

## Boundary Context

- **In scope**: the interactive panel's finish path for single-question and
  multi-question forms, the inline warning shown when a finish is refused, and the
  rule that decides whether a text answer counts as answered. Regression coverage
  for those.
- **Out of scope**: the fallback `select` / `input` dialog flow in `dialog.ts`
  (the host owns that presentation and cannot hold it open the same way), the
  tool's call/result rendering outside the panel, any change to the shape of a
  returned answer, new keybindings, and the height-budget, paging and
  blocked-status behaviour owned by the `form-viewport` and `blocked-status` specs.
- **Adjacent expectations**: a blank `Other` still returns the rephrase signal; the
  cancel key still cancels from every state; the blocked-status reports emitted on
  mount are unchanged; the frame still never exceeds the terminal height with the
  new warning on screen; long question labels still wrap instead of being clipped.

## Requirements

### Requirement 1: Finishing is gated by required answers

**Objective:** As a person answering questions, I want the form to refuse a finish
while a required question is unanswered, so that a form never closes with an empty
answer the model did not ask for.

#### Acceptance Criteria

1. When the user performs the keystroke that would finish a single-question form,
   the panel shall keep the form open if any question marked required has no answer.
2. When the focused question is a required checkbox question with no checked option
   and no `Other` entry, the panel shall not finish the form on `Enter`.
3. When the focused question is a required text question whose answer is empty or
   whitespace only, the panel shall not finish the form on `Enter`.
4. When every required question has an answer, the panel shall finish the form on
   that keystroke and return the answers it returns today.
5. If a question is not required, then the panel shall allow the form to finish
   without an answer for it.
6. The panel shall count as an answer: at least one checked option, a selected
   radio option, a non-whitespace text answer, or an `Other` entry recorded on a
   checkbox question.
7. The panel shall not count a comment, or a selection that has been cleared again,
   as an answer.
8. Where the form has more than one question, the panel shall continue to refuse
   submission from the Submit tab while any required question is unanswered.

### Requirement 2: A refused finish names the missing questions inline

**Objective:** As a person answering questions, I want to be told which question is
still required, so that I understand why the form stayed open and what to do next.

#### Acceptance Criteria

1. When the panel refuses a finish because a required question is unanswered, the
   panel shall render, in that same frame, a warning naming every unanswered
   required question by its label.
2. The panel shall render that warning without requiring an additional keystroke.
3. When the user answers the last unanswered required question, the panel shall
   remove the warning.
4. When the user changes an answer after a refused finish, the panel shall remove
   the warning until the next refused finish.
5. The panel shall render that warning only after a refused finish attempt, except
   where the form's own review body already lists the unanswered required
   questions.
6. While that warning is shown, the panel shall remain within the frame height
   bound the panel enforces and shall keep its footer hints visible.
7. If a missing question's label is wider than the panel, then the panel shall wrap
   the warning across lines instead of clipping it.

### Requirement 3: What counts as a text answer

**Objective:** As a person answering questions, I want accidental whitespace not to
count as my answer, so that a blank-looking field never satisfies a required
question.

#### Acceptance Criteria

1. When a text answer contains only whitespace characters, the panel shall treat the
   question as unanswered.
2. When a text question is pre-filled with a default value that contains only
   whitespace, the panel shall treat the question as unanswered.
3. When a text question is pre-filled with a non-whitespace default value, the panel
   shall treat the question as answered.
4. When the user records a blank `Other` entry, the panel shall treat the question as
   answered and shall finish the form, returning the rephrase signal.

### Requirement 4: Cancelling and unchanged outcomes

**Objective:** As a person answering questions, I want to be able to leave at any
time, and I want the answers I do give to arrive unchanged, so that the new check
never traps me or alters my data.

#### Acceptance Criteria

1. When the user presses the cancel key while the panel holds the form open after a
   refused finish, the panel shall cancel the form and return a cancelled result.
2. While the panel holds the form open after a refused finish, the panel shall not
   return a result to the caller.
3. When a form finishes, the panel shall return the same answer shapes it returns
   today, without markers added by the gate.
4. The panel shall not change how a form whose required questions are all answered
   behaves, including the number of keystrokes needed to finish it.
