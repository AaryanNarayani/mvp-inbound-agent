import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import {
  createOpenAICompatibleCreateMessage,
  fromChatCompletionsResponse,
  retryAfterMs,
  toChatCompletionsRequest,
  OpenAICompatibleError,
  type ChatResponse,
} from "../src/agent/providers/openai-compatible.ts";
import { Agent } from "../src/agent/agent.ts";
import { TOOL_DEFINITIONS } from "../src/agent/tools.ts";
import { Store } from "../src/conversation/store.ts";
import type { StaffEvent, StaffNotifier } from "../src/notify.ts";
import { profile } from "./helpers.ts";
import { loadEnv } from "../src/config.ts";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

const baseParams: Params = {
  model: "claude-opus-5-5",
  max_tokens: 600,
  system: [
    { type: "text", text: "STABLE", cache_control: { type: "ephemeral" } },
    { type: "text", text: "VOLATILE" },
  ],
  messages: [
    { role: "user", content: "hi" },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "", signature: "x" } as unknown as Anthropic.Beta.BetaContentBlockParam,
        { type: "text", text: "One moment." },
        { type: "tool_use", id: "call_1", name: "request_human_handoff", input: { reason: "r", urgency: "low" } },
      ],
    },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: '{"ok":true}' }] },
    { role: "assistant", content: "Done." },
    { role: "user", content: [{ type: "text", text: "thanks" }, { type: "text", text: "bye" }] },
  ],
  tools: TOOL_DEFINITIONS,
  tool_choice: { type: "auto" },
  output_config: { effort: "low" },
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
} as Params;

test("REQ-LLM-011 request mapping: system, history, tools; unknown fields dropped", () => {
  const req = toChatCompletionsRequest(baseParams, { model: "openai/gpt-oss-120b" });
  assert.equal(req.model, "openai/gpt-oss-120b");
  assert.equal(req.temperature, 0.3);
  assert.equal(req.max_tokens, 600);
  assert.equal(req.stream, false);
  assert.deepEqual(req.messages, [
    { role: "system", content: "STABLE\n\nVOLATILE" },
    { role: "user", content: "hi" },
    {
      role: "assistant",
      content: "One moment.",
      tool_calls: [{ id: "call_1", type: "function", function: { name: "request_human_handoff", arguments: '{"reason":"r","urgency":"low"}' } }],
    },
    { role: "tool", tool_call_id: "call_1", content: '{"ok":true}' },
    { role: "assistant", content: "Done." },
    { role: "user", content: "thanks\nbye" },
  ]);
  assert.equal(req.tools!.length, TOOL_DEFINITIONS.length);
  assert.deepEqual(req.tools![0], {
    type: "function",
    function: { name: "create_appointment_request", description: TOOL_DEFINITIONS[0]!.description, parameters: TOOL_DEFINITIONS[0]!.input_schema },
  });
  assert.equal(req.tool_choice, "auto");
  const json = JSON.stringify(req);
  for (const forbidden of ["betas", "fallbacks", "output_config", "cache_control", "thinking", "strict"]) {
    assert.ok(!json.includes(`"${forbidden}"`), `${forbidden} must not be sent`);
  }
});

test("assistant tool-call-only turns omit content; string system prompt works", () => {
  const req = toChatCompletionsRequest({
    model: "m",
    max_tokens: 10,
    system: "SYS",
    messages: [
      { role: "user", content: "x" },
      { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "flag_emergency", input: { summary: "s" } }] },
    ],
  });
  assert.deepEqual(req.messages[0], { role: "system", content: "SYS" });
  const a = req.messages[2] as { role: string; content?: string; tool_calls?: unknown[] };
  assert.equal(a.role, "assistant");
  assert.ok(!("content" in a));
  assert.equal(a.tool_calls!.length, 1);
  assert.equal(req.tools, undefined);
});

