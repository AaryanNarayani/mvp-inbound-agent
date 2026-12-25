# Plan: 24/7 Inbound WhatsApp Receptionist Agent (`wa_agent`)

> Sub-project plan. This folder is one agent in the fleet described by the root
> `../plan.md`; Phase B there (Admin API, appointment status workflow, agent
> identity, SSE) is the next work in this folder. The integration contract is
> the root `../spec.md` §4.

> Companion document: `spec.md` holds the normative requirements (what the system
> MUST do). This file is the build plan (how and in what order we get there).

## 1. Goal

A WhatsApp number for a clinic that answers patient messages around the clock the
way a good front-desk receptionist would: short, warm, accurate, one reply per
patient message, never a wall of text, never spam. It handles the routine 80%
(hours, location, services, booking requests, prep instructions, insurance,
"is the doctor in today") and cleanly hands the rest to a human.

Testable on any WhatsApp Business account via the official Meta **WhatsApp Cloud
API** (Graph API `v27.0`). No unofficial libraries, no browser automation.

## 2. Guiding principles

1. **Receptionist, not chatbot.** 1 to 3 sentences. Answer the question asked.
   One follow-up question at most. No bullet lists unless the patient asks for a
   list. No emojis unless the patient uses them first.
2. **One reply per burst.** Patients type in bursts ("hi", "i need an appt",
   "for tomorrow"). We wait a short window, read the whole burst, and send one
   answer. This is the single biggest "not spam" lever.
3. **Never guess clinic facts.** Everything about the clinic comes from a config
   file. If it is not in the config, the agent says it will check with the team.
4. **Know when to stop.** Emergencies, complaints, medical advice, anything
   outside the config -> short reply + human handoff. Once a human is in, the bot
   goes quiet for that conversation.
5. **Boring, native infrastructure.** Node 24 built-ins: `node:http`,
   `node:sqlite`, `node:crypto`, `node:test`, global `fetch`,
   `process.loadEnvFile`. One runtime dependency: `@anthropic-ai/sdk`.
   TypeScript runs directly under Node's type stripping in dev; `tsc` for prod.

## 3. Architecture (one process)

```
WhatsApp user ──> Meta Cloud API ──POST /webhook──> node:http server
                                                        │ verify X-Hub-Signature-256
                                                        │ parse payload -> InboundMessage[]
                                                        │ 200 OK immediately
                                                        ▼
                                                   Store (node:sqlite)
                                                   - dedupe by wamid
                                                   - conversation state
                                                   - message history
                                                        ▼
                                                   Coalescer (per conversation)
                                                   - wait N ms for more messages
                                                   - one in-flight turn per conversation
                                                        ▼
                                                   Agent (Claude, tool loop)
                                                   - system prompt from clinic config
                                                   - tools: appointment request,
                                                     human handoff, emergency flag
                                                        ▼
                                                   Formatter (WhatsApp-safe text)
                                                        ▼
                                                   WhatsApp client (fetch)
                                                   - mark read + typing indicator
                                                   - send single text reply
                                                        │
                                                   Notifier -> staff WhatsApp / webhook
```

### Modules

| Path | Responsibility |
|---|---|
| `src/index.ts` | Boot: load env, open DB, start server, wire pipeline, graceful shutdown |
| `src/config.ts` | Typed env loading and validation; clinic profile loading |
| `src/server.ts` | `node:http` routes: `GET /webhook` (verify), `POST /webhook`, `GET /health` |
| `src/whatsapp/verify.ts` | HMAC-SHA256 signature check, verify-token handshake |
| `src/whatsapp/types.ts` | Webhook payload and send-API types |
| `src/whatsapp/parse.ts` | Payload -> normalized `InboundMessage[]` (text, non-text, statuses) |
| `src/whatsapp/client.ts` | `sendText`, `markReadAndTyping` via Graph API |
| `src/conversation/store.ts` | SQLite schema + queries (conversations, messages, appointment requests) |
| `src/conversation/coalescer.ts` | Debounce window + per-conversation lock |
| `src/agent/prompt.ts` | Builds the receptionist system prompt from the clinic profile |
| `src/agent/tools.ts` | Tool JSON schemas + executors |
| `src/agent/agent.ts` | Claude call loop, history assembly, refusal/error fallbacks |
| `src/agent/format.ts` | Markdown -> WhatsApp formatting, length guard |
| `src/pipeline.ts` | Orchestrates inbound -> store -> coalesce -> agent -> send |
| `src/notify.ts` | Staff notifications (WhatsApp numbers and/or generic webhook) |
| `src/logger.ts` | Minimal structured JSON logger |
| `config/clinic.json` | The only place clinic facts live |
| `scripts/chat.ts` | Local terminal chat with the agent (no WhatsApp needed) |
| `scripts/simulate-webhook.ts` | Posts a signed fake inbound webhook at the local server |
| `test/*.test.ts` | `node:test` unit and pipeline tests with fakes |

