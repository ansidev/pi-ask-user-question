/**
 * Interactive TUI form for ask-user-question.
 *
 * All key handling goes through the KeybindingsManager so user overrides in
 * keybindings.json apply here too. The panel budgets its frame against the
 * terminal height: the host pins the viewport to the bottom (regular mode) or
 * keeps the last rows (fullscreen), so an over-tall panel loses its top for good.
 */

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	CURSOR_MARKER,
	Editor,
	type DefaultTextStyle,
	type EditorTheme,
	type KeybindingsManager,
	Markdown,
	type MarkdownTheme,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { type FormResult, type NormalizedQuestion, OTHER_LABEL } from "./schema.js";
import { AnswerStore } from "./state.js";

const SYM = {
	radioOn: "◉",
	radioOff: "○",
	checkOn: "☑",
	checkOff: "☐",
	pointer: "❯",
	check: "✓",
	pencil: "✎",
};

/** Editing target within a question. */
type EditMode = "other" | "comment" | null;

/** Pinned regions, listed in the order they are given up when space runs out. */
type ChromeRegion = "description" | "title" | "tabs" | "prompt";
const DROP_ORDER: readonly ChromeRegion[] = ["description", "title", "tabs", "prompt"];

/** pi's own default when a host cannot report a height. */
const FALLBACK_ROWS = 24;

/** One addressable slice of the body. Option rows carry their row index. */
interface BodyBlock {
	lines: string[];
	row?: number;
}

interface BodyLayout {
	blocks: BodyBlock[];
	rowStarts: number[];
	total: number;
}

interface BodyWindow {
	lines: string[];
	start: number;
	end: number;
	clipped: boolean;
}

/** The share of the frame `budget` the body gets, and the chrome that survived. */
interface FramePlan {
	kept: Set<ChromeRegion>;
	bodyBudget: number;
	showFooter: boolean;
	showRule: boolean;
}

/**
 * A navigation effect that needs the rendered layout (and therefore the width)
 * to resolve. Key handling only records the intent; `render` applies it.
 */
type PendingScroll =
	| { kind: "row"; row: number }
	| { kind: "page"; dir: -1 | 1 }
	| { kind: "line"; delta: number }
	| { kind: "edge"; to: "start" | "end" };

/**
 * Wrap text to a visible width, never truncating.
 *
 * Delegates to pi-tui so ANSI codes, wide (CJK) glyphs and over-long unbreakable
 * words are all handled — a word longer than the width is broken across lines
 * rather than clipped. Questions and options must always be readable in full.
 */
function wrapText(text: string, maxWidth: number): string[] {
	return wrapTextWithAnsi(text, Math.max(1, maxWidth));
}

/**
 * Emit `text` with its leading indent repeated on every continuation line, so
 * wrapped content stays aligned under its first line instead of at column 0.
 */
function wrapIndented(text: string, maxW: number): string[] {
	const indent = /^[ \t]*/.exec(text)?.[0] ?? "";
	const body = text.slice(indent.length);
	return wrapText(body, Math.max(1, maxW - visibleWidth(indent))).map((line) => `${indent}${line}`);
}

/**
 * Emit `prefix + body`, wrapping the body and indenting continuation lines to
 * `continuation` so wrapped text stays visually attached to its label.
 */
function wrapHanging(maxW: number, prefix: string, body: string, continuation: string): string[] {
	return wrapText(body, Math.max(1, maxW - visibleWidth(prefix))).map((line, i) =>
		i === 0 ? `${prefix}${line}` : `${continuation}${line}`,
	);
}

/** Regions that may carry markdown; every other region stays literal. */
type TextRegion = "title" | "description" | "prompt";

/** The appearance each region had before markdown, kept for plain text. */
interface RegionStyle {
	color: "accent" | "muted" | "text";
	bold: boolean;
}

const REGION_STYLE: Record<TextRegion, RegionStyle> = {
	title: { color: "accent", bold: true },
	description: { color: "muted", bold: false },
	prompt: { color: "text", bold: true },
};

/** The Markdown component pads one column on each side, so below three columns it
 * cannot lay out inside the panel width; those regions fall back to plain text. */
const MIN_MARKDOWN_WIDTH = 3;

interface MarkdownLineSource {
	lines(text: string, maxW: number, region: TextRegion): string[];
	clear(): void;
}

/** Map the active theme onto the markdown component's style hooks. */
function markdownTheme(theme: Theme): MarkdownTheme {
	return {
		heading: (text) => theme.fg("mdHeading", text),
		link: (text) => theme.fg("mdLink", text),
		linkUrl: (text) => theme.fg("mdLinkUrl", text),
		code: (text) => theme.fg("mdCode", text),
		codeBlock: (text) => theme.fg("mdCodeBlock", text),
		codeBlockBorder: (text) => theme.fg("mdCodeBlockBorder", text),
		quote: (text) => theme.fg("mdQuote", text),
		quoteBorder: (text) => theme.fg("mdQuoteBorder", text),
		hr: (text) => theme.fg("mdHr", text),
		// A literal "- " is markdown source, not a bullet; ordered markers stay as
		// written so their numbers keep meaning. The component measures the returned
		// prefix, so swapping the glyph stays width-correct.
		listBullet: (text) => theme.fg("mdListBullet", text.replace(/^[-+*] /, "• ")),
		bold: (text) => theme.bold(text),
		italic: (text) => theme.italic(text),
		underline: (text) => theme.underline(text),
		strikethrough: (text) => theme.strikethrough(text),
	};
}

