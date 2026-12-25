// Seed the SQLite store with realistic fake data for local development.
// Usage: ./seed.sh                 (idempotent default dataset: skips if already seeded)
//        ./seed.sh --reset         (deletes the DB file and seeds again)
//        node scripts/seed.ts --demo [--reset]
//            Rich "demo" dataset for dashboard screenshots: ~30 conversations over the last
//            7 days (~12 today), handoffs, an emergency, media, a fallback, appointment
//            requests in every status, all grounded in the clinic profile and its timezone.
import { existsSync, rmSync } from "node:fs";
import { Store } from "../src/conversation/store.ts";
import { loadClinicProfile, DAY_KEYS, type ClinicProfile } from "../src/config.ts";
import { dayStartMs, localDay } from "../src/admin/day.ts";
import { dayName, localParts } from "../src/agent/prompt.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const dbPath = process.env.DATABASE_PATH || "./data/agent.db";
const reset = process.argv.includes("--reset");
const demo = process.argv.includes("--demo");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Marker conversations: if one exists, that dataset has been seeded before. */
const MARKER_WA_ID = "910000000000";
const DEMO_MARKER_WA_ID = "910000000002";
const STAFF_WA_ID = "919000000001";

if (reset && dbPath !== ":memory:") {
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
  }
  console.log(`Removed ${dbPath}`);
}

// A movable clock so seeded rows carry realistic timestamps (every Store method uses it).
let clock = Date.now() - 4 * DAY;
const store = new Store(dbPath, () => clock);

let wamidCounter = 0;
let toolCounter = 0;
function nextWamid(): string {
  return `wamid.seed.${++wamidCounter}`;
}

function advance(minutes: number): void {
  clock += minutes * MIN;
}

/** One patient turn: user message(s) -> processed -> assistant reply. */
function exchange(waId: string, userTexts: string[], reply: string, opts: { kind?: "text" | "unsupported"; fallback?: boolean } = {}): void {
  for (const text of userTexts) {
    const wamid = nextWamid();
    store.recordInboundWamid(wamid);
    store.addUserMessage(waId, text, { wamid, kind: opts.kind ?? "text", createdAt: clock });
    store.touchInbound(waId, clock);
    advance(0.3);
  }
  store.claimPendingUserMessages(waId);
  advance(0.15);
  if (opts.fallback) store.logAgentEvent("fallback", waId);
  store.addAssistantMessage(waId, [{ type: "text", text: reply }], `wamid.seed.out.${wamidCounter}`);
  store.touchOutbound(waId, clock);
}

/** User message(s) that have not been answered yet (unansweredCount > 0 in the dashboard). */
function unanswered(waId: string, userTexts: string[]): void {
  for (const text of userTexts) {
    const wamid = nextWamid();
    store.recordInboundWamid(wamid);
    store.addUserMessage(waId, text, { wamid, createdAt: clock });
    store.touchInbound(waId, clock);
    advance(0.5);
  }
  store.claimPendingUserMessages(waId);
}

/** A tool round inside a turn: assistant tool_use row + tool_result user row. */
function toolRound(waId: string, name: string, input: Record<string, unknown>, result: Record<string, unknown>): void {
  const id = `toolu_seed_${++toolCounter}`;
  store.addAssistantMessage(waId, [{ type: "tool_use", id, name, input }]);
  advance(0.05);
  store.addToolResultMessage(waId, [{ type: "tool_result", tool_use_id: id, content: JSON.stringify(result) }]);
  advance(0.05);
}

// ===========================================================================
// Default dataset (unchanged behaviour)
// ===========================================================================

function at(daysAgo: number, hour: number, minute = 0): void {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setHours(hour, minute, 0, 0);
  clock = d.getTime();
}

