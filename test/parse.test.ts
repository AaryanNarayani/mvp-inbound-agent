import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWebhook } from "../src/whatsapp/parse.ts";
import { textMessage, webhookPayload } from "./helpers.ts";

test("REQ-WH-004/005 parses text messages with profile name", () => {
  const parsed = parseWebhook(webhookPayload([textMessage("hello", "919999999999", "wamid.1")]), "PNID");
  assert.equal(parsed.messages.length, 1);
  const m = parsed.messages[0]!;
  assert.equal(m.kind, "text");
  assert.equal(m.text, "hello");
  assert.equal(m.from, "919999999999");
  assert.equal(m.profileName, "Asha");
  assert.equal(m.wamid, "wamid.1");
  assert.equal(m.phoneNumberId, "PNID");
  assert.equal(typeof m.timestamp, "number");
});

test("REQ-WH-005 non-text types become unsupported; interactive replies become text", () => {
  const image = { id: "wamid.img", from: "1", timestamp: "1", type: "image", image: { id: "x" } };
  const audio = { id: "wamid.aud", from: "1", timestamp: "2", type: "audio" };
  const button = { id: "wamid.btn", from: "1", timestamp: "3", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "y", title: "Yes" } } };
  const parsed = parseWebhook(webhookPayload([image, audio, button]), "PNID");
  assert.deepEqual(parsed.messages.map((m) => [m.kind, m.rawType, m.text]), [
    ["unsupported", "image", undefined],
    ["unsupported", "audio", undefined],
    ["text", "interactive", "Yes"],
  ]);
});

test("REQ-WH-006 statuses are returned separately and never as messages", () => {
  const parsed = parseWebhook(webhookPayload([], { statuses: [{ id: "wamid.out", status: "delivered", timestamp: "5", recipient_id: "1" }] }), "PNID");
  assert.equal(parsed.messages.length, 0);
  assert.equal(parsed.statuses.length, 1);
  assert.equal(parsed.statuses[0]!.status, "delivered");
});

test("REQ-WH-007 messages for another phone number id are ignored", () => {
  const parsed = parseWebhook(webhookPayload([textMessage("hi")], { phoneNumberId: "OTHER" }), "PNID");
  assert.equal(parsed.messages.length, 0);
});

test("REQ-WH-004 unknown objects and garbage are ignored without throwing", () => {
  assert.deepEqual(parseWebhook({ object: "page" }), { messages: [], statuses: [] });
  assert.deepEqual(parseWebhook(null), { messages: [], statuses: [] });
  assert.deepEqual(parseWebhook("nope"), { messages: [], statuses: [] });
  assert.deepEqual(parseWebhook({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "other", value: {} }] }] }), { messages: [], statuses: [] });
});

test("REQ-CONV-002 messages are ordered by timestamp", () => {
  const a = { ...textMessage("second"), timestamp: "200" };
  const b = { ...textMessage("first"), timestamp: "100" };
  const parsed = parseWebhook(webhookPayload([a, b]), "PNID");
  assert.deepEqual(parsed.messages.map((m) => m.text), ["first", "second"]);
});