/**
 * Render a markdown-bearing region through pi-tui's Markdown component while
 * keeping the panel's contracts: full content, width-bounded lines, the region's
 * pre-markdown look for plain text, and a bounded frame at pathological widths.
 */
function createMarkdownLines(theme: Theme): MarkdownLineSource {
	const mdTheme = markdownTheme(theme);
	const styles: Record<TextRegion, DefaultTextStyle> = {
		title: { color: (text) => theme.fg("accent", text), bold: true },
		description: { color: (text) => theme.fg("muted", text) },
		prompt: { color: (text) => theme.fg("text", text), bold: true },
	};
	// Keyed without the width: the component caches its own render per width, so one
	// instance serves every resize of the same text.
	const cache = new Map<string, Markdown>();

	const plain = (text: string, maxW: number, region: TextRegion): string[] => {
		const style = REGION_STYLE[region];
		const styled = style.bold ? theme.fg(style.color, theme.bold(text)) : theme.fg(style.color, text);
		// At one column even the leading indent would overflow; drop it rather than
		// hand the host a line wider than the terminal.
		const prefix = maxW >= 2 ? " " : "";
		return wrapText(styled, Math.max(1, maxW - visibleWidth(prefix))).map((line) => `${prefix}${line}`);
	};

	return {
		lines(text, maxW, region) {
			if (!text) return [];
			if (maxW < MIN_MARKDOWN_WIDTH) return plain(text, maxW, region);
			const key = `${region}\u0000${text}`;
			let md = cache.get(key);
			if (!md) {
				md = new Markdown(text, 1, 0, mdTheme, styles[region]);
				cache.set(key, md);
			}
			// The component pads every line to the full width. Trimming that padding
			// leaves a line ending at its content, so the prompt's type tag can still
			// share the last line and chrome rows stay compact.
			const lines = md.render(maxW).map((line) => line.replace(/ +$/, ""));
			// A trailing block separator is chrome growth without content; the render
			// path already inserts its own separator between regions.
			while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
			return lines;
		},
		clear() {
			cache.clear();
		},
	};
}

/** Live terminal height, falling back to pi's own default. */
function resolveRows(tui: { terminal: { rows: number } }): number {
	const rows = tui.terminal?.rows;
	return typeof rows === "number" && Number.isFinite(rows) && rows >= 1 ? Math.floor(rows) : FALLBACK_ROWS;
}

function buildLayout(blocks: BodyBlock[]): BodyLayout {
	const rowStarts: number[] = [];
	let line = 0;
	for (const block of blocks) {
		if (block.row !== undefined) rowStarts[block.row] = line;
		line += block.lines.length;
	}
	return { blocks, rowStarts, total: line };
}

function flatten(layout: BodyLayout): string[] {
	return layout.blocks.flatMap((block) => block.lines);
}

/** Height of the pinned chrome made of the regions still kept. Exported for the
 * frame-budget unit tests, which assert the arithmetic without going through a
 * rendered frame. */
export function measureChrome(chrome: Record<ChromeRegion, string[]>, kept: Set<ChromeRegion>): number {
	let height = 1; // top rule
	const hasTitle = kept.has("title") && chrome.title.length > 0;
	const hasDescription = kept.has("description") && chrome.description.length > 0;
	if (hasTitle) height += chrome.title.length;
	if (hasDescription) height += chrome.description.length;
	if (hasTitle || hasDescription) height += 1;
	if (kept.has("tabs") && chrome.tabs.length > 0) height += chrome.tabs.length + 1;
	if (kept.has("prompt") && chrome.prompt.length > 0) height += chrome.prompt.length + 1;
	return height;
}

/**
 * Divide `budget` between pinned chrome and the body.
 *
 * Chrome regions are given up whole, in {@link DROP_ORDER}, until a body line
 * still fits beside the reserved tail (spacer + footer + bottom rule). Below that
 * the tail itself degrades: footer hints first, then the bottom rule.
 *
 * `footerLines` must be the height of the footer that will actually render. A
 * clipped list shows a longer hint line, but the body only clips once its budget
 * is known — so the caller plans with the plain footer and re-plans with the
 * clipped one only when the body overflows. Charging every frame for hints it
 * may not print would cost a whole chrome region in the band where only the
 * footer differs.
 *
 * A plan can leave rows unused: regions are dropped whole, so when the next one
 * would not fit the leftover lines stay blank rather than hold a partial region.
 */
export function planFrame(budget: number, chrome: Record<ChromeRegion, string[]>, footerLines: number): FramePlan {
	// Only regions with content count as kept: an empty region costs nothing, so
	// reporting it as "survived" would misdescribe the plan to the caller.
	const kept = new Set<ChromeRegion>(DROP_ORDER.filter((region) => chrome[region].length > 0));
	const tailHeight = (lines: number) => 1 + lines + 1;

	for (const region of DROP_ORDER) {
		if (measureChrome(chrome, kept) + tailHeight(footerLines) + 1 <= budget) break;
		kept.delete(region);
	}

	let showFooter = true;
	let showRule = true;
	let bodyBudget = budget - measureChrome(chrome, kept) - tailHeight(footerLines);
	if (bodyBudget < 1) {
		showFooter = false;
		bodyBudget = budget - measureChrome(chrome, kept) - 2; // spacer + bottom rule
	}
	if (bodyBudget < 1) {
		showRule = false;
		bodyBudget = budget - measureChrome(chrome, kept) - 1; // spacer only
	}
	if (bodyBudget < 1) {
		// Below the minimum viable frame: the body keeps whatever is left and the
		// tail is dropped entirely. The caller clamps the body to >= 1 line.
		bodyBudget = Math.max(0, budget - measureChrome(chrome, kept));
		showFooter = false;
		showRule = false;
	}

	return { kept, bodyBudget, showFooter, showRule };
}