function seedDefault(): void {
  const summary: { waId: string; name: string; mode: string; messages: number; note: string }[] = [];
  const finish = (waId: string, name: string, note: string): void => {
    const c = store.getConversation(waId)!;
    summary.push({ waId, name, mode: c.mode + (c.emergency ? " (emergency)" : ""), messages: store.getHistory(waId, 100).length, note });
  };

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
  unanswered(id, ["any update?"]);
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

  // 7. Seed marker (no messages); dated 30 days back so it sorts last in activity lists.
  clock = Date.now() - 30 * DAY;
  store.upsertConversation(MARKER_WA_ID, "seed-marker");
  clock = Date.now();

  const requests = store.listAppointmentRequests();
  console.log(`Seeded ${dbPath}\n`);
  console.table(summary.map((s) => ({ wa_id: s.waId, name: s.name, mode: s.mode, msgs: s.messages, note: s.note })));
  console.log(`Appointment requests (status=new): ${requests.length}`);
  for (const r of requests) console.log(`  #${r.id}  ${r.patient_name}  ${r.reason}  (${r.preferred_window})`);
  console.log(`\nStaff number for .env: STAFF_WHATSAPP_NUMBERS=${STAFF_WA_ID}`);
}

// ===========================================================================
// Demo dataset (--demo): grounded in the clinic profile, timed in its timezone
// ===========================================================================

type Status = "new" | "confirmed" | "cancelled" | "no_show";

interface Turn {
  user: string[];
  reply: string;
  kind?: "unsupported";
  fallback?: boolean;
  /** Record an appointment request with a tool round before the reply. */
  request?: { reason: string; preferredWindow: string; callbackNumber?: string; notes?: string };
  /** Hand off with a tool round before the reply. */
  handoff?: { reason: string; urgency: "low" | "normal" | "high"; emergency?: boolean };
}

interface Script {
  template: string;
  turns: Turn[];
  /** Unanswered follow-ups after the last reply. */
  trailing?: string[];
}

const NAMES = [
  "Ananya Sharma", "Rohit Kulkarni", "Meera Pillai", "Arjun Desai", "Fatima Sheikh", "Karthik Raghavan",
  "Divya Menon", "Suresh Gowda", "Pooja Hegde", "Nikhil Jain", "Lakshmi Narayanan", "Imran Pasha",
  "Sneha Patil", "Vikram Choudhary", "Rekha Bhat", "Aditya Rao", "Nandini Shetty", "Farhan Ali",
  "Kavya Krishnan", "Manoj Tiwari", "Shruti Agarwal", "Deepak Verma", "Harini Subramanian", "Rajesh Naik",
  "Aisha Khan", "Prakash Joshi", "Tanvi Mehta", "Sandeep Reddy", "Bhavana Kamath", "Yusuf Rahman",
  "Gayathri Venkatesh", "Omar Siddiqui", "Neha Kapoor", "Santosh Pawar", "Ritika Bansal", "Abhishek Nambiar",
];

/** Per-clinic variation so a fleet of demo agents does not show identical patients. */
let clinicOffset = 0;
function setClinicOffset(profileName: string): void {
  let h = 0;
  for (const ch of profileName) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  clinicOffset = h % 1000;
}

function phoneFor(i: number): string {
  return `919${String(100000000 + (i + clinicOffset) * 3571 + 17).padStart(9, "0")}`;
}

function nameFor(i: number): string {
  return NAMES[(i + clinicOffset) % NAMES.length]!;
}

function firstName(full: string): string {
  return full.split(" ")[0]!;
}

function hoursLine(p: ClinicProfile, dayKey: (typeof DAY_KEYS)[number]): string {
  const h = p.hours[dayKey];
  return h === "closed" ? "closed" : h.split(",").map((r) => r.replace("-", " to ")).join(" and ");
}

function nextOpenDay(p: ClinicProfile, todayKey: (typeof DAY_KEYS)[number]): string {
  const idx = DAY_KEYS.indexOf(todayKey);
  for (let i = 1; i <= 7; i++) {
    const d = DAY_KEYS[(idx + i) % 7]!;
    if (p.hours[d] !== "closed") return dayName(d);
  }
  return "Monday";
}

