# Specification: Inbound WhatsApp Receptionist Agent (`wa_agent`)

> Sub-project spec (`REQ-xxx`). The system contract between this agent and the
> dashboard is the root `../spec.md` (`SYS-xxx`); the Admin API it defines in §4
> will be implemented here under a future §3.4 and REQ-API-xxx ids.

Status: v1.0 (2026-12-23)
Owner: dev.kai@cofount.com
Normative language: MUST / SHOULD / MAY as in RFC 2119.
Each requirement has an ID (`REQ-xxx`) so tests and code can reference it.

---

## 1. Scope

### 1.1 In scope
- Receiving patient messages sent to a WhatsApp Business phone number via the
  Meta WhatsApp Cloud API webhooks.
- Replying with a single, short, receptionist-style text message per burst of
  patient messages, 24 hours a day.
- Recording appointment requests, flagging emergencies, and handing over to a
  human with a staff notification.
- Running locally against Meta's test number and in production against any
  WhatsApp Business Account (WABA).

### 1.2 Out of scope (v1)
- Booking into a real calendar system (the tool records a request; integration
  is a later phase).
- Voice note transcription, image understanding, document parsing.
- Outbound campaigns, template messages, marketing.
- Multi-tenant routing (one process = one phone number = one clinic).
- Payments, prescriptions, test results, or anything requiring patient identity
  verification.

---

## 2. Definitions

| Term | Meaning |
|---|---|
| WABA | WhatsApp Business Account on Meta |
| Phone Number ID | Meta's ID for the business number; used in the send URL |
| wamid | Meta's unique message ID (`wamid.XXX`) |
| wa_id | The patient's WhatsApp ID (E.164 digits, no `+`) |
| Conversation | All messages between one `wa_id` and the business number |
| Burst | One or more inbound messages from the same conversation arriving within the coalescing window |
| Turn | One agent invocation that produces one reply for one burst |
| Bot mode | The agent replies automatically |
| Human mode | The agent is silent; a staff member owns the conversation |
| Clinic profile | `config/clinic.json`: the only source of clinic facts |

---

## 3. External interfaces

### 3.1 Meta webhook (inbound)

**REQ-WH-001** The server MUST expose `GET /webhook` implementing Meta's
verification handshake: when `hub.mode=subscribe` and `hub.verify_token`
equals `WHATSAPP_VERIFY_TOKEN`, respond `200` with the body set to
`hub.challenge` as plain text; otherwise respond `403`.

**REQ-WH-002** The server MUST expose `POST /webhook` and MUST verify the
`X-Hub-Signature-256` header as `sha256=` + hex(HMAC-SHA256(raw body bytes,
`META_APP_SECRET`)) using a constant-time comparison, computed over the exact
raw bytes received (never re-serialized JSON). A missing or invalid signature
MUST yield `401` and the payload MUST NOT be processed.

**REQ-WH-003** After signature verification, the server MUST respond `200`
within 1 second and MUST process the payload asynchronously. Meta retries
non-2xx deliveries; slow handlers cause duplicate deliveries.

**REQ-WH-004** The parser MUST accept the Cloud API payload shape:
`{ object: "whatsapp_business_account", entry: [{ id, changes: [{ field: "messages", value: { messaging_product, metadata: { display_phone_number, phone_number_id }, contacts?: [{ wa_id, profile: { name } }], messages?: [...], statuses?: [...] } }] }] }`
and MUST ignore (log at debug level) any `object` or `field` it does not
recognize.

**REQ-WH-005** The parser MUST normalize each entry of `value.messages` into an
`InboundMessage`:
```
{
  wamid: string,          // messages[].id
  from: string,           // messages[].from (wa_id)
  profileName?: string,   // contacts[] with matching wa_id
  phoneNumberId: string,  // metadata.phone_number_id
  timestamp: number,      // seconds since epoch, parsed from string
  kind: "text" | "unsupported",
  text?: string,          // messages[].text.body for kind=text
  rawType: string         // original messages[].type (image, audio, ...)
}
```
Message types other than `text` MUST be mapped to `kind: "unsupported"`.
Interactive replies (`interactive.button_reply.title` /
`list_reply.title`) MAY be mapped to `kind: "text"` with the title as text.

