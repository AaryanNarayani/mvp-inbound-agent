import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// DB-022/023: one healthy agent, one down; the overview must render both without blocking.
const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "fake-agent", "server.mjs");
const PORT_UP = 4301;
const PORT_DOWN = 4302;
let procs: ChildProcess[] = [];

async function waitFor(url: string, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`fake agent at ${url} did not start`);
}

beforeAll(async () => {
  procs = [
    spawn(process.execPath, [server, "--port", String(PORT_UP), "--id", "up", "--name", "Up Agent", "--quiet"], { stdio: "ignore" }),
    spawn(process.execPath, [server, "--port", String(PORT_DOWN), "--id", "down", "--name", "Down Agent", "--down", "--quiet"], { stdio: "ignore" }),
  ];
  await Promise.all([waitFor(`http://localhost:${PORT_UP}/health`), waitFor(`http://localhost:${PORT_DOWN}/health`)]);
  process.env.FLEET_JSON = JSON.stringify([
    { id: "up", name: "Up Agent", baseUrl: `http://localhost:${PORT_UP}`, token: "fake-token-1" },
    { id: "down", name: "Down Agent", baseUrl: `http://localhost:${PORT_DOWN}`, token: "fake-token-1" },
  ]);
}, 20_000);

afterAll(() => {
  for (const p of procs) p.kill();
});

describe("overview loader with a mixed fleet", () => {
  it("shows the healthy agent's numbers and marks the down agent unreachable", async () => {
    const { loadOverview } = await import("@/lib/data");
    const t0 = Date.now();
    const o = await loadOverview();
    expect(Date.now() - t0).toBeLessThan(5000);
    const up = o.agents.find((a) => a.agent.id === "up")!;
    const down = o.agents.find((a) => a.agent.id === "down")!;
    expect(up.reachable).toBe(true);
    expect(up.health?.counts.handoffsOpen).toBe(4);
    expect(up.stats?.appointmentRequests.new).toBe(3);
    expect(down.reachable).toBe(false);
    expect(down.health).toBeNull();
    expect(down.error).toMatch(/503|down/);
    expect(o.totals.reachable).toBe(1);
    expect(o.totals.handoffsOpen).toBe(4);
    expect(o.queue.map((q) => q.agentId)).toEqual(["up", "up", "up", "up"]);
    expect(o.queue[0].emergency).toBe(true);
  });

  it("appointments loader lists unreachable agents instead of failing", async () => {
    const { loadAppointments } = await import("@/lib/data");
    const r = await loadAppointments({});
    expect(r.unreachable).toEqual(["Down Agent"]);
    expect(r.items.length).toBe(9);
    expect(r.items.every((i) => i.agentId === "up")).toBe(true);
  });
});
