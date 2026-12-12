import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CURSOR_MARKER, visibleWidth } from "@earendil-works/pi-tui";
import { measureChrome, planFrame } from "../form.js";
import type { Question } from "../schema.js";
import { CTRL_END, CTRL_HOME, DOWN, END, ENTER, HOME, PAGE_DOWN, PAGE_UP, RIGHT, SPACE, UP, mountForm } from "./support.js";

const ROWS = 24;
const BUDGET = ROWS - 1;

function options(n: number): { value: string; label: string }[] {
	return Array.from({ length: n }, (_, i) => ({
		value: `o${i + 1}`,
		label: `Option ${String(i + 1).padStart(2, "0")}`,
	}));
}

const CHECKLIST: Question[] = [
	{ id: "pick", type: "checkbox", prompt: "Which checks should run?", label: "Checks", options: options(20) },
];

const LONG_DESC =
	"Best for complex relational queries, mature geospatial support, and predictable operational characteristics under sustained write load.";

describe("frame height", () => {
	test("a 20-option checklist fits a 24-row terminal", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		for (const width of [20, 30, 40, 52, 60, 80, 100, 120, 200]) {
			const lines = f.render(width);
			assert.ok(lines.length > 0, `empty frame at width ${width}`);
			assert.ok(lines.length <= BUDGET, `${lines.length} lines > ${BUDGET} at width ${width}`);
		}
	});

	test("a height change re-fits the frame on the next render", async () => {
		const f = await mountForm(CHECKLIST, { rows: 40 });
		const tall = f.render(60);
		assert.ok(tall.length > BUDGET, "sanity: the 20-option list overflows 24 rows");

		f.setRows(ROWS);
		const short = f.render(60);
		assert.ok(short.length <= BUDGET, `resize left ${short.length} lines > ${BUDGET}`);
		assert.notDeepEqual(short, tall, "the frame must be rebuilt for the new height");

		f.setRows(40);
		assert.ok(f.render(60).length > BUDGET, "growing again brings the full frame back");
	});

	test("shrinking the terminal keeps the focused row in frame", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		f.press(END);
		assert.ok(f.screen(60).includes("Other"), "End moves focus to the last row");
		f.setRows(10);
		const lines = f.render(60);
		assert.ok(lines.length <= 9, `frame was ${lines.length} lines`);
		assert.ok(lines.some((line) => line.includes("❯")), "the focused row must stay visible after a shrink");
	});

	test("an unreported height falls back instead of rendering unbounded", async () => {
		const f = await mountForm(CHECKLIST, { rows: 0 });
		const lines = f.render(60);
		assert.ok(lines.length > 0 && lines.length <= 23, `fallback frame was ${lines.length} lines`);
	});

	test("heights too short for chrome still render a bounded, non-empty frame", async () => {
		const questions: Question[] = [
			{ id: "a", type: "radio", prompt: "Pick", label: "Pick", options: [{ value: "x", label: "X" }] },
		];
		for (const rows of [1, 2, 3, 4]) {
			const f = await mountForm(questions, { rows, title: "Project Setup", description: "Let me configure the project" });
			const lines = f.render(40);
			assert.ok(lines.length >= 1, `rows=${rows} rendered nothing`);
			assert.ok(lines.length <= Math.max(1, rows - 1), `rows=${rows} rendered ${lines.length} lines`);
			for (const line of lines) {
				assert.ok(!line.includes("…"), `rows=${rows} emitted an ellipsis`);
				assert.ok(visibleWidth(line) <= 40, `rows=${rows} exceeded the panel width`);
			}
		}
	});
});