function faq(p: ClinicProfile, needle: string): string | undefined {
  return p.faqs?.find((f) => f.q.toLowerCase().includes(needle))?.a;
}

function prep(p: ClinicProfile, needle: string): [string, string] | undefined {
  const e = Object.entries(p.preparation ?? {}).find(([k]) => k.toLowerCase().includes(needle));
  return e as [string, string] | undefined;
}

function serviceNotOffered(p: ClinicProfile): string {
  const all = p.services.join(" ").toLowerCase();
  for (const c of ["teeth cleaning", "MRI scan", "eye test", "physiotherapy", "dental filling", "ultrasound"]) {
    if (!all.includes(c.split(" ")[0]!.toLowerCase())) return c;
  }
  return "MRI scan";
}

/** Template bank. Each takes the profile and the patient name and returns a script. */
function templates(p: ClinicProfile, name: string, todayKey: (typeof DAY_KEYS)[number]): Record<string, Script> {
  const fn = firstName(name);
  const gp = p.clinicians[0]!;
  const spec = p.clinicians[1] ?? gp;
  const specDays = (spec.days ?? []).map(dayName).join(", ") || "most days";
  const parking = faq(p, "parking") ?? "There is parking near the building.";
  const video = faq(p, "video") ?? "Follow-ups can be done by video; first visits are in person.";
  const cert = faq(p, "certificate") ?? "Only after a consultation with a doctor at the clinic.";
  const blood = prep(p, "blood");
  const firstVisit = prep(p, "first") ?? prep(p, "vaccination") ?? prep(p, "dental");
  const notOffered = serviceNotOffered(p);
  const openToday = p.hours[todayKey] !== "closed";
  return {
    hours: {
      template: "hours",
      turns: [
        { user: ["hi", "are you open today?"], reply: openToday ? `Yes, we're open today ${hoursLine(p, todayKey)}. Do you want to come in?` : `We're closed today. We open again on ${nextOpenDay(p, todayKey)} at ${(p.hours[DAY_KEYS[(DAY_KEYS.indexOf(todayKey) + 1) % 7]!] || "09:00").slice(0, 5)}.` },
        { user: ["ok and sunday?"], reply: p.hours.sun === "closed" ? "We're closed on Sundays." : `Sunday hours are ${hoursLine(p, "sun")}.` },
      ],
    },
    parking: {
      template: "parking",
      turns: [{ user: ["is there parking"], reply: parking }, { user: ["thx"], reply: "You're welcome." }],
    },
    fees: {
      template: "fees",
      turns: [
        { user: ["how much for a consultation"], reply: p.fees ?? "The front desk can quote fees for you." },
        { user: ["and do u take insurance"], reply: p.insurance ?? "The front desk can help with insurance questions." },
      ],
    },
    bloodPrep: {
      template: "test prep",
      turns: [
        { user: [`i have a ${blood ? "blood test" : "test"} tmrw`, "anything i need to do before"], reply: blood ? blood[1] : "Bring any previous reports and arrive 10 minutes early." },
        { user: ["can i drink water"], reply: "Yes, water is fine." },
      ],
    },
    doctorDays: {
      template: "doctor days",
      turns: [
        { user: [`is ${spec.name.split(" ").slice(0, 2).join(" ")} available this week`], reply: `${spec.name}, our ${spec.specialty.toLowerCase()}, is in on ${specDays}. Would you like me to request a slot?` },
        { user: ["maybe, will confirm"], reply: "Sure, message any time and I'll record it." },
      ],
    },
    bookingSimple: {
      template: "booking",
      turns: [
        { user: ["hello", "need an appointment"], reply: "Could you share your name, what the visit is for, and a day or time that suits you?" },
        {
          user: [`${name}, general checkup`, "tomorrow morning if possible"],
          reply: `Recorded, ${fn}. The front desk will confirm the time here or by phone.`,
          request: { reason: "General check-up", preferredWindow: "Tomorrow morning" },
        },
      ],
    },
    bookingSpecialist: {
      template: "booking (specialist)",
      turns: [
        { user: [`i want to see ${spec.name.split(" ").slice(0, 2).join(" ")}`, "this week"], reply: `${spec.name} is in on ${specDays}. Which day and time suits you, and what is the visit for?` },
        {
          user: ["thursday evening", `its ${fn.toLowerCase()} here, follow up visit`],
          reply: `Noted. I've requested Thursday evening with ${spec.name}; the desk will confirm.`,
          request: { reason: `Follow-up with ${spec.name}`, preferredWindow: "Thursday evening", notes: `Prefers ${spec.name}` },
        },
      ],
    },
    bookingChild: {
      template: "booking (child)",
      turns: [
        { user: ["my daughter has had fever since last night", "can we come today"], reply: openToday ? `Yes. We're open today ${hoursLine(p, todayKey)}; the desk will fit her in. What's her name and age?` : `We're closed today; for a child with fever please call ${p.phone} or go to the nearest clinic. Shall I record a request for ${nextOpenDay(p, todayKey)}?` },
        {
          user: ["riya, 6 yrs", "we can come by 5"],
          reply: "Recorded for Riya this evening. Bring any medicines she has taken so far.",
          request: { reason: "Child with fever since last night (Riya, 6)", preferredWindow: "Today around 17:00", notes: "Parent will bring medicines taken" },
        },
      ],
    },
    reschedule: {
      template: "reschedule",
      turns: [
        { user: ["can i move my appt to friday", "same time"], reply: "I can't move it myself, but I've recorded a request to shift it to Friday at the same time; the desk will confirm here.", request: { reason: "Reschedule existing appointment", preferredWindow: "Friday, same time", notes: "Move from original slot" } },
      ],
    },
    notOffered: {
      template: "service not offered",
      turns: [
        { user: [`do you do ${notOffered}`], reply: `We don't offer ${notOffered} here. We do ${p.services.slice(0, 3).map((s) => s.split(" (")[0]!.toLowerCase()).join(", ")} and more. Can I help with any of those?` },
        { user: ["no thats fine thanks"], reply: "No problem." },
      ],
    },
    video: {
      template: "video consult",
      turns: [{ user: ["do u do online consultation"], reply: video }],
    },
    certificate: {
      template: "certificate",
      turns: [{ user: ["i need a medical certificate for office", "2 days leave"], reply: cert }],
    },
    firstVisit: {
      template: "first visit",
      turns: [
        { user: ["first time coming", "what should i bring"], reply: firstVisit ? firstVisit[1] : "Bring a photo ID and any previous reports." },
        { user: ["ok", "how early should i come"], reply: "About 10 minutes before your time is enough." },
      ],
    },
    greeting: {
      template: "greeting",
      turns: [{ user: ["hi"], reply: "How can I help you?" }, { user: ["just checking if this number works"], reply: "It does. Message any time." }],
    },
    image: {
      template: "image + question",
      turns: [
        { user: ["[patient sent a image message which I cannot see]"], reply: p.unsupportedMediaReply, kind: "unsupported" },
        { user: ["its my old prescription", "can i get the same medicines again"], reply: "I can't issue medicines here; a doctor needs to see you. Shall I request an appointment?" },
      ],
    },
    audio: {
      template: "voice note",
      turns: [{ user: ["[patient sent a audio message which I cannot see]"], reply: p.unsupportedMediaReply, kind: "unsupported" }],
      trailing: ["ok typing", "do you have evening slots today"],
    },
    fallback: {
      template: "fallback reply",
      turns: [{ user: ["hey my wife had her delivery last month and we wanted to ask about the 6 week visit also the baby vaccination schedule and whether both can be done together on the same day and what documents"], reply: p.fallbackReply, fallback: true }],
    },
    unansweredBurst: {
      template: "waiting for reply",
      turns: [{ user: ["hi, is the clinic open now"], reply: openToday ? `Yes, until ${(p.hours[todayKey].split(",").pop() ?? "").split("-")[1] ?? "closing time"}.` : "We're closed right now." }],
      trailing: ["ok coming in 20 min", "is dr available?"],
    },
    billingHuman: {
      template: "billing complaint (human)",
      turns: [
        {
          user: ["i was charged twice for last weeks visit", "my card shows 2 entries"],
          reply: "I'm sorry about that. I've passed your billing question to the team; someone will reply here shortly.",
          handoff: { reason: "Billing complaint: charged twice for last week's visit", urgency: "normal" },
        },
      ],
      trailing: ["please check soon"],
    },
    refillHuman: {
      template: "prescription refill (human)",
      turns: [
        {
          user: ["need a refill of my bp medicine", "amlodipine 5mg, same as last time"],
          reply: "I can't issue prescriptions here, so I've passed this to the doctor's team; they'll reply here about the refill.",
          handoff: { reason: "Prescription refill request (amlodipine 5 mg)", urgency: "normal" },
        },
      ],
    },
    doctorHuman: {
      template: "wants to speak to doctor (human)",
      turns: [
        { user: ["can i talk to the doctor directly", "its about my reports"], reply: "I've asked the team to have the doctor get back to you here about your reports.", handoff: { reason: "Patient wants to speak to the doctor about reports", urgency: "low" } },
      ],
    },
    emergency: {
      template: "emergency",
      turns: [
        { user: ["my son fell from the stairs and is not waking up properly", "what do i do"], reply: p.emergencyReply, handoff: { reason: "EMERGENCY: child fell from stairs, drowsy after fall", urgency: "high", emergency: true } },
      ],
    },
  };
}

