// Wire types. Mirror of root spec.md §3 exactly; do not add fields here without
// updating the root spec and wa_agent.

export type AgentHealth = {
  agentId: string;
  name: string;
  phoneNumberId: string;
  displayPhoneNumber?: string;
  uptimeSec: number;
  model: string;
  provider: string;
  apiVersion?: number;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastWebhookAt: string | null;
  counts: {
    conversationsToday: number;
    messagesToday: number;
    handoffsOpen: number;
    requestsNew: number;
  };
};

export type ConversationMode = "bot" | "human";

export type ConversationSummary = {
  waId: string;
  profileName: string | null;
  mode: ConversationMode;
  handoffReason: string | null;
  handoffAt: string | null;
  emergency: boolean;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastMessagePreview: string | null;
  unansweredCount: number;
};

export type Message = {
  id: number;
  role: "user" | "assistant";
  kind: "text" | "unsupported" | "tool";
  text: string | null;
  toolCalls?: { name: string; input: unknown }[];
  wamid: string | null;
  createdAt: string;
};

export type RequestStatus = "new" | "confirmed" | "cancelled" | "no_show";

export type AppointmentRequest = {
  id: number;
  waId: string;
  patientName: string;
  reason: string;
  preferredWindow: string;
  callbackNumber: string | null;
  notes: string | null;
  status: RequestStatus;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
};

export type Stats = {
  day: string;
  conversations: number;
  inboundMessages: number;
  repliesSent: number;
  appointmentRequests: { new: number; confirmed: number; cancelled: number; no_show: number };
  handoffs: number;
  emergencies: number;
  avgReplyLatencyMs: number | null;
  fallbackReplies: number;
};

export type AgentEventType = "message" | "mode" | "appointment_request" | "health";

export type AgentEvent = {
  type: AgentEventType;
  agentId: string;
  data: unknown;
};
