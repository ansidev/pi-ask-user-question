import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Question } from "../schema.js";
import { ENTER, RIGHT, mountForm } from "./support.js";

const LONG_PROMPT =
	"Which database engine should we standardize on for the multi-tenant analytics workload that also needs geospatial indexing and time-series rollups?";
const LONG_OPTION = "PostgreSQL with the TimescaleDB and PostGIS extensions enabled from day one";
const LONG_DESC =
	"Best for complex relational queries, mature geospatial support, and predictable operational characteristics under sustained write load.";
const UNBREAKABLE =
	"supercalifragilisticexpialidociousantidisestablishmentarianismpneumonoultramicroscopicsilicovolcanoconiosis";
const CJK = "この質問は日本語で書かれており、パネルの幅を超えるほど長い文章になっていますので折り返しが必要です";

const QUESTIONS: Question[] = [
	{
		id: "a",
		type: "radio",
		prompt: LONG_PROMPT,
		label: "Database engine selection strategy",
		allowComment: true,
		options: [
			{ value: "p", label: LONG_OPTION, description: LONG_DESC },
			{ value: "u", label: UNBREAKABLE },
			{ value: "j", label: CJK },
		],
	},
	{ id: "b", type: "checkbox", prompt: CJK, label: "Testing", options: [{ value: "x", label: LONG_OPTION }] },
	{ id: "c", type: "text", prompt: LONG_PROMPT, label: "Notes" },
];

const WIDTHS = [20, 30, 40, 52, 60, 80, 100, 120, 200];
const ROWS = 24;
const BUDGET = ROWS - 1;

async function mount(tabsToAdvance = 0, options: { rows?: number; title?: string } = {}) {
	const f = await mountForm(QUESTIONS, {
		rows: options.rows ?? 40,
		title: options.title ?? "A form title long enough that it exceeds narrow panels",
	});
	for (let i = 0; i < tabsToAdvance; i++) f.press(RIGHT);
	return f;
}

describe("wrapping", () => {
	test("never emits an ellipsis and never overflows, on every tab and width", async () => {
		for (let tab = 0; tab < QUESTIONS.length + 1; tab++) {
			const f = await mount(tab, { rows: ROWS });
			for (const w of WIDTHS) {
				const lines = f.render(w);
				for (const line of lines) {
					assert.ok(!line.includes("..."), `ellipsis at width ${w}, tab ${tab}: ${JSON.stringify(line)}`);
					assert.ok(!line.includes("…"), `unicode ellipsis at width ${w}, tab ${tab}: ${JSON.stringify(line)}`);
					assert.ok(
						visibleWidth(line) <= w,
						`overflow ${visibleWidth(line)} > ${w} at width ${w}, tab ${tab}`,
					);
				}
			}
		}
	});

	test("keeps every word of long prompts and options readable when the body fits", async () => {
		const f = await mount(0, { rows: 200 });
		for (const w of WIDTHS) {
			const blob = f.render(w).join(" ").replace(/\s+/g, " ");
			for (const word of [...LONG_OPTION.split(" "), ...LONG_PROMPT.split(" ")]) {
				assert.ok(blob.includes(word), `lost word "${word}" at width ${w}`);
			}
		}
	});

	test("breaks unbreakable words across lines instead of clipping", async () => {
		const f = await mount(0, { rows: 200 });
		const joined = f.render(52).join("").replace(/\s+/g, "");
		assert.ok(joined.includes(UNBREAKABLE), "unbreakable word was not preserved across wrapped lines");
	});

	test("stays within the terminal height on every tab and width", async () => {
		for (let tab = 0; tab < QUESTIONS.length + 1; tab++) {
			const f = await mount(tab, { rows: ROWS });
			for (const w of WIDTHS) {
				const lines = f.render(w);
				assert.ok(lines.length > 0, `empty frame at width ${w}, tab ${tab}`);
				assert.ok(
					lines.length <= BUDGET,
					`frame ${lines.length} lines > ${BUDGET} at width ${w}, tab ${tab}`,
				);
			}
		}
	});
});

describe("refusal warning wrapping", () => {
	test("a long missing label wraps instead of clipping at every width", async () => {
		// A short prompt isolates the long text to the warning label, so the only
		// place it can appear is the refusal band.
		const f = await mountForm(
			[
				{
					id: "a",
					type: "checkbox",
					prompt: "Pick",
					label: LONG_PROMPT,
					required: true,
					options: [{ value: "x", label: "X" }],
				},
			],
			{ rows: ROWS },
		);
		f.press(ENTER); // refused: the warning carries the long label
		for (const w of WIDTHS) {
			const lines = f.render(w);
			assert.ok(lines.length <= BUDGET, `frame ${lines.length} lines > ${BUDGET} at width ${w}`);
			for (const line of lines) {
				assert.ok(!line.includes("…"), `ellipsis at width ${w}: ${JSON.stringify(line)}`);
				assert.ok(
					visibleWidth(line) <= w,
					`overflow ${visibleWidth(line)} > ${w} at width ${w}`,
				);
			}
		}
		const blob = f.render(40).join(" ").replace(/\s+/g, " ");
		for (const word of LONG_PROMPT.split(" ")) {
			assert.ok(blob.includes(word), `lost word "${word}" from the wrapped warning`);
		}
	});
});

describe("full terminal width", () => {
	// The panel used to cap itself at 120 columns, so "no line exceeds w" passed at
	// any w > 120 for the wrong reason. These assertions are two-sided on purpose:
	// the bound alone would let the cap come back unnoticed.
	const WIDE = WIDTHS[WIDTHS.length - 1]; // 200
	const CAP = 120;

	test("a wide render is actually wide, and still bounded by its width", async () => {
		for (let tab = 0; tab < QUESTIONS.length + 1; tab++) {
			const f = await mount(tab, { rows: ROWS });
			const lines = f.render(WIDE);
			const widest = Math.max(...lines.map((line) => visibleWidth(line)));
			for (const line of lines) {
				assert.ok(
					visibleWidth(line) <= WIDE,
					`overflow ${visibleWidth(line)} > ${WIDE} at width ${WIDE}, tab ${tab}`,
				);
			}
			assert.ok(
				widest > CAP,
				`widest line ${widest} <= ${CAP} at width ${WIDE}, tab ${tab}: the panel is still capped`,
			);
		}
	});

	test("a wider width is picked up on the next render of the same form", async () => {
		const f = await mount(0, { rows: ROWS });
		const narrow = Math.max(...f.render(60).map((line) => visibleWidth(line)));
		assert.ok(narrow <= 60, `narrow render overflowed: ${narrow} > 60`);
		const wide = Math.max(...f.render(WIDE).map((line) => visibleWidth(line)));
		assert.ok(wide > CAP, `re-render at ${WIDE} stayed at ${wide} columns: the width was cached`);
	});

	// A negative width used to reach `"─".repeat(maxW)` and throw a RangeError.
	test("a zero or negative width still yields a bounded, non-empty frame", async () => {
		const f = await mount(0, { rows: ROWS });
		for (const w of [0, -1, -120]) {
			const lines = f.render(w);
			assert.ok(lines.length > 0, `empty frame at width ${w}`);
			assert.ok(lines.length <= BUDGET, `frame ${lines.length} lines > ${BUDGET} at width ${w}`);
		}
	});
});
