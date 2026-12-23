import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/conversation/store.ts";
import "./helpers.ts";

test("REQ-CONV-001 dedupes wamids", () => {
  const s = new Store(":memory:");
  assert.equal(s.recordInboundWamid("wamid.1"), true);
  assert.equal(s.recordInboundWamid("wamid.1"), false);
  assert.equal(s.recordInboundWamid("wamid.2"), true);
  s.close();
});

test("REQ-CONV-004 claims pending messages atomically and in order", () => {
  const s = new Store(":memory:");
  s.upsertConversation("1", "Asha");
  s.addUserMessage("1", "b", { createdAt: 200 });
  s.addUserMessage("1", "a", { createdAt: 100 });
  s.addUserMessage("2", "other", { createdAt: 100 });
  const batch = s.claimPendingUserMessages("1");
  assert.deepEqual(batch.map((m) => m.content), ["a", "b"]);
  assert.deepEqual(s.claimPendingUserMessages("1"), []);
  assert.deepEqual(s.conversationsWithPending(), ["2"]);
  s.close();
});

test("REQ-CONV-015 history window excludes the current batch and is oldest-first", () => {
  const s = new Store(":memory:");
  s.upsertConversation("1");
  for (let i = 0; i < 10; i++) {
    const id = s.addUserMessage("1", `u${i}`);
    s.claimPendingUserMessages("1");
    s.addAssistantMessage("1", [{ type: "text", text: `a${i}` }]);
    void id;
  }
  const current = s.addUserMessage("1", "now");
  const batch = s.claimPendingUserMessages("1");
  const history = s.getHistory("1", 4, batch.map((m) => m.id));
  assert.equal(history.length, 4);
  assert.deepEqual(
    history.map((m) => (typeof m.content === "string" ? m.content : (m.content[0] as { text: string }).text)),
    ["u8", "a8", "u9", "a9"],
  );
  assert.ok(!history.some((m) => m.id === current));
  s.close();
});

test("REQ-CONV-008/011 mode changes and handoff TTL", () => {
  let now = 1_000_000;
  const s = new Store(":memory:", () => now);
  s.upsertConversation("1");
  assert.equal(s.getConversation("1")!.mode, "bot");
  s.setMode("1", "human", "needs a person");
  assert.equal(s.getConversation("1")!.mode, "human");
  assert.equal(s.getConversation("1")!.handoffReason, "needs a person");

  now += 1000;
  assert.equal(s.expireHandoffIfIdle("1", 3600_000)!.mode, "human", "still inside TTL");
  now += 3600_000;
  assert.equal(s.expireHandoffIfIdle("1", 3600_000)!.mode, "bot", "reverted after TTL");
  assert.equal(s.getConversation("1")!.handoffReason, null);

  s.setMode("1", "human", "EMERGENCY", true);
  assert.equal(s.getConversation("1")!.emergency, true);
  s.setMode("1", "bot");
  assert.equal(s.getConversation("1")!.emergency, false);
  s.close();
});

test("upsert keeps an existing profile name when a later webhook omits it", () => {
  const s = new Store(":memory:");
  s.upsertConversation("1", "Asha");
  s.upsertConversation("1");
  assert.equal(s.getConversation("1")!.profileName, "Asha");
  s.close();
});

test("appointment requests and transcripts", () => {
  const s = new Store(":memory:");
  s.upsertConversation("1");
  s.addUserMessage("1", "need an appointment");
  s.claimPendingUserMessages("1");
  s.addAssistantMessage("1", [{ type: "text", text: "Sure, what day?" }]);
  const id = s.createAppointmentRequest({ waId: "1", patientName: "Asha", reason: "fever", preferredWindow: "tomorrow am" });
  assert.equal(id, 1);
  assert.equal(s.listAppointmentRequests().length, 1);
  assert.deepEqual(s.recentTranscript("1", 5), ["Patient: need an appointment", "Bot: Sure, what day?"]);
  s.close();
});
