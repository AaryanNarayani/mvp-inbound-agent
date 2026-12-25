# AGENTS.md (`wa_agent`)

Context for any coding agent working in this sub-project. `CLAUDE.md` points here.
This folder is one agent in a fleet; the root `../AGENTS.md`, `../plan.md` and
`../spec.md` describe how it fits with the `dashboard/` project.

## Purpose

A 24/7 inbound WhatsApp receptionist for a clinic: patients message a WhatsApp
Business number, Claude replies the way a concise front-desk receptionist would,
and hands off to a human whenever it should not answer. Built on the official
Meta WhatsApp Cloud API and `@anthropic-ai/sdk`, on Node 24 built-ins.

Read `plan.md` (why and in what order) and `spec.md` (what, as `REQ-xxx` ids)
before changing behaviour. The spec wins over this file if they disagree.

## Non-negotiable behaviour

- **One reply per burst.** Inbound messages are coalesced for a quiet window
  (`MESSAGE_COALESCE_MS`, default 2500 ms) and answered once. Never split a reply
  into several sends. Never reply while a turn for the same conversation is in
  flight (single-flight lock in `coalescer.ts`).
- **Clinic facts come only from `config/clinic.json`.** The prompt forbids
  inventing hours, prices, doctors or policies. Unknown => "I'll check with the
  team" plus handoff when it matters.
- **No fake calendar access.** The agent records an appointment *request*
  (`create_appointment_request`); it never confirms, cancels or moves a slot.
- **Emergencies**: `flag_emergency` tool, then the profile's `emergencyReply`
  verbatim, conversation goes to `human` mode, staff alerted.
- **Human mode is sticky.** No model call, no reply, until staff `#resume` or the
  handoff idles past `HANDOFF_TTL_HOURS`.
- **Short.** 1 to 3 sentences, one question max, no markdown, no emojis unless
  the patient used one. Enforced by prompt, `AGENT_MAX_TOKENS`, and `format.ts`.

## Architecture

```
Meta webhook -> server.ts (verify HMAC on raw body, 200 fast) -> pipeline.ingest
  -> store.ts (dedupe wamid, persist user row) -> coalescer.ts (debounce + lock)
  -> pipeline.flush: claim batch -> mode check -> agent.runTurn -> format.ts
  -> whatsapp/client.ts sendText -> store assistant row with outbound wamid
```

| File | Responsibility |
|---|---|
| `src/index.ts` | Boot: `.env`, config, store, clients, pipeline, server, shutdown |
| `src/config.ts` | Env loading/validation (`loadEnv`), clinic profile validation |
| `src/server.ts` | `node:http`: `GET /webhook` handshake, `POST /webhook`, `GET /health` |
| `src/pipeline.ts` | Orchestration, staff commands, unsupported-media reply, persistence of turns |
| `src/notify.ts` | Staff alerts via WhatsApp numbers and/or a JSON webhook; never throws |
| `src/logger.ts` | JSON line logger, `hashId()` for wa_ids |
| `src/whatsapp/types.ts` | Webhook and send-API shapes |
| `src/whatsapp/parse.ts` | Payload -> `InboundMessage[]` / `StatusUpdate[]` |
| `src/whatsapp/verify.ts` | `X-Hub-Signature-256` check, verify-token handshake |
| `src/whatsapp/client.ts` | Graph API client (`sendText`, `markReadAndTyping`, retries), `DryRunClient` |
| `src/conversation/store.ts` | `node:sqlite` schema and queries |
| `src/conversation/coalescer.ts` | Per-key debounce with hard cap and single flight |
| `src/agent/prompt.ts` | Stable system prompt (cached) + volatile block (local time, open/closed) |
| `src/agent/tools.ts` | Tool JSON schemas (`strict`) and executors with side effects |
| `src/agent/agent.ts` | Manual tool loop, retries, refusal handling, transcript for persistence |
| `src/agent/format.ts` | Markdown -> WhatsApp text, length clamp |
| `src/admin/api.ts` | Admin API router for the dashboard (root spec §4): bearer auth, CORS, rate limit, all endpoints, SSE |
| `src/admin/events.ts` | In-process event bus; the store emits on every change, SSE broadcasts |
| `src/admin/types.ts` | Wire types mirroring root spec §3 |
| `src/admin/day.ts` | Clinic-local day bounds and ISO helpers |
| `src/agent/providers/index.ts` | `createProviderCreateMessage(env, opts)`: picks Anthropic (default), the OpenAI-compatible adapter, or `none` (canned fallback reply, no network; demo/dry-run agents) from `LLM_PROVIDER` |
| `src/agent/providers/openai-compatible.ts` | Pure request/response mappers (Anthropic beta params <-> chat completions) plus a fetch transport with one 429/5xx retry; used for free tiers (Groq, OpenRouter, NVIDIA NIM, Cloudflare) |
| `config/clinic.json` | The only place clinic facts live |
| `scripts/chat.ts` | Terminal REPL against the real model, in-memory store |
| `scripts/simulate-webhook.ts` | POSTs a signed fake webhook to localhost |
| `scripts/seed.ts` / `seed.sh` | Fake data for local dev; idempotent, `--reset`; `--demo` writes the rich screenshot dataset grounded in the clinic profile |
| `scripts/demo-fleet.sh` | Seeds the primary DB with `--demo` and runs two extra DRY_RUN agents (`LLM_PROVIDER=none`, `config/clinic-south.json`, `config/clinic-lakeside.json`) on :3002/:3003; prints `FLEET_JSON` |
| `test/*.test.ts` | `node:test`, one file per module, names cite REQ ids |


