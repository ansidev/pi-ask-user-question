import assert from "node:assert/strict";
import { describe, test } from "node:test";
import askUserQuestion from "../index.js";
import type { Question } from "../schema.js";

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

interface Announcement {
	event: string;
	data: { active?: boolean; label?: string };
}

const COLOR: Question = {
	id: "color",
	type: "radio",
	prompt: "Which color should I use?",
	options: [
		{ value: "red", label: "Red" },
		{ value: "blue", label: "Blue" },
	],
};

interface Harness {
	announcements: Announcement[];
	tool: { execute: (...args: never[]) => Promise<{ content: { text: string }[]; details: unknown }> };
}

/**
 * Build a fake pi host that captures the registered tool and every event-bus
 * announcement. `withEvents: false` models a host that has no event bus.
 */
function harness(options: { withEvents?: boolean; emitThrows?: boolean } = {}): Harness {
	const announcements: Announcement[] = [];
	let tool: unknown;

	const pi = {
		registerTool: (def: unknown) => {
			tool = def;
		},
	} as Record<string, unknown>;

	if (options.withEvents !== false) {
		pi.events = {
			on: () => {},
			emit: (event: string, data: Announcement["data"]) => {
				announcements.push({ event, data });
				if (options.emitThrows) throw new Error("listener exploded");
			},
		};
	}

	askUserQuestion(pi as never);

	return { announcements, tool: tool as Harness["tool"] };
}

