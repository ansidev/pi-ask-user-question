import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { blockedMessage } from "../form.js";
import { DOWN, ENTER, TAB, makeTaggingTheme, mountForm, withHyperlinks } from "./support.js";

/** One question whose text exercises every markdown construct the panel claims. */
const MARKDOWN_PROMPT = [
	"**Pick a color** for `docs`",
	"",
	"- red",
	"- green",
	"",
	"> quoted note",
	"",
	"## Details",
	"",
	"See [the guide](https://example.com/guide) and *choose*.",
].join("\n");

function radio(prompt = MARKDOWN_PROMPT, extra: Record<string, unknown> = {}) {
	return [
		{
			id: "style",
			type: "radio" as const,
			prompt,
			label: "Style",
			options: [
				{ value: "red", label: "Red" },
				{ value: "green", label: "Green" },
			],
			...extra,
		},
	];
}

function stripAnsi(text: string): string {
	return text.replace(/\x1b\[[0-9;]*m/g, "");
}

describe("markdown regions", () => {
	test("emphasis, code, list, quote, heading and link syntax disappear", async () => {
		const form = await mountForm(radio(), {
			title: "**Project Setup**",
			description: "Let me **configure** the `project`",
		});
		const screen = withHyperlinks(false, () => form.screen(80));

		assert.ok(screen.includes("Project Setup"), "title text survives");
		assert.ok(screen.includes("configure"), "description emphasis text survives");
		assert.ok(!screen.includes("**"), "no bold markers");
		assert.ok(!screen.includes("`"), "no inline-code backticks");
		assert.ok(!screen.includes("- red"), "no literal list marker");
		assert.ok(!screen.includes("> quoted"), "no literal quote marker");
		assert.ok(!screen.includes("##"), "no heading marker run");
		assert.ok(!screen.includes("](https://"), "no raw link syntax");
		assert.ok(screen.includes("the guide"), "link text survives");
		// Hyperlinks are off, so pi-tui appends the target next to the text.
		assert.ok(screen.includes("https://example.com/guide"), "link target is shown");
	});

	test("markdown styling comes from the active theme", async () => {
		const form = await mountForm(radio(), {
			title: "**Project Setup**",
			description: "Let me **configure** the project",
			theme: makeTaggingTheme(),
		});
		const screen = withHyperlinks(false, () => form.screen(80));

		assert.ok(screen.includes("<accent>"), "title uses the accent token");
		assert.ok(screen.includes("<muted>"), "description uses the muted token");
		assert.ok(screen.includes("<mdCode>docs</mdCode>"), "inline code uses the code token");
		assert.ok(screen.includes("<mdListBullet>• "), "bullets use the list-bullet token");
		assert.ok(screen.includes("<mdQuoteBorder>│"), "quotes use the quote-border token");
		assert.ok(screen.includes("<mdHeading>"), "headings use the heading token");
		assert.ok(screen.includes("<mdLink>"), "links use the link token");
		assert.ok(screen.includes("<b>"), "bold is applied");
		assert.ok(screen.includes("<i>"), "italic is applied");
	});

	test("clickable hyperlinks are used when the terminal supports them", async () => {
		const form = await mountForm(radio("See [the guide](https://example.com/guide)."));
		const screen = withHyperlinks(true, () => form.screen(80));
		assert.ok(screen.includes("\x1b]8;;https://example.com/guide"), "OSC 8 target is emitted");
		assert.ok(screen.includes("the guide"), "link text is still visible");
		assert.ok(!screen.includes("](https://"), "source syntax is gone");
	});

	test("a plain prompt keeps its text and its emphasised style", async () => {
		const form = await mountForm(radio("Which database should we use?"), {
			theme: makeTaggingTheme(),
		});
		const screen = form.screen(80);
		assert.ok(screen.includes("Which database should we use?"), "every word survives");
		assert.ok(/<b><text>Which database/.test(screen), "the prompt is rendered bold");
	});

	test("the type tag shares the last prompt line when it fits", async () => {
		const form = await mountForm(radio("Pick one"));
		const lines = form.render(80).map(stripAnsi);
		const tagged = lines.find((line) => line.includes("[single-select]"));
		assert.ok(tagged, "tag is rendered");
		assert.ok(tagged.includes("Pick one"), "tag stays on the prompt line");
	});

	test("the type tag moves to its own line when the prompt line is full", async () => {
		const prompt = "Choose the deployment target carefully before continuing";
		const form = await mountForm(radio(prompt));
		const lines = form.render(24).map(stripAnsi);
		const tagLine = lines.find((line) => line.trim() === "[single-select]");
		assert.ok(tagLine, "tag is rendered on its own line");
	});

	test("the required marker stays plain text", async () => {
		const form = await mountForm(radio("**Pick** one", { required: true }), {
			theme: makeTaggingTheme(),
		});
		const lines = form.screen(60).split("\n");
		assert.ok(
			lines.some((line) => line.trim() === "<warning>*required</warning>"),
			"required hint is rendered as one warning line, not markdown",
		);
	});
});

describe("markdown layout contracts", () => {
	test("no line exceeds the width and no word is lost, from 20 to 240 columns", async () => {
		const words = ["deploy", "the", "service", "after", "review"];
		const prompt = `**Deploy** the \`service\` after review — ${words.join(" ")} ${words.join(" ")}`;
		const form = await mountForm(radio(prompt), { title: "**Setup**", description: "Keep **this** short" });

		for (const width of [20, 30, 40, 52, 60, 80, 100, 120, 200, 240]) {
			const lines = form.render(width);
			for (const line of lines) {
				assert.ok(
					visibleWidth(line) <= width,
					`line wider than ${width}: ${JSON.stringify(line)}`,
				);
				assert.ok(!line.includes("…"), "never ellipsises");
				assert.ok(!line.includes("..."), "never uses a three-dot ellipsis");
			}
			const flat = stripAnsi(lines.join(" ")).replace(/\s+/g, " ");
			for (const word of words) assert.ok(flat.includes(word), `${word} survives at ${width}`);
		}
	});

	test("CJK glyphs keep their display width while wrapping", async () => {
		const form = await mountForm(radio("选择**数据库**并确认部署目标"));
		const lines = form.render(20);
		for (const line of lines) assert.ok(visibleWidth(line) <= 20, "CJK line stays inside the width");
		const flat = stripAnsi(lines.join("")).replace(/\s+/g, "");
		for (const glyph of "选择数据库并确认部署目标") assert.ok(flat.includes(glyph), `${glyph} is preserved`);
	});

	test("an unbreakable word breaks instead of clipping", async () => {
		const word = "Supercalifragilisticexpialidocious";
		const form = await mountForm(radio(word));
		const lines = form.render(20);
		for (const line of lines) assert.ok(visibleWidth(line) <= 20, "no clipping overflow");
		assert.ok(stripAnsi(lines.join("")).replace(/\s+/g, "").includes(word), "the whole word survives");
	});

	test("markdown chrome stays within rows - 1 on every width", async () => {
		const form = await mountForm(radio(), {
			rows: 24,
			title: "**Alpha beta gamma delta epsilon zeta**",
			description: "Let me **configure** the project before we start",
		});
		for (const width of [20, 30, 40, 52, 60, 80, 100, 120, 200]) {
			assert.ok(form.render(width).length <= 23, `frame exceeds 23 lines at ${width}`);
		}
	});

	test("a multi-line title is dropped whole, never partially", async () => {
		const form = await mountForm(radio("Pick one"), {
			rows: 8,
			title: "**Alpha beta gamma delta epsilon zeta**",
		});
		const screen = stripAnsi(form.screen(20));
		const shown = screen.includes("Alpha");
		assert.equal(shown, screen.includes("zeta"), "title is all-or-nothing");
	});

	test("too-narrow and non-positive widths still render a bounded frame", async () => {
		const form = await mountForm(radio("abc"), { rows: 80 });
		for (const width of [2, 1, 0, -1]) {
			const lines = form.render(width);
			assert.ok(lines.length > 0, `frame is non-empty at ${width}`);
			assert.ok(lines.length <= form.rows() - 1, `frame fits the terminal at ${width}`);
		}
		// With room for the rest of the panel, the plain fallback keeps the text.
		assert.ok(
			stripAnsi(form.render(2).join("")).replace(/\s+/g, "").includes("abc"),
			"plain fallback preserves the prompt in full",
		);
	});

	test("re-rendering at the same width is stable", async () => {
		const form = await mountForm(radio());
		assert.deepEqual(form.render(60), form.render(60));
	});
});

describe("regions that stay plain", () => {
	test("option labels keep their markdown source", async () => {
		const form = await mountForm([
			{
				id: "style",
				type: "radio",
				prompt: "Pick one",
				label: "Style",
				options: [{ value: "red", label: "**Red**", description: "`plain` description" }],
			},
		]);
		const screen = form.screen(80);
		assert.ok(screen.includes("**Red**"), "option label is literal");
		assert.ok(screen.includes("`plain` description"), "option description is literal");
	});

	test("the blocked message is the raw source text", () => {
		assert.equal(blockedMessage("**Project Setup**", []), "**Project Setup**");
		assert.equal(
			blockedMessage(undefined, [
				{
					id: "q",
					type: "radio",
					prompt: "**Pick** a color",
					label: "Style",
					options: [],
				},
			] as never),
			"**Pick** a color",
		);
	});

	test("the review tab keeps a typed answer literal", async () => {
		const form = await mountForm([
			{
				id: "a",
				type: "radio",
				prompt: "Pick one",
				label: "First",
				allowOther: true,
				options: [{ value: "x", label: "X" }],
			},
			{ id: "b", type: "radio", prompt: "Second", label: "Second", options: [{ value: "y", label: "Y" }] },
		]);
		// Down to Other, open the editor, type a markdown-looking answer, save it,
		// then move to the review tab.
		form.press(DOWN, ENTER);
		form.press("*", "*", "b", "o", "l", "d", "*", "*", ENTER);
		form.press(TAB, TAB);
		const screen = stripAnsi(form.screen(80));
		assert.ok(screen.includes("**bold**"), "review shows the answer as typed");
	});

	test("the required warning band stays literal", async () => {
		const form = await mountForm([
			{
				id: "a",
				type: "checkbox",
				prompt: "**Pick** at least one",
				label: "Checks",
				required: true,
				options: [{ value: "x", label: "X" }],
			},
		]);
		form.press(ENTER);
		const screen = stripAnsi(form.screen(80));
		assert.ok(screen.includes("Required: Checks"), "band names the label, not markdown");
	});
});
