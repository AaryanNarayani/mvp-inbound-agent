import { test } from "node:test";
import assert from "node:assert/strict";
import { handleVerifyHandshake, signBody, verifySignature } from "../src/whatsapp/verify.ts";

test("REQ-WH-001 handshake returns challenge on matching token", () => {
  const q = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "secret", "hub.challenge": "12345" });
  assert.deepEqual(handleVerifyHandshake(q, "secret"), { status: 200, body: "12345" });
});

test("REQ-WH-001 handshake rejects wrong token or mode", () => {
  const bad = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1" });
  assert.equal(handleVerifyHandshake(bad, "secret").status, 403);
  const badMode = new URLSearchParams({ "hub.mode": "unsubscribe", "hub.verify_token": "secret", "hub.challenge": "1" });
  assert.equal(handleVerifyHandshake(badMode, "secret").status, 403);
  assert.equal(handleVerifyHandshake(new URLSearchParams(), "secret").status, 403);
});

test("REQ-WH-002 signature verifies over raw bytes", () => {
  const body = Buffer.from('{"a":1, "b": "ü"}');
  const sig = signBody(body, "app-secret");
  assert.ok(sig.startsWith("sha256="));
  assert.equal(verifySignature(body, sig, "app-secret"), true);
  assert.equal(verifySignature(Buffer.from('{"a":1,"b":"ü"}'), sig, "app-secret"), false, "re-serialized body must fail");
  assert.equal(verifySignature(body, sig, "other"), false);
  assert.equal(verifySignature(body, undefined, "app-secret"), false);
  assert.equal(verifySignature(body, "sha256=abc", "app-secret"), false);
  assert.equal(verifySignature(body, sig, ""), false);
});