/** The visible range is reported in body *items*: option rows for a list, answers
 * for the review body. Lines are the unit only where there are no rows to count,
 * otherwise a 20-option list wrapped onto 61 lines would read "(1-15 of 61)". */
function indicatorText(layout: BodyLayout, view: BodyWindow): string | null {
	if (!view.clipped) return null;
	const items = layout.rowStarts.length;
	if (items === 0) return `(${view.start + 1}-${view.end} of ${layout.total})`;
	const first = rowAtLine(layout, view.start) ?? 0;
	const last = rowAtLine(layout, Math.max(view.start, view.end - 1)) ?? first;
	return `(${first + 1}-${last + 1} of ${items})`;
}

function maxOffset(layout: BodyLayout, budget: number): number {
	return Math.max(0, layout.total - Math.max(0, budget));
}

function clampOffset(layout: BodyLayout, budget: number, offset: number): number {
	return Math.min(Math.max(0, offset), maxOffset(layout, budget));
}

function windowBody(layout: BodyLayout, budget: number, offset: number): BodyWindow {
	const clipped = layout.total > budget;
	const start = clampOffset(layout, budget, offset);
	const end = Math.min(layout.total, start + Math.max(0, budget));
	return { lines: flatten(layout).slice(start, end), start, end, clipped };
}

/** Nearest row at or above `line`, so a scrolled window keeps a focused row. */
function rowAtLine(layout: BodyLayout, line: number): number | undefined {
	let found: number | undefined;
	for (let row = 0; row < layout.rowStarts.length; row++) {
		const start = layout.rowStarts[row];
		if (start === undefined) continue;
		if (start <= line) found = row;
		else break;
	}
	return found;
}

function editorTheme(theme: Theme): EditorTheme {
	return {
		borderColor: (s) => theme.fg("accent", s),
		selectList: {
			selectedPrefix: (t) => theme.fg("accent", t),
			selectedText: (t) => theme.fg("accent", t),
			description: (t) => theme.fg("muted", t),
			scrollInfo: (t) => theme.fg("dim", t),
			noMatch: (t) => theme.fg("warning", t),
		},
	};
}

/**
 * Message reported to the terminal while the form waits for an answer.
 *
 * Terminals that render program status show it as the pending prompt, so it
 * degrades through the form's own data (title, first prompt, first label)
 * instead of ever being empty. Exported for tests: the final fallback is not
 * reachable through `runTuiForm`, because normalization always assigns a label.
 */
export function blockedMessage(title: string | undefined, questions: ReadonlyArray<NormalizedQuestion>): string {
	const trimmed = title?.trim();
	if (trimmed) return trimmed;
	const first = questions[0];
	return first?.prompt.trim() || first?.label || "Waiting for your answer";
}

