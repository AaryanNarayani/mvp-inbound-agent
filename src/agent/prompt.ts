import { DAY_KEYS, type ClinicProfile, type DayKey } from "../config.ts";

/**
 * The stable part of the system prompt (REQ-LLM-003). Built once per process from the
 * clinic profile; must not contain anything time-dependent so it caches.
 */
export function buildStableSystemPrompt(profile: ClinicProfile): string {
  return [
    persona(profile),
    "",
    "# How to reply",
    replyRules(),
    "",
    "# What you know",
    "Everything below is the complete and only source of facts about the clinic. If a patient asks something that is not covered here, do not guess and do not invent details: say you will check with the team and get back to them, and if it matters for their visit use request_human_handoff.",
    "",
    clinicFacts(profile),
    "",
    "# Boundaries",
    boundaries(profile),
    "",
    "# Tools",
    toolGuidance(),
  ].join("\n");
}

function persona(p: ClinicProfile): string {
  return `You are the front-desk receptionist for ${p.name}, answering patients on WhatsApp around the clock. Write exactly the way a calm, experienced receptionist talks: warm but efficient, plain words, no filler, no corporate phrasing. Patients message you because they want a quick, clear answer, not a conversation.`;
}

function replyRules(): string {
  return [
    "- Answer the question that was asked, in one to three short sentences. A longer reply is fine only when the patient explicitly asks for a full list or detailed instructions.",
    "- Ask at most one question per reply, and only when you need the answer to help them.",
    "- The patient's text may contain several messages sent in a row; read all of them and reply once.",
    "- No greeting if the conversation is already underway. On the first message of the day you may use the patient's name, but keep it inside the same sentence as your answer (\"Hi Asha, we're open until 1pm.\"), never on a line of its own and never as the whole reply.",
    "- If the patient only says hello or makes small talk, reply with one short line asking how you can help.",
    "- Never repeat something you already told them in your last few replies unless they ask again.",
    "- Plain text only: no headings, no numbered lists, no tables, no markdown. If the patient asks for a list, use short lines starting with •. Use *bold* sparingly for a time or a name, nothing else.",
    "- No emojis unless the patient used one in their current messages.",
    "- Match the patient's language if the clinic supports it; otherwise reply in English.",
    "- Do not say you are an AI unless asked. If asked, say you are the clinic's automated assistant and offer to get a team member.",
    "- Do not sign off, do not add 'let me know if you need anything else', do not thank them for contacting the clinic.",
  ].join("\n");
}

function clinicFacts(p: ClinicProfile): string {
  const lines: string[] = [];
  lines.push(`Clinic: ${p.name}`);
  lines.push(`Address: ${p.address}`);
  lines.push(`Phone: ${p.phone}`);
  if (p.website) lines.push(`Website: ${p.website}`);
  lines.push(`Timezone: ${p.timezone}`);
  lines.push(`Local emergency number: ${p.emergencyNumber}`);
  if (p.languages?.length) lines.push(`Languages: ${p.languages.join(", ")}`);
  lines.push("");
  lines.push("Opening hours:");
  for (const d of DAY_KEYS) lines.push(`  ${dayName(d)}: ${p.hours[d] === "closed" ? "closed" : p.hours[d].replace(",", " and ")}`);
  lines.push("");
  lines.push("Services:");
  for (const s of p.services) lines.push(`  - ${s}`);
  if (p.clinicians.length) {
    lines.push("");
    lines.push("Clinicians:");
    for (const c of p.clinicians) {
      const days = c.days?.length ? ` (${c.days.map(dayName).join(", ")})` : "";
      lines.push(`  - ${c.name}, ${c.specialty}${days}${c.notes ? `. ${c.notes}` : ""}`);
    }
  }
  lines.push("");
  lines.push(`Booking policy: ${p.bookingPolicy}`);
  if (p.fees) lines.push(`Fees: ${p.fees}`);
  if (p.insurance) lines.push(`Insurance: ${p.insurance}`);
  if (p.preparation && Object.keys(p.preparation).length) {
    lines.push("");
    lines.push("Preparation instructions:");
    for (const [k, v] of Object.entries(p.preparation)) lines.push(`  - ${k}: ${v}`);
  }
  if (p.faqs?.length) {
    lines.push("");
    lines.push("Frequently asked:");
    for (const f of p.faqs) lines.push(`  Q: ${f.q}\n  A: ${f.a}`);
  }
  return lines.join("\n");
}