test("REQ-LLM-012 response mapping: text, tool calls, length, usage, bad JSON", () => {
  const text = fromChatCompletionsResponse(
    { id: "chatcmpl-1", model: "gpt-oss-120b", choices: [{ finish_reason: "stop", message: { role: "assistant", content: "Hello." } }], usage: { prompt_tokens: 12, completion_tokens: 3 } },
    "fallback-model",
  );
  assert.equal(text.stop_reason, "end_turn");
  assert.equal(text.model, "gpt-oss-120b");
  assert.deepEqual(text.content.map((b) => b.type), ["text"]);
  assert.equal(text.usage.input_tokens, 12);
  assert.equal(text.usage.output_tokens, 3);
  assert.equal(text.usage.cache_read_input_tokens, 0);

  const tools = fromChatCompletionsResponse(
    {
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: "call_a", type: "function", function: { name: "create_appointment_request", arguments: '{"patientName":"Asha"}' } },
              { type: "function", function: { name: "flag_emergency", arguments: "{not json" } },
            ],
          },
        },
      ],
    },
    "m",
  );
  assert.equal(tools.stop_reason, "tool_use");
  assert.equal(tools.model, "m");
  const [a, b] = tools.content as Anthropic.Beta.BetaToolUseBlock[];
  assert.equal(a!.id, "call_a");
  assert.deepEqual(a!.input, { patientName: "Asha" });
  assert.ok(b!.id.startsWith("call_1_"), "missing id gets a generated one");
  assert.deepEqual(b!.input, {}, "invalid JSON arguments -> empty input");

  const long = fromChatCompletionsResponse({ choices: [{ finish_reason: "length", message: { content: [{ type: "text", text: "part" }] } }] }, "m");
  assert.equal(long.stop_reason, "max_tokens");
  assert.equal((long.content[0] as Anthropic.Beta.BetaTextBlock).text, "part");
});

test("retryAfterMs parses seconds and dates with a cap", () => {
  assert.equal(retryAfterMs(null), 2000);
  assert.equal(retryAfterMs("3"), 3000);
  assert.equal(retryAfterMs("120"), 30000);
  assert.equal(retryAfterMs("garbage"), 2000);
  const soon = new Date(Date.now() + 5000).toUTCString();
  const ms = retryAfterMs(soon);
  assert.ok(ms > 3000 && ms <= 5000);
});

function fakeFetch(responses: { status: number; body: unknown; headers?: Record<string, string> }[]) {
  const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: init?.headers as Record<string, string> });
    const next = responses.shift();
    if (!next) throw new Error("no more fake responses");
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { "Content-Type": "application/json", ...(next.headers ?? {}) } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const chat = (message: NonNullable<ChatResponse["choices"]>[number]["message"], finish = "stop"): ChatResponse => ({
  id: "chatcmpl-x",
  choices: [{ finish_reason: finish, message }],
  usage: { prompt_tokens: 50, completion_tokens: 10 },
});