## 4. Build phases

### Phase 0: Docs (this commit)
- [x] `plan.md`
- [x] `spec.md`

### Phase 1: Skeleton and WhatsApp plumbing
- `package.json`, `tsconfig.json`, `.env.example`, `.gitignore`
- `config.ts`, `logger.ts`
- `server.ts` with verify handshake, signature check on raw body, health route
- `whatsapp/parse.ts` + `whatsapp/client.ts`
- Tests: signature verification, handshake, payload parsing
- Exit criterion: `scripts/simulate-webhook.ts` hits the server, is accepted,
  and the parsed message is logged.

### Phase 2: Conversation state
- `store.ts` on `node:sqlite` with migrations on boot
- Dedupe by `wamid`, conversation `mode` (`bot` | `human`), history
- `coalescer.ts` with configurable window and per-conversation lock
- Tests: dedupe, coalescing bursts, lock prevents overlapping turns

### Phase 3: The receptionist brain
- `clinic.json` schema and sample clinic
- `prompt.ts`: persona, tone rules, hard limits, clinic facts, current time in
  clinic timezone (placed after the cache breakpoint)
- `tools.ts`: `create_appointment_request`, `request_human_handoff`,
  `flag_emergency`
- `agent.ts`: `claude-opus-5-5`, low effort, short `max_tokens`, server-side
  refusal fallbacks, manual tool loop capped at 4 iterations, prompt caching on
  the system prompt
- `format.ts`: WhatsApp-safe output
- `scripts/chat.ts` for fast persona iteration
- Tests: format rules, agent loop with a fake Anthropic client, tool effects

### Phase 4: End-to-end and operations
- `pipeline.ts` wiring; non-text message handling; human-mode silence;
  staff `#resume` command
- `notify.ts`
- `README.md`: Meta app setup, test number, tunnel, env vars, deploy
- `Dockerfile`
- Tests: full pipeline with fake WhatsApp + fake LLM

### Phase 5 (later, not in this pass)
- Real calendar integration behind the appointment tool
- Voice note transcription
- Interactive buttons for yes/no confirmations
- Multi-clinic / multi-number routing
- Admin dashboard for handoffs

## 5. Key decisions and why

| Decision | Why |
|---|---|
| Meta Cloud API directly over `fetch` | Official, works on any WABA, no SDK drift, three endpoints total |
| `node:http` instead of Express | Need raw body bytes for HMAC anyway; three routes do not justify a framework |
| `node:sqlite` | Zero-ops persistence, survives restarts, one file; swap for Postgres later behind `store.ts` |
| Coalescing window (default 2500 ms) | Turns a 3-message burst into one reply; the main anti-spam mechanism |
| One in-flight turn per conversation | Prevents two replies racing each other when the model is slow |
| Manual tool loop (not the SDK tool runner) | We persist history ourselves, cap iterations, and need explicit refusal handling; the loop is ~40 lines |
| `claude-opus-5-5`, effort `low`, `max_tokens` 600 | Receptionist replies are short; low effort is faster and cheaper and still accurate against a config-driven prompt |
| Server-side refusal fallbacks on | A refused turn should still produce a polite "let me get a colleague" rather than silence |
| Human mode is sticky | Nothing worse than a bot talking over a nurse; resume is explicit |
| Clinic facts only from `clinic.json` | Hallucinated opening hours are a real-world harm; the prompt forbids inventing facts |
| Pluggable `LLM_PROVIDER` with an OpenAI-compatible adapter | Lets the same agent run on free tiers (Groq, OpenRouter, NVIDIA NIM, Cloudflare) by translating the request shape; Anthropic stays the default and untouched |

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Meta retries webhooks -> duplicate replies | Dedupe on `wamid` before anything else; always 200 fast |
| Model writes long answers | Prompt rules + `max_tokens` + formatter warning; `scripts/chat.ts` to iterate quickly |
| Staff notification outside 24h window fails | Documented; optional generic webhook (Slack etc.) as the reliable channel |
| Temporary access tokens expire in 24h | README explains System User permanent token for production |
| Patient sends a voice note / image | Polite text-only reply, logged, counts toward handoff if repeated |
| Emergency described in chat | `flag_emergency` tool: immediate emergency-number reply, handoff, staff alert |
