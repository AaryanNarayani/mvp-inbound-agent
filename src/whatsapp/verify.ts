import { createHmac, timingSafeEqual } from "node:crypto";

/** Compute the value Meta puts in X-Hub-Signature-256 for a raw body. */
export function signBody(rawBody: Buffer | string, appSecret: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
}

/** REQ-WH-002: constant-time verification over the exact raw bytes. */
export function verifySignature(rawBody: Buffer, header: string | string[] | undefined, appSecret: string): boolean {
  if (!header || Array.isArray(header) || !appSecret) return false;
  const expected = Buffer.from(signBody(rawBody, appSecret), "utf8");
  const received = Buffer.from(header.trim(), "utf8");
  if (expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

export interface HandshakeResult {
  status: 200 | 403;
  body: string;
}

/** REQ-WH-001: Meta's GET verification handshake. */
export function handleVerifyHandshake(query: URLSearchParams, verifyToken: string): HandshakeResult {
  const mode = query.get("hub.mode");
  const token = query.get("hub.verify_token");
  const challenge = query.get("hub.challenge");
  if (mode === "subscribe" && token && verifyToken && token === verifyToken && challenge !== null) {
    return { status: 200, body: challenge };
  }
  return { status: 403, body: "Forbidden" };
}
