// Fake wa_agent implementing root spec §4 for dashboard development and tests.
// Usage: node test/fake-agent/server.mjs --port 4101 --id riverside-main --name "Riverside Main" [--down] [--token fake-token-1] [--quiet]
// Event payloads are flat, exactly like the real agent (message: waId + Message fields;
// mode: ConversationSummary fields; appointment_request: AppointmentRequest fields).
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
const PHONE = args.phone ?? "+1 555-665-2519";

const now = () => Date.now();
const iso = (ms) => new Date(ms).toISOString();
const minutesAgo = (m) => iso(now() - m * 60_000);
const startedAt = now();

// ---- seed data ----
const conversations = new Map();
const messages = new Map();
let nextMessageId = 1;

function addConv(waId, profileName, extra = {}) {
  const c = {
    waId,
    profileName,
    mode: "bot",
    handoffReason: null,
    handoffAt: null,
    emergency: false,
    lastInboundAt: null,
    lastOutboundAt: null,
    lastMessagePreview: null,
    unansweredCount: 0,
    ...extra,
  };
  conversations.set(waId, c);
  messages.set(waId, []);
  return c;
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
  c.lastMessagePreview = (text ?? (m.kind === "tool" ? c.lastMessagePreview : "[media]") ?? "").slice(0, 80);
  return m;
}
const tool = (name, input) => ({ kind: "tool", toolCalls: [{ name, input }] });

// Today, in order of recency (most recent last so previews make sense).
addConv("919876543210", "Asha Verma");
addMsg("919876543210", "user", "hi, are you open tomorrow?", { at: minutesAgo(50) });
addMsg("919876543210", "assistant", "Yes, 09:00 to 13:00 and 16:00 to 20:00. Would you like to request a slot?", { at: minutesAgo(49) });
addMsg("919876543210", "user", "yes morning pls, fever since yesterday", { at: minutesAgo(48) });
addMsg("919876543210", "user", "Asha Verma", { at: minutesAgo(48) });
addMsg("919876543210", "assistant", null, { ...tool("create_appointment_request", { patientName: "Asha Verma", reason: "fever since yesterday", preferredWindow: "tomorrow morning" }), at: minutesAgo(47) });
addMsg("919876543210", "assistant", "Recorded. The team will confirm the time here shortly.", { at: minutesAgo(47) });
addMsg("919876543210", "user", "ok thank u 🙏", { at: minutesAgo(46) });
addMsg("919876543210", "assistant", "You're welcome.", { at: minutesAgo(46) });

addConv("919812345678", "Ravi Iyer", { mode: "human", handoffReason: "Billing complaint about last visit", handoffAt: minutesAgo(12) });
addMsg("919812345678", "user", "I was charged twice last week", { at: minutesAgo(13) });
addMsg("919812345678", "user", "600 + 600 for one consult??", { at: minutesAgo(13) });
addMsg("919812345678", "assistant", null, { ...tool("request_human_handoff", { reason: "Billing complaint about last visit", urgency: "normal" }), at: minutesAgo(12) });
addMsg("919812345678", "assistant", "I've passed your billing question to the team; someone will reply here shortly.", { at: minutesAgo(12) });
addMsg("919812345678", "user", "ok waiting", { at: minutesAgo(5) });

addConv("919700011122", "Mohammed Khan", { mode: "human", handoffReason: "EMERGENCY: chest pain and breathlessness", handoffAt: minutesAgo(3), emergency: true });
addMsg("919700011122", "user", "my father has chest pain and cant breathe", { at: minutesAgo(3) });
addMsg("919700011122", "assistant", null, { ...tool("flag_emergency", { summary: "Father with chest pain and breathlessness" }), at: minutesAgo(3) });
addMsg("919700011122", "assistant", "If this is an emergency please call 112 now or go to the nearest emergency department. I have alerted our team as well.", { at: minutesAgo(3) });

addConv("919655544433", "Sunita Reddy");
addMsg("919655544433", "user", null, { kind: "unsupported", at: minutesAgo(120) });
addMsg("919655544433", "assistant", "I can only read text messages here. Could you type your question?", { at: minutesAgo(120) });
addMsg("919655544433", "user", "do you do home sample collection?", { at: minutesAgo(118) });
addMsg("919655544433", "assistant", "Yes, within 5 km between 7:00 and 10:00 for an extra ₹150. Want me to request it?", { at: minutesAgo(118) });
addMsg("919655544433", "user", "yes saturday 8am, thyroid panel", { at: minutesAgo(116) });
addMsg("919655544433", "assistant", null, { ...tool("create_appointment_request", { patientName: "Sunita Reddy", reason: "home sample collection, thyroid panel", preferredWindow: "Saturday 8:00" }), at: minutesAgo(115) });
addMsg("919655544433", "assistant", "Recorded. The team will confirm by WhatsApp or phone.", { at: minutesAgo(115) });