interface DemoSlot {
  daysAgo: number;
  /** Local time; for today, `minutesAgo` wins. */
  hour?: number;
  minute?: number;
  minutesAgo?: number;
  template: string;
  status?: Status;
  handledBy?: string;
}

const STAFF = ["Priya (front desk)", "Rahul (front desk)", "Dr. Rao"];

function demoSchedule(): DemoSlot[] {
  const past: DemoSlot[] = [
    { daysAgo: 6, hour: 9, minute: 5, template: "hours" },
    { daysAgo: 6, hour: 11, minute: 40, template: "bookingSimple", status: "no_show", handledBy: STAFF[0] },
    { daysAgo: 6, hour: 18, minute: 20, template: "fees" },
    { daysAgo: 5, hour: 8, minute: 50, template: "bloodPrep" },
    { daysAgo: 5, hour: 12, minute: 15, template: "bookingSpecialist", status: "confirmed", handledBy: STAFF[1] },
    { daysAgo: 5, hour: 19, minute: 2, template: "video" },
    { daysAgo: 4, hour: 10, minute: 30, template: "bookingChild", status: "confirmed", handledBy: STAFF[0] },
    { daysAgo: 4, hour: 13, minute: 10, template: "notOffered" },
    { daysAgo: 4, hour: 17, minute: 45, template: "reschedule", status: "cancelled", handledBy: STAFF[1] },
    { daysAgo: 3, hour: 9, minute: 20, template: "parking" },
    { daysAgo: 3, hour: 11, minute: 5, template: "bookingSimple", status: "confirmed", handledBy: STAFF[0] },
    { daysAgo: 3, hour: 16, minute: 30, template: "certificate" },
    { daysAgo: 2, hour: 8, minute: 15, template: "firstVisit" },
    { daysAgo: 2, hour: 12, minute: 40, template: "bookingSpecialist", status: "no_show", handledBy: STAFF[2] },
    { daysAgo: 2, hour: 18, minute: 55, template: "doctorDays" },
    { daysAgo: 1, hour: 9, minute: 45, template: "bookingChild", status: "confirmed", handledBy: STAFF[0] },
    { daysAgo: 1, hour: 14, minute: 20, template: "greeting" },
    { daysAgo: 1, hour: 19, minute: 10, template: "bookingSimple", status: "cancelled", handledBy: STAFF[1] },
  ];
  const today: DemoSlot[] = [
    { daysAgo: 0, hour: 8, minute: 12, template: "hours" },
    { daysAgo: 0, hour: 8, minute: 48, template: "bookingSimple", status: "confirmed", handledBy: STAFF[0] },
    { daysAgo: 0, hour: 9, minute: 30, template: "bookingChild", status: "confirmed", handledBy: STAFF[0] },
    { daysAgo: 0, hour: 10, minute: 5, template: "image" },
    { daysAgo: 0, hour: 10, minute: 50, template: "bookingSpecialist", status: "new" },
    { daysAgo: 0, hour: 11, minute: 35, template: "fallback" },
    { daysAgo: 0, hour: 12, minute: 10, template: "reschedule", status: "cancelled", handledBy: STAFF[1] },
    { daysAgo: 0, minutesAgo: 125, template: "emergency" },
    { daysAgo: 0, minutesAgo: 70, template: "audio" },
    { daysAgo: 0, minutesAgo: 55, template: "bookingSimple", status: "new" },
    { daysAgo: 0, minutesAgo: 38, template: "doctorHuman" },
    { daysAgo: 0, minutesAgo: 24, template: "billingHuman" },
    { daysAgo: 0, minutesAgo: 16, template: "bookingChild", status: "new" },
    { daysAgo: 0, minutesAgo: 11, template: "refillHuman" },
    { daysAgo: 0, minutesAgo: 6, template: "unansweredBurst" },
  ];
  return [...past, ...today];
}

