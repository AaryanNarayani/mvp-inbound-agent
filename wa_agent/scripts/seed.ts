// Seed the SQLite store with realistic fake data for local development.
// Usage: ./seed.sh            (idempotent: skips if already seeded)
//        ./seed.sh --reset    (deletes the DB file and seeds again)
import { existsSync, rmSync } from "node:fs";
import { Store } from "../src/conversation/store.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const dbPath = process.env.DATABASE_PATH || "./data/agent.db";
const reset = process.argv.includes("--reset");
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** A "seed marker" conversation: if it exists, the DB has been seeded before. */
const MARKER_WA_ID = "910000000000";
const STAFF_WA_ID = "919000000001";

if (reset && dbPath !== ":memory:") {
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
  }
  console.log(`Removed ${dbPath}`);
}

// A movable clock so seeded rows spread over the last few days.
let clock = Date.now() - 4 * DAY;
const store = new Store(dbPath, () => clock);

if (store.getConversation(MARKER_WA_ID)) {
  console.log(`Already seeded (${dbPath}). Use --reset to start over.`);
  store.close();
  process.exit(0);
}

let wamidCounter = 0;
function nextWamid(): string {
  return `wamid.seed.${++wamidCounter}`;
}

function at(daysAgo: number, hour: number, minute = 0): void {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setHours(hour, minute, 0, 0);
  clock = d.getTime();
}

function advance(minutes: number): void {
  clock += minutes * 60_000;
}

/** One patient turn: user message(s) -> processed -> assistant reply. */
function exchange(waId: string, userTexts: string[], reply: string, opts: { kind?: "text" | "unsupported" } = {}): void {
  for (const text of userTexts) {
    const wamid = nextWamid();
    store.recordInboundWamid(wamid);
    store.addUserMessage(waId, text, { wamid, kind: opts.kind ?? "text", createdAt: clock });
    store.touchInbound(waId, clock);
    advance(0.3);
  }
  store.claimPendingUserMessages(waId);
  advance(0.1);
  store.addAssistantMessage(waId, [{ type: "text", text: reply }], `wamid.seed.out.${wamidCounter}`);
  store.touchOutbound(waId, clock);
}

const summary: { waId: string; name: string; mode: string; messages: number; note: string }[] = [];

function finish(waId: string, name: string, note: string): void {
  const c = store.getConversation(waId)!;
  summary.push({ waId, name, mode: c.mode + (c.emergency ? " (emergency)" : ""), messages: store.getHistory(waId, 100).length, note });
}

// ---------------------------------------------------------------------------
// 1. Asha Verma: routine booking, appointment request recorded, bot mode.
at(3, 10, 12);
let id = "919812345671";
store.upsertConversation(id, "Asha Verma");
exchange(id, ["hi", "do you have a skin doctor", "this week?"], "Yes, Dr. Nisha Kulkarni, our dermatologist, is in on Tuesday, Thursday and Saturday. Would you like me to request a slot?");
advance(4);
exchange(id, ["yes thursday evening pls", "its for a rash on my arm"], "Noted, Asha. I've sent a request for Thursday evening with Dr. Kulkarni; the front desk will confirm the time here.");
store.createAppointmentRequest({ waId: id, patientName: "Asha Verma", reason: "Rash on arm", preferredWindow: "Thursday evening", notes: "Prefers Dr. Kulkarni" });
finish(id, "Asha Verma", "appointment request #1");

// 2. Ravi Iyer: fees and parking, then blood test prep. Bot mode.
at(2, 18, 40);
id = "919876543210";
store.upsertConversation(id, "Ravi Iyer");
exchange(id, ["How much is a consultation"], "A general consultation is ₹600 and a specialist consultation is ₹900. Follow-ups within 7 days are ₹300.");
advance(2);
exchange(id, ["ok and parking?"], "There is limited two-wheeler parking in the building. For a car, the Metro station paid lot is a 2 minute walk.");
at(1, 7, 55);
exchange(id, ["I have a blood test tomorrow, do i need to fast"], "Yes, fast for 10 to 12 hours; water is fine. Come between 8:00 and 11:00 and bring any previous reports.");
finish(id, "Ravi Iyer", "fees, parking, test prep");

// 3. Priya Nair: complaint about billing -> human handoff, still in human mode.
at(1, 12, 5);
id = "919845012345";
store.upsertConversation(id, "Priya Nair");
exchange(id, ["I was charged 900 for a follow up last week", "it should have been 300", "this is the second time"], "I'm sorry about that, Priya. I've passed this to our team and someone will reply here to sort out the billing.");
store.setMode(id, "human", "Billing complaint: charged ₹900 for a follow-up");
advance(35);
const wamid = nextWamid();
store.recordInboundWamid(wamid);
store.addUserMessage(id, "any update?", { wamid, createdAt: clock });
store.touchInbound(id, clock);
store.claimPendingUserMessages(id);
finish(id, "Priya Nair", "handoff: billing complaint, awaiting staff");

// 4. Mohammed Khan: possible emergency -> fixed reply, emergency flag, human mode.
at(0, 2, 17);
id = "919900112233";
store.upsertConversation(id, "Mohammed Khan");
exchange(id, ["my father has chest pain and is sweating a lot", "what do i do"], "If this is an emergency please call 112 now or go to the nearest emergency department. I have alerted our team as well.");
store.setMode(id, "human", "EMERGENCY: chest pain and sweating (father)", true);
finish(id, "Mohammed Khan", "emergency flagged");

// 5. Sunita Reddy: sent a photo, got the text-only reply, then booked. Appointment request.
at(0, 9, 30);
id = "919731234567";
store.upsertConversation(id, "Sunita Reddy");
exchange(id, ["[patient sent a image message which I cannot see]"], "I can only read text messages here. Could you type your question?", { kind: "unsupported" });
store.markUnsupportedReplied(id);
advance(3);
exchange(id, ["sorry, its my sons vaccination card", "he is due for the 1 year shots, can we come saturday morning"], "Of course. Bring the vaccination card with you. I've requested Saturday morning for your son; the desk will confirm the time here.");
store.createAppointmentRequest({ waId: id, patientName: "Sunita Reddy (son)", reason: "1-year vaccinations", preferredWindow: "Saturday morning", notes: "Bring vaccination card" });
finish(id, "Sunita Reddy", "image + appointment request #2");

// 6. Staff number: used #status / #resume once.
at(1, 12, 50);
store.upsertConversation(STAFF_WA_ID, "Front Desk (staff)");
exchange(STAFF_WA_ID, ["#status 919845012345"], "919845012345 is in human mode (Billing complaint: charged ₹900 for a follow-up).");
finish(STAFF_WA_ID, "Front Desk (staff)", "staff number; add to STAFF_WHATSAPP_NUMBERS");

// 7. Seed marker (no messages).
clock = Date.now();
store.upsertConversation(MARKER_WA_ID, "seed-marker");

const requests = store.listAppointmentRequests();
store.close();

console.log(`Seeded ${dbPath}\n`);
console.table(summary.map((s) => ({ wa_id: s.waId, name: s.name, mode: s.mode, msgs: s.messages, note: s.note })));
console.log(`Appointment requests (status=new): ${requests.length}`);
for (const r of requests) console.log(`  #${r.id}  ${r.patient_name}  ${r.reason}  (${r.preferred_window})`);
console.log(`\nStaff number for .env: STAFF_WHATSAPP_NUMBERS=${STAFF_WA_ID}`);
