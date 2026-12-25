import { test } from "node:test";
import assert from "node:assert/strict";
import { activeModel, createNoneCreateMessage, createProviderCreateMessage, providerLabel } from "../src/agent/providers/index.ts";
import { loadEnv } from "../src/config.ts";
import "./helpers.ts";

const base = { WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_VERIFY_TOKEN: "v", META_APP_SECRET: "s" };

test("REQ-LLM-015 LLM_PROVIDER=none boots without credentials and answers with the fallback text", async () => {
  const env = loadEnv({ ...base, LLM_PROVIDER: "none" });
  assert.equal(env.llmProvider, "none");
  assert.equal(activeModel(env), "none");
  assert.match(providerLabel(env), /none/);
  const create = createProviderCreateMessage(env, { fallbackText: "Sorry, try again later." });
  const msg = await create({ model: "x", max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
  assert.equal(msg.stop_reason, "end_turn");
  assert.deepEqual(msg.content.map((b) => (b.type === "text" ? b.text : b.type)), ["Sorry, try again later."]);
  const empty = await createNoneCreateMessage("")({ model: "x", max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
  assert.equal(empty.content.length, 0);
});

test("LLM_PROVIDER rejects unknown values", () => {
  assert.throws(() => loadEnv({ ...base, LLM_PROVIDER: "magic" }), /LLM_PROVIDER must be anthropic, openai-compatible or none/);
});