## Key decisions and why

- **Pluggable LLM provider behind the `CreateMessage` function type.** The agent
  loop only knows Anthropic beta request/response shapes; `providers/openai-compatible.ts`
  translates them to the chat-completions wire format so free OpenAI-compatible
  endpoints work without touching the loop. Provider errors are plain `Error`s with
  a `status`, not Anthropic classes, so the agent's own retry does not fire; the
  provider retries once itself, then the agent falls back. Caching, `effort` and
  server-side fallbacks are silently dropped on that path (spec §3.3b, REQ-LLM-010..014).

- **Node 24 type stripping, `erasableSyntaxOnly: true`.** Dev runs `.ts`
  directly (`node src/index.ts`), no bundler. Consequences: no `enum`, no
  constructor parameter properties (`constructor(private x)`), no namespaces;
  relative imports must carry the `.ts` extension; `tsc` rewrites them to `.js`
  for `dist/` (`rewriteRelativeImportExtensions`).
- **`node:http` instead of Express.** The HMAC needs raw body bytes anyway and
  there are three routes.
- **`node:sqlite`.** Zero-ops, single file, synchronous API. `:memory:` for tests.
  Pass `--disable-warning=ExperimentalWarning` (already in npm scripts).
- **Manual tool loop, not the SDK tool runner.** We persist history ourselves,
  cap iterations (`AGENT_MAX_TOOL_ITERATIONS`), stop early on emergencies, and
  need explicit refusal handling. `createMessage` is injected so tests fake it.
- **Prompt caching split.** `system[0]` is the stable persona + clinic facts with
  `cache_control`; `system[1]` is the volatile local time / status block. Never
  put time-dependent text in the stable block.
- **`claude-opus-5-5`, effort `low`, `max_tokens` 600, `fallbacks: "default"`**
  with beta `server-side-fallback-2026-07-01`. A refusal after fallbacks =>
  profile `fallbackReply` + handoff.
- **Events come from the store.** `Store.setEvents(bus)` makes every data change
  (messages, mode, appointment requests) emit an event, so the pipeline, tools,
  staff commands and the Admin API all feed SSE without knowing about it.
  Countable events (handoff, emergency, fallback) are also appended to
  `agent_events` for stats.
- **History persistence.** Assistant rows keep `text` and `tool_use` blocks,
  tool results are stored as `kind: 'tool'` user rows, thinking blocks are
  dropped. History is append-only (`REQ-CONV-016`).

## Commands

```bash
./seed.sh            # data/, .env, npm install, fake data (idempotent; --reset to wipe)
npm run dev          # watch mode server on :3000
npm test             # node:test, no network
npm run typecheck    # tsc --noEmit
npm run build        # emits dist/ ; npm start runs dist/src/index.js
npm run chat         # terminal REPL against the real model (needs ANTHROPIC_API_KEY)
DRY_RUN=1 npm run dev && npm run simulate -- "are you open?"   # local webhook test
```

