import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStableSystemPrompt, buildVolatileSystemPrompt, clinicStatus, localParts } from "../src/agent/prompt.ts";
import { profile } from "./helpers.ts";

// 2026-12-21 is a Monday. 05:30Z = 11:00 IST.
const monday11 = new Date("2026-12-21T05:30:00Z");
const monday14 = new Date("2026-12-21T08:30:00Z"); // 14:00 IST, between the two Monday ranges
const monday21 = new Date("2026-12-21T15:30:00Z"); // 21:00 IST, after close
const sunday = new Date("2026-12-20T05:30:00Z");

test("localParts converts to clinic timezone", () => {
  const p = localParts(monday11, "Asia/Kolkata");
  assert.equal(p.weekday, "Monday");
  assert.equal(p.dayKey, "mon");
  assert.equal(p.time, "11:00");
  assert.equal(p.date, "21 December 2026");
});

test("REQ-KNOW-004 clinicStatus handles open, split hours, after close and closed days", () => {
  assert.deepEqual(clinicStatus(profile, monday11), { open: true, detail: "Closes today at 13:00." });
  assert.deepEqual(clinicStatus(profile, monday14), { open: false, detail: "Opens today at 16:00." });
  assert.deepEqual(clinicStatus(profile, monday21), { open: false, detail: "Next opens tomorrow at 09:00." });
  assert.deepEqual(clinicStatus(profile, sunday), { open: false, detail: "Next opens tomorrow at 09:00." });
  const saturdayNight = new Date("2026-12-19T15:30:00Z");
  assert.deepEqual(clinicStatus(profile, saturdayNight), { open: false, detail: "Next opens on Monday at 09:00." });
});

test("REQ-LLM-003 stable prompt has no time-dependent content; volatile block does", () => {
  const a = buildStableSystemPrompt(profile);
  const b = buildStableSystemPrompt(profile);
  assert.equal(a, b);
  assert.ok(a.includes("Test Clinic"));
  assert.ok(a.includes("Dr. Test"));
  assert.ok(a.includes(profile.emergencyReply));
  assert.ok(!a.includes("2026"));
  const v = buildVolatileSystemPrompt(profile, monday11, { profileName: "Asha", firstTurnToday: true, mode: "bot" });
  assert.ok(v.includes("Monday, 21 December 2026, 11:00"));
  assert.ok(v.includes("open"));
  assert.ok(v.includes("Asha"));
  assert.ok(v.includes("first message from this patient today"));
});
