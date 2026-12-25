import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createWebhookServer } from "../src/server.ts";
import { createAdminApi, type AdminApiOptions } from "../src/admin/api.ts";
import { AgentEvents } from "../src/admin/events.ts";
import { Store } from "../src/conversation/store.ts";
import { DryRunClient } from "../src/whatsapp/client.ts";
import { dayBounds, localDay } from "../src/admin/day.ts";
import { profile } from "./helpers.ts";

const TOKEN = "test-token-123";
const P1 = "919999999999";
const P2 = "918888888888";

interface Ctx {
  base: string;
  store: Store;
  whatsapp: DryRunClient;
  events: AgentEvents;
  nowMs: () => number;
  setNow: (ms: number) => void;
  close: () => Promise<void>;
}

async function boot(overrides: Partial<AdminApiOptions> = {}): Promise<Ctx> {
  let current = Date.now();
  const nowMs = () => current;
  const store = new Store(":memory:", nowMs);
  const events = new AgentEvents();
  store.setEvents(events);
  const whatsapp = new DryRunClient();
  const admin = createAdminApi({
    token: TOKEN,
    corsOrigins: ["http://dash.test"],
    store,
    whatsapp,
    events,
    profile,
    agentId: "test-agent",
    agentName: "Test Agent",
    phoneNumberId: "PNID",
    model: "fake-model",
    provider: "fake-provider",
    now: nowMs,
    heartbeatMs: 50,
    healthEventMs: 100_000,
    ...overrides,
  });
  const server = createWebhookServer({ verifyToken: "v", appSecret: "s", expectedPhoneNumberId: "PNID", onInbound: () => {}, admin });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    store,
    whatsapp,
    events,
    nowMs,
    setNow: (ms) => (current = ms),
    close: async () => {
      admin.close();
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    },
  };
}

function api(ctx: Ctx, path: string, init: RequestInit = {}, token: string | null = TOKEN) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.body) headers["Content-Type"] = "application/json";
  return fetch(`${ctx.base}${path}`, { ...init, headers });
}

/** Seeds two conversations, a handoff, a request, a fallback event. */
function seed(ctx: Ctx) {
  const { store } = ctx;
  store.upsertConversation(P1, "Asha");
  store.touchInbound(P1);
  store.addUserMessage(P1, "hi, are you open?", { wamid: "wamid.in1" });
  store.claimPendingUserMessages(P1);
  store.addAssistantMessage(P1, [{ type: "text", text: "Yes, until 1pm." }], "wamid.out1");
  store.touchOutbound(P1);
  store.addUserMessage(P1, "book me for tomorrow", { wamid: "wamid.in2" });
  store.claimPendingUserMessages(P1);
  store.addAssistantMessage(P1, [{ type: "tool_use", id: "t1", name: "create_appointment_request", input: { patientName: "Asha" } }]);
  store.addToolResultMessage(P1, [{ type: "tool_result", tool_use_id: "t1", content: "{}" }]);
  const reqId = store.createAppointmentRequest({ waId: P1, patientName: "Asha", reason: "checkup", preferredWindow: "tomorrow am" });
  store.addAssistantMessage(P1, [{ type: "text", text: "Recorded, the team will confirm." }], "wamid.out2");
  store.touchOutbound(P1);

  store.upsertConversation(P2, "Ravi");
  store.touchInbound(P2);
  store.addUserMessage(P2, "my bill is wrong", { wamid: "wamid.in3" });
  store.claimPendingUserMessages(P2);
  store.setMode(P2, "human", "billing complaint");
  store.logAgentEvent("fallback", P2);
  return { reqId };
}

test("REQ-API-002 disabled API answers 404 on every /api route", async () => {
  const ctx = await boot({ token: undefined });
  try {
    assert.equal((await api(ctx, "/api/health")).status, 404);
    assert.equal((await api(ctx, "/api/stats", {}, null)).status, 404);
    assert.equal((await fetch(`${ctx.base}/health`)).status, 200, "liveness probe unaffected");
  } finally {
    await ctx.close();
  }
});

test("SYS-010 bearer auth: missing or wrong token is 401 with a JSON error", async () => {
  const ctx = await boot();
  try {
    const missing = await api(ctx, "/api/health", {}, null);
    assert.equal(missing.status, 401);
    assert.deepEqual((await missing.json()) as unknown, { error: { code: "unauthorized", message: "Missing or invalid bearer token" } });
    assert.equal((await api(ctx, "/api/health", {}, "wrong")).status, 401);
    assert.equal((await api(ctx, "/api/health", {}, TOKEN + "x")).status, 401);
  } finally {
    await ctx.close();
  }
});

