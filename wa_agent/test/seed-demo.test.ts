import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/conversation/store.ts";
import "./helpers.ts";

function runSeed(dbPath: string, ...args: string[]) {
  return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "scripts/seed.ts", ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_PATH: dbPath, CLINIC_PROFILE_PATH: "./config/clinic.json" },
    encoding: "utf8",
  });
}

test("seed --demo produces a rich, grounded dataset and is idempotent", () => {
  const dir = mkdtempSync(join(tmpdir(), "seed-demo-"));
  const dbPath = join(dir, "demo.db");
  try {
    const first = runSeed(dbPath, "--demo", "--reset");
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Seeded demo data/);

    const s = new Store(dbPath);
    const all = s.listConversations({ limit: 200 }).items.filter((c) => c.profileName !== "demo-marker");
    assert.ok(all.length >= 30, `expected >= 30 conversations, got ${all.length}`);
    assert.ok(all.filter((c) => c.mode === "human").length >= 4, "at least 4 handoffs");
    assert.ok(all.some((c) => c.emergency), "an emergency");
    assert.ok(all.some((c) => c.unansweredCount >= 2), "a conversation waiting for a reply");
    const today = s.healthCounts("Asia/Kolkata");
    assert.ok(today.conversationsToday >= 10, `expected >= 10 today, got ${today.conversationsToday}`);
    const stats = s.stats(undefined, "Asia/Kolkata");
    assert.ok(stats.handoffs >= 3 && stats.emergencies >= 1 && stats.fallbackReplies >= 1, JSON.stringify(stats));
    const byStatus = { new: 0, confirmed: 0, cancelled: 0, no_show: 0 };
    for (const r of s.listAppointmentRequestsWire({ limit: 500, timeZone: "Asia/Kolkata" })) byStatus[r.status]++;
    for (const k of Object.keys(byStatus) as (keyof typeof byStatus)[]) assert.ok(byStatus[k] >= 1, `status ${k} present`);
    const handled = s.listAppointmentRequestsWire({ status: "confirmed", limit: 50, timeZone: "Asia/Kolkata" })[0]!;
    assert.ok(handled.handledBy && handled.handledAt, "confirmed requests carry handled_by/handled_at");
    const total = s.listAppointmentRequestsWire({ limit: 500, timeZone: "Asia/Kolkata" }).length;
    s.close();

    const second = runSeed(dbPath, "--demo");
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /Already seeded with demo data/);
    const s2 = new Store(dbPath);
    assert.equal(s2.listAppointmentRequestsWire({ limit: 500, timeZone: "Asia/Kolkata" }).length, total, "no duplicate rows on re-run");
    s2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
