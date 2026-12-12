import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CURSOR_MARKER } from "@earendil-works/pi-tui";
import type { Question } from "../schema.js";
import { DOWN, END, ENTER, ESC, HOME, PAGE_DOWN, PAGE_UP, SPACE, TAB, mountForm } from "./support.js";

const CHECKBOX: Question = { id: "a", type: "checkbox", prompt: "Pick", options: [{ value: "x", label: "X" }] };
const NEXT: Question = { id: "b", type: "radio", prompt: "Then", options: [{ value: "z", label: "Z" }] };

describe("checkbox keys", () => {
	test("Enter on an option row advances instead of toggling", async () => {
		const f = await mountForm([
			{ ...CHECKBOX, options: [...CHECKBOX.options!, { value: "y", label: "Y" }] },
			NEXT,
		]);
		f.press(SPACE, ENTER);
		const screen = f.screen();
		assert.ok(screen.includes("Then"), "Enter should move to the next question");
		assert.ok(!screen.includes("Pick"), "should have left the checkbox question");
	});

	test("Enter submits the last question without altering the selection", async () => {
		const f = await mountForm([CHECKBOX]);
		f.press(SPACE, ENTER);
		assert.deepEqual(f.result?.answers[0].value, ["x"], "Enter must not toggle the focused option");
		assert.equal(f.result?.cancelled, false);
	});

	test("Space toggles on and off; selections accumulate", async () => {
		const f = await mountForm([
			{ ...CHECKBOX, options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }] },
		]);
		f.press(SPACE, DOWN, SPACE, SPACE, SPACE, ENTER);
		assert.deepEqual(f.result?.answers[0].value, ["x", "y"]);
	});

	test("Enter on the Other row opens the editor rather than advancing", async () => {
		const f = await mountForm([CHECKBOX, NEXT]);
		f.press(DOWN, ENTER);
		const screen = f.screen();
		assert.ok(screen.includes("Your answer"), "editor should be open");
		assert.ok(!screen.includes("Then"), "should not have advanced");
	});

	test("Enter on the comment row opens the comment editor", async () => {
		const f = await mountForm([{ ...CHECKBOX, allowComment: true }, NEXT]);
		f.press(DOWN, DOWN, ENTER);
		const screen = f.screen();
		assert.ok(screen.includes("Your comment"), "comment editor should be open");
		assert.ok(!screen.includes("Then"), "should not have advanced");
	});
});

describe("radio keys", () => {
	test("Enter selects the focused option and advances", async () => {
		const f = await mountForm([
			{ id: "a", type: "radio", prompt: "P", options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }] },
		]);
		f.press(DOWN, ENTER);
		assert.equal(f.result?.answers[0].value, "y");
	});
});

describe("rephrase", () => {
	test("a blank Other answer still asks the model to rephrase", async () => {
		const f = await mountForm([
			{ id: "a", type: "radio", prompt: "P", options: [{ value: "x", label: "X" }] },
		]);
		// Down reaches the Other row, Enter opens its editor, a second Enter submits
		// the blank value — which must become a rephrase request, not an answer.
		f.press(DOWN, ENTER, ENTER);
		assert.equal(f.result?.answers[0].needsRephrase, true);
	});
});

describe("cancellation", () => {
	test("Esc cancels the form", async () => {
		const f = await mountForm([CHECKBOX]);
		f.press(ESC);
		assert.equal(f.result?.cancelled, true);
	});
});

describe("panel paging keys", () => {
	const list: Question[] = [
		{
			id: "a",
			type: "checkbox",
			prompt: "Pick",
			label: "Pick",
			options: Array.from({ length: 20 }, (_, i) => ({ value: `o${i}`, label: `Option ${String(i + 1).padStart(2, "0")}` })),
		},
	];

	test("page keys never toggle, open, confirm, or change tab", async () => {
		const f = await mountForm(list, { rows: 24 });
		f.press(PAGE_DOWN, PAGE_UP, END);
		assert.ok(f.screen(60).includes("Pick"), "page and jump keys must not advance the question");
		f.press(HOME, SPACE, ENTER);
		assert.deepEqual(f.result?.answers[0].value, ["o0"], "only Space toggles, and only the focused row");
	});

	test("paging clamps at both ends and leaves focus on the row at the window start", async () => {
		const f = await mountForm(list, { rows: 24 });
		for (let i = 0; i < 25; i++) f.press(PAGE_DOWN);
		const atEnd = f.screen(60);
		assert.ok(f.render(60).length <= 23, "paging must not grow the frame");
		const endRange = /\((\d+)-(\d+) of (\d+)\)/.exec(atEnd);
		assert.ok(endRange, "a paged list must show its range");
		assert.equal(endRange[2], "21", "page-down must clamp at the last row");
		assert.equal(endRange[1], "7", "the last page starts one window before the end");
		const focusedAtEnd = /❯ ☐ Option (\d+)/.exec(atEnd);
		assert.ok(focusedAtEnd, "the focused row must stay in frame after paging");
		assert.equal(
			focusedAtEnd[1],
			endRange[1].padStart(2, "0"),
			"focus must snap to the row that starts the window",
		);

		for (let i = 0; i < 25; i++) f.press(PAGE_UP);
		const atStart = f.screen(60);
		assert.ok(/\(1-\d+ of 21\)/.test(atStart), "page-up must clamp at the first row");
		assert.ok(atStart.includes("❯ ☐ Option 01"), "focus must snap back to the first row");
	});

	test("remapped page and jump bindings still act", async () => {
		const f = await mountForm(list, {
			rows: 24,
			keys: { "tui.select.pageDown": ["\x04"], "tui.editor.cursorLineEnd": ["\x06"] },
		});
		const before = f.screen(60);
		f.press("\x04");
		const paged = f.screen(60);
		assert.notEqual(paged, before, "the remapped page binding must scroll");
		f.press("\x06");
		assert.ok(f.screen(60).includes("Other"), "the remapped End binding must jump to the last row");
	});
});

