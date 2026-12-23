import { test } from "node:test";
import assert from "node:assert/strict";
import { Coalescer } from "../src/conversation/coalescer.ts";
import "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("REQ-CONV-003 a burst produces one flush after the quiet window", async () => {
  const flushes: string[] = [];
  const c = new Coalescer({ windowMs: 30, maxMs: 500, onFlush: async (k) => void flushes.push(k) });
  c.touch("a");
  await sleep(10);
  c.touch("a");
  await sleep(10);
  c.touch("a");
  await c.idle("a");
  assert.deepEqual(flushes, ["a"]);
});

test("REQ-CONV-003 the hard cap flushes even while messages keep arriving", async () => {
  const flushes: number[] = [];
  const start = Date.now();
  const c = new Coalescer({ windowMs: 40, maxMs: 100, onFlush: async () => void flushes.push(Date.now() - start) });
  const interval = setInterval(() => c.touch("a"), 15);
  await sleep(130);
  clearInterval(interval);
  await c.idle("a");
  assert.ok(flushes.length >= 1, "flushed at least once");
  assert.ok(flushes[0]! < 150, `first flush at ${flushes[0]}ms should be near the 100ms cap`);
});

test("REQ-CONV-005 single flight: a touch during a flush schedules exactly one follow-up", async () => {
  let running = 0;
  let maxRunning = 0;
  let count = 0;
  const c = new Coalescer({
    windowMs: 10,
    maxMs: 100,
    onFlush: async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      count++;
      await sleep(40);
      running--;
    },
  });
  c.touch("a");
  await sleep(20); // now inside the first flush
  c.touch("a");
  c.touch("a");
  await c.idle("a");
  assert.equal(maxRunning, 1);
  assert.equal(count, 2);
});

test("keys are independent and a failing flush does not break the coalescer", async () => {
  const flushes: string[] = [];
  const c = new Coalescer({
    windowMs: 10,
    maxMs: 100,
    onFlush: async (k) => {
      flushes.push(k);
      if (k === "bad") throw new Error("boom");
    },
  });
  c.touch("bad");
  c.touch("good");
  await c.idle("bad");
  await c.idle("good");
  assert.deepEqual(flushes.sort(), ["bad", "good"]);
  c.touch("bad");
  await c.idle("bad");
  assert.equal(flushes.length, 3);
});