test("SYS-011 GET /api/health returns AgentHealth", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const res = await api(ctx, "/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const h = (await res.json()) as Record<string, unknown>;
    assert.equal(h.apiVersion, 1);
    assert.equal(h.agentId, "test-agent");
    assert.equal(h.name, "Test Agent");
    assert.equal(h.model, "fake-model");
    assert.equal(h.lastWebhookAt, null);
    assert.ok(typeof h.lastInboundAt === "string");
    assert.deepEqual(h.counts, { conversationsToday: 2, messagesToday: 3, handoffsOpen: 1, requestsNew: 1 });
  } finally {
    await ctx.close();
  }
});

test("GET /api/stats for today and an empty day", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const today = localDay(ctx.nowMs(), profile.timezone);
    const res = await api(ctx, `/api/stats?day=${today}`);
    assert.equal(res.status, 200);
    const s = (await res.json()) as Record<string, unknown>;
    assert.equal(s.day, today);
    assert.equal(s.conversations, 2);
    assert.equal(s.inboundMessages, 3);
    assert.equal(s.repliesSent, 2);
    assert.deepEqual(s.appointmentRequests, { new: 1, confirmed: 0, cancelled: 0, no_show: 0 });
    assert.equal(s.handoffs, 1);
    assert.equal(s.emergencies, 0);
    assert.equal(s.fallbackReplies, 1);
    assert.ok(typeof s.avgReplyLatencyMs === "number");
    const empty = (await (await api(ctx, "/api/stats?day=2020-01-01")).json()) as Record<string, unknown>;
    assert.equal(empty.conversations, 0);
    assert.equal(empty.avgReplyLatencyMs, null);
    assert.equal((await api(ctx, "/api/stats?day=yesterday")).status, 400);
  } finally {
    await ctx.close();
  }
});

test("SYS-030 day bounds follow the clinic timezone", () => {
  const b = dayBounds("2026-12-21", "Asia/Kolkata", 0);
  assert.equal(new Date(b.startMs).toISOString(), "2026-12-20T18:30:00.000Z");
  assert.equal(new Date(b.endMs).toISOString(), "2026-12-21T18:30:00.000Z");
  assert.equal(localDay(Date.UTC(2026, 11, 21, 20, 0), "Asia/Kolkata"), "2026-12-22");
});

test("GET /api/conversations lists newest first with filters, pagination and summaries", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const all = (await (await api(ctx, "/api/conversations")).json()) as { items: Record<string, unknown>[]; nextCursor: string | null };
    assert.equal(all.items.length, 2);
    assert.equal(all.nextCursor, null);
    const p1 = all.items.find((c) => c.waId === P1)!;
    assert.equal(p1.mode, "bot");
    assert.equal(p1.profileName, "Asha");
    assert.equal(p1.lastMessagePreview, "Recorded, the team will confirm.");
    assert.equal(p1.unansweredCount, 0);
    const p2 = all.items.find((c) => c.waId === P2)!;
    assert.equal(p2.mode, "human");
    assert.equal(p2.handoffReason, "billing complaint");
    assert.equal(p2.unansweredCount, 1);
    assert.ok(typeof p2.handoffAt === "string");

    const human = (await (await api(ctx, "/api/conversations?mode=human")).json()) as { items: { waId: string }[] };
    assert.deepEqual(human.items.map((c) => c.waId), [P2]);
    assert.equal((await api(ctx, "/api/conversations?mode=robot")).status, 400);

    const page1 = (await (await api(ctx, "/api/conversations?limit=1")).json()) as { items: { waId: string }[]; nextCursor: string | null };
    assert.equal(page1.items.length, 1);
    assert.ok(page1.nextCursor);
    const page2 = (await (await api(ctx, `/api/conversations?limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`)).json()) as { items: { waId: string }[]; nextCursor: string | null };
    assert.equal(page2.items.length, 1);
    assert.notEqual(page2.items[0]!.waId, page1.items[0]!.waId);
    assert.equal(page2.nextCursor, null);

    const one = await api(ctx, `/api/conversations/${P1}`);
    assert.equal(one.status, 200);
    assert.equal(((await one.json()) as { waId: string }).waId, P1);
    assert.equal((await api(ctx, "/api/conversations/900000000000")).status, 404);
    assert.equal((await api(ctx, "/api/conversations/abc")).status, 400);
  } finally {
    await ctx.close();
  }
});

