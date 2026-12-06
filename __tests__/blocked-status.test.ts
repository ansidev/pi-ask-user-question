import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { blockedMessage, runTuiForm } from "../form.js";
import { normalize, type Question } from "../schema.js";

// Minimal pi keybindings, matching the stubs the other tests use.
const KEYS: Record<string, string[]> = {
	"tui.select.confirm": ["\r"],
	"tui.select.cancel": ["\x1b"],
	"tui.input.submit": ["\r"],
};

const ENTER = "\r";
const ESC = "\x1b";

const theme = { fg: (_c: string, x: string) => x, bold: (x: string) => x } as never;
const tui = { requestRender: () => {}, terminal: { rows: 40, columns: 120 } } as never;
const kb = { matches: (d: string, a: string) => (KEYS[a] ?? []).includes(d) } as never;

interface BlockedOption {
	blocked?: { kind?: string; message?: string };
}

const RADIO: Question = {
	id: "color",
	type: "radio",
	prompt: "Which color should I use?",
	options: [
		{ value: "red", label: "Red" },
		{ value: "blue", label: "Blue" },
	],
};
const SECOND: Question = {
	id: "size",
	type: "radio",
	prompt: "Which size?",
	options: [{ value: "s", label: "Small" }],
};

/**
 * Mount the form through a stub UI host that captures the options argument.
 * The form resolves to `undefined` here, which is exactly what the real
 * `ctx.ui.custom` does on hosts without a custom-component surface.
 */
async function mount(title: string | undefined, questions: Question[]) {
	let options: BlockedOption | undefined;
	let panel: { handleInput(d: string): void } | undefined;
	let result: { cancelled: boolean } | undefined;

	const ctx = {
		hasUI: true,
		ui: {
			custom: async (
				factory: (t: never, th: never, k: never, done: (r: never) => void) => never,
				opts: BlockedOption,
			) => {
				options = opts;
				panel = factory(tui, theme, kb, (r: never) => {
					result = r;
				});
				return undefined;
			},
		},
	} as never;

	await runTuiForm(ctx, title, undefined, normalize(questions), undefined);

	return {
		options,
		get result() {
			return result;
		},
		handleInput: (key: string) => panel!.handleInput(key),
	};
}

describe("blocked program status", () => {
	test("reports the question kind for a titled single-question form", async () => {
		const f = await mount("Color Preference", [RADIO]);
		assert.deepEqual(f.options, { blocked: { kind: "question", message: "Color Preference" } });
	});

	test("trims surrounding whitespace from the title", async () => {
		const f = await mount("  Color Preference  ", [RADIO]);
		assert.equal(f.options?.blocked?.message, "Color Preference");
	});

	test("falls back to the first question prompt when the title is missing", async () => {
		const f = await mount(undefined, [RADIO]);
		assert.deepEqual(f.options, { blocked: { kind: "question", message: RADIO.prompt } });
	});

	test("ignores a blank title", async () => {
		const f = await mount("   ", [RADIO]);
		assert.equal(f.options?.blocked?.message, RADIO.prompt);
	});

	test("falls back to the first question label when there is no title and no prompt", async () => {
		const unprompted: Question = { ...RADIO, prompt: "", label: "Database" };
		const f = await mount(undefined, [unprompted]);
		assert.equal(f.options?.blocked?.message, "Database");
	});

	test("reports the same option for multi-question forms", async () => {
		const f = await mount("Preferences", [RADIO, SECOND]);
		assert.deepEqual(f.options, { blocked: { kind: "question", message: "Preferences" } });
	});

	test("reports a constant message when there is no title, prompt, or label", () => {
		// Unreachable through the form: normalize() always assigns a label.
		const bare = { ...normalize([RADIO])[0], prompt: "", label: "" };
		assert.equal(blockedMessage(undefined, []), "Waiting for your answer");
		assert.equal(blockedMessage("  ", [bare]), "Waiting for your answer");
	});

	test("keeps the form resolvable on submit", async () => {
		const f = await mount("Color Preference", [RADIO]);
		f.handleInput(ENTER);
		assert.equal(f.result?.cancelled, false);
	});

	test("keeps the form resolvable on cancel", async () => {
		const f = await mount("Color Preference", [RADIO]);
		f.handleInput(ESC);
		assert.equal(f.result?.cancelled, true);
	});
});
