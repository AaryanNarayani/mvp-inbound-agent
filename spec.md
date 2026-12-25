# Specification: Clinic WhatsApp Fleet (system contract)

Status: v1.0 (2026-12-25)
Scope: how `wa_agent` and `dashboard` fit together. Requirement ids: `SYS-xxx`.
`wa_agent/spec.md` owns `REQ-xxx` (agent behaviour); `dashboard/spec.md` owns
`DB-xxx` (console behaviour). This file wins on the integration contract.

---

## 1. Components

| Component | Runs as | Owns |
|---|---|---|
| `wa_agent` | one Node process per clinic WhatsApp number | conversations, messages, appointment requests, mode state, LLM calls |
| `dashboard` | one Next.js app per deployment | fleet registry, admin users/sessions, UI |

**SYS-001** An agent MUST be fully functional without the dashboard.
**SYS-002** The dashboard MUST NOT access an agent's database directly; all
reads and writes go through the Admin API (§4).
**SYS-003** A fleet is an ordered list of agents, each identified by a stable
`agentId` string (lowercase, `[a-z0-9-]`), a display name, a base URL and a
bearer token.

## 2. Shared vocabulary

| Term | Meaning |
|---|---|
| Agent | One `wa_agent` instance bound to one phone number id |
| Conversation | All messages between one patient `waId` and one agent |
| Mode | `bot` (agent replies) or `human` (staff own it) |
| Handoff | The transition to `human`, with a reason and timestamp |
| Appointment request | A row recorded by the agent's tool; not a confirmed booking |
| Request status | `new` → `confirmed` \| `cancelled` \| `no_show` |

## 3. Shared data model (wire shapes)

All timestamps are ISO-8601 UTC strings on the wire. Phone numbers are E.164
digits without `+`. The agent never returns raw access tokens.

```ts
type AgentHealth = {
  agentId: string; name: string; phoneNumberId: string; displayPhoneNumber?: string;
  uptimeSec: number; model: string; provider: string;
  lastInboundAt: string | null; lastOutboundAt: string | null; lastWebhookAt: string | null;
  counts: { conversationsToday: number; messagesToday: number; handoffsOpen: number; requestsNew: number };
};

type ConversationSummary = {
  waId: string; profileName: string | null; mode: "bot" | "human";
  handoffReason: string | null; handoffAt: string | null; emergency: boolean;
  lastInboundAt: string | null; lastOutboundAt: string | null;
  lastMessagePreview: string | null; unansweredCount: number;
};

type Message = {
  id: number; role: "user" | "assistant"; kind: "text" | "unsupported" | "tool";
  text: string | null; toolCalls?: { name: string; input: unknown }[];
  wamid: string | null; createdAt: string;
};

type AppointmentRequest = {
  id: number; waId: string; patientName: string; reason: string; preferredWindow: string;
  callbackNumber: string | null; notes: string | null;
  status: "new" | "confirmed" | "cancelled" | "no_show";
  handledBy: string | null; handledAt: string | null; createdAt: string;
};

type Stats = {
  day: string;                         // YYYY-MM-DD in the clinic timezone
  conversations: number; inboundMessages: number; repliesSent: number;
  appointmentRequests: { new: number; confirmed: number; cancelled: number; no_show: number };
  handoffs: number; emergencies: number;
  avgReplyLatencyMs: number | null; fallbackReplies: number;
};
```

## 4. Admin API (served by every agent)

Base path `/api`. Every request MUST carry `Authorization: Bearer <ADMIN_API_TOKEN>`
(**SYS-010**); a missing or wrong token returns `401` with no body detail.
Responses are JSON. Errors use `{ error: { code: string, message: string } }`.

| Method | Path | Returns | Notes |
|---|---|---|---|
| GET | `/api/health` | `AgentHealth` | **SYS-011**. Unauthenticated `GET /health` stays as the liveness probe |
| GET | `/api/stats?day=YYYY-MM-DD` | `Stats` | day defaults to today in the clinic timezone |
| GET | `/api/conversations?mode=&limit=&cursor=` | `{ items: ConversationSummary[], nextCursor }` | newest activity first |
| GET | `/api/conversations/:waId` | `ConversationSummary` | |
| GET | `/api/conversations/:waId/messages?limit=&before=` | `{ items: Message[] }` | oldest first within the page |
| POST | `/api/conversations/:waId/mode` | `ConversationSummary` | body `{ mode, reason?, by }`; **SYS-012** same semantics as `#resume`/`#pause` |
| POST | `/api/conversations/:waId/messages` | `Message` | body `{ text, by }`; staff reply sent as the business; fails with `409` outside the 24-hour window |
| GET | `/api/appointment-requests?status=&day=&limit=` | `{ items: AppointmentRequest[] }` | |
| PATCH | `/api/appointment-requests/:id` | `AppointmentRequest` | body `{ status, by, note? }`; **SYS-013** allowed transitions only from `new` or `confirmed` |
| GET | `/api/events` | SSE stream | **SYS-014** events: `message`, `mode`, `appointment_request`, `health`; each `data:` is the wire type above plus `agentId` |

**SYS-015** Rate limit: 600 requests per minute per token by default (agent env `ADMIN_RATE_LIMIT_PER_MIN`; a console re-rendering a fleet view makes ~10 calls per agent); `429` with
`Retry-After`.
**SYS-016** CORS: the agent allows the dashboard origin(s) from
`ADMIN_CORS_ORIGINS` only; the dashboard SHOULD call agents server-side so no
browser CORS is needed in the default deployment.
**SYS-017** Every mutating endpoint records `by` (dashboard user id or name) in
the agent's log line and, for appointment requests, in `handled_by`.

## 5. Dashboard obligations (summary; detail in `dashboard/spec.md`)

**SYS-020** The dashboard MUST authenticate its own users before any agent
data is shown.
**SYS-021** Agent tokens MUST stay server-side (never shipped to the browser).
**SYS-022** The dashboard MUST tolerate an agent being down: show it as
unreachable with the last known health and keep the rest of the fleet usable.
**SYS-023** Fleet-wide views (overview, appointments) aggregate per-agent
responses client-independently; a slow agent MUST NOT block rendering of the
others (stream or parallel fetch with per-agent timeouts of 5 s).

## 6. Timezones and days

**SYS-030** "Today" means the clinic's local day (`clinic.json` `timezone`).
The agent computes day boundaries; the dashboard passes `day` strings and
displays agent-provided local times. A fleet spanning timezones shows each
agent's own local day.

## 7. Security and privacy

**SYS-040** Tokens: `ADMIN_API_TOKEN` is at least 32 random bytes, hex or
base64, rotated by restarting the agent. **SYS-041** The Admin API logs
hashed `waId`s only. **SYS-042** Message text is returned by the API (staff
need it) but MUST be served only over HTTPS in production. **SYS-043** The
dashboard MUST set `Cache-Control: no-store` on all data responses.

## 8. Versioning

**SYS-050** `AgentHealth` carries `apiVersion` (integer, starts at 1). The
dashboard refuses agents with a higher major version than it understands and
shows a clear message. Additive fields never bump the version.

## 9. Acceptance

- Agent: `wa_agent/test/admin-api.test.ts` covers every row of §4 with an
  in-memory store (401, happy path, transitions, SSE framing).
- Dashboard: `dashboard` tests mock two agents (one healthy, one down) and
  assert SYS-022/023 on the overview.
- Manual: with two agents running locally, the overview shows both, a
  handoff on one appears in the queue within 2 s, confirming a request flips
  its status on the agent.