describe("focus and hints", () => {
	test("the focused row and the footer hints stay in frame on every row", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		const rows = 21; // 20 options + Other
		for (let i = 0; i < rows; i++) {
			const screen = f.screen(60);
			const focused = i < 20 ? `Option ${String(i + 1).padStart(2, "0")}` : "Other";
			assert.ok(screen.includes(focused), `row ${i} (${focused}) not visible`);
			assert.ok(screen.includes("PgUp/PgDn"), `footer hints missing on row ${i}`);
			f.press(DOWN);
		}
	});

	test("the indicator reports the visible range, and only while clipped", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		const clipped = f.screen(60);
		const first = /\((\d+)-(\d+) of (\d+)\)/.exec(clipped);
		assert.ok(first, "clipped body must show (n-m of N)");
		assert.equal(Number(first[1]), 1, "the window starts at the first row");
		assert.ok(Number(first[2]) >= Number(first[1]), "range must be ordered");
		assert.equal(first[3], "21", "N counts rows (20 options + Other), not wrapped lines");

		f.press(PAGE_DOWN);
		const scrolled = f.screen(60);
		const second = /\((\d+)-(\d+) of (\d+)\)/.exec(scrolled);
		assert.ok(second, "indicator stays while clipped");
		assert.ok(Number(second[1]) > Number(first[1]), "the range must follow the window");
		assert.equal(second[3], first[3], "the total row count does not change");

		const tall = await mountForm(CHECKLIST, { rows: 200 });
		assert.ok(!/of \d+\)/.test(tall.screen(60)), "no indicator when the body fits");
	});

	test("the indicator counts options, not the lines they wrap onto", async () => {
		const described: Question[] = [
			{
				id: "checks",
				type: "checkbox",
				prompt: "Which checks should run before every merge?",
				label: "Checks",
				options: options(20).map((o) => ({ ...o, description: LONG_DESC })),
			},
		];
		const f = await mountForm(described, { rows: ROWS });
		const screen = f.screen(60);
		const range = /\((\d+)-(\d+) of (\d+)\)/.exec(screen);
		assert.ok(range, "a clipped list of described rows must show its range");
		assert.equal(range[3], "21", "N must be 20 options + Other, not 60+ wrapped lines");
		assert.ok(Number(range[2]) < 21, "a 24-row frame cannot show every row");
	});

	test("a focused row taller than the window is reachable line by line", async () => {
		const questions: Question[] = [
			{
				id: "a",
				type: "radio",
				prompt: "Pick",
				label: "Pick",
				options: [{ value: "x", label: "PostgreSQL with TimescaleDB", description: LONG_DESC }],
			},
		];
		const f = await mountForm(questions, { rows: ROWS });
		// One item spanning many lines collapses the range to (1-1 of 2), so
		// reachability is proven by content: the row's last words must scroll in.
		// At width 20 a wrapped line holds ~14 columns, so the probe must be short
		// enough to survive wrapping intact.
		const tail = "write load.";
		const seen = new Set<string>();
		let reachedTail = false;
		let pages = 0;
		for (let i = 0; i < 40; i++) {
			const lines = f.render(20);
			assert.ok(lines.length <= BUDGET, "tall row broke the height bound");
			const before = seen.size;
			for (const line of lines) seen.add(line.trimEnd());
			if (lines.some((line) => line.includes(tail))) {
				reachedTail = true;
				break;
			}
			assert.ok(seen.size > before, `page ${i} revealed no new lines`);
			f.press(PAGE_DOWN);
			pages++;
		}
		assert.ok(reachedTail, `the row tail never scrolled in after ${pages} pages`);
		assert.ok(pages >= 1, "sanity: the row must span more than one window");
		assert.ok(/of 2\)/.test(f.screen(20)), "the indicator counts items, not lines");
	});
});

