import type Anthropic from "@anthropic-ai/sdk";
import type { ClinicProfile } from "../src/config.ts";
import type { InboundMessage } from "../src/whatsapp/types.ts";
import { setLogLevel } from "../src/logger.ts";

setLogLevel("error");

export const profile: ClinicProfile = {
  name: "Test Clinic",
  timezone: "Asia/Kolkata",
  address: "1 Test Street",
  phone: "+91 80 0000 0000",
  emergencyNumber: "112",
  hours: {
    mon: "09:00-13:00,16:00-20:00",
    tue: "09:00-18:00",
    wed: "09:00-18:00",
    thu: "09:00-18:00",
    fri: "09:00-18:00",
    sat: "09:00-14:00",
    sun: "closed",
  },
  services: ["General consultation", "Blood tests"],
  clinicians: [{ name: "Dr. Test", specialty: "GP", days: ["mon", "tue"] }],
  bookingPolicy: "Front desk confirms.",
  unsupportedMediaReply: "I can only read text messages here.",
  emergencyReply: "EMERGENCY: call 112 now.",
  fallbackReply: "Sorry, something went wrong. The team will reply shortly.",
  humanHandoffClosing: "The team will take it from here.",
};

let counter = 0;

export function inbound(from: string, text: string, opts: Partial<InboundMessage> = {}): InboundMessage {
  counter += 1;
  return {
    wamid: `wamid.test.${counter}`,
    from,
    phoneNumberId: "PNID",
    timestamp: Math.floor(Date.now() / 1000),
    kind: "text",
    text,
    rawType: "text",
    ...opts,
  };
}

export function betaMessage(
  content: Anthropic.Beta.BetaContentBlock[],
  stop_reason: Anthropic.Beta.BetaStopReason = "end_turn",
): Anthropic.Beta.BetaMessage {
  return {
    id: `msg_${++counter}`,
    type: "message",
    role: "assistant",
    model: "fake",
    content,
    stop_reason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    context_management: null,
    usage: {
      input_tokens: 100,
      output_tokens: 20,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation: null,
      server_tool_use: null,
      service_tier: null,
      iterations: null,
    },
  } as unknown as Anthropic.Beta.BetaMessage;
}

export function textBlock(text: string): Anthropic.Beta.BetaTextBlock {
  return { type: "text", text, citations: null } as Anthropic.Beta.BetaTextBlock;
}

export function toolUseBlock(name: string, input: Record<string, unknown>, id = `toolu_${++counter}`): Anthropic.Beta.BetaToolUseBlock {
  return { type: "tool_use", id, name, input } as Anthropic.Beta.BetaToolUseBlock;
}

export function webhookPayload(messages: unknown[], opts: { phoneNumberId?: string; contacts?: unknown[]; statuses?: unknown[] } = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550000000", phone_number_id: opts.phoneNumberId ?? "PNID" },
              contacts: opts.contacts ?? [{ wa_id: "919999999999", profile: { name: "Asha" } }],
              messages,
              statuses: opts.statuses,
            },
          },
        ],
      },
    ],
  };
}

export function textMessage(body: string, from = "919999999999", id = `wamid.${++counter}`) {
  return { id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } };
}