addConv("919500099988", null);
addMsg("919500099988", "user", "parking?", { at: minutesAgo(300) });
addMsg("919500099988", "assistant", "Limited two-wheeler parking in the building; car parking at the Metro station paid lot, a 2 minute walk.", { at: minutesAgo(300) });

addConv("919845011223", "Priya Nair", { mode: "human", handoffReason: "Asked for a prescription refill", handoffAt: minutesAgo(34) });
addMsg("919845011223", "user", "can dr rao send my bp medicine prescription again", { at: minutesAgo(36) });
addMsg("919845011223", "assistant", null, { ...tool("request_human_handoff", { reason: "Asked for a prescription refill", urgency: "normal" }), at: minutesAgo(34) });
addMsg("919845011223", "assistant", "I've asked the team about your prescription; someone will reply here shortly.", { at: minutesAgo(34) });

addConv("919911223344", "Arjun Mehta");
addMsg("919911223344", "user", "is dr shetty available this week for my kid", { at: minutesAgo(80) });
addMsg("919911223344", "assistant", "Dr. Arjun Shetty sees children on Monday, Wednesday and Friday evenings, 16:00 to 20:00. Which evening suits you?", { at: minutesAgo(79) });
addMsg("919911223344", "user", "wednesday 6pm. Arjun Mehta, cough for 3 days", { at: minutesAgo(77) });
addMsg("919911223344", "assistant", null, { ...tool("create_appointment_request", { patientName: "Arjun Mehta (child)", reason: "cough for 3 days", preferredWindow: "Wednesday 18:00" }), at: minutesAgo(76) });
addMsg("919911223344", "assistant", "Recorded for Wednesday evening. The team will confirm here.", { at: minutesAgo(76) });

addConv("919733445566", "Deepa Krishnan");
addMsg("919733445566", "user", "what documents for first visit", { at: minutesAgo(9) });
addMsg("919733445566", "user", "and do you take insurance", { at: minutesAgo(8) });
addMsg("919733445566", "user", "hello?", { at: minutesAgo(2) });

addConv("919622334455", "Farhan Sheikh");
addMsg("919622334455", "user", "fees for dermatologist?", { at: minutesAgo(140) });
addMsg("919622334455", "assistant", "Specialist consultation is ₹900; a follow-up within 7 days is ₹300.", { at: minutesAgo(139) });
addMsg("919622334455", "user", "ok", { at: minutesAgo(138) });

addConv("919877665544", "Lakshmi Rao");
addMsg("919877665544", "user", "need blood test, do i fast?", { at: minutesAgo(200) });
addMsg("919877665544", "assistant", "Yes, fast for 10 to 12 hours (water is fine) and come between 8:00 and 11:00. Shall I record a request?", { at: minutesAgo(199) });
addMsg("919877665544", "user", "yes tomorrow 8am Lakshmi Rao", { at: minutesAgo(198) });
addMsg("919877665544", "assistant", null, { ...tool("create_appointment_request", { patientName: "Lakshmi Rao", reason: "fasting blood test", preferredWindow: "tomorrow 08:00" }), at: minutesAgo(197) });
addMsg("919877665544", "assistant", "Recorded for tomorrow 8:00. The team will confirm shortly.", { at: minutesAgo(197) });

addConv("919988776655", "Vikram Singh", { mode: "human", handoffReason: "Patient asked to speak to a person", handoffAt: minutesAgo(58) });
addMsg("919988776655", "user", "i want to talk to someone at the desk", { at: minutesAgo(59) });
addMsg("919988776655", "assistant", null, { ...tool("request_human_handoff", { reason: "Patient asked to speak to a person", urgency: "low" }), at: minutesAgo(58) });
addMsg("919988776655", "assistant", "Sure, I've let the front desk know; someone will reply here shortly.", { at: minutesAgo(58) });

addConv("919123456780", "Neha Joshi");
addMsg("919123456780", "user", "physio for back pain, mornings only", { at: minutesAgo(400) });
addMsg("919123456780", "assistant", "Rahul Menon, our physiotherapist, is in Monday to Friday. Which morning works for you?", { at: minutesAgo(399) });
addMsg("919123456780", "user", "thursday 10am", { at: minutesAgo(398) });
addMsg("919123456780", "assistant", null, { ...tool("create_appointment_request", { patientName: "Neha Joshi", reason: "physiotherapy, lower back pain", preferredWindow: "Thursday 10:00" }), at: minutesAgo(397) });
addMsg("919123456780", "assistant", "Recorded. The team will confirm the time here.", { at: minutesAgo(397) });

addConv("919345678901", "Rohan Das");
addMsg("919345678901", "user", "cancel my ecg tomorrow", { at: minutesAgo(25) });
addMsg("919345678901", "assistant", "I can't change bookings myself, but I've noted it; the team will confirm the cancellation here.", { at: minutesAgo(24) });

addConv("919456789012", "Meera Pillai");
addMsg("919456789012", "user", "did my vaccination slot get confirmed", { at: minutesAgo(1500) });
addMsg("919456789012", "assistant", "The team confirms slots by phone or here; I've flagged your question for them.", { at: minutesAgo(1499) });