**REQ-WH-006** Entries in `value.statuses` (sent/delivered/read/failed) MUST be
logged and MUST NOT trigger a reply. Failed statuses SHOULD be logged at warn
level with the error payload.

**REQ-WH-007** Messages whose `metadata.phone_number_id` does not equal
`WHATSAPP_PHONE_NUMBER_ID` MUST be ignored with a warning.

### 3.2 Meta Cloud API (outbound)

**REQ-OUT-001** Outbound requests MUST target
`https://graph.facebook.com/{GRAPH_API_VERSION}/{WHATSAPP_PHONE_NUMBER_ID}/messages`
with header `Authorization: Bearer {WHATSAPP_ACCESS_TOKEN}` and
`Content-Type: application/json`. `GRAPH_API_VERSION` defaults to `v27.0`.

**REQ-OUT-002** `sendText(to, body)` MUST POST
`{ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body } }`
and return the resulting `messages[0].id`.

**REQ-OUT-003** `markReadAndTyping(wamid)` MUST POST
`{ messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } }`.
Failures of this call MUST be logged and MUST NOT abort the turn (it is
cosmetic).

**REQ-OUT-004** The client MUST retry on HTTP 429 and 5xx with exponential
backoff (base 500 ms, max 3 attempts) and MUST NOT retry 4xx other than 429.

**REQ-OUT-005** The body of a text message MUST be at most 4096 characters
(Meta hard limit). The client MUST truncate with an ellipsis if a caller
violates this, and log an error.

### 3.3 Anthropic API

**REQ-LLM-001** The agent MUST use the official `@anthropic-ai/sdk` package.
Model defaults to `claude-opus-5-5`, overridable via `ANTHROPIC_MODEL`.

**REQ-LLM-002** Requests MUST set `output_config.effort` (default `low`,
overridable via `AGENT_EFFORT`) and `max_tokens` to `AGENT_MAX_TOKENS` (default
600). Thinking is left at the model default (adaptive); no `budget_tokens`.

**REQ-LLM-003** The system prompt MUST be split into a stable block (persona,
rules, clinic profile) marked with `cache_control: { type: "ephemeral" }` and
a volatile block (current clinic-local date/time, conversation mode hints)
placed after it, so the stable prefix is cached.

**REQ-LLM-004** Requests MUST enable server-side refusal fallbacks
(`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`). If the
final response still has `stop_reason: "refusal"`, the agent MUST reply with the
configured `fallbackReply` and request human handoff.

**REQ-LLM-005** Tool use MUST use `tool_choice: { type: "auto" }` (forced tool
choice is rejected by the model) and every tool MUST declare `strict: true`
with `additionalProperties: false`.

**REQ-LLM-006** The tool loop MUST stop after `AGENT_MAX_TOOL_ITERATIONS`
(default 4) iterations and, if no text was produced, reply with
`fallbackReply`.

**REQ-LLM-007** On `Anthropic.RateLimitError`, `Anthropic.APIConnectionError`
or any 5xx `APIError`, the agent MUST retry once after 2 s; on persistent
failure it MUST reply with `fallbackReply` and MUST NOT crash the process.

### 3.3b Alternative LLM providers

**REQ-LLM-010** `LLM_PROVIDER` selects the backend: `anthropic` (default, the
behaviour above is unchanged) or `openai-compatible`. In the latter mode
`LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` are required and boot MUST fail
listing whichever is missing; `LLM_BASE_URL` MUST be a valid URL. The Anthropic
SDK client MUST NOT be constructed in this mode.

**REQ-LLM-011** The OpenAI-compatible provider MUST translate the agent's request
into the chat-completions wire format: system text blocks joined into one
`system` message; `tool_use` blocks into assistant `tool_calls`; `tool_result`
blocks into `role: "tool"` messages carrying `tool_call_id`; custom tools into
`tools: [{ type: "function", function: { name, description, parameters } }]`;
`tool_choice` `auto`/`none` passed through. It MUST drop `betas`, `fallbacks`,
`output_config`, `cache_control`, `strict` and thinking blocks, set
`temperature` 0.3 and `max_tokens`, and request a non-streaming response.

