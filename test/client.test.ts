import { test } from "node:test";
import assert from "node:assert/strict";
import { CloudApiClient, WHATSAPP_TEXT_LIMIT, WhatsAppApiError } from "../src/whatsapp/client.ts";
import "./helpers.ts";

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift() ?? { status: 200, body: { messages: [{ id: "wamid.out" }] } };
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const noSleep = async () => {};

test("REQ-OUT-001/002 sendText posts the documented body and returns the wamid", async () => {
  const { fetchImpl, calls } = fakeFetch([{ status: 200, body: { messages: [{ id: "wamid.sent" }] } }]);
  const client = new CloudApiClient({ accessToken: "TOKEN", phoneNumberId: "PNID", apiVersion: "v27.0", fetchImpl, sleep: noSleep });
  const id = await client.sendText("919999999999", "Hello");
  assert.equal(id, "wamid.sent");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://graph.facebook.com/v27.0/PNID/messages");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer TOKEN");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: "919999999999",
    type: "text",
    text: { preview_url: false, body: "Hello" },
  });
});

test("REQ-OUT-003 markReadAndTyping posts status read with typing indicator and swallows errors", async () => {
  const { fetchImpl, calls } = fakeFetch([{ status: 400, body: { error: { message: "bad" } } }]);
  const client = new CloudApiClient({ accessToken: "T", phoneNumberId: "PNID", fetchImpl, sleep: noSleep });
  await client.markReadAndTyping("wamid.in");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    messaging_product: "whatsapp",
    status: "read",
    message_id: "wamid.in",
    typing_indicator: { type: "text" },
  });
});

test("REQ-OUT-004 retries on 429 and 5xx, not on 400", async () => {
  const ok = { status: 200, body: { messages: [{ id: "wamid.ok" }] } };
  const retry = fakeFetch([{ status: 429, body: {} }, { status: 503, body: {} }, ok]);
  const client = new CloudApiClient({ accessToken: "T", phoneNumberId: "P", fetchImpl: retry.fetchImpl, sleep: noSleep });
  assert.equal(await client.sendText("1", "x"), "wamid.ok");
  assert.equal(retry.calls.length, 3);

  const bad = fakeFetch([{ status: 400, body: { error: { message: "Invalid parameter" } } }, ok]);
  const client2 = new CloudApiClient({ accessToken: "T", phoneNumberId: "P", fetchImpl: bad.fetchImpl, sleep: noSleep });
  await assert.rejects(client2.sendText("1", "x"), (err: unknown) => err instanceof WhatsAppApiError && err.status === 400);
  assert.equal(bad.calls.length, 1);

  const exhausted = fakeFetch([{ status: 500, body: {} }, { status: 500, body: {} }, { status: 500, body: {} }]);
  const client3 = new CloudApiClient({ accessToken: "T", phoneNumberId: "P", fetchImpl: exhausted.fetchImpl, sleep: noSleep });
  await assert.rejects(client3.sendText("1", "x"));
  assert.equal(exhausted.calls.length, 3);
});

test("REQ-OUT-005 truncates bodies over 4096 chars", async () => {
  const { fetchImpl, calls } = fakeFetch([]);
  const client = new CloudApiClient({ accessToken: "T", phoneNumberId: "P", fetchImpl, sleep: noSleep });
  await client.sendText("1", "a".repeat(5000));
  const body = JSON.parse(String(calls[0]!.init.body)) as { text: { body: string } };
  assert.equal(body.text.body.length, WHATSAPP_TEXT_LIMIT);
  assert.ok(body.text.body.endsWith("…"));
});