export async function runTuiForm(
	ctx: ExtensionContext,
	title: string | undefined,
	description: string | undefined,
	questions: NormalizedQuestion[],
	signal?: AbortSignal,
	onMount?: () => void,
): Promise<FormResult | undefined> {
	const isMulti = questions.length > 1;
	const totalTabs = questions.length + (isMulti ? 1 : 0); // +1 for Submit tab

	return await ctx.ui.custom<FormResult>(
		(tui, theme, kb: KeybindingsManager, done) => {
		// The factory runs only when the host actually mounts a custom surface, so
		// this is the one point that knows a wait is starting and a dialog fallback
		// is not. Reporters hook in here rather than around the await below.
		onMount?.();

		const store = new AnswerStore(questions);

		let currentTab = 0;
		let cursorIdx = 0;
		let editMode: EditMode = null;
		let editQuestionId: string | null = null;
		// Rendered-line offset of the visible body window. Needs the width (and so
		// the wrapping) to be meaningful, so key handlers only record an intent.
		let scrollOffset = 0;
		let pendingScroll: PendingScroll | null = null;
		// Labels of the required questions that blocked the last finish attempt.
		// Transient user feedback: cleared by any answer-changing input, so the
		// band only ever describes the attempt that has just been refused.
		let refused: string[] | null = null;
		// The frame is cached because the host renders every frame; the key includes
		// the terminal height, which the host never signals via invalidate().
		let cached: { width: number; rows: number; lines: string[] } | undefined;

		// ── Abort wiring ─────────────────────────────────────────────────────
		let settled = false;
		const finish = (result: FormResult) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			done(result);
		};
		function onAbort() {
			finish({ title, questions, answers: store.toAnswers(), cancelled: true });
		}
		signal?.addEventListener("abort", onAbort, { once: true });
		if (signal?.aborted) queueMicrotask(onAbort);

		const editor = new Editor(tui, editorTheme(theme));
		// One adapter per mount: it owns the derived markdown theme and the parsed
		// instances, and the host's invalidate() drops them with the frame cache.
		const markdown = createMarkdownLines(theme);

		// ── Row model ────────────────────────────────────────────────────────
		// Rows for radio/checkbox: [...options, other?, comment?]

		const curQ = (): NormalizedQuestion | undefined => questions[currentTab];
		const otherRow = (q: NormalizedQuestion): number => (q.allowOther ? q.options.length : -1);
		const commentRow = (q: NormalizedQuestion): number =>
			q.allowComment ? q.options.length + (q.allowOther ? 1 : 0) : -1;
		const rowCount = (q: NormalizedQuestion): number =>
			q.type === "text" ? 0 : q.options.length + (q.allowOther ? 1 : 0) + (q.allowComment ? 1 : 0);

		const isSubmitTab = () => isMulti && currentTab === questions.length;

		function refresh() {
			cached = undefined;
			tui.requestRender();
		}

		/** Persist whatever the editor currently holds for the active context. */
		function commitEditor() {
			const text = editor.getText();
			if (editMode && editQuestionId) {
				const q = questions.find((x) => x.id === editQuestionId);
				if (!q) return;
				if (editMode === "comment") store.setComment(q.id, text);
				else if (q.type === "radio") store.setRadioCustom(q.id, text);
				else store.setCustom(q.id, text);
				return;
			}
			const q = curQ();
			if (q?.type === "text") store.setText(q.id, text);
		}

		function exitEditMode() {
			editMode = null;
			editQuestionId = null;
			editor.setText("");
		}

		function loadTextEditor() {
			const q = curQ();
			editor.setText(q?.type === "text" ? store.getText(q.id) : "");
		}

		function switchTab(idx: number) {
			commitEditor();
			exitEditMode();
			// Changing tabs is a deliberate move away from the refused attempt.
			refused = null;
			currentTab = ((idx % totalTabs) + totalTabs) % totalTabs;
			cursorIdx = 0;
			scrollOffset = 0;
			pendingScroll = null;
			loadTextEditor();
			refresh();
		}

		function advance() {
			if (!isMulti) tryFinish();
			else switchTab(currentTab < questions.length - 1 ? currentTab + 1 : questions.length);
		}

		function submit(cancelled: boolean) {
			commitEditor();
			finish({ title, questions, answers: store.toAnswers(), cancelled });
		}

		/**
		 * The only path to a successful finish.
		 *
		 * Commits the editor first, so an answer that is still being typed counts,
		 * then refuses while any required question is unanswered: the panel stays
		 * open and names what is missing. Cancelling (`submit(true)`) deliberately
		 * bypasses this gate — an incomplete form must never trap the user.
		 */
		function tryFinish(): boolean {
			commitEditor();
			if (!store.allRequiredAnswered()) {
				refused = store.missingLabels();
				refresh();
				return false;
			}
			refused = null;
			submit(false);
			return true;
		}

		function startEdit(q: NormalizedQuestion, mode: Exclude<EditMode, null>) {
			editMode = mode;
			editQuestionId = q.id;
			editor.setText(mode === "comment" ? store.getComment(q.id) : store.customDraft(q));
			refresh();
		}

		// The editor clears itself before onSubmit fires, so Enter is normally
		// intercepted in handleInput. This stays as a defensive path.
		editor.onSubmit = (value) => {
			if (editMode && editQuestionId) {
				const q = questions.find((x) => x.id === editQuestionId);
				if (q) {
					if (editMode === "comment") store.setComment(q.id, value);
					else if (q.type === "radio") store.setRadioCustom(q.id, value);
					else store.setCustom(q.id, value);
				}
				const wasComment = editMode === "comment";
				exitEditMode();
				if (wasComment) {
					refused = null;
					refresh();
				} else advance();
				return;
			}
			const q = curQ();
			if (q?.type === "text") {
				store.setText(q.id, value);
				advance();
			}
		};

		// ── Navigation intents ───────────────────────────────────────────────

		/** Move between rows, wrapping at the ends (requirement: no dead ends). */
		function moveRow(target: "first" | "last" | "prev" | "next") {
			const q = curQ();
			if (!q || q.type === "text") return;
			const count = rowCount(q);
			if (count <= 0) return;
			if (target === "first") cursorIdx = 0;
			else if (target === "last") cursorIdx = count - 1;
			else if (target === "prev") cursorIdx = cursorIdx <= 0 ? count - 1 : cursorIdx - 1;
			else cursorIdx = cursorIdx >= count - 1 ? 0 : cursorIdx + 1;
			pendingScroll = { kind: "row", row: cursorIdx };
			refresh();
		}

		function scrollPage(dir: -1 | 1) {
			pendingScroll = { kind: "page", dir };
			refresh();
		}

		function scrollLine(delta: number) {
			pendingScroll = { kind: "line", delta };
			refresh();
		}

		function scrollEdge(to: "start" | "end") {
			pendingScroll = { kind: "edge", to };
			refresh();
		}

		// ── Input ────────────────────────────────────────────────────────────

		const isTab = (d: string) => kb.matches(d, "tui.input.tab");
		const isConfirm = (d: string) => kb.matches(d, "tui.select.confirm") || kb.matches(d, "tui.input.submit");
		const isCancel = (d: string) => kb.matches(d, "tui.select.cancel");
		const isPrevTab = (d: string) => kb.matches(d, "tui.editor.cursorLeft");
		const isNextTab = (d: string) => kb.matches(d, "tui.editor.cursorRight");
		const isPageUp = (d: string) => kb.matches(d, "tui.select.pageUp");
		const isPageDown = (d: string) => kb.matches(d, "tui.select.pageDown");
		// ctrl+home / ctrl+end are `tui.altScreen.top` / `bottom`: deferring viewport
		// input hands them to the panel, so they jump like Home/End.
		const isHome = (d: string) => kb.matches(d, "tui.editor.cursorLineStart") || kb.matches(d, "tui.altScreen.top");
		const isEnd = (d: string) => kb.matches(d, "tui.editor.cursorLineEnd") || kb.matches(d, "tui.altScreen.bottom");

		function handleInput(data: string) {
			// ── Editing "Other..." or a comment ──────────────────────────────
			if (editMode) {
				if (isCancel(data)) {
					exitEditMode();
					refresh();
					return;
				}
				if (isConfirm(data)) {
					const wasComment = editMode === "comment";
					commitEditor();
					exitEditMode();
					if (wasComment) {
						refused = null;
						refresh();
					} else advance();
					return;
				}
				if (isMulti && isTab(data)) {
					commitEditor();
					exitEditMode();
					switchTab(currentTab + 1);
					return;
				}
				editor.handleInput(data);
				refresh();
				return;
			}

			// ── Text question — editor owns most input ───────────────────────
			const q = curQ();
			if (q?.type === "text") {
				if (isConfirm(data)) {
					commitEditor();
					advance();
					return;
				}
				if (isMulti && isTab(data)) {
					commitEditor();
					switchTab(currentTab + 1);
					return;
				}
				if (isCancel(data)) {
					submit(true);
					return;
				}
				// Typing is an answer-changing input, so the refusal is stale.
				refused = null;
				editor.handleInput(data);
				refresh();
				return;
			}

			// ── Submit tab ───────────────────────────────────────────────────
			if (isSubmitTab()) {
				if (isCancel(data)) submit(true);
				else if (isConfirm(data)) tryFinish();
				else if (isTab(data) || isNextTab(data)) switchTab(0);
				else if (isPrevTab(data)) switchTab(currentTab - 1);
				else if (isPageUp(data)) scrollPage(-1);
				else if (isPageDown(data)) scrollPage(1);
				else if (isHome(data)) scrollEdge("start");
				else if (isEnd(data)) scrollEdge("end");
				else if (kb.matches(data, "tui.select.up")) scrollLine(-1);
				else if (kb.matches(data, "tui.select.down")) scrollLine(1);
				return;
			}

			if (!q) return;

			if (isCancel(data)) {
				submit(true);
				return;
			}
			if (isMulti && (isTab(data) || isNextTab(data))) {
				switchTab(currentTab + 1);
				return;
			}
			if (isMulti && isPrevTab(data)) {
				switchTab(currentTab - 1);
				return;
			}
			if (kb.matches(data, "tui.select.up")) {
				moveRow("prev");
				return;
			}
			if (kb.matches(data, "tui.select.down")) {
				moveRow("next");
				return;
			}
			if (isPageUp(data)) {
				scrollPage(-1);
				return;
			}
			if (isPageDown(data)) {
				scrollPage(1);
				return;
			}
			if (isHome(data)) {
				moveRow("first");
				return;
			}
			if (isEnd(data)) {
				moveRow("last");
				return;
			}

			const onOther = cursorIdx === otherRow(q);
			const onComment = cursorIdx === commentRow(q);

			// Space toggles checkbox options. Only meaningful on an option row —
			// the Other and comment rows open an editor instead.
			if (q.type === "checkbox" && data === " " && !onOther && !onComment) {
				const opt = q.options[cursorIdx];
				if (opt) {
					store.toggleChecked(q.id, opt.value);
					refused = null;
					refresh();
				}
				return;
			}

			if (!isConfirm(data)) return;

			if (onComment) {
				startEdit(q, "comment");
				return;
			}
			if (onOther) {
				startEdit(q, "other");
				return;
			}
			if (q.type === "radio") {
				const opt = q.options[cursorIdx];
				if (opt) {
					store.setRadio(q.id, opt);
					refused = null;
					advance();
				}
				return;
			}
			// Checkbox: selection is already expressed via Space, so Enter means
			// "I'm done with this question" — next question, or submit if single.
			advance();
		}

		// ── Body builders ────────────────────────────────────────────────────

		/** Shared row renderer for radio and checkbox options. */
		function rowLines(
			maxW: number,
			opts: { marked: boolean; isCursor: boolean; label: string; description?: string; radio: boolean },
		): string[] {
			const on = opts.radio ? SYM.radioOn : SYM.checkOn;
			const off = opts.radio ? SYM.radioOff : SYM.checkOff;
			const bullet = opts.marked ? theme.fg("accent", on) : theme.fg("dim", off);
			const pointer = opts.isCursor ? theme.fg("accent", SYM.pointer) : " ";
			const color = opts.isCursor ? "accent" : opts.marked ? "text" : "muted";
			const prefix = ` ${pointer} ${bullet} `;
			const prefixWidth = visibleWidth(prefix);

			const lines = wrapText(opts.label, Math.max(1, maxW - prefixWidth)).map(
				(line, i) => `${i === 0 ? prefix : " ".repeat(prefixWidth)}${theme.fg(color, line)}`,
			);
			if (opts.description) {
				for (const dl of wrapText(opts.description, Math.max(1, maxW - 6))) lines.push(`      ${theme.fg("dim", dl)}`);
			}
			return lines;
		}

		function optionsLayout(q: NormalizedQuestion, maxW: number): BodyLayout {
			const radio = q.type === "radio";
			const selected = store.getRadio(q.id);
			const checked = store.getChecked(q.id);
			const blocks: BodyBlock[] = [];

			q.options.forEach((opt, i) => {
				blocks.push({
					row: i,
					lines: rowLines(maxW, {
						marked: radio ? selected?.value === opt.value && !selected.wasCustom : checked.has(opt.value),
						isCursor: i === cursorIdx,
						label: opt.label,
						description: opt.description,
						radio,
					}),
				});
			});

			if (q.allowOther) {
				const entry = radio ? undefined : store.getCustom(q.id);
				const marked = radio ? selected?.wasCustom === true : entry != null;
				const shown = radio
					? selected?.needsRephrase
						? "(rephrase requested)"
						: selected?.value
					: entry?.needsRephrase
						? "(rephrase requested)"
						: entry?.value;
				blocks.push({
					row: otherRow(q),
					lines: rowLines(maxW, {
						marked,
						isCursor: cursorIdx === otherRow(q),
						label: marked && shown ? `Other: ${shown}` : OTHER_LABEL,
						radio,
					}),
				});
			}

			if (q.allowComment) {
				const comment = store.getComment(q.id);
				const isCursor = cursorIdx === commentRow(q);
				const pointer = isCursor ? theme.fg("accent", SYM.pointer) : " ";
				const prefix = ` ${pointer} ${theme.fg("dim", SYM.pencil)} `;
				const label = comment ? `Comment: ${comment}` : "Add a comment";
				blocks.push({
					row: commentRow(q),
					lines: wrapHanging(
						maxW,
						prefix,
						theme.fg(isCursor ? "accent" : "muted", label),
						" ".repeat(visibleWidth(prefix)),
					),
				});
			}

			if (editMode) {
				const lines = [""];
				lines.push(...wrapIndented(` ${theme.fg("muted", editMode === "comment" ? "  Your comment:" : "  Your answer:")}`, maxW));
				for (const line of editor.render(maxW - 6)) lines.push(...wrapIndented(`   ${line}`, maxW));
				blocks.push({ lines });
			}

			return buildLayout(blocks);
		}

		function textLayout(q: NormalizedQuestion, maxW: number): BodyLayout {
			const lines: string[] = [];
			if (q.placeholder && !editor.getText()) lines.push(...wrapIndented(` ${theme.fg("dim", q.placeholder)}`, maxW));
			for (const line of editor.render(maxW - 4)) lines.push(...wrapIndented(`  ${line}`, maxW));
			return buildLayout([{ lines }]);
		}

		function reviewLayout(maxW: number): BodyLayout {
			const blocks: BodyBlock[] = [];
			blocks.push({
				lines: [...wrapIndented(` ${theme.fg("accent", theme.bold("Review & Submit"))}`, maxW), ""],
			});

			questions.forEach((q, index) => {
				const answer: string[] = [];
				const label = theme.fg("muted", `${q.label}:`);
				let value: string;

				if (q.type === "radio") {
					const a = store.getRadio(q.id);
					value = a
						? `${a.wasCustom ? theme.fg("dim", "(wrote) ") : ""}${a.label}`
						: theme.fg("warning", "(unanswered)");
				} else if (q.type === "checkbox") {
					const values = store.checkboxDisplay(q);
					value = values.length ? values.join(", ") : theme.fg("warning", "(unanswered)");
				} else {
					const t = store.getText(q.id);
					value = t || theme.fg("warning", "(unanswered)");
				}

				// Hanging indent keeps long answers aligned under the first line.
				answer.push(...wrapHanging(maxW, ` ${label} `, value, "   "));
				const comment = store.getComment(q.id);
				if (comment) {
					answer.push(
						...wrapHanging(maxW, `   ${theme.fg("dim", `${SYM.pencil} `)}`, theme.fg("dim", comment), "     "),
					);
				}
				blocks.push({ lines: answer, row: index });
			});

			const tail: string[] = [""];
			if (store.allRequiredAnswered()) tail.push(...wrapIndented(` ${theme.fg("success", "Press Enter to submit")}`, maxW));
			else tail.push(...wrapIndented(` ${theme.fg("warning", `Required: ${store.missingLabels().join(", ")}`)}`, maxW));
			blocks.push({ lines: tail });

			return buildLayout(blocks);
		}

		/** Tab labels are shown in full. Rather than clipping them, tabs are packed
		 * into as many rows as needed so every label stays readable. */
		function tabLines(maxW: number): string[] {
			const states = questions.map((q, i) => ({
				isActive: i === currentTab,
				answered: store.isAnswered(q),
				label: q.label,
			}));
			states.push({
				isActive: currentTab === questions.length,
				answered: store.allRequiredAnswered(),
				label: "Submit",
			});

			const tabs = states.map((s) => {
				const parts = [...(s.isActive ? [SYM.pointer] : []), ...(s.answered ? [SYM.check] : [])];
				const raw = `${parts.length ? `${parts.join(" ")} ` : ""}${s.label}`;
				const styled = s.isActive
					? theme.fg("accent", theme.bold(raw))
					: theme.fg(s.answered ? "success" : "muted", raw);
				return { text: ` ${styled} `, width: visibleWidth(raw) + 2 };
			});

			const divider = theme.fg("dim", "│");
			const dividerWidth = visibleWidth("│");
			const indent = " ";
			const budget = Math.max(1, maxW - visibleWidth(indent));

			const out: string[] = [];
			let row = "";
			let rowWidth = 0;
			const flush = () => {
				// A single label wider than the panel is wrapped, never clipped.
				if (row) out.push(...wrapIndented(`${indent}${row}`, maxW));
				row = "";
				rowWidth = 0;
			};

			for (const tab of tabs) {
				const sep = row ? dividerWidth : 0;
				if (row && rowWidth + sep + tab.width > budget) flush();
				row += row ? divider + tab.text : tab.text;
				rowWidth += sep + tab.width;
			}
			flush();
			return out;
		}

		function promptLines(q: NormalizedQuestion, maxW: number): string[] {
			const out: string[] = [];
			const typeTag = theme.fg(
				"dim",
				q.type === "radio" ? "[single-select]" : q.type === "checkbox" ? "[multi-select]" : "[text]",
			);
			const tagWidth = visibleWidth(typeTag) + 1;
			const lines = markdown.lines(q.prompt, maxW, "prompt");
			if (lines.length === 0) lines.push("");
			// Markdown lines are already wrapped at the region width, so the tag only
			// shares the last line when what is left of it can hold the tag.
			const lastFits = visibleWidth(lines[lines.length - 1] ?? "") + tagWidth <= maxW;
			lines.forEach((line, i) => {
				const tag = lastFits && i === lines.length - 1 ? ` ${typeTag}` : "";
				out.push(...wrapIndented(`${line}${tag}`, maxW));
			});
			if (!lastFits) out.push(...wrapIndented(` ${typeTag}`, maxW));
			if (q.required) out.push(...wrapIndented(` ${theme.fg("warning", "*required")}`, maxW));
			return out;
		}

		function footerHint(q: NormalizedQuestion | undefined, clipped: boolean): string {
			if (editMode) {
				return editMode === "comment"
					? "Enter save comment • Esc discard"
					: "Enter submit • blank = ask to rephrase • Esc go back";
			}
			const page = clipped ? "PgUp/PgDn page • Home/End jump • " : "";
			const nav = isMulti ? "Tab/←→ navigate • " : "";
			if (isSubmitTab()) return `${page}↑↓ scroll • ←→ navigate • Enter submit • Esc cancel`;
			if (!q) return `${page}${nav}Esc cancel`;
			// The editor owns page keys for a text answer, so the footer must not
			// advertise them there.
			if (q.type === "text") return `${nav}Enter submit • Esc cancel`;
			if (q.type === "checkbox") {
				const done = isMulti ? "next question" : "submit";
				return `${page}↑↓ navigate • Space toggle • ${nav}Enter ${done} • Esc cancel`;
			}
			return `${page}↑↓ navigate • ${nav}Enter select • Esc cancel`;
		}

		/** Applies one recorded navigation intent; needs the wrapping to resolve. */
		function applyPending(layout: BodyLayout, bodyBudget: number): void {
			const pending = pendingScroll;
			if (!pending) return;
			pendingScroll = null;

			// A focus move only anchors the window; it must never re-pick the row,
			// or a list that fits (offset pinned to 0) would stay on row 0.
			if (pending.kind === "row") {
				const clipped = layout.total > bodyBudget;
				scrollOffset = clipped
					? clampOffset(layout, bodyBudget, layout.rowStarts[pending.row] ?? 0)
					: 0;
				return;
			}

			// Pagination is only meaningful while content overflows.
			if (layout.total <= bodyBudget) return;

			if (pending.kind === "page") {
				scrollOffset = clampOffset(layout, bodyBudget, scrollOffset + pending.dir * Math.max(1, bodyBudget));
			} else if (pending.kind === "line") {
				scrollOffset = clampOffset(layout, bodyBudget, scrollOffset + pending.delta);
			} else {
				scrollOffset = pending.to === "start" ? 0 : maxOffset(layout, bodyBudget);
			}

			// After a content scroll, focus follows the window so the two never
			// disagree (requirement 4.9).
			if (layout.rowStarts.length > 0) {
				const row = rowAtLine(layout, scrollOffset);
				if (row !== undefined) cursorIdx = row;
			}
		}

		// ── Render ───────────────────────────────────────────────────────────

		function render(width: number): string[] {
			const rows = resolveRows(tui);
			if (cached && cached.width === width && cached.rows === rows) return cached.lines;

			// The host owns the width; the panel's only job is to render within it. The
			// floor keeps the value total — a zero or negative width must not reach
			// `"─".repeat(maxW)` or `editor.render(maxW - n)`. No ceiling: an unexplained
			// 120 hid most of a wide terminal, and a readability limit would need its own
			// measured justification.
			const maxW = Math.max(1, width);
			// One row stays free for whatever the host draws under/over the panel.
			const budget = Math.max(1, rows - 1);
			const submitTab = isSubmitTab();
			const q = curQ();

			const chrome: Record<ChromeRegion, string[]> = {
				title: title ? markdown.lines(title, maxW, "title") : [],
				description: description ? markdown.lines(description, maxW, "description") : [],
				tabs: isMulti ? tabLines(maxW) : [],
				prompt: !submitTab && q ? promptLines(q, maxW) : [],
			};
			// A refused finish names what is still required as a footer band, so it is
			// budgeted by the existing footer accounting instead of claiming a new
			// region. The Submit tab already lists the missing questions in its review
			// tail, so the band stays out of there to avoid saying it twice.
			const notice =
				refused && refused.length > 0 && !submitTab
					? wrapIndented(` ${theme.fg("warning", `Required: ${refused.join(", ")}`)}`, maxW)
					: [];
			const footerFull = [...wrapIndented(` ${theme.fg("dim", footerHint(q, true))}`, maxW), ...notice];
			const footerPlain = [...wrapIndented(` ${theme.fg("dim", footerHint(q, false))}`, maxW), ...notice];

			// The panel forwards keystrokes to the editor whenever it is the active
			// input surface, so mark it focused: that makes it emit the cursor marker
			// the window uses to keep the caret line visible.
			editor.focused = editMode !== null || q?.type === "text";

			const buildBody = (): BodyLayout =>
				submitTab
					? reviewLayout(maxW)
					: q
						? q.type === "text"
							? textLayout(q, maxW)
							: optionsLayout(q, maxW)
						: buildLayout([]);

			// Plan against the plain footer first: only a body that actually overflows
			// makes the panel print the longer paging hints.
			const planned = planFrame(budget, chrome, footerPlain.length);
			let layout = buildBody();
			const plan =
				layout.total > planned.bodyBudget ? planFrame(budget, chrome, footerFull.length) : planned;
			const { kept, bodyBudget, showFooter, showRule } = plan;

			// Row starts and totals never depend on which row holds the cursor, so a
			// pending intent resolves against this layout and the body is rebuilt once
			// afterwards to move the focus marker.
			const hadPending = pendingScroll !== null;
			applyPending(layout, bodyBudget);
			if (hadPending) layout = buildBody();

			// Keep the caret's line visible while typing; the editor owns paging
			// itself, so there is no offset state to honour here.
			if ((q?.type === "text" || editMode) && layout.total > bodyBudget) {
				const caret = flatten(layout).findIndex((line) => line.includes(CURSOR_MARKER));
				scrollOffset =
					caret >= 0
						? clampOffset(layout, bodyBudget, caret - bodyBudget + 1)
						: maxOffset(layout, bodyBudget);
			}

			scrollOffset = layout.total > bodyBudget ? clampOffset(layout, bodyBudget, scrollOffset) : 0;

			// A resize can leave the focused row outside the window; pull focus to the
			// row now visible rather than rendering a frame with no cursor.
			if (layout.rowStarts.length > 0 && bodyBudget > 0) {
				const focusStart = layout.rowStarts[cursorIdx] ?? 0;
				if (focusStart < scrollOffset || focusStart >= scrollOffset + bodyBudget) {
					const row = rowAtLine(layout, scrollOffset);
					if (row !== undefined && row !== cursorIdx) {
						cursorIdx = row;
						layout = buildBody();
					}
				}
			}

			const view = windowBody(layout, bodyBudget, scrollOffset);
			const footer = !showFooter ? [] : view.clipped ? footerFull : footerPlain;

			const lines: string[] = [theme.fg("accent", "─".repeat(maxW))];
			const hasTitle = kept.has("title") && chrome.title.length > 0;
			const hasDescription = kept.has("description") && chrome.description.length > 0;
			if (hasTitle) lines.push(...chrome.title);
			if (hasDescription) lines.push(...chrome.description);
			if (hasTitle || hasDescription) lines.push("");
			if (kept.has("tabs") && chrome.tabs.length > 0) {
				lines.push(...chrome.tabs);
				lines.push("");
			}
			if (kept.has("prompt") && chrome.prompt.length > 0) {
				lines.push(...chrome.prompt);
				lines.push("");
			}
			if (bodyBudget > 0) {
				lines.push(...view.lines);
				if (showFooter || showRule) {
					const indicator = indicatorText(layout, view);
					lines.push(indicator ? theme.fg("dim", ` ${indicator}`) : "");
				}
			}
			if (showFooter) lines.push(...footer);
			if (showRule) lines.push(theme.fg("accent", "─".repeat(maxW)));

			// Safety net for pathological heights: never hand the host more rows than
			// the terminal has. All content paths above already respect the budget.
			if (lines.length > budget) lines.length = budget;

			cached = { width, rows, lines };
			return lines;
		}

		loadTextEditor();

		return {
			render,
			invalidate: () => {
				cached = undefined;
				markdown.clear();
			},
			handleInput,
			// In fullscreen mode pi's alt-screen shadow-binds pageUp/pageDown to
			// "scroll the transcript" and consumes them before any component sees
			// them. Claiming viewport input makes it defer those keys to the panel,
			// which needs them to page its own body. Mouse wheel is dispatched
			// before that check, so transcript wheel scrolling still works.
			capturesViewportInput: true,
		};
	},
		{
			// pi only reports program status for custom components that opt in,
			// so a waiting form must declare itself blocked explicitly.
			blocked: {
				kind: "question",
				message: blockedMessage(title, questions),
			},
		},
	);
}
