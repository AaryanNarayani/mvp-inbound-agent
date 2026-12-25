// Fake wa_agent implementing root spec §4 for dashboard development and tests.
// Usage: node test/fake-agent/server.mjs --port 4101 --id riverside-main --name "Riverside Main" [--down] [--token fake-token-1]
import { createServer } from "node:http";

const args = Object.fromEntries(
  process.argv.slice(2).map((a, i, arr) => (a.startsWith("--") ? [a.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] === undefined ? "true" : arr[i + 1]] : [])).filter((p) => p.length),
);
const PORT = Number(args.port ?? 4101);
const AGENT_ID = args.id ?? "riverside-main";
const NAME = args.name ?? "Riverside Main";
const TOKEN = args.token ?? "fake-token-1";
const DOWN = args.down === "true";
const QUIET = args.quiet === "true";

const now = () => Date.now();
const iso = (ms) => new Date(ms).toISOString();
const minutesAgo = (m) => iso(now() - m * 60_000);
const startedAt = now();

// ---- seed data ----
const conversations = new Map();
const messages = new Map();
let nextMessageId = 1;

function addConv(c) {
  conversations.set(c.waId, c);
  messages.set(c.waId, []);
}
function addMsg(waId, role, text, opts = {}) {
  const m = { id: nextMessageId++, role, kind: opts.kind ?? "text", text, toolCalls: opts.toolCalls, wamid: `wamid.fake.${nextMessageId}`, createdAt: opts.at ?? iso(now()) };
  messages.get(waId).push(m);
  const c = conversations.get(waId);
  if (role === "user") {
    c.lastInboundAt = m.createdAt;
    c.unansweredCount += 1;
  } else {
    c.lastOutboundAt = m.createdAt;
    c.unansweredCount = 0;
  }
  c.lastMessagePreview = (text ?? "[media]").slice(0, 80);
  return m;
}

addConv({ waId: "919876543210", profileName: "Asha Verma", mode: "bot", handoffReason: null, handoffAt: null, emergency: false, lastInboundAt: null, lastOutboundAt: null, lastMessagePreview: null, unansweredCount: 0 });
addMsg("919876543210", "user", "hi, are you open tomorrow?", { at: minutesAgo(50) });
addMsg("919876543210", "assistant", "Yes, 09:00 to 13:00 and 16:00 to 20:00. Would you like to request a slot?", { at: minutesAgo(49) });
addMsg("919876543210", "user", "yes, morning, for a fever. Asha Verma", { at: minutesAgo(48) });
addMsg("919876543210", "assistant", null, { kind: "tool", toolCalls: [{ name: "create_appointment_request", input: { patientName: "Asha Verma", reason: "fever", preferredWindow: "tomorrow morning" } }], at: minutesAgo(48) });
addMsg("919876543210", "assistant", "Recorded. The team will confirm the time here shortly.", { at: minutesAgo(47) });

addConv({ waId: "919812345678", profileName: "Ravi Iyer", mode: "human", handoffReason: "Billing complaint about last visit", handoffAt: minutesAgo(12), emergency: false, lastInboundAt: null, lastOutboundAt: null, lastMessagePreview: null, unansweredCount: 0 });
addMsg("919812345678", "user", "I was charged twice last week", { at: minutesAgo(13) });
addMsg("919812345678", "assistant", "I've passed your billing question to the team; someone will reply here shortly.", { at: minutesAgo(12) });
addMsg("919812345678", "user", "ok waiting", { at: minutesAgo(5) });

addConv({ waId: "919700011122", profileName: "Mohammed Khan", mode: "human", handoffReason: "EMERGENCY: chest pain and breathlessness", handoffAt: minutesAgo(3), emergency: true, lastInboundAt: null, lastOutboundAt: null, lastMessagePreview: null, unansweredCount: 0 });
addMsg("919700011122", "user", "my father has chest pain and cant breathe", { at: minutesAgo(3) });
addMsg("919700011122", "assistant", "If this is an emergency please call 112 now or go to the nearest emergency department. I have alerted our team as well.", { at: minutesAgo(3) });

addConv({ waId: "919655544433", profileName: "Sunita Reddy", mode: "bot", handoffReason: null, handoffAt: null, emergency: false, lastInboundAt: null, lastOutboundAt: null, lastMessagePreview: null, unansweredCount: 0 });
addMsg("919655544433", "user", null, { kind: "unsupported", at: minutesAgo(120) });
addMsg("919655544433", "assistant", "I can only read text messages here. Could you type your question?", { at: minutesAgo(120) });
addMsg("919655544433", "user", "do you do home sample collection?", { at: minutesAgo(118) });
addMsg("919655544433", "assistant", "Yes, within 5 km between 7:00 and 10:00 for an extra ₹150. Want me to request it?", { at: minutesAgo(118) });