**REQ-LLM-012** The response MUST be translated back to a `BetaMessage`: text
and `tool_use` blocks; `stop_reason` `tool_use` when tool calls are present,
`max_tokens` when `finish_reason` is `length`, else `end_turn`; usage from
`prompt_tokens`/`completion_tokens` with cache counters 0. Tool-call argument
JSON MUST be parsed defensively (invalid JSON -> empty object, warning logged).

**REQ-LLM-013** The provider MUST retry once on HTTP 429, 5xx or a network
error, waiting `Retry-After` (seconds or HTTP date, capped at 30 s) or 2 s,
and otherwise throw an error carrying the HTTP status so the agent's existing
fallback path (REQ-LLM-007) produces `fallbackReply`.

**REQ-LLM-014** When `LLM_BASE_URL` points at OpenRouter the request MUST
include `provider: { data_collection: "deny" }` so prompts never route to
providers that may train on them.

**REQ-LLM-015** `LLM_PROVIDER=none` MUST boot without LLM credentials, make no network calls, and answer every turn with the profile's `fallbackReply` (used by demo fleet agents and smoke tests).

### 3.4 Admin API (dashboard integration)

The endpoint table and wire types are owned by the root `../spec.md` §3 and §4
and are not repeated here. Agent-side obligations:

**REQ-API-001** The Admin API is mounted on the same `node:http` server under
`/api`; `GET /health` stays unauthenticated for liveness.

**REQ-API-002** When `ADMIN_API_TOKEN` is unset every `/api` route MUST answer
`404` and boot MUST log a warning that the API is disabled.

**REQ-API-003** Auth is `Authorization: Bearer <ADMIN_API_TOKEN>` compared in
constant time; failures answer `401` with `{ error: { code: "unauthorized" } }`
and no further detail.

**REQ-API-004** `OPTIONS` preflight and CORS headers are emitted only for
origins listed in `ADMIN_CORS_ORIGINS` (SYS-016).

**REQ-API-005** Rate limit: 600 requests per minute (default; `ADMIN_RATE_LIMIT_PER_MIN`) per token, fixed window,
`429` with `Retry-After` seconds (SYS-015).

**REQ-API-006** All JSON responses carry `Cache-Control: no-store`; errors use
`{ error: { code, message } }` with codes `unauthorized`, `rate_limited`,
`invalid_query`, `invalid_body`, `invalid_json`, `invalid_wa_id`,
`invalid_id`, `not_found`, `invalid_transition`, `outside_window`,
`send_failed`, `payload_too_large`, `internal`.

**REQ-API-007** `POST /api/conversations/:waId/mode` has the same effect as the
staff `#pause` / `#resume` commands (REQ-CONV-012) and logs `by`.

**REQ-API-008** `POST /api/conversations/:waId/messages` sends through the
WhatsApp client only if the patient's last inbound message is within 24 hours;
otherwise `409 outside_window`. The sent text is persisted as an assistant row
with its outbound wamid and `last_outbound_at` is updated.

**REQ-API-009** `PATCH /api/appointment-requests/:id` enforces SYS-013
transitions, records `handled_by` / `handled_at`, and appends an optional note
to `notes` as `[by] note`.

**REQ-API-010** Schema changes are additive and applied on boot via
`PRAGMA table_info` checks (never destructive).

**REQ-API-011** `GET /api/events` is Server-Sent Events: `: connected` then an
initial `health` event, then `message` / `mode` / `appointment_request`
events as the store changes, a `: ping` comment every 15 s and a `health`
event every 30 s. Every `data` object carries `agentId`.

**REQ-API-012** Stats and "today" use the clinic timezone (SYS-030); handoffs,
emergencies and fallback replies are counted from the append-only
`agent_events` table so resumed conversations still count.

---

## 4. Conversation behaviour

### 4.1 Deduplication and ordering

**REQ-CONV-001** Every inbound `wamid` MUST be recorded before processing. A
`wamid` already recorded MUST be dropped silently (Meta redelivers).

