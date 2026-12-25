import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { Agent, type AgentOptions, type CreateMessage } from "../src/agent/agent.ts";
import { Store } from "../src/conversation/store.ts";
import type { StaffEvent, StaffNotifier } from "../src/notify.ts";
import { betaMessage, profile, textBlock, toolUseBlock } from "./helpers.ts";

const options: AgentOptions = { model: "fake", effort: "low", maxTokens: 600, maxToolIterations: 4, historyMessages: 30, fallbacks: true };

function setup(responses: (Anthropic.Beta.BetaMessage | Error)[]) {
  const store = new Store(":memory:");
  store.upsertConversation("1", "Asha");
  const events: StaffEvent[] = [];
  const notifier: StaffNotifier = { notify: async (e) => void events.push(e) };
  const calls: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming[] = [];
  const createMessage: CreateMessage = async (params) => {
    calls.push(params);
    const next = responses.shift();
    if (!next) throw new Error("no more fake responses");
    if (next instanceof Error) throw next;
    return next;
  };
  const agent = new Agent({ createMessage, profile, store, notifier, options, sleep: async () => {} });
  return { agent, store, events, calls };
}

const input = { waId: "1", profileName: "Asha", userText: "hi, are you open?", history: [], firstTurnToday: true };

test("plain text reply with cached system prompt and strict tools", async () => {
  const { agent, calls } = setup([betaMessage([textBlock("Yes, until 1pm today.")])]);
  const r = await agent.runTurn(input);
  assert.equal(r.replyText, "Yes, until 1pm today.");
  assert.equal(r.usedFallback, false);
  assert.deepEqual(r.transcript, [{ role: "assistant", content: [{ type: "text", text: "Yes, until 1pm today." }] }]);
  const p = calls[0]!;
  assert.equal(p.model, "fake");
  assert.equal(p.max_tokens, 600);
  assert.deepEqual(p.output_config, { effort: "low" });
  assert.deepEqual(p.tool_choice, { type: "auto" });
  assert.equal(p.fallbacks, "default");
  assert.deepEqual(p.betas, ["server-side-fallback-2026-07-01"]);
  const system = p.system as Anthropic.Beta.BetaTextBlockParam[];
  assert.deepEqual(system[0]!.cache_control, { type: "ephemeral" });
  assert.equal(system[1]!.cache_control, undefined);
  for (const t of p.tools as Anthropic.Beta.BetaTool[]) {
    assert.equal(t.strict, true);
    assert.equal((t.input_schema as { additionalProperties?: boolean }).additionalProperties, false);
  }
  assert.deepEqual(p.messages, [{ role: "user", content: "hi, are you open?" }]);
});

