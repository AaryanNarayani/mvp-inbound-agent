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

### 1. Install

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

### 3. Anthropic key

Put `ANTHROPIC_API_KEY` in `.env` (or run `ant auth login` if you use the
Anthropic CLI; the SDK picks up the profile automatically).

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
config/clinic.json         the only place clinic facts live
scripts/chat.ts            terminal REPL against the real agent
scripts/simulate-webhook.ts signed fake webhook poster
test/                      node:test suites, one per module, mapped to spec REQ ids
```

## Tests

```bash
npm test          # 53 tests, no network, in-memory SQLite
npm run typecheck
```
