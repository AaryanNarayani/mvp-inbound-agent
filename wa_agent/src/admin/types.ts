// Wire shapes of the Admin API. Mirrors root spec.md §3; keep in sync.

export type RequestStatus = "new" | "confirmed" | "cancelled" | "no_show";

export interface AgentHealth {
  apiVersion: number;
  agentId: string;
  name: string;
  phoneNumberId: string;
  displayPhoneNumber?: string;
  uptimeSec: number;
  model: string;
  provider: string;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastWebhookAt: string | null;
  counts: { conversationsToday: number; messagesToday: number; handoffsOpen: number; requestsNew: number };
}

export interface ConversationSummary {
  waId: string;
  profileName: string | null;
  mode: "bot" | "human";
  handoffReason: string | null;
  handoffAt: string | null;
  emergency: boolean;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastMessagePreview: string | null;
  unansweredCount: number;
}

export interface Message {
  id: number;
  role: "user" | "assistant";
  kind: "text" | "unsupported" | "tool";
  text: string | null;
  toolCalls?: { name: string; input: unknown }[];
  wamid: string | null;
  createdAt: string;
}

export interface AppointmentRequest {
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
}

export interface Stats {
  day: string;
  conversations: number;
  inboundMessages: number;
  repliesSent: number;
  appointmentRequests: { new: number; confirmed: number; cancelled: number; no_show: number };
  handoffs: number;
  emergencies: number;
  avgReplyLatencyMs: number | null;
  fallbackReplies: number;
}

export type AgentEventType = "message" | "mode" | "appointment_request" | "health";

export interface AgentEvent {
  type: AgentEventType;
  data: Record<string, unknown>;
}