test("REQ-LLM-005 tool loop: appointment request is recorded and results fed back", async () => {
  const tu = toolUseBlock("create_appointment_request", { patientName: "Asha", reason: "fever", preferredWindow: "tomorrow morning", callbackNumber: null, notes: null });
  const { agent, store, events, calls } = setup([
    betaMessage([textBlock("One moment."), tu], "tool_use"),
    betaMessage([textBlock("Done, the team will confirm the time here.")]),
  ]);
  const r = await agent.runTurn({ ...input, userText: "Asha, fever, tomorrow morning please" });
  assert.equal(r.replyText, "Done, the team will confirm the time here.");
  assert.deepEqual(r.usage.toolsCalled, ["create_appointment_request"]);
  assert.equal(r.usage.iterations, 2);
  assert.deepEqual(r.effects.appointmentRequestIds, [1]);
  assert.equal(store.listAppointmentRequests().length, 1);
  assert.equal(events[0]!.type, "appointment_request");
  // second call replays assistant content + a single tool_result user message
  const msgs = calls[1]!.messages;
  assert.equal(msgs.length, 3);
  assert.equal(msgs[1]!.role, "assistant");
  const results = msgs[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[];
  assert.equal(results[0]!.type, "tool_result");
  assert.equal(results[0]!.tool_use_id, tu.id);
  // transcript: assistant(tool_use) -> user(tool_result) -> assistant(text)
  assert.deepEqual(r.transcript.map((t) => t.role), ["assistant", "user", "assistant"]);
  assert.ok(!JSON.stringify(r.transcript).includes("thinking"));
});

test("REQ-SAFE-001 emergency: fixed reply, human mode, staff alerted, no second model call", async () => {
  const { agent, store, events, calls } = setup([betaMessage([toolUseBlock("flag_emergency", { summary: "chest pain" })], "tool_use")]);
  const r = await agent.runTurn({ ...input, userText: "my dad has chest pain and cant breathe" });
  assert.equal(r.replyText, profile.emergencyReply);
  assert.equal(r.effects.emergency, true);
  assert.equal(r.effects.handoff, true);
  assert.equal(calls.length, 1);
  assert.equal(store.getConversation("1")!.mode, "human");
  assert.equal(store.getConversation("1")!.emergency, true);
  assert.equal(events[0]!.type, "emergency");
  assert.equal(events[0]!.urgency, "high");
});

test("handoff without closing text uses the profile closing line", async () => {
  const { agent, store } = setup([
    betaMessage([toolUseBlock("request_human_handoff", { reason: "billing question", urgency: "normal" })], "tool_use"),
    betaMessage([]),
  ]);
  const r = await agent.runTurn({ ...input, userText: "I was overcharged" });
  assert.equal(r.replyText, profile.humanHandoffClosing);
  assert.equal(store.getConversation("1")!.mode, "human");
});

test("REQ-LLM-004 refusal: fallback reply and handoff", async () => {
  const { agent, store, events } = setup([betaMessage([], "refusal")]);
  const r = await agent.runTurn(input);
  assert.equal(r.replyText, profile.fallbackReply);
  assert.equal(r.usedFallback, true);
  assert.equal(store.getConversation("1")!.mode, "human");
  assert.equal(events[0]!.type, "handoff");
});

test("REQ-LLM-006 iteration cap falls back to the profile reply", async () => {
  const loop = () => betaMessage([toolUseBlock("request_human_handoff", { reason: "x", urgency: "low" })], "tool_use");
  const { agent, calls } = setup([loop(), loop(), loop(), loop(), loop()]);
  const r = await agent.runTurn(input);
  assert.equal(calls.length, 4);
  // handoff effect wins over the generic fallback
  assert.equal(r.replyText, profile.humanHandoffClosing);
});

test("REQ-LLM-007 retries once on rate limit, falls back on persistent failure", async () => {
  const rateLimited = new Anthropic.RateLimitError(429, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, "slow down", new Headers());
  const ok = setup([rateLimited, betaMessage([textBlock("fine")])]);
  assert.equal((await ok.agent.runTurn(input)).replyText, "fine");
  assert.equal(ok.calls.length, 2);

  const bad = setup([rateLimited, rateLimited]);
  const r = await bad.agent.runTurn(input);
  assert.equal(r.replyText, profile.fallbackReply);
  assert.equal(r.usedFallback, true);

  const badRequest = new Anthropic.BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message: "nope" } }, "nope", new Headers());
  const noRetry = setup([badRequest, betaMessage([textBlock("never")])]);
  assert.equal((await noRetry.agent.runTurn(input)).replyText, profile.fallbackReply);
  assert.equal(noRetry.calls.length, 1);
});

test("history is replayed and leading assistant rows are dropped", async () => {
  const { agent, store, calls } = setup([betaMessage([textBlock("ok")])]);
  store.addAssistantMessage("1", [{ type: "text", text: "orphan" }]);
  store.addUserMessage("1", "earlier");
  store.claimPendingUserMessages("1");
  store.addAssistantMessage("1", [{ type: "text", text: "reply" }]);
  const history = store.getHistory("1", 30);
  await agent.runTurn({ ...input, history });
  assert.deepEqual(calls[0]!.messages, [
    { role: "user", content: "earlier" },
    { role: "assistant", content: [{ type: "text", text: "reply" }] },
    { role: "user", content: "hi, are you open?" },
  ]);
});