describe("pinned chrome", () => {
	const form = () =>
		mountForm(CHECKLIST, {
			rows: 24,
			title: "Project Setup",
			description: "Let me configure the project before we start",
		});

	test("drops whole regions in order: description, then title", async () => {
		const wide = await form();
		const full = wide.screen(60);
		assert.ok(full.includes("Project Setup"), "title missing while it fits");
		assert.ok(full.includes("Let me configure"), "description missing while it fits");

		wide.setRows(12);
		const tighter = wide.screen(60);
		assert.ok(!tighter.includes("Let me configure"), "description should be dropped first");
		assert.ok(tighter.includes("Project Setup"), "title should survive the first drop");

		wide.setRows(8);
		const tightest = wide.screen(60);
		assert.ok(!tightest.includes("Project Setup"), "title should be dropped next");
		assert.ok(!tighter.includes("Project Setu\n"), "a dropped region must not be partially rendered");
	});

	test("never renders a partial region or a placeholder", async () => {
		const f = await form();
		for (const rows of [24, 16, 12, 8, 6, 4]) {
			f.setRows(rows);
			const screen = f.screen(40);
			assert.ok(!screen.includes("…"), `rows=${rows} emitted an ellipsis`);
			if (!screen.includes("Let me configure")) {
				assert.ok(!screen.includes("Let me configur\n"), `rows=${rows} rendered a partial description`);
			}
		}
	});
});

describe("footer-dependent budget", () => {
	// The clipped footer is longer than the plain one (it adds the paging hints),
	// but a frame only prints it when the body overflows. Reserving that longer
	// footer unconditionally used to cost a chrome region one band too early.
	test("a body that fits never pays for paging hints it will not print", async () => {
		const questions: Question[] = [
			{ id: "a", type: "radio", prompt: "Pick a value", label: "Q", options: [{ value: "x", label: "Option 01" }] },
		];

		const withDescription = await mountForm(questions, {
			rows: 16,
			title: "Project Setup",
			description: "Let me configure the project",
		});
		const described = withDescription.screen(20);
		assert.ok(described.includes("Let me configur"), "the description must survive while the body fits");
		assert.ok(!described.includes("PgUp/PgDn"), "an unclipped body must not advertise paging");
		assert.ok(!/\(\d+-\d+ of \d+\)/.test(described), "an unclipped body must not show the range");
		assert.ok(withDescription.render(20).length <= 15, "the frame must still respect the height budget");

		const narrow = await mountForm(questions, { rows: 12 });
		const prompt = narrow.screen(24);
		assert.ok(prompt.includes("Pick a value"), "the prompt must survive while its body fits");
		assert.ok(narrow.render(24).length <= 11, "the frame must still respect the height budget");
	});

	test("a clipped body gains the paging hints without losing a region it kept", async () => {
		const f = await mountForm(CHECKLIST, { rows: 16, title: "Project Setup", description: "Let me configure the project" });
		const screen = f.screen(60);
		assert.ok(/of 21\)/.test(screen), "the 20-option list must still report its range");
		assert.ok(screen.includes("PgUp/PgDn"), "a clipped body must advertise paging");
		assert.ok(f.render(60).length <= 15, "the frame must still respect the height budget");
	});

	test("leftover rows stay blank instead of holding a partial region", async () => {
		const questions: Question[] = [
			{ id: "a", type: "radio", prompt: "Pick a value", label: "Q", options: [{ value: "x", label: "Option 01" }] },
		];
		const f = await mountForm(questions, {
			rows: 9,
			title: "Project Setup",
			description: "Let me configure the project",
		});
		const lines = f.render(20);
		assert.ok(lines.length <= 8, `frame was ${lines.length} lines`);
		assert.ok(!lines.some((line) => line.includes("…")), "leftover rows must not be padded with an ellipsis");
		assert.ok(!lines.join("\n").includes("Pick"), "the dropped prompt must not leave a fragment behind");
	});
});

