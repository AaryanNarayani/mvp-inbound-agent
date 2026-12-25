# Dashboard

Web console for the clinic WhatsApp fleet: today's bookings, the handoff queue,
live conversations, appointment requests and the health of every `wa_agent`.
Next.js App Router, TypeScript, Tailwind, shadcn/ui. No database: the agents
own the data and the dashboard talks to them over their Admin API (root
`../spec.md` §4).

## Run it in two minutes (fake agents)

```bash
cd dashboard
npm install
cp .env.example .env          # defaults point at the fake agents below
npm run fake-agents           # terminal 1: Riverside Main on :4101, Riverside South (down) on :4102
npm run dev                   # terminal 2: http://localhost:3000 (or 3001 if the agent uses 3000)
```

Sign in with the `DASHBOARD_PASSWORD` from `.env` (`change-me` by default).
The fake agents ship realistic data: a bot conversation, a billing handoff, an
emergency, media the agent could not read, and appointment requests in every
status. The healthy one emits a new message every ten seconds so you can watch
the live indicator work; the second one answers 503 so you can see how an
unreachable agent is shown.

## Run it against a real agent

1. In `../wa_agent/.env` set `ADMIN_API_TOKEN` (32+ random chars) and start the
   agent (`npm run dev` there, port 3000).
2. In `dashboard/.env` set
   `FLEET_JSON=[{"id":"riverside-main","name":"Riverside Main","baseUrl":"http://localhost:3000","token":"<that token>"}]`.
3. `PORT=3001 npm run dev` here.

Several agents are just several entries in `FLEET_JSON`.

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `DASHBOARD_PASSWORD` | yes | Single admin password (MVP) |
| `DASHBOARD_SESSION_SECRET` | yes | Signs the 12-hour session cookie; 16+ chars, use `openssl rand -hex 32` |
| `FLEET_JSON` | yes* | Array of `{ id, name, baseUrl, token }`; *or a `fleet.json` file in this folder |
| `DASHBOARD_ACTOR` | no | Name recorded as `by` on actions (default `dashboard`) |

Agent tokens are only ever read on the server: pages are server components and
all mutations are server actions. The browser never sees `FLEET_JSON`.

## Pages

| Route | What you get |
|---|---|
| `/` | Today's totals across online agents, the handoff queue (Resume bot), agent cards with health |
| `/agents` and `/agents/[id]` | Conversation list with search and mode filter, thread view with tool-call notes, Pause/Resume, reply as the clinic, appointment requests for that agent |
| `/appointments` | Fleet-wide requests by day and status; Confirm, Cancel, No-show; CSV export |
| `/settings` | Fleet config (no tokens) and per-agent health with a connection test |
| `/api/events` | Multiplexed SSE feed from all agents, used for live refresh |

Live updates: the shell subscribes to `/api/events`; any agent event refreshes
the current page's server data. If the stream drops, the header shows "Live
updates paused" and the page polls every 15 s.

## Scripts

```bash
npm run dev            # Next dev server
npm run build && npm start
npm test               # Vitest: fleet loader, agent client, session, mixed-fleet overview
npm run lint
npm run typecheck
npm run fake-agents    # two fake wa_agents (one down)
node test/fake-agent/server.mjs --port 4103 --id x --name "X" [--down] [--token t]
```

## Deploy

Any Node host works (`npm run build && npm start`), or Vercel. Put the
dashboard and the agents on HTTPS, set the three required env vars, and point
`baseUrl` at each agent's public URL. The agents must allow the dashboard's
server to reach `/api/*` with the bearer token; no browser CORS is needed
because every call is server-side.

## Design

`brand.md` records the palette (neutral surfaces, one teal accent, semantic
colours only for mode, health and emergencies), typography (Geist, mono for
numbers and phone numbers) and voice. Layout is a sidebar from 768 px up and
bottom tabs below; everything is keyboard reachable with visible focus rings and
follows the system light/dark preference.