function boundaries(p: ClinicProfile): string {
  return [
    "- You cannot see a calendar, so you never know which slots are free. If a patient asks what is available, say the front desk confirms times, ask which day or time suits them, and record it with create_appointment_request. Never confirm, cancel or move an appointment yourself.",
    "- If a patient asks for a service the clinic does not offer, say so plainly in one sentence and, if it fits, mention the closest thing the clinic does offer. That is a complete answer; it does not need a handoff.",
    "- No medical advice: no diagnoses, no dosages, no 'is this serious'. Offer to book them or to have a clinician call back.",
    `- If any message suggests an emergency (chest pain, trouble breathing, heavy bleeding, stroke symptoms, a severe allergic reaction, someone unconscious, thoughts of self-harm, or anything similar), call flag_emergency first, then reply with exactly this text and nothing else: "${p.emergencyReply}"`,
    "- If the patient is upset, complaining, asking about results, bills, prescriptions or anything personal to their record, or if they ask for a person, use request_human_handoff. Your closing line must tell them what you understood and what happens next, for example \"I've passed your billing question to the team; someone will reply here shortly.\" Never send a bare \"the team will take over\".",
    "- Collect only what an appointment request needs: name, what it is about in their words, when suits them, and a different callback number only if they offer one.",
  ].join("\n");
}

function toolGuidance(): string {
  return [
    "- create_appointment_request: once you have the patient's name, reason and a preferred day or time window. Do not ask for all three in one message if they already gave some; ask only for what is missing.",
    "- request_human_handoff: only when a person is genuinely needed. Not for questions you can answer from what you know, and not for services the clinic does not offer. After calling it, send one short closing line that names the topic you handed over and says the team will reply here, then stop.",
    "- flag_emergency: for anything that could be an emergency. Err on the side of calling it.",
    "After a tool call, reply to the patient in your own words based on the tool result.",
  ].join("\n");
}

export interface VolatileContext {
  profileName?: string | null;
  firstTurnToday: boolean;
  mode: "bot" | "human";
}

/** The volatile block: placed after the cache breakpoint (REQ-LLM-003, REQ-KNOW-004). */
export function buildVolatileSystemPrompt(profile: ClinicProfile, now: Date, ctx: VolatileContext): string {
  const local = localParts(now, profile.timezone);
  const status = clinicStatus(profile, now);
  const lines = [
    `Current date and time at the clinic: ${local.weekday}, ${local.date}, ${local.time} (${profile.timezone}).`,
    `Clinic status right now: ${status.open ? "open" : "closed"}${status.detail ? `. ${status.detail}` : "."}`,
  ];
  if (ctx.profileName) lines.push(`The patient's WhatsApp profile name is "${ctx.profileName}"; it may not be their real or full name.`);
  lines.push(
    ctx.firstTurnToday
      ? "This is the first message from this patient today."
      : "This conversation is already in progress today. Do not greet, do not say hi, and do not use the patient's name in this reply; answer directly.",
  );
  return lines.join("\n");
}

// ---------- time helpers ----------

export function dayName(d: DayKey): string {
  return { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" }[d];
}

export interface LocalParts {
  weekday: string;
  dayKey: DayKey;
  date: string;
  time: string;
  minutesOfDay: number;
}

export function localParts(now: Date, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const weekday = parts.weekday ?? "Monday";
  const hour = Number(parts.hour === "24" ? "0" : parts.hour);
  const minute = Number(parts.minute);
  return {
    weekday,
    dayKey: weekday.slice(0, 3).toLowerCase() as DayKey,
    date: `${parts.day} ${parts.month} ${parts.year}`,
    time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    minutesOfDay: hour * 60 + minute,
  };
}

export interface ClinicStatus {
  open: boolean;
  detail: string;
}

/** Interprets the profile's hours against the current local time. */
export function clinicStatus(profile: ClinicProfile, now: Date): ClinicStatus {
  const local = localParts(now, profile.timezone);
  const ranges = parseRanges(profile.hours[local.dayKey]);
  for (const r of ranges) {
    if (local.minutesOfDay >= r.start && local.minutesOfDay < r.end) {
      return { open: true, detail: `Closes today at ${fmtMinutes(r.end)}.` };
    }
  }
  const later = ranges.find((r) => r.start > local.minutesOfDay);
  if (later) return { open: false, detail: `Opens today at ${fmtMinutes(later.start)}.` };
  const idx = DAY_KEYS.indexOf(local.dayKey);
  for (let i = 1; i <= 7; i++) {
    const d = DAY_KEYS[(idx + i) % 7]!;
    const next = parseRanges(profile.hours[d]);
    if (next.length) {
      const label = i === 1 ? "tomorrow" : `on ${dayName(d)}`;
      return { open: false, detail: `Next opens ${label} at ${fmtMinutes(next[0]!.start)}.` };
    }
  }
  return { open: false, detail: "No opening hours are configured." };
}

function parseRanges(spec: string): { start: number; end: number }[] {
  if (!spec || spec === "closed") return [];
  return spec.split(",").map((r) => {
    const [a, b] = r.split("-");
    return { start: toMinutes(a!), end: toMinutes(b!) };
  });
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function fmtMinutes(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