## Conventions

- Cite the spec: `REQ-xxx` ids in comments near the code that satisfies them and
  in test names. New behaviour gets a REQ id in `spec.md` first.
- Logs are single-line JSON via `log.*`; wa_ids go through `hashId()`; patient
  message text is logged only at `debug`.
- Tests use `new Store(":memory:")`, `DryRunClient`, fake `createMessage`, and
  fake `fetch`. No network, no real timers longer than ~200 ms.
- Prefer Node built-ins; a new runtime dependency needs a reason in `plan.md`.
- Env vars are read only in `config.ts`; everything else receives typed options.
- Errors in side paths (typing indicator, staff notifications, status webhooks)
  are logged and swallowed; the patient reply path must never die silently
  (fallback reply instead).

## When you change X, also update Y

| Change | Also touch |
|---|---|
| New tool | `src/agent/tools.ts` (schema + executor), tool guidance in `prompt.ts`, `spec.md` §6, `test/agent.test.ts` |
| New env var | `src/config.ts`, `.env.example`, `spec.md` §9.1, README config table |
| New LLM provider | `src/agent/providers/` (adapter + factory case), `config.ts` validation, `.env.example` example block, `spec.md` §3.3b, README "Using a free LLM provider", `test/openai-compatible.test.ts` |
| Clinic profile field | `ClinicProfile` + `validateClinicProfile` in `config.ts`, `clinicFacts()` in `prompt.ts`, `config/clinic.json`, `test/helpers.ts` profile, `spec.md` §9.2 |
| Store schema | `SCHEMA` in `store.ts` (idempotent `CREATE IF NOT EXISTS`), `spec.md` §8, `test/store.test.ts`, `scripts/seed.ts` if it affects seeded rows |
| Webhook shape | `whatsapp/types.ts`, `parse.ts`, `test/parse.test.ts`, `test/helpers.ts` payload builders |
| Reply formatting | `format.ts`, `test/format.test.ts`; keep WhatsApp syntax only (`*bold*`, `_italic_`, `•`) |
| Staff commands | `STAFF_CMD` in `pipeline.ts`, README "Human handoff commands", `spec.md` REQ-CONV-012 |
| Admin API endpoint or wire type | root `../spec.md` §3/§4 first, then `src/admin/types.ts`, `src/admin/api.ts`, store query, `test/admin-api.test.ts`, `spec.md` §3.4, and tell the dashboard project |
| Prompt wording | Check with `npm run chat` using `/burst a | b | c`; keep the stable block free of dates |

## Gotchas

- **zsh globs abort command chains**: an unmatched `rm -f path/db*` fails the
  whole `&&` chain. Quote exact paths or use `setopt +o nomatch`.
- **`\s*` in multiline regexes eats newlines.** In `format.ts` use `[ \t]*`
  at line starts/ends or blank lines disappear.
- **SDK types**: request params are `Anthropic.Beta.Messages.MessageCreateParamsNonStreaming`;
  blocks are `Anthropic.Beta.BetaTextBlock`, `BetaToolUseBlock`, etc. A
  `type Beta = Anthropic.Beta` alias does not work (namespace, not a type).
- **Forced `tool_choice` (`any`/`tool`) returns 400 on `claude-opus-5-5`.** Use
  `auto` + `strict: true` and steer from the prompt.
- **Staff command regex needs 6 to 20 digits** (`#resume 1` is treated as a
  normal patient message).
- **Meta 24-hour window**: free-form messages to staff numbers fail unless the
  staff member messaged the business number in the last 24 h. Use
  `STAFF_NOTIFY_WEBHOOK_URL` for reliable alerts.
- **Temporary Meta tokens expire after 24 h**; production needs a System User
  token. Webhook URL must be HTTPS.
- **Meta retries non-2xx deliveries**; `server.ts` answers 200 before processing
  and `store.recordInboundWamid` dedupes.
- **`new Anthropic()` throws at boot without a key**; that is intended (fail
  fast). Smoke-test the HTTP path with a dummy key and `DRY_RUN=1`.