describe("frame plan", () => {
	const blocks = (lines: { title?: number; description?: number; tabs?: number; prompt?: number }) => ({
		title: Array.from({ length: lines.title ?? 0 }, (_, i) => ` title ${i}`),
		description: Array.from({ length: lines.description ?? 0 }, (_, i) => ` description ${i}`),
		tabs: Array.from({ length: lines.tabs ?? 0 }, (_, i) => ` tab ${i}`),
		prompt: Array.from({ length: lines.prompt ?? 0 }, (_, i) => ` prompt ${i}`),
	});

	test("measures chrome as a rule, the regions and their separators", () => {
		assert.equal(measureChrome(blocks({}), new Set()), 1, "an empty frame is still the top rule");
		assert.equal(measureChrome(blocks({ title: 1 }), new Set(["title"])), 3, "title plus its blank line");
		assert.equal(
			measureChrome(blocks({ title: 1, description: 2 }), new Set(["title", "description"])),
			5,
			"title and a wrapped description share one blank separator",
		);
		assert.equal(measureChrome(blocks({ tabs: 1, prompt: 2 }), new Set(["tabs", "prompt"])), 6);
		assert.equal(measureChrome(blocks({ prompt: 2 }), new Set()), 1, "dropped regions are not measured");
	});

	test("keeps every region while a body line still fits beside the tail", () => {
		const chrome = blocks({ title: 1, description: 1, tabs: 1, prompt: 2 }); // 9 lines
		const plan = planFrame(9 + (1 + 2 + 1) + 4, chrome, 2);
		assert.equal(plan.kept.size, 4, "no region should be dropped when the body fits");
		assert.equal(plan.bodyBudget, 4, "the body gets the remainder");
		assert.ok(plan.showFooter && plan.showRule, "the tail survives");
	});

	test("drops whole regions in order and never below one body line", () => {
		const chrome = blocks({ title: 1, description: 1, tabs: 1, prompt: 2 });
		const order = ["description", "title", "tabs", "prompt"] as const;
		const plan = planFrame(11, chrome, 1);
		assert.deepEqual([...plan.kept], ["tabs", "prompt"], "the description and title go first");
		assert.equal(plan.bodyBudget, 2);

		for (let budget = 1; budget <= 40; budget++) {
			const kept = planFrame(budget, chrome, 1).kept;
			const survivors = order.filter((region) => kept.has(region));
			assert.deepEqual(survivors, order.slice(order.length - survivors.length), `kept set must be a suffix at budget ${budget}`);
		}
	});

	test("degrades the tail before it goes below one body line", () => {
		const chrome = blocks({ title: 1, description: 1 });
		const plan = planFrame(2, chrome, 3);
		assert.equal(plan.kept.size, 0, "chrome goes first");
		assert.equal(plan.showFooter, false, "then the hint line");
		assert.equal(plan.showRule, false, "then the bottom rule");
		assert.ok(plan.bodyBudget >= 1, "at least one body line survives");
		assert.ok(measureChrome(chrome, plan.kept) + plan.bodyBudget <= 2, "the frame still fits the budget");
	});

	test("never plans a body larger than the budget", () => {
		const chrome = blocks({ title: 2, description: 3, tabs: 1, prompt: 4 });
		for (const footerLines of [0, 1, 3]) {
			// `render` clamps the budget to >= 1; below that the top rule alone cannot fit.
			for (let budget = 1; budget <= 60; budget++) {
				const plan = planFrame(budget, chrome, footerLines);
				assert.ok(plan.bodyBudget >= 0, `bodyBudget ${plan.bodyBudget} at budget ${budget}`);
				assert.ok(plan.bodyBudget <= budget, `bodyBudget ${plan.bodyBudget} > ${budget}`);
				assert.ok(measureChrome(chrome, plan.kept) + plan.bodyBudget <= budget, `overflow at budget ${budget}`);
			}
		}
	});
});