addConv({ waId: "919500099988", profileName: null, mode: "bot", handoffReason: null, handoffAt: null, emergency: false, lastInboundAt: null, lastOutboundAt: null, lastMessagePreview: null, unansweredCount: 0 });
addMsg("919500099988", "user", "parking?", { at: minutesAgo(300) });
addMsg("919500099988", "assistant", "Limited two-wheeler parking in the building; car parking at the Metro station paid lot, a 2 minute walk.", { at: minutesAgo(300) });

let nextRequestId = 1;
const requests = [
  { waId: "919876543210", patientName: "Asha Verma", reason: "fever since yesterday", preferredWindow: "tomorrow morning", status: "new", at: minutesAgo(47) },
  { waId: "919655544433", patientName: "Sunita Reddy", reason: "home sample collection, thyroid panel", preferredWindow: "Saturday 8:00", status: "new", at: minutesAgo(110) },
  { waId: "919812345678", patientName: "Ravi Iyer", reason: "follow-up with Dr. Rao", preferredWindow: "Friday after 5pm", status: "confirmed", handledBy: "frontdesk", at: minutesAgo(600) },
  { waId: "919500099988", patientName: "Kiran", reason: "ECG", preferredWindow: "Wednesday", status: "cancelled", handledBy: "frontdesk", at: minutesAgo(1500) },
  { waId: "919876543210", patientName: "Asha Verma", reason: "vaccination for child", preferredWindow: "Monday 16:00", status: "no_show", handledBy: "frontdesk", at: minutesAgo(3000) },
].map((r) => ({
  id: nextRequestId++,
  waId: r.waId,
  patientName: r.patientName,
  reason: r.reason,
  preferredWindow: r.preferredWindow,
  callbackNumber: null,
  notes: null,
  status: r.status,
  handledBy: r.handledBy ?? null,
  handledAt: r.handledBy ? r.at : null,
  createdAt: r.at,
}));

// ---- SSE ----
const clients = new Set();
function emit(type, data) {
  const line = `event: ${type}\ndata: ${JSON.stringify({ ...data, agentId: AGENT_ID })}\n\n`;
  for (const res of clients) res.write(line);
}

const sampleTexts = ["is dr shetty in today?", "what are the fees for a follow up?", "can i come at 6pm?", "thanks", "do i need to fast for the blood test?"];
setInterval(() => {
  if (DOWN) return;
  const botConvs = [...conversations.values()].filter((c) => c.mode === "bot");
  const c = botConvs[Math.floor(Math.random() * botConvs.length)];
  const m = addMsg(c.waId, "user", sampleTexts[Math.floor(Math.random() * sampleTexts.length)]);
  emit("message", { waId: c.waId, message: m });
  setTimeout(() => {
    const r = addMsg(c.waId, "assistant", "Let me check that for you. One moment.");
    emit("message", { waId: c.waId, message: r });
  }, 2500);
}, 10_000).unref();

