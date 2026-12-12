import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { normalize, type NormalizedQuestion, type Question } from "../schema.js";
import { AnswerStore } from "../state.js";

/** Build a normalized store from terse question literals. */
function store(...qs: Question[]): { s: AnswerStore; q: NormalizedQuestion[] } {
	const normalized = normalize(qs);
	return { s: new AnswerStore(normalized), q: normalized };
}

describe("text defaults and the answer rule", () => {
	test("a whitespace-only default reads as unanswered", () => {
		const { s, q } = store({ id: "t", type: "text", prompt: "Notes", label: "Notes", default: "   " });
		assert.equal(s.isAnswered(q[0]), false, "whitespace must not satisfy a required text question");
		assert.deepEqual(s.missingLabels(), ["Notes"]);
		assert.equal(s.allRequiredAnswered(), false);
	});

	test("a padded default is trimmed and counts as answered", () => {
		const { s, q } = store({ id: "t", type: "text", prompt: "Notes", label: "Notes", default: " Bob " });
		assert.equal(s.isAnswered(q[0]), true);
		assert.equal(s.getText("t"), "Bob", "the default must obey the same trim rule as typed input");
		assert.equal(s.allRequiredAnswered(), true);
	});

	test("typed whitespace still counts as unanswered", () => {
		const { s, q } = store({ id: "t", type: "text", prompt: "Notes", label: "Notes" });
		s.setText("t", "   ");
		assert.equal(s.isAnswered(q[0]), false);
		assert.deepEqual(s.missingLabels(), ["Notes"]);
	});

	test("a non-required question never blocks submission", () => {
		const { s } = store({ id: "t", type: "text", prompt: "Notes", label: "Notes", required: false });
		assert.equal(s.allRequiredAnswered(), true);
		assert.deepEqual(s.missingLabels(), []);
	});

	test("a blank Other entry counts as an answer on a checkbox question", () => {
		const { s, q } = store({
			id: "c",
			type: "checkbox",
			prompt: "Pick",
			label: "Pick",
			options: [{ value: "x", label: "X" }],
		});
		assert.equal(s.isAnswered(q[0]), false, "sanity: an empty checkbox is unanswered");
		s.setCustom("c", ""); // the blank-Other path records a rephrase sentinel
		assert.equal(s.isAnswered(q[0]), true, "an Other entry is an answer even when blank");
		assert.deepEqual(s.missingLabels(), []);
	});
});
