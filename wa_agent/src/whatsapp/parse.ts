import type { InboundMessage, StatusUpdate, WebhookMessage, WebhookPayload } from "./types.ts";
import { log } from "../logger.ts";

export interface ParsedWebhook {
  messages: InboundMessage[];
  statuses: StatusUpdate[];
}

/**
 * Normalize a Cloud API webhook payload (REQ-WH-004..007).
 * Never throws on unexpected shapes: anything unrecognized is logged and skipped.
 */
export function parseWebhook(payload: unknown, expectedPhoneNumberId?: string): ParsedWebhook {
  const out: ParsedWebhook = { messages: [], statuses: [] };
  const body = payload as WebhookPayload | null;
  if (!body || typeof body !== "object" || body.object !== "whatsapp_business_account") {
    log.debug("webhook: ignoring unknown object", { object: body?.object });
    return out;
  }
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") {
        log.debug("webhook: ignoring field", { field: change.field });
        continue;
      }
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id ?? "";
      if (expectedPhoneNumberId && phoneNumberId !== expectedPhoneNumberId) {
        log.warn("webhook: message for a different phone number id, ignoring", { phoneNumberId });
        continue;
      }
      if (value.errors?.length) log.warn("webhook: value-level errors", { errors: value.errors });

      const names = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        if (c?.wa_id && c.profile?.name) names.set(c.wa_id, c.profile.name);
      }
      for (const m of value.messages ?? []) {
        const normalized = normalizeMessage(m, phoneNumberId, names);
        if (normalized) out.messages.push(normalized);
      }
      for (const s of value.statuses ?? []) {
        if (!s?.id) continue;
        out.statuses.push({
          wamid: s.id,
          status: s.status,
          timestamp: Number(s.timestamp) || 0,
          recipientId: s.recipient_id,
          errors: s.errors,
        });
      }
    }
  }
  // REQ-CONV-002: deterministic order by timestamp, then arrival.
  out.messages.sort((a, b) => a.timestamp - b.timestamp);
  return out;
}

function normalizeMessage(m: WebhookMessage, phoneNumberId: string, names: Map<string, string>): InboundMessage | null {
  if (!m || typeof m.id !== "string" || typeof m.from !== "string") return null;
  const base = {
    wamid: m.id,
    from: m.from,
    profileName: names.get(m.from),
    phoneNumberId,
    timestamp: Number(m.timestamp) || Math.floor(Date.now() / 1000),
    rawType: m.type ?? "unknown",
  };
  if (m.type === "text" && typeof m.text?.body === "string") {
    return { ...base, kind: "text", text: m.text.body };
  }
  // Quick-reply buttons and list replies carry a human-readable title; treat as text.
  if (m.type === "interactive") {
    const title = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
    if (title) return { ...base, kind: "text", text: title };
  }
  if (m.type === "button" && m.button?.text) {
    return { ...base, kind: "text", text: m.button.text };
  }
  if (m.errors?.length) log.warn("webhook: inbound message with errors", { wamid: m.id, errors: m.errors });
  return { ...base, kind: "unsupported" };
}