describe("edit mode", () => {
	const withComment: Question[] = [
		{
			id: "checks",
			type: "checkbox",
			prompt: "Which checks should run?",
			label: "Checks",
			allowComment: true,
			options: options(20),
		},
	];

	test("a long comment keeps the frame bounded and the caret visible", async () => {
		const f = await mountForm(withComment, { rows: ROWS });
		f.press(END, ENTER); // the comment row is the last row
		assert.ok(f.screen(60).includes("Your comment"), "the comment editor should open");
		for (const ch of "a long comment that wraps across several lines ".repeat(10)) f.press(ch);

		const lines = f.render(60);
		assert.ok(lines.length <= BUDGET, `edit frame was ${lines.length} lines`);
		assert.ok(lines.some((line) => line.includes(CURSOR_MARKER)), "the caret must stay inside the frame");
		const range = /\((\d+)-(\d+) of (\d+)\)/.exec(lines.join("\n"));
		assert.ok(range, "a clipped editor must show its range");
		assert.equal(range[3], "22", "the indicator counts rows (20 options + Other + comment)");
		// The editor block belongs to the comment row, so the visible range must
		// include that row rather than reporting the editor lines as their own item.
		assert.equal(range[2], "22", "the range must include the row that owns the editor");
	});

	test("the Other editor is bounded too", async () => {
		const f = await mountForm(withComment, { rows: ROWS });
		f.press(END, UP, ENTER); // Other sits directly above the comment row
		assert.ok(f.screen(60).includes("Your answer"), "the Other editor should open");
		for (const ch of "another long custom answer that wraps ".repeat(15)) f.press(ch);

		const lines = f.render(60);
		assert.ok(lines.length <= BUDGET, `edit frame was ${lines.length} lines`);
		assert.ok(lines.some((line) => line.includes(CURSOR_MARKER)), "the caret must stay inside the frame");
	});
});

describe("review tab", () => {
	const many: Question[] = Array.from({ length: 30 }, (_, i) => ({
		id: `q${i}`,
		type: "radio",
		prompt: `Question ${i + 1}`,
		label: `Q${i + 1}`,
		options: [{ value: "a", label: `Answer ${i + 1}` }],
	}));

	test("scrolls within the frame without losing answers", async () => {
		const f = await mountForm(many, { rows: ROWS });
		for (let i = 0; i < many.length; i++) f.press(RIGHT);
		const screen = f.screen(60);
		assert.ok(screen.includes("Review"), "should be on the review tab");
		const range = /\(\d+-\d+ of (\d+)\)/.exec(screen);
		assert.ok(range, "review body should show the range");
		assert.equal(range[1], "30", "the review counts answers, not wrapped lines");

		f.press(END);
		const end = f.screen(60);
		assert.ok(end.includes("Q30:"), "End must reach the last answer");
		f.press(HOME);
		assert.ok(f.screen(60).includes("Q1:"), "Home must return to the first answer");
	});

	test("a review that fits does not scroll or show the indicator", async () => {
		const f = await mountForm(many.slice(0, 2), { rows: 40 });
		f.press(RIGHT, RIGHT);
		const screen = f.screen(60);
		assert.ok(screen.includes("Q2:"), "the fitting review shows every answer");
		assert.ok(!/\(\d+-\d+ of \d+\)/.test(screen), "no indicator when the review fits");
	});
});

