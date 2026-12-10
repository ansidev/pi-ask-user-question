/**
 * Shared stubs for the panel test suites.
 *
 * The panel is a custom component, so every test drives it through the same
 * `ctx.ui.custom` shape with a pass-through theme, a fixed terminal, and pi's
 * default select/editor bindings. Keeping that here means a new test can mount
 * the real form at any terminal height in three lines.
 */

import { runTuiForm } from "../form.js";
import { normalize, type FormResult, type Question } from "../schema.js";

export const ENTER = "\r";
export const ESC = "\x1b";
export const TAB = "\t";
export const SPACE = " ";
export const UP = "\x1b[A";
export const DOWN = "\x1b[B";
export const LEFT = "\x1b[D";
export const RIGHT = "\x1b[C";
export const PAGE_UP = "\x1b[5~";
export const PAGE_DOWN = "\x1b[6~";
export const HOME = "\x1b[H";
export const END = "\x1b[F";
export const CTRL_HOME = "\x1b[1;5H";
export const CTRL_END = "\x1b[1;5F";

/** pi's default bindings, trimmed to the actions the panel reads. */
export const DEFAULT_KEYS: Record<string, string[]> = {
	"tui.select.up": [UP],
	"tui.select.down": [DOWN],
	"tui.select.pageUp": [PAGE_UP],
	"tui.select.pageDown": [PAGE_DOWN],
	"tui.select.confirm": [ENTER],
	"tui.input.submit": [ENTER],
	"tui.select.cancel": [ESC],
	"tui.input.tab": [TAB],
	"tui.editor.cursorLeft": [LEFT],
	"tui.editor.cursorRight": [RIGHT],
	"tui.editor.cursorLineStart": [HOME, "\x01"],
	"tui.editor.cursorLineEnd": [END, "\x05"],
	// alt-screen viewport bindings: the panel claims viewport input in fullscreen
	// mode, so these must still arrive and be honoured.
	"tui.altScreen.top": [CTRL_HOME],
	"tui.altScreen.bottom": [CTRL_END],
};

export interface TuiStub {
	requestRender(): void;
	terminal: { rows: number; columns: number };
}

export interface MountOptions {
	/** Terminal height the panel budgets against. Defaults to 40. */
	rows?: number;
	title?: string | undefined;
	description?: string | undefined;
	/** Overrides merged over {@link DEFAULT_KEYS}; an empty array unbinds an action. */
	keys?: Record<string, string[]>;
}

export interface MountedForm {
	/** Feed raw escape sequences to the panel. */
	press(...keys: string[]): void;
	/** Render a fresh frame; the panel cache is invalidated first. */
	render(width?: number): string[];
	screen(width?: number): string;
	/** Resize the terminal the panel reads on its next render. */
	setRows(rows: number): void;
	rows(): number;
	/** The component handed to `ui.custom`, for capability assertions. */
	readonly panel: { capturesViewportInput?: boolean };
	readonly result: FormResult | undefined;
}

export function makeTheme(): never {
	return { fg: (_c: string, x: string) => x, bold: (x: string) => x } as never;
}

export function makeTui(rows = 40): TuiStub {
	return { requestRender: () => {}, terminal: { rows, columns: 120 } };
}

export function makeKeybindings(overrides: Record<string, string[]> = {}): never {
	const keys = { ...DEFAULT_KEYS, ...overrides };
	return { matches: (data: string, action: string) => (keys[action] ?? []).includes(data) } as never;
}

export async function mountForm(questions: Question[], options: MountOptions = {}): Promise<MountedForm> {
	const tui = makeTui(options.rows ?? 40);
	const theme = makeTheme();
	const kb = makeKeybindings(options.keys);

	let panel:
		| {
				render(width: number): string[];
				invalidate(): void;
				handleInput(data: string): void;
				capturesViewportInput?: boolean;
		  }
		| undefined;
	let result: FormResult | undefined;

	const ctx = {
		hasUI: true,
		ui: {
			custom: async (factory: (t: never, th: never, k: never, done: (r: never) => void) => never) => {
				panel = factory(tui as never, theme, kb, ((r: never) => {
					result = r as never;
				}) as never) as never;
				return undefined;
			},
		},
	} as never;

	await runTuiForm(ctx, options.title, options.description, normalize(questions), undefined);

	const p = panel!;
	return {
		press: (...keys: string[]) => {
			for (const k of keys) p.handleInput(k);
		},
		render: (width = 70) => {
			p.invalidate();
			return p.render(width);
		},
		screen: (width = 70) => {
			p.invalidate();
			return p.render(width).join("\n");
		},
		setRows: (rows: number) => {
			tui.terminal.rows = rows;
		},
		rows: () => tui.terminal.rows,
		panel: p,
		get result() {
			return result;
		},
	};
}