/** Stub `ctx.ui` that mounts the real panel and resolves it through `done()`. */
function makeCtx(state: { panel?: { handleInput(d: string): void } }) {
	return {
		hasUI: true,
		mode: "tui",
		ui: {
			custom: async (
				factory: (t: never, th: never, k: never, done: (r: never) => void) => { handleInput(d: string): void },
			) =>
				new Promise((resolve) => {
					state.panel = factory(tui, theme, kb, resolve as (r: never) => void);
					if (!state.panel) resolve(undefined as never);
				}),
		},
	} as never;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function runForm(
	questions: Question[] = [COLOR],
	title?: string,
	keys: string[] = [ENTER],
	options: { withEvents?: boolean; emitThrows?: boolean } = {},
) {
	const h = harness(options);
	const state: { panel?: { handleInput(d: string): void } } = {};
	const pending = h.tool.execute(
		undefined as never,
		{ questions, title } as never,
		undefined as never,
		undefined as never,
		makeCtx(state) as never,
	);
	for (const key of keys) {
		await flush();
		state.panel?.handleInput(key);
	}
	const result = await pending;
	return { ...h, result };
}

describe("blocked announcement for event-based hosts", () => {
	test("announces the block with the derived label and clears it on submit", async () => {
		const { announcements, result } = await runForm([COLOR], "Color Preference");
		assert.deepEqual(announcements, [
			{ event: "herdr:blocked", data: { active: true, label: "Color Preference" } },
			{ event: "herdr:blocked", data: { active: false } },
		]);
		assert.equal((result.details as { cancelled: boolean }).cancelled, false);
	});

	test("announces the block while the form is still waiting, before any answer", async () => {
		const h = harness();
		const state: { panel?: { handleInput(d: string): void } } = {};
		const pending = h.tool.execute(
			undefined as never,
			{ questions: [COLOR], title: "Color Preference" } as never,
			undefined as never,
			undefined as never,
			makeCtx(state) as never,
		);
		await flush();

		// The panel is open and unanswered: the host must already know pi is waiting,
		// and nothing may withdraw that while the user is still reading the form.
		assert.ok(state.panel, "the panel mounted");
		assert.deepEqual(h.announcements, [
			{ event: "herdr:blocked", data: { active: true, label: "Color Preference" } },
		]);

		state.panel!.handleInput(ENTER);
		await pending;
		assert.deepEqual(
			h.announcements.map((a) => a.data.active),
			[true, false],
		);
	});

	test("announces nothing on the dialog fallback for non-TUI hosts", async () => {
		const h = harness();
		// hasUI is true, but there is no custom-component surface, so the tool drives
		// the same form through ctx.ui dialogs. Those report blocked natively.
		const ctx = {
			hasUI: true,
			mode: "rpc",
			ui: {
				custom: async () => undefined,
				select: async () => "Red",
				input: async () => undefined,
			},
		} as never;
		const result = await h.tool.execute(
			undefined as never,
			{ questions: [COLOR] } as never,
			undefined as never,
			undefined as never,
			ctx,
		);
		assert.deepEqual(h.announcements, []);
		assert.equal((result.details as { cancelled: boolean }).cancelled, false);
	});

	test("clears the block when the form is aborted mid-wait", async () => {
		const h = harness();
		const controller = new AbortController();
		const state: { panel?: { handleInput(d: string): void } } = {};
		const pending = h.tool.execute(
			undefined as never,
			{ questions: [COLOR], title: "Color Preference" } as never,
			controller.signal as never,
			undefined as never,
			makeCtx(state) as never,
		);
		await flush();
		assert.deepEqual(
			h.announcements.map((a) => a.data.active),
			[true],
		);

		controller.abort();
		const result = await pending;
		assert.deepEqual(
			h.announcements.map((a) => a.data.active),
			[true, false],
		);
		assert.equal((result.details as { cancelled: boolean }).cancelled, true);
	});

	test("clears the block when the form is cancelled", async () => {
		const { announcements, result } = await runForm([COLOR], "Color Preference", [ESC]);
		assert.deepEqual(
			announcements.map((a) => a.data.active),
			[true, false],
		);
		assert.equal((result.details as { cancelled: boolean }).cancelled, true);
	});

	test("falls back to the first question prompt for the label", async () => {
		const { announcements } = await runForm([COLOR], undefined);
		assert.equal(announcements[0]?.data.label, COLOR.prompt);
	});

	test("announces once for a multi-question form", async () => {
		const second: Question = { ...COLOR, id: "size", prompt: "Which size?" };
		const { announcements, result } = await runForm([COLOR, second], "Preferences", [ESC]);
		assert.equal(announcements.length, 2);
		assert.equal(announcements[0]?.data.label, "Preferences");
		assert.equal((result.details as { cancelled: boolean }).cancelled, true);
	});

	test("announces nothing when the host has no UI", async () => {
		const h = harness();
		const ctx = { hasUI: false, ui: {} } as never;
		const result = await h.tool.execute(
			undefined as never,
			{ questions: [COLOR] } as never,
			undefined as never,
			undefined as never,
			ctx,
		);
		assert.deepEqual(h.announcements, []);
		assert.match(result.content[0]!.text, /UI not available/);
	});

	test("announces nothing when no questions are supplied", async () => {
		const h = harness();
		const result = await h.tool.execute(
			undefined as never,
			{ questions: [] } as never,
			undefined as never,
			undefined as never,
			makeCtx({}) as never,
		);
		assert.deepEqual(h.announcements, []);
		assert.match(result.content[0]!.text, /No questions provided/);
	});

	test("announces nothing when the signal is already aborted", async () => {
		const h = harness();
		const controller = new AbortController();
		controller.abort();
		const result = await h.tool.execute(
			undefined as never,
			{ questions: [COLOR] } as never,
			controller.signal as never,
			undefined as never,
			makeCtx({}) as never,
		);
		assert.deepEqual(h.announcements, []);
		assert.match(result.content[0]!.text, /Cancelled before the form was shown/);
	});

	test("survives a host without an event bus", async () => {
		const { announcements, result } = await runForm([COLOR], "Color Preference", [ENTER], { withEvents: false });
		assert.deepEqual(announcements, []);
		assert.equal((result.details as { cancelled: boolean }).cancelled, false);
	});

	test("survives a listener that throws", async () => {
		const { result } = await runForm([COLOR], "Color Preference", [ENTER], { emitThrows: true });
		assert.equal((result.details as { cancelled: boolean }).cancelled, false);
	});
});
