import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createWebhookServer } from "../src/server.ts";
import { signBody } from "../src/whatsapp/verify.ts";
import type { InboundMessage } from "../src/whatsapp/types.ts";
import { textMessage, webhookPayload } from "./helpers.ts";

async function withServer(fn: (base: string, received: InboundMessage[][]) => Promise<void>) {
  const received: InboundMessage[][] = [];
  const server = createWebhookServer({
    verifyToken: "verify-me",
    appSecret: "app-secret",
    expectedPhoneNumberId: "PNID",
    onInbound: (m) => received.push(m),
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await fn(base, received);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test("GET /health", () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean };
    assert.equal(body.ok, true);
  }));

test("REQ-WH-001 GET /webhook handshake", () =>
  withServer(async (base) => {
    const ok = await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=4242`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "4242");
    const bad = await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4242`);
    assert.equal(bad.status, 403);
  }));

test("REQ-WH-002/003 POST /webhook verifies the signature and acks before processing", () =>
  withServer(async (base, received) => {
    const raw = JSON.stringify(webhookPayload([textMessage("hello there")]));
    const ok = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signBody(raw, "app-secret") },
      body: raw,
    });
    assert.equal(ok.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(received.length, 1);
    assert.equal(received[0]![0]!.text, "hello there");

    const unsigned = await fetch(`${base}/webhook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw });
    assert.equal(unsigned.status, 401);
    const tampered = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signBody(raw, "wrong-secret") },
      body: raw,
    });
    assert.equal(tampered.status, 401);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(received.length, 1);

    const notJson = "not json";
    const badJson = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: { "X-Hub-Signature-256": signBody(notJson, "app-secret") },
      body: notJson,
    });
    assert.equal(badJson.status, 400);
    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
  }));