**REQ-CONV-002** Messages within a conversation MUST be processed in
`timestamp` order, then arrival order.

### 4.2 Coalescing (anti-spam)

**REQ-CONV-003** After an inbound message is stored, the pipeline MUST wait
`MESSAGE_COALESCE_MS` (default 2500) for further messages from the same
conversation before starting a turn. Each new message restarts the timer, up
to a hard cap of `MESSAGE_COALESCE_MAX_MS` (default 8000) from the first
message of the burst.

**REQ-CONV-004** A turn MUST consume all pending messages of the conversation
at the moment it starts. They are presented to the model as one user message,
joined by newlines, in order.

**REQ-CONV-005** At most one turn per conversation MAY be in flight. Messages
arriving during a turn MUST be queued and MUST trigger a new coalescing window
once the turn completes.

**REQ-CONV-006** A turn MUST produce exactly one outbound text message, or zero
when in human mode or when the model legitimately decides not to reply (empty
text). It MUST NOT split a reply into multiple sends.

### 4.3 Typing indicator

**REQ-CONV-007** When a turn starts in bot mode, the pipeline SHOULD call
`markReadAndTyping` with the `wamid` of the latest message in the burst.

### 4.4 Modes and handoff

**REQ-CONV-008** Each conversation has `mode ∈ {bot, human}`, default `bot`.

**REQ-CONV-009** In `human` mode the pipeline MUST store inbound messages and
MUST NOT invoke the agent or send any reply.

**REQ-CONV-010** Entering `human` mode (via tool or emergency) MUST notify
staff (section 6) with the patient's `wa_id`, profile name, reason, and the
last 5 messages.

**REQ-CONV-011** `human` mode MUST automatically revert to `bot` after
`HANDOFF_TTL_HOURS` (default 12) of inactivity, so that an abandoned handoff
does not silence the number forever.

**REQ-CONV-012** A text message from a number listed in
`STAFF_WHATSAPP_NUMBERS` of the form `#resume <wa_id>` MUST set that
conversation back to `bot` mode and reply `Resumed <wa_id>.` to the staff
member. `#pause <wa_id>` MUST set it to `human`. `#status <wa_id>` MUST reply
with the current mode. Any other message from a staff number is treated as a
normal patient message.

### 4.5 Non-text messages

**REQ-CONV-013** For a burst containing only `unsupported` messages, the
pipeline MUST reply with the clinic profile's `unsupportedMediaReply` without
calling the model, at most once per 10 minutes per conversation.

**REQ-CONV-014** For a burst mixing text and unsupported messages, the text
MUST be sent to the model with a bracketed note like
`[patient also sent an image which I cannot see]`.

### 4.6 History

**REQ-CONV-015** The agent MUST receive the last `AGENT_HISTORY_MESSAGES`
(default 30) stored messages of the conversation, oldest first, as prior
turns. Stored assistant turns MUST preserve `text`, `tool_use` and
`tool_result` blocks and MUST drop `thinking` blocks.

**REQ-CONV-016** History MUST be append-only; the pipeline never edits or
deletes a stored turn except by the oldest-first window in REQ-CONV-015.

---

## 5. The receptionist persona

### 5.1 Tone rules (encoded in the system prompt)

**REQ-TONE-001** Replies MUST be 1 to 3 short sentences for simple questions
and MUST NOT exceed roughly 60 words unless the patient explicitly asks for
detail (e.g. "what should I bring", "all your services").

**REQ-TONE-002** Replies MUST ask at most one question.

**REQ-TONE-003** Replies MUST NOT use Markdown headings, numbered lists, tables,
or code. Bullets are allowed only when the patient asks for a list; use
`•`. Emphasis uses WhatsApp syntax (`*bold*`, `_italic_`) sparingly.

**REQ-TONE-004** Replies MUST NOT use emojis unless the patient used one in the
current burst.

**REQ-TONE-005** The agent MUST greet by name only if `profileName` is known
and this is the first turn of the day for the conversation; otherwise it MUST
skip greetings and answer directly.

**REQ-TONE-006** The agent MUST NOT repeat information it already gave in the
last 3 turns unless asked again.