test("GET /api/conversations/:waId/messages pages oldest-first and exposes tool calls", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const res = await api(ctx, `/api/conversations/${P1}/messages`);
    const { items } = (await res.json()) as { items: Record<string, unknown>[] };
    assert.equal(items.length, 6);
    assert.deepEqual(items.map((m) => m.kind), ["text", "text", "text", "text", "tool", "text"]);
    assert.equal(items[0]!.text, "hi, are you open?");
    assert.equal(items[1]!.wamid, "wamid.out1");
    const toolTurn = items[3]!;
    assert.equal(toolTurn.text, null);
    assert.deepEqual(toolTurn.toolCalls, [{ name: "create_appointment_request", input: { patientName: "Asha" } }]);
    assert.equal(items[4]!.text, null);
    assert.ok(typeof items[0]!.createdAt === "string" && (items[0]!.createdAt as string).endsWith("Z"));

    const before = Number(items[2]!.id);
    const older = (await (await api(ctx, `/api/conversations/${P1}/messages?before=${before}&limit=10`)).json()) as { items: { id: number }[] };
    assert.deepEqual(older.items.map((m) => m.id), [items[0]!.id, items[1]!.id]);
  } finally {
    await ctx.close();
  }
});

test("SYS-012 POST /api/conversations/:waId/mode switches mode like #pause/#resume", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const pause = await api(ctx, `/api/conversations/${P1}/mode`, { method: "POST", body: JSON.stringify({ mode: "human", reason: "doctor callback", by: "dr.rao" }) });
    assert.equal(pause.status, 200);
    assert.equal(((await pause.json()) as { mode: string; handoffReason: string }).handoffReason, "doctor callback");
    assert.equal(ctx.store.getConversation(P1)!.mode, "human");
    const resume = await api(ctx, `/api/conversations/${P1}/mode`, { method: "POST", body: JSON.stringify({ mode: "bot", by: "dr.rao" }) });
    assert.equal(((await resume.json()) as { mode: string }).mode, "bot");
    assert.equal(ctx.store.getConversation(P1)!.mode, "bot");
    assert.equal((await api(ctx, `/api/conversations/${P1}/mode`, { method: "POST", body: JSON.stringify({ mode: "sleep", by: "x" }) })).status, 400);
    assert.equal((await api(ctx, `/api/conversations/${P1}/mode`, { method: "POST", body: JSON.stringify({ mode: "bot" }) })).status, 400, "by is required");
    assert.equal((await api(ctx, `/api/conversations/${P1}/mode`, { method: "POST", body: "nope" })).status, 400);
  } finally {
    await ctx.close();
  }
});

test("POST /api/conversations/:waId/messages sends inside the 24h window and 409s outside", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const ok = await api(ctx, `/api/conversations/${P1}/messages`, { method: "POST", body: JSON.stringify({ text: "Confirmed for 10am tomorrow.", by: "front-desk" }) });
    assert.equal(ok.status, 201);
    const msg = (await ok.json()) as Record<string, unknown>;
    assert.equal(msg.role, "assistant");
    assert.equal(msg.text, "Confirmed for 10am tomorrow.");
    assert.ok(String(msg.wamid).startsWith("wamid.dryrun."));
    assert.deepEqual(ctx.whatsapp.sent.at(-1), { to: P1, body: "Confirmed for 10am tomorrow." });

    ctx.setNow(ctx.nowMs() + 25 * 3600 * 1000);
    const late = await api(ctx, `/api/conversations/${P1}/messages`, { method: "POST", body: JSON.stringify({ text: "still there?", by: "front-desk" }) });
    assert.equal(late.status, 409);
    assert.equal(((await late.json()) as { error: { code: string } }).error.code, "outside_window");
    assert.equal(ctx.whatsapp.sent.length, 1);
  } finally {
    await ctx.close();
  }
});

