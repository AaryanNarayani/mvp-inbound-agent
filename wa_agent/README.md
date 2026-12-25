# Inbound WhatsApp Receptionist Agent

A 24/7 WhatsApp number for a clinic that answers patients the way a good
front-desk receptionist would: short, accurate, one reply per burst of
messages, and a clean handoff to a human when it should not answer.

- **WhatsApp**: official Meta WhatsApp Cloud API (Graph `v27.0`), works on any
  WhatsApp Business Account and on Meta's free test number.
- **Brain**: Claude (`claude-opus-5-5` by default) through `@anthropic-ai/sdk`,
  with three tools: record an appointment request, hand off to a human, flag an
  emergency.
- **Runtime**: Node 24 built-ins only (`node:http`, `node:sqlite`,
  `node:crypto`, `node:test`, global `fetch`). One runtime dependency.
- **Docs**: [`plan.md`](./plan.md) (build plan) and [`spec.md`](./spec.md)
  (normative requirements, `REQ-xxx` ids referenced from code and tests).

## How it behaves

```
patient: hi
patient: do u have a skin doctor
patient: this week?
            ...2.5 s of quiet...
clinic:  Yes, Dr. Nisha Kulkarni, our dermatologist, is in on Tuesday,
         Thursday and Saturday. Would you like me to request a slot?
```

- Messages that arrive within a short window are read together and answered
  once. No "Hi!" followed by three more bubbles.
- All clinic facts come from `config/clinic.json`. If it is not there, the agent
  says it will check with the team instead of guessing.
- Emergencies get a fixed reply with the local emergency number, the team is
  alerted, and the bot goes quiet on that conversation.
- Once a human takes over, the bot stays silent until staff send
  `#resume <number>` or the handoff goes idle for 12 hours.

## Quick start

### 0. Clone and seed

```bash
git clone <this-repo-url> inbound_agent
cd inbound_agent
./seed.sh            # or: npm run seed
```

`seed.sh` checks for Node 24+, creates `data/`, copies `.env.example` to
`.env` if you have none, installs dependencies, and fills the SQLite database
with fake patients: a routine booking, a billing complaint in human mode, a
flagged emergency, a photo-then-booking exchange, a staff number, and three
appointment requests. It is safe to re-run; `./seed.sh --reset` wipes the
database and seeds it again.

Then:

```bash
# fill in .env: ANTHROPIC_API_KEY first, WhatsApp values when you have them
npm test
npm run chat
```

### 1. Install (manual alternative)

```bash
npm install
cp .env.example .env
```

Requires Node 24 or newer (`node --version`).

### 2. Create a Meta app with WhatsApp

1. Go to <https://developers.facebook.com/apps>, **Create App**, type
   **Business**, and add the **WhatsApp** product.
2. Open **WhatsApp > API Setup**. You get:
   - a **test phone number** (free, can message up to 5 verified recipients),
   - the **Phone number ID** (put it in `WHATSAPP_PHONE_NUMBER_ID`),
   - a **temporary access token** valid for 24 hours (put it in
     `WHATSAPP_ACCESS_TOKEN`).
3. Under **API Setup > To**, add your own WhatsApp number as a recipient and
   confirm the OTP. Send the sample template once from that page so the number
   is active.
4. **App settings > Basic**: copy the **App secret** into `META_APP_SECRET`.
5. Choose any secret string for `WHATSAPP_VERIFY_TOKEN`.

To use your own business number instead of the test number, add it under
**WhatsApp > Phone numbers**, verify it, and use its Phone number ID. Nothing
else changes.

### 3. LLM key

