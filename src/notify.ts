import { log, hashId } from "./logger.ts";
import type { WhatsAppClient } from "./whatsapp/client.ts";

export interface StaffEvent {
  type: "handoff" | "emergency" | "appointment_request";
  waId: string;
  profileName: string | null;
  urgency: "low" | "normal" | "high";
  reason: string;
  lastMessages: string[];
  at: string;
}

export interface StaffNotifier {
  /** Attempts every configured channel; never throws (REQ-NOTIFY-001). */
  notify(event: StaffEvent): Promise<void>;
}

export interface NotifierOptions {
  staffNumbers: string[];
  webhookUrl?: string;
  whatsapp: WhatsAppClient;
  fetchImpl?: typeof fetch;
}

export function formatStaffText(e: StaffEvent): string {
  const head =
    e.type === "emergency"
      ? "🚨 EMERGENCY flagged"
      : e.type === "handoff"
        ? `Handoff requested (${e.urgency})`
        : "New appointment request";
  const who = e.profileName ? `${e.profileName} (+${e.waId})` : `+${e.waId}`;
  const lines = [`${head}`, `Patient: ${who}`, `Reason: ${e.reason}`];
  if (e.lastMessages.length) lines.push("", "Recent:", ...e.lastMessages.map((m) => `  ${m}`));
  if (e.type !== "appointment_request") lines.push("", `Reply to the patient directly. Send "#resume ${e.waId}" here to let the bot take over again.`);
  return lines.join("\n");
}

export function createNotifier(opts: NotifierOptions): StaffNotifier {
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    async notify(event) {
      const text = formatStaffText(event);
      const tasks: Promise<void>[] = [];
      for (const to of opts.staffNumbers) {
        tasks.push(
          opts.whatsapp
            .sendText(to, text)
            .then(() => undefined)
            .catch((err) => log.warn("staff WhatsApp notification failed (outside 24h window?)", { to: hashId(to), err })),
        );
      }
      if (opts.webhookUrl) {
        tasks.push(
          fetchImpl(opts.webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...event, text }),
          })
            .then((res) => {
              if (!res.ok) log.warn("staff webhook returned non-2xx", { status: res.status });
            })
            .catch((err) => log.warn("staff webhook failed", { err })),
        );
      }
      if (tasks.length === 0) log.info("staff event (no notification channel configured)", { type: event.type, waId: hashId(event.waId), reason: event.reason });
      await Promise.all(tasks);
    },
  };
}

export const noopNotifier: StaffNotifier = {
  async notify() {},
};