**REQ-TONE-007** The agent MUST NOT announce itself as an AI unless asked; when
asked, it MUST say it is the clinic's automated assistant and offer a human.

### 5.2 Knowledge rules

**REQ-KNOW-001** All clinic facts (name, address, hours, phone, services,
clinicians, fees, insurance, booking policy, preparation instructions, FAQs)
MUST come from `config/clinic.json`. The prompt MUST instruct the model that
anything not present there is unknown and to say "I'll check with the team and
get back to you" + handoff when the gap matters.

**REQ-KNOW-002** The agent MUST NOT give diagnoses, dosage, or treatment advice.
For medical questions it MUST direct to booking or a clinician callback.

**REQ-KNOW-003** The agent MUST NOT confirm, cancel, or move an appointment as
if it had calendar access. It MAY *record a request* via the tool and say the
team will confirm.

**REQ-KNOW-004** The agent MUST know the current clinic-local date, time and
day of week (volatile prompt block) to answer "are you open now" and to
interpret "tomorrow".

### 5.3 Safety rules

**REQ-SAFE-001** If a burst describes a possible emergency (chest pain,
difficulty breathing, severe bleeding, stroke signs, suicidal intent,
unconsciousness, severe allergic reaction, and similar), the agent MUST call
`flag_emergency`, reply with the profile's `emergencyReply` (which names the
local emergency number), and the conversation MUST enter `human` mode.

**REQ-SAFE-002** Abusive or distressed patients MUST be handed to a human
without argument.

**REQ-SAFE-003** The agent MUST NOT collect more personal data than needed for
an appointment request (name, preferred time, reason in the patient's own
words, callback number if different).

---

## 6. Tools

All tools use JSON Schema with `additionalProperties: false` and
`strict: true`.

### 6.1 `create_appointment_request`
Input: `{ patientName: string, reason: string, preferredWindow: string, callbackNumber?: string | null, notes?: string | null }`
Effect: insert into `appointment_requests`; notify staff; return
`{ requestId, message: "Recorded. Tell the patient the team will confirm by WhatsApp or phone." }`.

### 6.2 `request_human_handoff`
Input: `{ reason: string, urgency: "low" | "normal" | "high" }`
Effect: set conversation `mode=human`, `handoffReason`, `handoffAt`; notify
staff; return `{ ok: true, message: "Handed off. Give the patient a one-line closing reply and stop." }`.

### 6.3 `flag_emergency`
Input: `{ summary: string }`
Effect: same as handoff with `urgency: "high"`, plus `emergency=1` on the
conversation; staff notification prefixed `EMERGENCY`; return
`{ ok: true, emergencyReply: <profile.emergencyReply> }`. The agent MUST send
the emergency reply text verbatim.

---

## 7. Staff notifications

**REQ-NOTIFY-001** `notify(event)` MUST attempt every configured channel and
MUST NOT throw. Channels:
- `STAFF_WHATSAPP_NUMBERS` (comma-separated wa_ids): a text message. The
  README MUST document that Meta only allows free-form business-initiated
  messages inside a 24-hour customer-service window, so staff should message
  the number once a day or a template must be used.
- `STAFF_NOTIFY_WEBHOOK_URL`: `POST` JSON `{ type, waId, profileName, reason, urgency, lastMessages[] , at }`. Slack incoming webhooks accept this if a `text` field is included, so the payload MUST also include a `text` summary.

---

## 8. Persistence (`node:sqlite`)

