import { test } from "node:test";
import assert from "node:assert/strict";
import { clampLength, toWhatsAppText, wordCount } from "../src/agent/format.ts";
import "./helpers.ts";

test("REQ-TONE-003 markdown is converted to WhatsApp formatting", () => {
  const input = "## Hours\n\nWe are open **9 to 5**.\n\n- Monday\n- Tuesday\n1. First\n2) Second\n\nSee [our site](https://x.example/a).\n\n```\ncode\n```";
  const out = toWhatsAppText(input);
  assert.equal(out, "*Hours*\n\nWe are open *9 to 5*.\n\n• Monday\n• Tuesday\n• First\n• Second\n\nSee our site (https://x.example/a).\n\ncode");
});

test("tables are flattened and blank lines collapsed", () => {
  const out = toWhatsAppText("| Day | Hours |\n|---|---|\n| Mon | 9-5 |\n\n\n\nBye");
  assert.equal(out, "Day  Hours\nMon  9-5\n\nBye");
});

test("single-star emphasis and plain text are untouched", () => {
  assert.equal(toWhatsAppText("We open at *9am* tomorrow."), "We open at *9am* tomorrow.");
  assert.equal(toWhatsAppText("Yes, Dr. Rao is in on Monday."), "Yes, Dr. Rao is in on Monday.");
});

test("REQ-OUT-005 clampLength cuts at a sentence boundary with an ellipsis", () => {
  const text = "First sentence here. Second sentence here. Third sentence here.";
  const out = clampLength(text, 50);
  assert.ok(out.length <= 50);
  assert.ok(out.endsWith("…"));
  assert.equal(out, "First sentence here. Second sentence here.…");
  assert.equal(clampLength("short", 50), "short");
});

test("wordCount", () => {
  assert.equal(wordCount(""), 0);
  assert.equal(wordCount("  one two   three "), 3);
});
