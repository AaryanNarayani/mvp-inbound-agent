import { test } from "node:test";
import assert from "node:assert/strict";
import { Pipeline } from "../src/pipeline.ts";
import { Store } from "../src/conversation/store.ts";
import { DryRunClient } from "../src/whatsapp/client.ts";
import type { TurnInput, TurnResult } from "../src/agent/agent.ts";
import { inbound, profile } from "./helpers.ts";

function fakeTurn(replyText: string, extra: Partial<TurnResult> = {}): TurnResult {
  return {
    replyText,
    effects: { handoff: false, emergency: false, appointmentRequestIds: [] },
    transcript: [{ role: "assistant", content: [{ type: "text", text: replyText }] }],
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, iterations: 1, toolsCalled: [], latencyMs: 1 },
    usedFallback: false,
    ...extra,
  };
}

function setup(reply: (input: TurnInput) => TurnResult | Promise<TurnResult> = () => fakeTurn("Reply.")) {
  const store = new Store(":memory:");
  const whatsapp = new DryRunClient();
  const turns: TurnInput[] = [];
  const agent = {
    runTurn: async (input: TurnInput) => {
      turns.push(input);
      return reply(input);
    },
  };
  const pipeline = new Pipeline({
    store,
    whatsapp,
    agent,
    profile,
    historyMessages: 30,
    options: { coalesceMs: 20, coalesceMaxMs: 200, handoffTtlMs: 3600_000, staffNumbers: ["910000000001"], unsupportedReplyGapMs: 60_000 },
  });
  return { store, whatsapp, agent, pipeline, turns };
}

const P = "919999999999";

test("REQ-CONV-004/006 a burst of three messages yields one turn and one reply", async () => {
  const { pipeline, whatsapp, turns, store } = setup();
  pipeline.ingest([inbound(P, "hi", { profileName: "Asha" })]);
  pipeline.ingest([inbound(P, "i need an appointment")]);
  pipeline.ingest([inbound(P, "for tomorrow")]);
  await pipeline.idle(P);
  assert.equal(turns.length, 1);
  assert.equal(turns[0]!.userText, "hi\ni need an appointment\nfor tomorrow");
  assert.equal(turns[0]!.profileName, "Asha");
  assert.equal(turns[0]!.firstTurnToday, true);
  assert.deepEqual(whatsapp.sent, [{ to: P, body: "Reply." }]);
  const history = store.getHistory(P, 30);
  assert.deepEqual(history.map((m) => m.role), ["user", "user", "user", "assistant"]);
  assert.equal(history[3]!.wamid, "wamid.dryrun.1");
});

test("REQ-CONV-001 duplicate webhook deliveries are dropped", async () => {
  const { pipeline, turns } = setup();
  const m = inbound(P, "hello");
  pipeline.ingest([m]);
  pipeline.ingest([m]);
  await pipeline.idle(P);
  assert.equal(turns.length, 1);
  assert.equal(turns[0]!.userText, "hello");
});

test("REQ-CONV-005 messages during a turn start a second turn with only the new text", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { pipeline, turns, whatsapp } = setup(async (input) => {
    if (turns.length === 1) await gate;
    return fakeTurn(`re: ${input.userText}`);
  });
  pipeline.ingest([inbound(P, "first")]);
  await new Promise((r) => setTimeout(r, 40)); // inside the first turn
  pipeline.ingest([inbound(P, "second")]);
  release();
  await pipeline.idle(P);
  assert.deepEqual(turns.map((t) => t.userText), ["first", "second"]);
  assert.deepEqual(whatsapp.sent.map((s) => s.body), ["re: first", "re: second"]);
  // the second turn sees the first exchange as history
  assert.equal(turns[1]!.history.length, 2);
  assert.equal(turns[1]!.firstTurnToday, false);
});

test("REQ-CONV-009 human mode stores messages and stays silent", async () => {
  const { pipeline, store, turns, whatsapp } = setup();
  store.upsertConversation(P);
  store.setMode(P, "human", "staff");
  pipeline.ingest([inbound(P, "anyone there?")]);
  await pipeline.idle(P);
  assert.equal(turns.length, 0);
  assert.equal(whatsapp.sent.length, 0);
  assert.equal(store.getHistory(P, 10).length, 1);
});