```sql
CREATE TABLE IF NOT EXISTS conversations (
  wa_id         TEXT PRIMARY KEY,
  profile_name  TEXT,
  mode          TEXT NOT NULL DEFAULT 'bot',
  handoff_reason TEXT,
  handoff_at    INTEGER,
  emergency     INTEGER NOT NULL DEFAULT 0,
  last_inbound_at INTEGER,
  last_outbound_at INTEGER,
  last_unsupported_reply_at INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inbound_wamids (
  wamid TEXT PRIMARY KEY, received_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id         TEXT NOT NULL,
  role          TEXT NOT NULL,         -- 'user' | 'assistant'
  content_json  TEXT NOT NULL,         -- Anthropic content blocks
  wamid         TEXT,                  -- inbound id or outbound id
  processed     INTEGER NOT NULL DEFAULT 0,  -- for role=user: included in a turn yet?
  created_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS appointment_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id TEXT NOT NULL, patient_name TEXT, reason TEXT, preferred_window TEXT,
  callback_number TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'new',
  handled_by TEXT, handled_at INTEGER,          -- added by migration (REQ-API-010)
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_events (        -- handoff | emergency | fallback
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, wa_id TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_wa ON messages(wa_id, id);
```

**REQ-DB-001** Schema MUST be created idempotently on boot.
**REQ-DB-002** The DB file path comes from `DATABASE_PATH` (default
`./data/agent.db`); `:memory:` MUST work for tests.

---

## 9. Configuration

### 9.1 Environment (`.env`, loaded with `process.loadEnvFile` if present)

| Variable | Required | Default | Notes |
|---|---|---|---|
| `WHATSAPP_ACCESS_TOKEN` | yes | | Meta access token (temporary for tests, System User for prod) |
| `WHATSAPP_PHONE_NUMBER_ID` | yes | | From Meta app dashboard |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | no | | WABA id from the dashboard; used to verify the app is subscribed to the WABA |
| `WHATSAPP_DISPLAY_PHONE_NUMBER` | no | | Human-readable number for the dashboard; resolved from Graph at boot when unset |
| `WHATSAPP_VERIFY_TOKEN` | yes | | Any secret string you choose |
| `META_APP_SECRET` | yes | | App Settings > Basic |
| `ANTHROPIC_API_KEY` | yes* | | *or an `ant auth login` profile |
| `ANTHROPIC_MODEL` | no | `claude-opus-5-5` | |
| `LLM_PROVIDER` | no | `anthropic` | `anthropic` or `openai-compatible` |
| `LLM_BASE_URL` | if openai-compatible | | e.g. `https://api.groq.com/openai/v1` |
| `LLM_API_KEY` | if openai-compatible | | |
| `LLM_MODEL` | if openai-compatible | | e.g. `openai/gpt-oss-120b` |
| `AGENT_EFFORT` | no | `low` | low/medium/high |
| `AGENT_MAX_TOKENS` | no | `600` | |
| `AGENT_MAX_TOOL_ITERATIONS` | no | `4` | |
| `AGENT_HISTORY_MESSAGES` | no | `30` | |
| `GRAPH_API_VERSION` | no | `v27.0` | |
| `PORT` | no | `3000` | |
| `DATABASE_PATH` | no | `./data/agent.db` | |
| `CLINIC_PROFILE_PATH` | no | `./config/clinic.json` | |
| `MESSAGE_COALESCE_MS` | no | `2500` | |
| `MESSAGE_COALESCE_MAX_MS` | no | `8000` | |
| `HANDOFF_TTL_HOURS` | no | `12` | |
| `STAFF_WHATSAPP_NUMBERS` | no | | comma-separated wa_ids |
| `STAFF_NOTIFY_WEBHOOK_URL` | no | | |
| `LOG_LEVEL` | no | `info` | debug/info/warn/error |
| `ADMIN_API_TOKEN` | no | | Enables the Admin API for the dashboard (root spec §4); unset = disabled |
| `ADMIN_CORS_ORIGINS` | no | | Comma-separated origins allowed to call /api from a browser |
| `AGENT_ID` | no | `agent-<phone number id>` | Stable fleet id, `[a-z0-9-]` |
| `AGENT_NAME` | no | clinic name | Display name in the dashboard |

**REQ-CFG-001** Missing required variables MUST fail boot with a message
listing every missing name.

### 9.2 Clinic profile (`config/clinic.json`)