test("REQ-LLM-013 transport: auth header, url, 429 retry with Retry-After, non-retryable 400 throws", async () => {
  const sleeps: number[] = [];
  const ok = chat({ role: "assistant", content: "fine" });
  const f = fakeFetch([{ status: 429, body: { error: { message: "slow" } }, headers: { "retry-after": "1" } }, { status: 200, body: ok }]);
  const create = createOpenAICompatibleCreateMessage({ baseUrl: "https://api.groq.com/openai/v1/", apiKey: "gsk_x", model: "openai/gpt-oss-120b", fetchImpl: f.fetchImpl, sleep: async (ms) => void sleeps.push(ms) });
  const msg = await create({ model: "ignored", max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
  assert.equal((msg.content[0] as Anthropic.Beta.BetaTextBlock).text, "fine");
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0]!.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(f.calls[0]!.headers.Authorization, "Bearer gsk_x");
  assert.equal((f.calls[0]!.body as { model: string }).model, "openai/gpt-oss-120b");
  assert.deepEqual(sleeps, [1000]);

  const bad = fakeFetch([{ status: 400, body: { error: { message: "bad request" } } }, { status: 200, body: ok }]);
  const create2 = createOpenAICompatibleCreateMessage({ baseUrl: "https://x.example/v1", apiKey: "k", model: "m", fetchImpl: bad.fetchImpl, sleep: async () => {} });
  await assert.rejects(create2({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }), (e: unknown) => e instanceof OpenAICompatibleError && e.status === 400);
  assert.equal(bad.calls.length, 1);

  const twice = fakeFetch([{ status: 503, body: {} }, { status: 503, body: {} }]);
  const create3 = createOpenAICompatibleCreateMessage({ baseUrl: "https://x.example/v1", apiKey: "k", model: "m", fetchImpl: twice.fetchImpl, sleep: async () => {} });
  await assert.rejects(create3({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }), (e: unknown) => e instanceof OpenAICompatibleError && e.status === 503);
  assert.equal(twice.calls.length, 2);

  const extra = fakeFetch([{ status: 200, body: ok }]);
  const create4 = createOpenAICompatibleCreateMessage({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "k", model: "m", fetchImpl: extra.fetchImpl, extraBody: { provider: { data_collection: "deny" } } });
  await create4({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
  assert.deepEqual((extra.calls[0]!.body as { provider: unknown }).provider, { data_collection: "deny" });
});

test("end to end: the Agent tool loop works through the OpenAI-compatible provider", async () => {
  const store = new Store(":memory:");
  store.upsertConversation("1", "Asha");
  const events: StaffEvent[] = [];
  const notifier: StaffNotifier = { notify: async (e) => void events.push(e) };
  const f = fakeFetch([
    { status: 429, body: {}, headers: { "retry-after": "0" } },
    {
      status: 200,
      body: chat(
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: "call_appt",
              type: "function",
              function: {
                name: "create_appointment_request",
                arguments: JSON.stringify({ patientName: "Asha", reason: "fever", preferredWindow: "tomorrow morning", callbackNumber: null, notes: null }),
              },
            },
          ],
        },
        "tool_calls",
      ),
    },
    { status: 200, body: chat({ role: "assistant", content: "Noted, the team will confirm the time here." }) },
  ]);
  const createMessage = createOpenAICompatibleCreateMessage({ baseUrl: "https://api.groq.com/openai/v1", apiKey: "k", model: "openai/gpt-oss-120b", fetchImpl: f.fetchImpl, sleep: async () => {} });
  const agent = new Agent({
    createMessage,
    profile,
    store,
    notifier,
    options: { model: "openai/gpt-oss-120b", effort: "low", maxTokens: 600, maxToolIterations: 4, historyMessages: 30, fallbacks: true },
    sleep: async () => {},
  });
  const r = await agent.runTurn({ waId: "1", profileName: "Asha", userText: "Asha here, fever, tomorrow morning", history: [], firstTurnToday: true });
  assert.equal(r.replyText, "Noted, the team will confirm the time here.");
  assert.deepEqual(r.usage.toolsCalled, ["create_appointment_request"]);
  assert.equal(r.usage.inputTokens, 100);
  assert.equal(store.listAppointmentRequests().length, 1);
  assert.equal(events[0]!.type, "appointment_request");
  assert.equal(f.calls.length, 3);
  // third request replays the tool call and its result in OpenAI shape
  const msgs = (f.calls[2]!.body as { messages: { role: string; tool_call_id?: string; tool_calls?: { id: string }[] }[] }).messages;
  assert.equal(msgs[2]!.role, "assistant");
  assert.equal(msgs[2]!.tool_calls![0]!.id, "call_appt");
  assert.equal(msgs[3]!.role, "tool");
  assert.equal(msgs[3]!.tool_call_id, "call_appt");
  assert.deepEqual(r.transcript.map((t) => t.role), ["assistant", "user", "assistant"]);
  store.close();
});

test("provider failure falls back to the profile reply without looping", async () => {
  const store = new Store(":memory:");
  store.upsertConversation("1");
  const f = fakeFetch([{ status: 500, body: {} }, { status: 500, body: {} }]);
  const createMessage = createOpenAICompatibleCreateMessage({ baseUrl: "https://x.example/v1", apiKey: "k", model: "m", fetchImpl: f.fetchImpl, sleep: async () => {} });
  const agent = new Agent({
    createMessage,
    profile,
    store,
    notifier: { notify: async () => {} },
    options: { model: "m", effort: "low", maxTokens: 600, maxToolIterations: 4, historyMessages: 30, fallbacks: false },
    sleep: async () => {},
  });
  const r = await agent.runTurn({ waId: "1", userText: "hi", history: [], firstTurnToday: true });
  assert.equal(r.replyText, profile.fallbackReply);
  assert.equal(r.usedFallback, true);
  assert.equal(f.calls.length, 2);
  store.close();
});

test("REQ-LLM-010 config validation for the openai-compatible provider", () => {
  const base = { WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "p", WHATSAPP_VERIFY_TOKEN: "v", META_APP_SECRET: "s" };
  assert.equal(loadEnv(base).llmProvider, "anthropic");
  assert.throws(() => loadEnv({ ...base, LLM_PROVIDER: "openai-compatible" }), /LLM_BASE_URL, LLM_API_KEY, LLM_MODEL/);
  assert.throws(() => loadEnv({ ...base, LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "nope", LLM_API_KEY: "k", LLM_MODEL: "m" }), /valid URL/);
  assert.throws(() => loadEnv({ ...base, LLM_PROVIDER: "other" }), /LLM_PROVIDER/);
  const env = loadEnv({ ...base, LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "https://api.groq.com/openai/v1", LLM_API_KEY: "k", LLM_MODEL: "openai/gpt-oss-120b" });
  assert.equal(env.llmModel, "openai/gpt-oss-120b");
});