describe("navigation keys", () => {
	test("the panel claims viewport input so fullscreen page keys reach it", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		// In fullscreen mode the alt-screen shadow-binds pageUp/pageDown to
		// transcript scrolling and consumes them before focus dispatch, unless the
		// focused component declares that it owns viewport input.
		assert.equal(f.panel.capturesViewportInput, true, "the panel must claim viewport input");
	});

	test("ctrl+home and ctrl+end jump like Home and End", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		f.press(CTRL_END);
		assert.ok(f.screen(60).includes("❯ ☐ Other"), "ctrl+end jumps to the last row");
		f.press(CTRL_HOME);
		assert.ok(f.screen(60).includes("❯ ☐ Option 01"), "ctrl+home jumps to the first row");
	});

	test("page keys scroll and keep the focused row visible", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		const before = f.screen(60);
		f.press(PAGE_DOWN);
		const after = f.screen(60);
		assert.notEqual(after, before, "page-down must move the window");

		const afterRange = /\((\d+)-(\d+) of (\d+)\)/.exec(after)?.[0];
		f.press(PAGE_UP);
		const back = f.screen(60);
		assert.equal(/\((\d+)-(\d+) of (\d+)\)/.exec(back)?.[0], /\((\d+)-(\d+) of (\d+)\)/.exec(before)?.[0], "page-up must return to the original range");
		assert.ok(afterRange, "page-down must have shown a range");
	});

	test("Home and End jump to the first and last row", async () => {
		const f = await mountForm(CHECKLIST, { rows: ROWS });
		f.press(END);
		assert.ok(f.screen(60).includes("Other"), "End must reveal the last row");
		f.press(HOME);
		assert.ok(f.screen(60).includes("Option 01"), "Home must return to the first row");
	});

	test("up and down wrap at the ends, even when the list fits", async () => {
		const f = await mountForm(CHECKLIST, { rows: 200 });
		f.press(HOME);
		f.press("\x1b[A"); // up at the first row
		assert.ok(f.screen(100).includes(`❯ ${"☐"} Other`), "up from the first row must wrap to the last row");
		f.press(DOWN);
		assert.ok(f.screen(100).includes(`❯ ${"☐"} Option 01`), "down from the last row must wrap to the first");
	});
});

describe("parity with the pre-window renderer", () => {
	test("a body that fits renders the same frame as before the change", async () => {
		const questions: Question[] = [
			{
				id: "pick",
				type: "radio",
				prompt: "Pick one",
				label: "Pick",
				options: [
					{ value: "x", label: "X" },
					{ value: "y", label: "Y" },
				],
			},
			{ id: "notes", type: "text", prompt: "Notes", label: "Notes", required: false },
		];
		const f = await mountForm(questions, { rows: 40, title: "T" });
		const rule = "─".repeat(70);
		assert.deepEqual(f.render(70), [
			rule,
			" T",
			"",
			"  ❯ Pick │ Notes │ Submit ",
			"",
			" Pick one [single-select]",
			" *required",
			"",
			" ❯ ○ X",
			"   ○ Y",
			"   ○ Other",
			"",
			" ↑↓ navigate • Tab/←→ navigate • Enter select • Esc cancel",
			rule,
		]);
	});
});

describe("refusal band and the frame bound", () => {
	const MISSING: Question = {
		id: "pick",
		type: "checkbox",
		prompt: "Pick at least one",
		label: "Pick at least one",
		required: true,
		options: options(20),
	};

	test("the refusal band stays inside a 24-row frame and keeps the hints visible", async () => {
		const f = await mountForm([MISSING], { rows: ROWS });
		f.press(ENTER); // refused: the band appears
		for (const width of [20, 30, 40, 52, 60, 80, 100, 120, 200]) {
			const lines = f.render(width);
			assert.ok(lines.length > 0, `empty frame at width ${width}`);
			assert.ok(lines.length <= BUDGET, `${lines.length} lines > ${BUDGET} at width ${width}`);
			assert.ok(
				lines.some((line) => line.includes("Esc cancel") || line.includes("cancel")),
				`the footer hints must stay visible at width ${width}`,
			);
		}
	});

	test("a refused finish on a very short terminal still renders a bounded frame", async () => {
		for (const rows of [1, 2, 3, 4]) {
			const f = await mountForm([MISSING], { rows });
			f.press(ENTER);
			const lines = f.render(60);
			assert.ok(lines.length > 0, `empty frame at rows ${rows}`);
			assert.ok(lines.length <= Math.max(rows - 1, 1), `${lines.length} lines > ${rows - 1} at rows ${rows}`);
		}
	});

	test("the warning renders in the refused frame and clears once answered", async () => {
		const f = await mountForm([MISSING], { rows: ROWS });
		f.press(ENTER);
		assert.ok(f.screen(60).includes("Required: Pick at least one"), "the same frame names the question");
		f.press(SPACE);
		assert.ok(!f.screen(60).includes("Required:"), "answering clears the warning");
	});
});