let nextRequestId = 1;
const requests = [
  { waId: "919876543210", patientName: "Asha Verma", reason: "fever since yesterday", preferredWindow: "tomorrow morning", status: "new", at: minutesAgo(47) },
  { waId: "919655544433", patientName: "Sunita Reddy", reason: "home sample collection, thyroid panel", preferredWindow: "Saturday 8:00", status: "new", at: minutesAgo(115) },
  { waId: "919911223344", patientName: "Arjun Mehta (child)", reason: "cough for 3 days", preferredWindow: "Wednesday 18:00", status: "new", at: minutesAgo(76) },
  { waId: "919877665544", patientName: "Lakshmi Rao", reason: "fasting blood test", preferredWindow: "tomorrow 08:00", status: "confirmed", handledBy: "frontdesk", at: minutesAgo(197), handledAt: minutesAgo(150) },
  { waId: "919123456780", patientName: "Neha Joshi", reason: "physiotherapy, lower back pain", preferredWindow: "Thursday 10:00", status: "confirmed", handledBy: "frontdesk", at: minutesAgo(397), handledAt: minutesAgo(380) },
  { waId: "919345678901", patientName: "Rohan Das", reason: "ECG", preferredWindow: "tomorrow 09:30", status: "cancelled", handledBy: "frontdesk", at: minutesAgo(1300), handledAt: minutesAgo(24) },
  { waId: "919456789012", patientName: "Meera Pillai", reason: "vaccination for child", preferredWindow: "yesterday 16:00", status: "no_show", handledBy: "frontdesk", at: minutesAgo(3000), handledAt: minutesAgo(1200) },
  { waId: "919812345678", patientName: "Ravi Iyer", reason: "follow-up with Dr. Rao", preferredWindow: "last Friday 17:30", status: "confirmed", handledBy: "frontdesk", at: minutesAgo(4300), handledAt: minutesAgo(4200) },
  { waId: "919622334455", patientName: "Farhan Sheikh", reason: "dermatology, rash", preferredWindow: "Tuesday 11:00", status: "no_show", handledBy: "frontdesk", at: minutesAgo(5800), handledAt: minutesAgo(4400) },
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
  handledAt: r.handledAt ?? null,
  createdAt: r.at,
}));

// ---- SSE ----
const clients = new Set();
function emit(type, data) {
  const line = `event: ${type}\ndata: ${JSON.stringify({ ...data, agentId: AGENT_ID })}\n\n`;
  for (const res of clients) res.write(line);
}

const sampleTexts = ["is dr shetty in today?", "what are the fees for a follow up?", "can i come at 6pm?", "thanks", "do i need to fast for the blood test?", "is there parking", "ok"];
const sampleReplies = ["Yes, until 13:00 today. Would you like a slot?", "A follow-up within 7 days is ₹300.", "Evenings run 16:00 to 20:00, so 18:00 works. Shall I record it?", "You're welcome.", "Yes, 10 to 12 hours; water is fine.", "Two-wheeler parking in the building; car parking at the Metro paid lot."];
setInterval(() => {
  if (DOWN) return;
  const botConvs = [...conversations.values()].filter((c) => c.mode === "bot");
  const c = botConvs[Math.floor(Math.random() * botConvs.length)];
  const i = Math.floor(Math.random() * sampleTexts.length);
  const m = addMsg(c.waId, "user", sampleTexts[i]);
  emit("message", { waId: c.waId, ...m });
  setTimeout(() => {
    const r = addMsg(c.waId, "assistant", sampleReplies[i] ?? sampleReplies[0]);
    emit("message", { waId: c.waId, ...r });
  }, 2500);
}, 20_000).unref();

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
    displayPhoneNumber: PHONE,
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
// Deterministic history for past days so sparklines and deltas have something to show.
function seeded(day, salt) {
  let h = 2166136261;
  for (const ch of `${day}:${salt}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}
function pastStats(d) {
  const r = (salt, min, max) => Math.round(min + seeded(d, salt) * (max - min));
  const conversations = r("c", 7, 16);
  const confirmed = r("rc", 2, 6);
  const cancelled = r("rx", 0, 2);
  const no_show = r("rn", 0, 1);
  return {
    day: d,
    conversations,
    inboundMessages: conversations * r("im", 3, 5),
    repliesSent: conversations * r("rs", 2, 4),
    appointmentRequests: { new: 0, confirmed, cancelled, no_show },
    handoffs: r("h", 0, 4),
    emergencies: seeded(d, "e") > 0.8 ? 1 : 0,
    avgReplyLatencyMs: r("l", 850, 1700),
    fallbackReplies: seeded(d, "f") > 0.9 ? 1 : 0,
  };
}
function stats(day) {
  const d = day || today();
  if (d !== today()) return pastStats(d);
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
      emit("appointment_request", { ...r });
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
        emit("message", { waId, ...msg });
        return json(res, 201, msg);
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
      emit("mode", { ...summary(c) });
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
