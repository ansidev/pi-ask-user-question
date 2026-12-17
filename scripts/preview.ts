/**
 * Render the ask-user-question panel to stdout without launching pi.
 *
 * Usage:
 *   npm run preview                     # walk a sample 3-question form at width 74
 *   npm run preview -- --width 52       # narrow panel, to check wrapping
 *   npm run preview -- --rows 24        # budget the frame against a 24-row terminal
 *   npm run preview -- --scenario options --width 60 --keys "pagedown,home,end"
 *   npm run preview -- --scenario checkbox --width 40 --keys " ,down, "
 *
 * Keystrokes are js-y raw escape sequences separated by commas. `--keys` steps
 * the panel one key at a time and prints a frame after each, so you can see what
 * the user sees between presses.
 */

import { runTuiForm } from "../form.js";
import { normalize, type Question } from "../schema.js";

// Same stubs the test suite uses: a theme that passes text through untouched, a
// fixed terminal size, and pi's default select/editor bindings.
const theme = {
	fg: (_c: string, x: string) => x,
	bold: (x: string) => x,
	italic: (x: string) => x,
	underline: (x: string) => x,
	strikethrough: (x: string) => x,
} as never;
const tui = { requestRender: () => {}, terminal: { rows: 24, columns: 120 } };

const KEYBINDINGS: Record<string, string[]> = {
	"tui.select.up": ["\x1b[A"],
	"tui.select.down": ["\x1b[B"],
	"tui.select.confirm": ["\r"],
	"tui.input.submit": ["\r"],
	"tui.select.cancel": ["\x1b"],
	"tui.input.tab": ["\t"],
	"tui.editor.cursorLeft": ["\x1b[D"],
	"tui.editor.cursorRight": ["\x1b[C"],
	"tui.select.pageUp": ["\x1b[5~"],
	"tui.select.pageDown": ["\x1b[6~"],
	"tui.editor.cursorLineStart": ["\x1b[H"],
	"tui.editor.cursorLineEnd": ["\x1b[F"],
};
const kb = { matches: (d: string, a: string) => (KEYBINDINGS[a] ?? []).includes(d) } as never;

const SCENARIOS: Record<string, Question[]> = {
	radio: [
		{
			id: "db",
			type: "radio",
			prompt: "Which database should we use?",
			label: "Database",
			options: [
				{ value: "postgres", label: "PostgreSQL", description: "Best for complex queries" },
				{ value: "mysql", label: "MySQL", description: "Widely supported" },
				{ value: "sqlite", label: "SQLite", description: "Lightweight, file-based" },
			],
		},
	],
	checkbox: [
		{
			id: "testing",
			type: "checkbox",
			prompt: "Which test types should we set up?",
			label: "Testing",
			allowComment: true,
			options: [
				{ value: "unit", label: "Unit tests" },
				{ value: "integration", label: "Integration tests" },
				{ value: "e2e", label: "E2E tests" },
			],
		},
	],
	text: [
		{
			id: "notes",
			type: "text",
			prompt: "Any additional notes or requirements?",
			label: "Notes",
			required: false,
			placeholder: "Type any extra context here...",
		},
	],
	// A list that cannot fit a 24-row terminal: shows the window and the indicator.
	options: [
		{
			id: "checks",
			type: "checkbox",
			prompt: "Which checks should run before every merge?",
			label: "Checks",
			options: Array.from({ length: 20 }, (_, i) => ({
				value: `check-${i + 1}`,
				label: `Check ${String(i + 1).padStart(2, "0")}`,
			})),
		},
	],
	// Markdown carried by every markdown-bearing region: title, description, prompt.
	markdown: [
		{
			id: "style",
			type: "radio",
			prompt:
				"**Pick a color** for `docs`\n\n- red\n- green\n\n> quoted note\n\n## Details\n\nSee [the guide](https://example.com/guide) and *choose carefully*.",
			label: "Style",
			options: [
				{ value: "red", label: "Red" },
				{ value: "green", label: "Green" },
			],
		},
	],
	// The full sample from the README: multi-question, so the Submit tab exists.
	multi: [
		{
			id: "db",
			type: "radio",
			prompt: "Which database should we use?",
			label: "Database",
			options: [
				{ value: "postgres", label: "PostgreSQL", description: "Best for complex queries" },
				{ value: "sqlite", label: "SQLite", description: "Lightweight, file-based" },
			],
		},
		{
			id: "testing",
			type: "checkbox",
			prompt: "Which test types should we set up?",
			label: "Testing",
			options: [
				{ value: "unit", label: "Unit tests" },
				{ value: "e2e", label: "E2E tests" },
			],
		},
		{ id: "notes", type: "text", prompt: "Anything else?", label: "Notes", required: false },
	],
};

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i === -1 ? fallback : process.argv[i + 1];
}

async function main() {
  const scenario = arg("scenario", "multi")!;
  const width = Number(arg("width", "74"));
  const rows = Number(arg("rows", "24"));
  const rawKeys = arg("keys", "");

  tui.terminal.rows = rows;

  const questions = SCENARIOS[scenario];
  if (!questions) {
  	console.error(`Unknown scenario "${scenario}". Try: ${Object.keys(SCENARIOS).join(", ")}`);
  	process.exit(1);
  }

  let panel: { render(w: number): string[]; invalidate(): void; handleInput(d: string): void } | undefined;
  const ctx = {
  	hasUI: true,
  	ui: {
  		custom: async (factory: (t: never, th: never, k: never, done: (r: never) => void) => never) => {
  			panel = factory(tui as never, theme, kb, () => {});
  			return undefined;
  		},
  	},
  } as never;

  await runTuiForm(
    ctx,
    scenario === "markdown" ? "**Project Setup** with `v2`" : "Project Setup",
    scenario === "markdown" ? "Let me configure **the project** before we start" : "Let me configure the project",
    normalize(questions),
    undefined,
  );

  // Components emit caret position and cursor shape as zero-width APC escapes.
  // A terminal eats them; stdout does not, so strip them to keep the preview readable.
  const clean = (line: string) => line.replace(/\x1b_pi:\/?[a-z]+\x07/g, "");

  const frame = (label: string) => {
    const p = panel!;
    p.invalidate();
    const rule = "─".repeat(width);
    console.log(`\n${label}\n${rule}`);
    for (const line of p.render(width)) console.log(clean(line));
    console.log(rule);
  };

  const NAMED: Record<string, string> = {
  	up: "\x1b[A",
  	down: "\x1b[B",
  	enter: "\r",
  	esc: "\x1b",
  	tab: "\t",
  	left: "\x1b[D",
  	right: "\x1b[C",
  	space: " ",
  	pageup: "\x1b[5~",
  	pagedown: "\x1b[6~",
  	home: "\x1b[H",
  	end: "\x1b[F",
  };

  const keysStr = rawKeys ?? "";
  const keys = keysStr === "" ? [] : keysStr.split(",").map((k) => NAMED[k.trim()] ?? k);

  frame(`scenario=${scenario} width=${width} rows=${rows} — initial`);
  for (const key of keys) {
  	panel!.handleInput(key);
  	const shown = Object.entries(NAMED).find(([, v]) => v === key)?.[0] ?? JSON.stringify(key);
  	frame(`after ${shown}`);
  }
}

void main();