Default is Anthropic: put `ANTHROPIC_API_KEY` in `.env` (or run
`ant auth login` if you use the Anthropic CLI; the SDK picks up the profile
automatically). No budget? See [Using a free LLM provider](#using-a-free-llm-provider)
below; Groq's free tier works with four env lines.

### 4. Try the receptionist in your terminal first

```bash
npm run chat
```

This talks to the real model with an in-memory conversation and no WhatsApp
involved. Use `/burst hi | need an appt | tomorrow?` to simulate a burst,
`/mode` to see whether a handoff happened, `/resume` to clear it. Tune
`config/clinic.json` and the prompt in `src/agent/prompt.ts` here; it is the
fastest loop.

### 5. Run the server and expose it

```bash
npm run dev                      # http://localhost:3000
# in another terminal, one of:
ngrok http 3000
cloudflared tunnel --url http://localhost:3000
```

### 6. Register the webhook

In **WhatsApp > Configuration > Webhook**:

- Callback URL: `https://<your-tunnel-host>/webhook`
- Verify token: the value of `WHATSAPP_VERIFY_TOKEN`
- Click **Verify and save**; the server logs `webhook verified`.
- Under **Webhook fields**, subscribe to **messages**.

Now send a WhatsApp message from your verified phone to the test number.

### 7. Test without a tunnel

```bash
DRY_RUN=1 npm run dev                     # logs outbound messages instead of sending
npm run simulate -- "are you open today?" # posts a signed fake webhook to localhost
npm run simulate -- --image               # fake image message
FROM=919876543210 NAME="Ravi" npm run simulate -- "I need an appointment"
```

## Demo data and a demo fleet

For dashboard screenshots you want a day that looks busy. Two commands:

```bash
node --disable-warning=ExperimentalWarning scripts/seed.ts --demo   # rich dataset into DATABASE_PATH (idempotent; add --reset to wipe)
./scripts/demo-fleet.sh                                              # seeds the primary DB, starts two more agents on :3002 and :3003
./scripts/demo-fleet.sh stop                                         # stops them
```

`--demo` writes about 30 conversations over the last 7 days (roughly 15 today)
grounded in the clinic profile: hours, parking, fees, test prep, bookings with
tool calls, a service the clinic does not offer, media the bot cannot read, a
fallback reply, three live handoffs, one emergency, unanswered follow-ups, and
appointment requests in every status with `handled_by` names. Times are in
the clinic timezone.

`demo-fleet.sh` runs two extra agents with `DRY_RUN=1` and
`LLM_PROVIDER=none` (no WhatsApp or LLM credentials needed) using
`config/clinic-south.json` and `config/clinic-lakeside.json`, each with its
own seeded database under `data/`. It prints a ready-to-paste `FLEET_JSON`
for the dashboard and saves it to `data/fleet.demo.json`. The primary agent
on :3000 is left alone; start it with `npm run dev`.

## Configuration

Everything about the clinic lives in `config/clinic.json`: name, timezone,
address, hours (`"09:00-13:00,16:00-20:00"` or `"closed"`), services,
clinicians and their days, booking policy, fees, insurance, preparation
instructions, FAQs, and the four canned replies (`unsupportedMediaReply`,
`emergencyReply`, `fallbackReply`, `humanHandoffClosing`). The file is validated
on boot. See `spec.md` §9.2.

Environment variables are listed with defaults in `.env.example` and
`spec.md` §9.1. The ones you will actually touch:

| Variable | What it does |
|---|---|
| `MESSAGE_COALESCE_MS` | Quiet time before replying to a burst (default 2500 ms) |
| `AGENT_EFFORT` | `low` (default, fast and cheap), `medium`, `high` |
| `AGENT_MAX_TOKENS` | Hard cap on reply length in tokens (default 600) |
| `HANDOFF_TTL_HOURS` | Idle hours before a human handoff reverts to the bot |
| `STAFF_WHATSAPP_NUMBERS` | Who gets handoff / emergency / appointment alerts |
| `STAFF_NOTIFY_WEBHOOK_URL` | Any POST-JSON endpoint; Slack incoming webhooks work |

### Staff notifications and the 24-hour rule

Meta only lets a business send free-form text to a number that messaged it in
the last 24 hours. So alerts to `STAFF_WHATSAPP_NUMBERS` will fail if that staff
member has not messaged the clinic number that day. Two practical options:

- Staff send `#status 1` (or anything) to the number once per shift, which
  opens their window. The bot replies to staff commands only when they match
  `#resume|#pause|#status <patient number>`; anything else from a staff number
  is treated as a normal patient message.
- Set `STAFF_NOTIFY_WEBHOOK_URL` to a Slack or Teams incoming webhook. This is
  the reliable channel and the one to use in production.

### Human handoff commands (from a staff number)

```
#resume 919876543210   -> bot takes the conversation back
#pause 919876543210    -> bot goes quiet, you reply by hand
#status 919876543210   -> which mode is it in
```

## Production notes

- **Token**: the API Setup token expires in 24 hours. Create a **System User**
  in Meta Business Settings, assign the WhatsApp app and the WABA, generate a
  token with `whatsapp_business_messaging` and `whatsapp_business_management`,
  and put that in `WHATSAPP_ACCESS_TOKEN`.
- **Webhook must be HTTPS** with a valid certificate.
- **Build and run**:
  ```bash
  npm run build && npm start
  # or
  docker build -t inbound-agent . && docker run --env-file .env -p 3000:3000 -v agent-data:/app/data inbound-agent
  ```
- **Data**: a single SQLite file at `DATABASE_PATH` holds conversations,
  message history, and appointment requests (`appointment_requests` table,
  `status = 'new'`). Back it up like any file.
- **Logs** are one JSON object per line. Patient numbers are hashed; message
  text is only logged at `LOG_LEVEL=debug`.
- **Refusal fallbacks** are on by default (`AGENT_FALLBACKS=default`): if the
  model declines a request on safety grounds, the API retries on a fallback
  model inside the same call, and if that also declines the patient gets the
  configured fallback reply plus a human handoff. Set `AGENT_FALLBACKS=off` to
  disable.

## Using a free LLM provider

Anthropic is the default, but the agent can run on any OpenAI-compatible
chat-completions endpoint. Set four variables:

```
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=gsk_...
LLM_MODEL=openai/gpt-oss-120b
```

Free, no-credit-card options that were working on 2026-12-23 (limits change
often; check the provider console):

| Provider | Model | Free limits | Notes |
|---|---|---|---|
| Groq (recommended) | `openai/gpt-oss-120b` | 10 req/min, 100 req/day | Does not train on or retain your data. Key at console.groq.com/keys |
| OpenRouter | `nvidia/nemotron-3-ultra-550b-a55b:free` | 20 req/min, 50 req/day (1000/day after a one-time $10 top-up) | Base URL `https://openrouter.ai/api/v1`. The agent automatically sends `provider.data_collection: deny` so prompts never go to upstreams that train on them |
| NVIDIA NIM | `openai/gpt-oss-120b` | per-account rate limit, prototyping only | Base URL `https://integrate.api.nvidia.com/v1`. Trial terms, not for production |
| Cloudflare Workers AI | `@cf/openai/gpt-oss-120b` | 10,000 neurons/day (~190 requests) | Base URL `https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1` |

A patient turn that uses a tool costs two requests, so 100 requests/day is
roughly 40 to 50 patient conversations. `npm run chat` works with any provider.

**Data-use caveat for clinics.** Patient messages are health data. Only use a
provider whose terms say it does not train on or retain API inputs. Groq and
paid Anthropic do; Google's Gemini free tier explicitly uses prompts to improve
products and allows human review, and some OpenRouter free upstreams train on
prompts unless the deny flag is set. When in doubt, use a paid tier.

What is dropped on these providers: prompt caching, server-side refusal
fallbacks, and the `effort` setting. The formatter, tools, coalescing and
handoff logic are unchanged. Conversations started on one provider keep
working if you switch, but tool-call ids from the old provider stay in the
stored history.

## Admin API (for the dashboard)

Set `ADMIN_API_TOKEN` (32+ random bytes) and the agent serves the Admin API
defined in the root `../spec.md` §4 on the same port: health, stats,
conversations, messages, mode switch, staff replies, appointment request status,
and a Server-Sent Events stream.

```bash
curl -s http://localhost:3000/api/health -H "Authorization: Bearer $ADMIN_API_TOKEN"
curl -s "http://localhost:3000/api/appointment-requests?status=new" -H "Authorization: Bearer $ADMIN_API_TOKEN"
curl -s -X PATCH http://localhost:3000/api/appointment-requests/1 \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"status":"confirmed","by":"front-desk","note":"10:30 with Dr. Rao"}'
curl -N http://localhost:3000/api/events -H "Authorization: Bearer $ADMIN_API_TOKEN"
```

Without the token the `/api` routes answer 404. Set `AGENT_ID` and
`AGENT_NAME` so the dashboard can tell agents apart, and
`ADMIN_CORS_ORIGINS` only if a browser calls the API directly.

## Troubleshooting

**Replies are sent but never arrive, and the status webhook says `failed` with
error 131031 "Business Account locked".** The send API still returns a message
id, so the only evidence is the status callback (the server logs it at warn
level as "outbound message failed"). This is a lock on the Meta business
portfolio, not on your code, and it is common on brand-new portfolios. Check
the health report:

```bash
curl -s "https://graph.facebook.com/v27.0/<WABA_ID>?fields=health_status" \
  -H "Authorization: Bearer $WHATSAPP_ACCESS_TOKEN"
```

Then, in Meta Business Suite for the portfolio:
1. **Business info**: fill Legal business name, Address with country, and
   Website. Meta's integrity checks do not run until all three exist.
2. Confirm the portfolio contact email if it shows "Pending confirmation".
3. **Authorisations and verifications**: complete business verification. For a
   new portfolio this is what actually lifts the lock; it can take hours to
   days.
4. **Billing and payments**: a payment method clears error 141006, which blocks
   business-initiated (template) conversations but not replies inside the
   24-hour window.

**Inbound webhooks never arrive.** Make sure the app is subscribed to the WABA,
which the dashboard does not always do for you:

```bash
curl -s -X POST "https://graph.facebook.com/v27.0/<WABA_ID>/subscribed_apps" \
  -H "Authorization: Bearer $WHATSAPP_ACCESS_TOKEN"
```

**Webhook verification fails.** The verify token in the Meta dialog must equal
`WHATSAPP_VERIFY_TOKEN` exactly, and the callback URL must be reachable over
HTTPS from the public internet (check `http://127.0.0.1:4040` when using
ngrok to see what Meta actually requested).

## Project layout

```
src/
  index.ts                 boot and wiring
  config.ts                env + clinic profile validation
  server.ts                node:http: GET/POST /webhook, GET /health
  pipeline.ts              inbound -> store -> coalesce -> agent -> send
  notify.ts                staff alerts (WhatsApp numbers, webhook)
  whatsapp/                payload types, parser, signature check, Graph API client
  conversation/            SQLite store, burst coalescer
  agent/                   system prompt, tools, Claude loop, WhatsApp formatting
  agent/providers/         LLM provider factory; OpenAI-compatible adapter for free tiers
config/clinic.json         the only place clinic facts live
scripts/chat.ts            terminal REPL against the real agent
scripts/simulate-webhook.ts signed fake webhook poster
scripts/seed.ts + seed.sh  fake local data (idempotent, --reset)
test/                      node:test suites, one per module, mapped to spec REQ ids
```

## Tests

```bash
npm test          # 61 tests, no network, in-memory SQLite
npm run typecheck
```
