// Shapes of the Meta WhatsApp Cloud API webhook payload and send API (spec §3).
// Only the fields we read are typed; everything else is passed through as unknown.

export interface WebhookPayload {
  object: string;
  entry?: WebhookEntry[];
}

export interface WebhookEntry {
  id: string;
  changes?: WebhookChange[];
}

export interface WebhookChange {
  field: string;
  value: WebhookValue;
}

export interface WebhookValue {
  messaging_product?: string;
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: WebhookMessage[];
  statuses?: WebhookStatus[];
  errors?: unknown[];
}

export interface WebhookMessage {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  text?: { body?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  button?: { text?: string; payload?: string };
  errors?: unknown[];
  [key: string]: unknown;
}

export interface WebhookStatus {
  id: string;
  status: "sent" | "delivered" | "read" | "failed" | string;
  timestamp: string;
  recipient_id?: string;
  errors?: unknown[];
}

/** Normalized inbound message (REQ-WH-005). */
export interface InboundMessage {
  wamid: string;
  from: string;
  profileName?: string;
  phoneNumberId: string;
  timestamp: number;
  kind: "text" | "unsupported";
  text?: string;
  rawType: string;
}

export interface StatusUpdate {
  wamid: string;
  status: string;
  timestamp: number;
  recipientId?: string;
  errors?: unknown[];
}

export interface SendMessageResponse {
  messaging_product?: string;
  contacts?: { input: string; wa_id: string }[];
  messages?: { id: string }[];
  error?: { message?: string; type?: string; code?: number; error_subcode?: number; fbtrace_id?: string };
}