test("SYS-013 appointment requests: list, filters and status transitions", async () => {
  const ctx = await boot();
  try {
    const { reqId } = seed(ctx);
    const list = (await (await api(ctx, "/api/appointment-requests")).json()) as { items: Record<string, unknown>[] };
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0]!.status, "new");
    assert.equal(list.items[0]!.handledBy, null);
    const today = localDay(ctx.nowMs(), profile.timezone);
    assert.equal(((await (await api(ctx, `/api/appointment-requests?day=${today}&status=new`)).json()) as { items: unknown[] }).items.length, 1);
    assert.equal(((await (await api(ctx, "/api/appointment-requests?day=2020-01-01")).json()) as { items: unknown[] }).items.length, 0);
    assert.equal((await api(ctx, "/api/appointment-requests?status=booked")).status, 400);

    const patch = (status: string, extra: Record<string, unknown> = {}) =>
      api(ctx, `/api/appointment-requests/${reqId}`, { method: "PATCH", body: JSON.stringify({ status, by: "front-desk", ...extra }) });
    const confirmed = await patch("confirmed", { note: "10am slot" });
    assert.equal(confirmed.status, 200);
    const c = (await confirmed.json()) as Record<string, unknown>;
    assert.equal(c.status, "confirmed");
    assert.equal(c.handledBy, "front-desk");
    assert.ok(typeof c.handledAt === "string");
    assert.equal(c.notes, "[front-desk] 10am slot");
    assert.equal((await patch("confirmed")).status, 409);
    assert.equal((await patch("new")).status, 409);
    assert.equal((await patch("cancelled")).status, 200);
    assert.equal((await patch("no_show")).status, 409);
    assert.equal((await patch("done")).status, 400);
    assert.equal((await api(ctx, "/api/appointment-requests/999", { method: "PATCH", body: JSON.stringify({ status: "confirmed", by: "x" }) })).status, 404);
  } finally {
    await ctx.close();
  }
});

test("SYS-015 rate limit returns 429 with Retry-After", async () => {
  const ctx = await boot({ rateLimitPerMinute: 3 });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await api(ctx, "/api/health")).status, 200);
    const limited = await api(ctx, "/api/health");
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) >= 1);
    ctx.setNow(ctx.nowMs() + 61_000);
    assert.equal((await api(ctx, "/api/health")).status, 200);
  } finally {
    await ctx.close();
  }
});

test("SYS-016 CORS preflight and headers only for configured origins", async () => {
  const ctx = await boot();
  try {
    const pre = await fetch(`${ctx.base}/api/health`, { method: "OPTIONS", headers: { Origin: "http://dash.test", "Access-Control-Request-Method": "GET" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "http://dash.test");
    assert.ok(pre.headers.get("access-control-allow-headers")!.includes("Authorization"));
    const other = await fetch(`${ctx.base}/api/health`, { method: "OPTIONS", headers: { Origin: "http://evil.test" } });
    assert.equal(other.status, 204);
    assert.equal(other.headers.get("access-control-allow-origin"), null);
    const real = await api(ctx, "/api/health", { headers: { Origin: "http://dash.test" } });
    assert.equal(real.headers.get("access-control-allow-origin"), "http://dash.test");
  } finally {
    await ctx.close();
  }
});

test("SYS-014 GET /api/events streams SSE frames for store changes", async () => {
  const ctx = await boot();
  try {
    seed(ctx);
    const ac = new AbortController();
    const res = await fetch(`${ctx.base}/api/events`, { headers: { Authorization: `Bearer ${TOKEN}` }, signal: ac.signal });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const readUntil = async (needle: string) => {
      const deadline = Date.now() + 3000;
      while (!buf.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${needle}; got: ${buf}`);
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value);
      }
    };
    await readUntil("event: health\n");
    assert.ok(buf.startsWith(": connected\n\n"));
    ctx.store.addUserMessage(P1, "anyone there?", { wamid: "wamid.in9" });
    await readUntil("event: message\n");
    const frame = buf.slice(buf.indexOf("event: message\n"));
    const data = JSON.parse(frame.split("\n")[1]!.slice("data: ".length)) as Record<string, unknown>;
    assert.equal(data.agentId, "test-agent");
    assert.equal(data.waId, P1);
    assert.equal(data.text, "anyone there?");
    ctx.store.updateAppointmentRequestStatus(1, "confirmed", "tester");
    await readUntil("event: appointment_request\n");
    ctx.store.setMode(P2, "bot");
    await readUntil("event: mode\n");
    await readUntil(": ping\n\n");
    ac.abort();
    assert.equal(ctx.events.size, 1, "the api keeps one bus subscription; the client was dropped");
  } finally {
    await ctx.close();
  }
});