describe("text question caret", () => {
	test("a long answer keeps the caret line inside a short frame", async () => {
		const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
		const questions: Question[] = [
			{ id: "t", type: "text", prompt: "Notes", label: "Notes", required: false, default: lines.join("\n") },
		];
		const f = await mountForm(questions, { rows: 12 });
		const frame = f.render(60);
		assert.ok(frame.length <= 11, `frame was ${frame.length} lines`);
		assert.ok(
			frame.some((line) => line.includes(CURSOR_MARKER)),
			"the caret line must stay inside the bounded frame",
		);
	});
});

describe("required answers gate single-question forms", () => {
	const REQUIRED_CHECKBOX: Question = {
		id: "pick",
		type: "checkbox",
		prompt: "Pick at least one",
		label: "Pick at least one",
		required: true,
		options: [
			{ value: "x", label: "X" },
			{ value: "y", label: "Y" },
		],
	};
	const REQUIRED_TEXT: Question = { id: "notes", type: "text", prompt: "Notes", label: "Notes", required: true };

	test("Enter on an unanswered required checkbox keeps the form open and names it", async () => {
		const f = await mountForm([REQUIRED_CHECKBOX]);
		f.press(ENTER);
		assert.equal(f.result, undefined, "an unanswered required checkbox must not finish the form");
		assert.ok(f.screen().includes("Required: Pick at least one"), "the warning names the question");
	});

	test("Enter on an empty required text keeps the form open", async () => {
		const f = await mountForm([REQUIRED_TEXT]);
		f.press(ENTER);
		assert.equal(f.result, undefined);
		assert.ok(f.screen().includes("Required: Notes"));
	});

	test("a whitespace-only text answer counts as unanswered", async () => {
		const f = await mountForm([REQUIRED_TEXT]);
		f.press(SPACE, SPACE, SPACE, ENTER);
		assert.equal(f.result, undefined, "whitespace must not satisfy a required text");
	});

	test("answering then Enter submits the previous answer unchanged", async () => {
		const f = await mountForm([REQUIRED_CHECKBOX]);
		f.press(ENTER); // refused
		f.press(SPACE); // answer
		f.press(ENTER); // submit
		assert.deepEqual(f.result?.answers[0].value, ["x"]);
		assert.equal(f.result?.cancelled, false);
	});

	test("a question that is not required may finish unanswered", async () => {
		const f = await mountForm([{ ...REQUIRED_CHECKBOX, required: false }]);
		f.press(ENTER);
		assert.deepEqual(f.result?.answers[0].value, []);
		assert.equal(f.result?.cancelled, false);
	});

	test("Esc still cancels while the gate holds the form open", async () => {
		const f = await mountForm([REQUIRED_CHECKBOX]);
		f.press(ENTER); // refused
		f.press(ESC);
		assert.equal(f.result?.cancelled, true);
	});

	test("a blank Other still finishes with the rephrase signal", async () => {
		const f = await mountForm([{ ...REQUIRED_CHECKBOX, options: [{ value: "x", label: "X" }] }]);
		// Down reaches the Other row, Enter opens it, a second Enter records the blank entry.
		f.press(DOWN, ENTER, ENTER);
		assert.equal(f.result?.answers[0].needsRephrase, true);
	});

	test("a refused finish clears the warning once an answer changes", async () => {
		const f = await mountForm([REQUIRED_CHECKBOX]);
		f.press(ENTER);
		assert.ok(f.screen().includes("Required:"), "the warning shows after the refused attempt");
		f.press(SPACE);
		assert.ok(!f.screen().includes("Required:"), "answering must clear the warning");
	});

	test("the Submit tab still refuses while required questions are unanswered", async () => {
		const f = await mountForm([REQUIRED_CHECKBOX, REQUIRED_TEXT]);
		f.press(TAB, TAB); // to the Submit tab
		f.press(ENTER);
		assert.equal(f.result, undefined);
		assert.ok(f.screen().includes("Required:"), "the review names the missing questions");
	});

	test("the Submit tab submits once every required question is answered", async () => {
		const f = await mountForm([
			REQUIRED_CHECKBOX,
			{ id: "notes", type: "text", prompt: "Notes", label: "Notes", required: false },
		]);
		f.press(SPACE);
		f.press(TAB, TAB);
		f.press(ENTER);
		assert.deepEqual(f.result?.answers[0].value, ["x"]);
		assert.equal(f.result?.cancelled, false);
	});
});