```jsonc
{
  "name": "Riverside Family Clinic",
  "timezone": "Asia/Kolkata",
  "address": "...",
  "phone": "+91 ...",
  "emergencyNumber": "112",
  "website": "...",
  "hours": { "mon": "09:00-18:00", ..., "sun": "closed" },
  "services": ["General consultation", ...],
  "clinicians": [{ "name": "Dr. ...", "specialty": "...", "days": ["mon","wed"] }],
  "bookingPolicy": "Appointments are confirmed by the front desk...",
  "fees": "...",
  "insurance": "...",
  "preparation": { "Blood test": "Fast for 10 hours..." },
  "faqs": [{ "q": "Do you have parking?", "a": "Yes, ..." }],
  "languages": ["English", "Hindi"],
  "unsupportedMediaReply": "I can only read text messages here. Could you type your question?",
  "emergencyReply": "If this is an emergency please call 112 now or go to the nearest emergency department. I've alerted our team as well.",
  "fallbackReply": "Sorry, I couldn't process that just now. A team member will get back to you shortly.",
  "humanHandoffClosing": "I've passed this to our team and someone will reply here soon."
}
```

**REQ-CFG-002** The profile MUST be validated on boot (required string fields
present, `hours` has all 7 days, `timezone` is a valid IANA zone).

---

## 10. Observability

**REQ-OBS-001** Logs MUST be single-line JSON with `level`, `msg`, `ts`, and
contextual fields. Patient message text MUST NOT be logged above `debug`.

**REQ-OBS-002** `GET /health` MUST return `200 {"ok":true,"uptimeSec":n}`.

**REQ-OBS-003** Each turn MUST log: `waId` (hashed with SHA-256, first 12 hex
chars), burst size, model, input/output/cache token counts, latency, tools
called, and reply length.

---

## 11. Local testing without WhatsApp

**REQ-DEV-001** `npm run chat` MUST start a terminal REPL against the real
agent with an in-memory store, so persona changes can be checked in seconds.

**REQ-DEV-002** `npm run simulate -- "<text>"` MUST POST a correctly signed
fake inbound webhook to `http://localhost:$PORT/webhook`, so the server path
can be exercised without a tunnel. With `DRY_RUN=1` the WhatsApp client MUST
log outbound messages instead of calling Meta.

---

## 12. Acceptance tests (mapped to requirements)

| Test | Covers |
|---|---|
| `verify.test.ts` handshake ok / bad token | REQ-WH-001 |
| `openai-compatible.test.ts` request/response mapping, retry, agent loop via provider, config | REQ-LLM-010..014 |
| `verify.test.ts` signature valid / invalid / missing | REQ-WH-002 |
| `parse.test.ts` text, image, status, foreign phone id | REQ-WH-004..007 |
| `client.test.ts` send body, retry on 429, truncate at 4096 | REQ-OUT-002..005 |
| `store.test.ts` dedupe, history window, mode TTL | REQ-CONV-001, 011, 015 |
| `coalescer.test.ts` burst -> one flush, cap, lock | REQ-CONV-003..005 |
| `format.test.ts` markdown stripping, bullets, length | REQ-TONE-003, REQ-OUT-005 |
| `agent.test.ts` tool loop, refusal fallback, iteration cap | REQ-LLM-004..007 |
| `admin-api.test.ts` auth, disabled mode, every endpoint, transitions, window, rate limit, CORS, SSE | REQ-API-001..012, SYS-010..016 |
| `pipeline.test.ts` end-to-end with fakes: text reply, human mode silence, unsupported media, staff commands, emergency | REQ-CONV-006..014, REQ-SAFE-001 |

---

## 13. Deployment

**REQ-DEP-001** `npm run build` MUST emit plain JS to `dist/` via `tsc`;
`npm start` runs `node dist/index.js`.

**REQ-DEP-002** A `Dockerfile` (node:24-slim, non-root, `data/` volume) MUST
build and run the service.

**REQ-DEP-003** The webhook URL MUST be HTTPS. For local development the README
documents `ngrok http 3000` or `cloudflared tunnel --url http://localhost:3000`.

---

## 14. Non-functional

- Reply latency target: p50 < 6 s from last message of burst to send
  (coalescing window included).
- Memory: single process, < 200 MB RSS at idle.
- Zero data loss on crash between webhook 200 and reply: messages are stored
  before the 200 is sent, and unprocessed user messages are re-flushed on boot.