// ---- helpers ----
function today() {
  return new Date().toISOString().slice(0, 10);
}
function summary(c) {
  return { ...c };
}
function health() {
  const convs = [...conversations.values()];
  const t = today();
  return {
    agentId: AGENT_ID,
    name: NAME,
    phoneNumberId: "1437863049421121",
    displayPhoneNumber: "+1 555-665-2519",
    uptimeSec: Math.floor((now() - startedAt) / 1000),
    model: "openai/gpt-oss-120b",
    provider: "openai-compatible (groq)",
    apiVersion: 1,
    lastInboundAt: convs.map((c) => c.lastInboundAt).filter(Boolean).sort().at(-1) ?? null,
    lastOutboundAt: convs.map((c) => c.lastOutboundAt).filter(Boolean).sort().at(-1) ?? null,
    lastWebhookAt: iso(now() - 20_000),
    counts: {
      conversationsToday: convs.filter((c) => (c.lastInboundAt ?? "").startsWith(t)).length,
      messagesToday: [...messages.values()].flat().filter((m) => m.createdAt.startsWith(t)).length,
      handoffsOpen: convs.filter((c) => c.mode === "human").length,
      requestsNew: requests.filter((r) => r.status === "new").length,
    },
  };
}
function stats(day) {
  const d = day || today();
  const all = [...messages.values()].flat().filter((m) => m.createdAt.startsWith(d));
  const reqs = requests.filter((r) => r.createdAt.startsWith(d));
  const count = (s) => reqs.filter((r) => r.status === s).length;
  return {
    day: d,
    conversations: [...conversations.values()].filter((c) => (c.lastInboundAt ?? "").startsWith(d)).length,
    inboundMessages: all.filter((m) => m.role === "user").length,
    repliesSent: all.filter((m) => m.role === "assistant" && m.kind !== "tool").length,
    appointmentRequests: { new: count("new"), confirmed: count("confirmed"), cancelled: count("cancelled"), no_show: count("no_show") },
    handoffs: [...conversations.values()].filter((c) => c.mode === "human").length,
    emergencies: [...conversations.values()].filter((c) => c.emergency).length,
    avgReplyLatencyMs: 1180,
    fallbackReplies: 0,
  };
}
function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
function error(res, status, code, message) {
  json(res, status, { error: { code, message } });
}
async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  if (!QUIET) console.log(`[${AGENT_ID}] ${req.method} ${p}`);
  if (DOWN) return error(res, 503, "down", "agent is down for maintenance");
  if (p === "/health") return json(res, 200, { ok: true, uptimeSec: Math.floor((now() - startedAt) / 1000) });
  if (!p.startsWith("/api/")) return error(res, 404, "not_found", "no such route");
  const auth = req.headers.authorization ?? "";
  if (auth !== `Bearer ${TOKEN}`) {
    res.writeHead(401);
    return res.end();
  }
  try {
    if (req.method === "GET" && p === "/api/health") return json(res, 200, health());
    if (req.method === "GET" && p === "/api/stats") return json(res, 200, stats(url.searchParams.get("day")));
    if (req.method === "GET" && p === "/api/conversations") {
      const mode = url.searchParams.get("mode");
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const items = [...conversations.values()]
        .filter((c) => !mode || c.mode === mode)
        .sort((a, b) => (b.lastInboundAt ?? b.lastOutboundAt ?? "").localeCompare(a.lastInboundAt ?? a.lastOutboundAt ?? ""))
        .slice(0, limit)
        .map(summary);
      return json(res, 200, { items, nextCursor: null });
    }
    if (req.method === "GET" && p === "/api/appointment-requests") {
      const status = url.searchParams.get("status");
      const day = url.searchParams.get("day");
      const items = requests.filter((r) => (!status || r.status === status) && (!day || r.createdAt.startsWith(day))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return json(res, 200, { items });
    }
    let m;
    if ((m = p.match(/^\/api\/appointment-requests\/(\d+)$/)) && req.method === "PATCH") {
      const r = requests.find((x) => x.id === Number(m[1]));
      if (!r) return error(res, 404, "not_found", "no such request");
      const body = await readJson(req);
      const allowed = { new: ["confirmed", "cancelled", "no_show"], confirmed: ["cancelled", "no_show"] };
      if (!(allowed[r.status] ?? []).includes(body.status)) return error(res, 409, "invalid_transition", `cannot move ${r.status} to ${body.status}`);
      r.status = body.status;
      r.handledBy = body.by ?? "dashboard";
      r.handledAt = iso(now());
      if (body.note) r.notes = body.note;
      emit("appointment_request", { request: r });
      return json(res, 200, r);
    }
    if ((m = p.match(/^\/api\/conversations\/([^/]+)$/)) && req.method === "GET") {
      const c = conversations.get(decodeURIComponent(m[1]));
      return c ? json(res, 200, summary(c)) : error(res, 404, "not_found", "no such conversation");
    }
    if ((m = p.match(/^\/api\/conversations\/([^/]+)\/messages$/))) {
      const waId = decodeURIComponent(m[1]);
      const c = conversations.get(waId);
      if (!c) return error(res, 404, "not_found", "no such conversation");
      if (req.method === "GET") {
        const limit = Number(url.searchParams.get("limit") ?? 100);
        return json(res, 200, { items: messages.get(waId).slice(-limit) });
      }
      if (req.method === "POST") {
        const body = await readJson(req);
        const last = c.lastInboundAt ? new Date(c.lastInboundAt).getTime() : 0;
        if (now() - last > 24 * 3600_000) return error(res, 409, "outside_window", "More than 24 hours since the patient's last message; a template is required.");
        const msg = addMsg(waId, "assistant", String(body.text ?? ""));
        emit("message", { waId, message: msg });
        return json(res, 200, msg);
      }
    }
    if ((m = p.match(/^\/api\/conversations\/([^/]+)\/mode$/)) && req.method === "POST") {
      const waId = decodeURIComponent(m[1]);
      const c = conversations.get(waId);
      if (!c) return error(res, 404, "not_found", "no such conversation");
      const body = await readJson(req);
      if (body.mode !== "bot" && body.mode !== "human") return error(res, 400, "bad_mode", "mode must be bot or human");
      c.mode = body.mode;
      c.handoffReason = body.mode === "human" ? body.reason ?? `Paused by ${body.by ?? "dashboard"}` : null;
      c.handoffAt = body.mode === "human" ? iso(now()) : null;
      if (body.mode === "bot") c.emergency = false;
      emit("mode", { conversation: summary(c) });
      return json(res, 200, summary(c));
    }
    if (req.method === "GET" && p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(`event: health\ndata: ${JSON.stringify({ ...health(), agentId: AGENT_ID })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    return error(res, 404, "not_found", "no such route");
  } catch (err) {
    return error(res, 500, "internal", err.message);
  }
});

server.listen(PORT, () => {
  if (!QUIET) console.log(`fake agent "${NAME}" (${AGENT_ID}) on http://localhost:${PORT} token=${TOKEN}${DOWN ? " [DOWN: all requests 503]" : ""}`);
});