function seedDemo(profile: ClinicProfile): void {
  const tz = profile.timezone;
  const nowMs = Date.now();
  setClinicOffset(profile.name);
  const jitter = (clinicOffset % 7) - 3; // minutes, so timelines differ per clinic
  const todayKey = localParts(new Date(nowMs), tz).dayKey;
  const localAt = (daysAgo: number, hour: number, minute: number): number => dayStartMs(localDay(nowMs - daysAgo * DAY, tz), tz) + hour * HOUR + minute * MIN;

  const rows: { when: string; name: string; template: string; mode: string; msgs: number; request: string }[] = [];
  const counts = { conversations: 0, today: 0, human: 0, emergency: 0, requests: { new: 0, confirmed: 0, cancelled: 0, no_show: 0 } as Record<Status, number> };

  demoSchedule().forEach((slot, i) => {
    const name = nameFor(i);
    const waId = phoneFor(i);
    let start = (slot.minutesAgo !== undefined ? nowMs - slot.minutesAgo * MIN : localAt(slot.daysAgo, slot.hour ?? 10, slot.minute ?? 0)) + jitter * MIN;
    // Keep "today" rows in the past even early in the morning.
    if (start > nowMs - 2 * MIN) start = nowMs - 2 * MIN - (demoSchedule().length - i) * MIN;
    clock = start;

    const script = templates(profile, name, todayKey)[slot.template];
    if (!script) throw new Error(`Unknown template ${slot.template}`);

    store.upsertConversation(waId, name);
    let requestLabel = "";
    for (const turn of script.turns) {
      // Inbound burst
      for (const text of turn.user) {
        const wamid = nextWamid();
        store.recordInboundWamid(wamid);
        store.addUserMessage(waId, text, { wamid, kind: turn.kind ?? "text", createdAt: clock });
        store.touchInbound(waId, clock);
        advance(0.4);
      }
      store.claimPendingUserMessages(waId);
      advance(0.2);
      if (turn.kind === "unsupported") store.markUnsupportedReplied(waId);
      if (turn.request) {
        const input = { patientName: name, reason: turn.request.reason, preferredWindow: turn.request.preferredWindow, callbackNumber: turn.request.callbackNumber ?? null, notes: turn.request.notes ?? null };
        const reqId = store.createAppointmentRequest({ waId, patientName: name, reason: turn.request.reason, preferredWindow: turn.request.preferredWindow, callbackNumber: i % 4 === 1 ? `9180${String(40000000 + i * 97).slice(0, 8)}` : turn.request.callbackNumber ?? null, notes: turn.request.notes ?? null });
        toolRound(waId, "create_appointment_request", input, { requestId: reqId, message: "Recorded. Tell the patient the team will confirm the time by WhatsApp or phone." });
        requestLabel = `#${reqId} ${slot.status ?? "new"}`;
        if (slot.status && slot.status !== "new") {
          const savedClock = clock;
          advance(25 + (i % 5) * 11);
          const res = store.updateAppointmentRequestStatus(reqId, slot.status, slot.handledBy ?? STAFF[0]!, slot.status === "cancelled" ? "Patient asked to cancel by phone" : slot.status === "no_show" ? "Did not arrive; called twice" : undefined);
          if (res.error) throw new Error(`transition failed for #${reqId}: ${res.error}`);
          clock = savedClock;
        }
        counts.requests[slot.status ?? "new"]++;
      }
      if (turn.handoff) {
        const tool = turn.handoff.emergency ? "flag_emergency" : "request_human_handoff";
        const input = turn.handoff.emergency ? { summary: turn.handoff.reason } : { reason: turn.handoff.reason, urgency: turn.handoff.urgency };
        toolRound(waId, tool, input, turn.handoff.emergency ? { ok: true, emergencyReply: profile.emergencyReply } : { ok: true, message: "Handed off." });
        store.setMode(waId, "human", turn.handoff.reason, turn.handoff.emergency);
      }
      if (turn.fallback) store.logAgentEvent("fallback", waId);
      store.addAssistantMessage(waId, [{ type: "text", text: turn.reply }], `wamid.seed.out.${wamidCounter}`);
      store.touchOutbound(waId, clock);
      advance(2 + (i % 3));
    }
    if (script.trailing) unanswered(waId, script.trailing);

    const c = store.getConversation(waId)!;
    counts.conversations++;
    if (slot.daysAgo === 0) counts.today++;
    if (c.mode === "human") counts.human++;
    if (c.emergency) counts.emergency++;
    rows.push({
      when: new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(start),
      name,
      template: script.template,
      mode: c.mode + (c.emergency ? " (emergency)" : ""),
      msgs: store.getHistory(waId, 100).length,
      request: requestLabel,
    });
  });

  // Staff number: a #status command about the billing handoff.
  clock = nowMs - 20 * MIN;
  store.upsertConversation(STAFF_WA_ID, "Front Desk (staff)");
  const billing = demoSchedule().findIndex((s) => s.template === "billingHuman");
  exchange(STAFF_WA_ID, [`#status ${phoneFor(billing)}`], `${phoneFor(billing)} is in human mode (Billing complaint: charged twice for last week's visit).`);

  // Marker (no messages); dated 30 days back so it sorts last in activity lists.
  clock = nowMs - 30 * DAY;
  store.upsertConversation(DEMO_MARKER_WA_ID, "demo-marker");
  clock = nowMs;

  console.log(`Seeded demo data into ${dbPath} for ${profile.name} (${tz})\n`);
  console.table(rows);
  console.log(`Conversations: ${counts.conversations} (today ${counts.today}), human mode: ${counts.human}, emergencies: ${counts.emergency}`);
  console.log(`Appointment requests: new ${counts.requests.new}, confirmed ${counts.requests.confirmed}, cancelled ${counts.requests.cancelled}, no-show ${counts.requests.no_show}`);
  console.log(`Staff number for .env: STAFF_WHATSAPP_NUMBERS=${STAFF_WA_ID}`);
}

// ===========================================================================

if (demo) {
  if (store.getConversation(DEMO_MARKER_WA_ID)) {
    console.log(`Already seeded with demo data (${dbPath}). Use --reset to start over.`);
  } else {
    seedDemo(loadClinicProfile(process.env.CLINIC_PROFILE_PATH || "./config/clinic.json"));
  }
} else if (store.getConversation(MARKER_WA_ID)) {
  console.log(`Already seeded (${dbPath}). Use --reset to start over.`);
} else {
  seedDefault();
}
store.close();