test("REQ-CONV-013 media-only bursts get the canned reply, rate limited", async () => {
  const { pipeline, turns, whatsapp } = setup();
  pipeline.ingest([inbound(P, "", { kind: "unsupported", rawType: "image", text: undefined })]);
  await pipeline.idle(P);
  pipeline.ingest([inbound(P, "", { kind: "unsupported", rawType: "audio", text: undefined })]);
  await pipeline.idle(P);
  assert.equal(turns.length, 0);
  assert.deepEqual(whatsapp.sent, [{ to: P, body: profile.unsupportedMediaReply }]);
});

test("REQ-CONV-014 mixed bursts tell the model about unseen media", async () => {
  const { pipeline, turns } = setup();
  pipeline.ingest([inbound(P, "is this rash serious?"), inbound(P, "", { kind: "unsupported", rawType: "image", text: undefined })]);
  await pipeline.idle(P);
  assert.equal(turns[0]!.userText, "is this rash serious?\n[patient sent a image message which I cannot see]");
});

test("REQ-CONV-012 staff commands pause, resume and report status", async () => {
  const STAFF = "910000000001";
  const { pipeline, store, whatsapp, turns } = setup();
  pipeline.ingest([inbound(P, "hi")]);
  await pipeline.idle(P);
  assert.equal(turns.length, 1);

  pipeline.ingest([inbound(STAFF, `#pause ${P}`)]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.getConversation(P)!.mode, "human");
  pipeline.ingest([inbound(STAFF, `#status +${P}`)]);
  await new Promise((r) => setTimeout(r, 10));
  pipeline.ingest([inbound(STAFF, `#resume ${P}`)]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.getConversation(P)!.mode, "bot");
  pipeline.ingest([inbound(STAFF, "#resume 123456789")]);
  await new Promise((r) => setTimeout(r, 10));

  const staffReplies = whatsapp.sent.filter((s) => s.to === STAFF).map((s) => s.body);
  assert.equal(staffReplies.length, 4);
  assert.ok(staffReplies[0]!.startsWith(`Paused ${P}`));
  assert.ok(staffReplies[1]!.includes("human mode"));
  assert.equal(staffReplies[2], `Resumed ${P}.`);
  assert.ok(staffReplies[3]!.startsWith("No conversation found"));
  // staff numbers sending ordinary text are treated as patients
  pipeline.ingest([inbound(STAFF, "hello, I'd like to book")]);
  await pipeline.idle(STAFF);
  assert.equal(turns.length, 2);
});

test("tool traffic is persisted and the final text gets the outbound wamid", async () => {
  const { pipeline, store } = setup(() =>
    fakeTurn("Recorded.", {
      transcript: [
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "create_appointment_request", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] },
        { role: "assistant", content: [{ type: "text", text: "Recorded." }] },
      ],
    }),
  );
  pipeline.ingest([inbound(P, "book me")]);
  await pipeline.idle(P);
  const h = store.getHistory(P, 30);
  assert.deepEqual(h.map((m) => [m.role, m.kind]), [["user", "text"], ["assistant", "text"], ["user", "tool"], ["assistant", "text"]]);
  assert.equal(h[3]!.wamid, "wamid.dryrun.1");
});

test("agent exceptions produce the fallback reply instead of silence", async () => {
  const { pipeline, whatsapp } = setup(() => {
    throw new Error("boom");
  });
  pipeline.ingest([inbound(P, "hi")]);
  await pipeline.idle(P);
  assert.deepEqual(whatsapp.sent.map((s) => s.body), [profile.fallbackReply]);
});

test("reply formatting is applied before sending", async () => {
  const { pipeline, whatsapp } = setup(() => fakeTurn("**Hours**\n- Mon 9-5"));
  pipeline.ingest([inbound(P, "hours?")]);
  await pipeline.idle(P);
  assert.equal(whatsapp.sent[0]!.body, "*Hours*\n• Mon 9-5");
});

test("recoverOnBoot re-flushes unprocessed messages", async () => {
  const { pipeline, store, turns } = setup();
  store.upsertConversation(P);
  store.addUserMessage(P, "left over");
  assert.equal(pipeline.recoverOnBoot(), 1);
  await pipeline.idle(P);
  assert.equal(turns[0]!.userText, "left over");
});
