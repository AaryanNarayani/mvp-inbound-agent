# Plan: Clinic WhatsApp Fleet (agent + dashboard)

> Root plan. Sub-project plans live in `wa_agent/plan.md` and `dashboard/plan.md`
> and must stay consistent with the phases below. The root `spec.md` holds the
> system contract (`SYS-xxx`).

## 1. Product

A clinic runs one or more WhatsApp numbers. Each number is answered around the
clock by an inbound agent (`wa_agent`) that replies like a receptionist, records
appointment requests, and hands off to staff when it should. The clinic owner or
lead doctor manages the whole fleet from one web console (`dashboard`): how many
people booked today, who is waiting for a human, what each agent is saying, and
whether every agent is healthy.

Users:
- **Patient**: messages the clinic on WhatsApp. Never sees the dashboard.
- **Front desk / staff**: picks up handoffs. Uses the dashboard, and WhatsApp
  `#resume` commands as a fallback.
- **Owner / lead doctor**: wants the daily numbers and fleet health at a glance.

## 2. Repository layout

```
inbound_agent/
  plan.md, spec.md, AGENTS.md     root: roadmap + system contract
  wa_agent/                       one agent = one clinic number (Node 24, SQLite)
  dashboard/                      web console for the fleet (Next.js)
```

Each folder is a standalone project with its own package.json, env, tests and
deploy. They integrate only over HTTP (spec §4).

## 3. Phases

### Phase A: single agent, live (done, 2026-12-23)
- Meta Cloud API webhook + send, coalescing, SQLite history, tool loop with
  appointment request / handoff / emergency, staff commands, pluggable LLM
  provider, tests, seed data, docs. Verified on a real phone.

### Phase B: agent becomes a fleet member (done, 2026-12-25)
Changes inside `wa_agent` so a dashboard can manage it:
- `AGENT_ID` / `AGENT_NAME` identity in config and logs.
- Admin API (spec §4): stats, conversations, messages, mode switch,
  appointment requests with status workflow, health, server-sent events.
- Bearer auth via `ADMIN_API_TOKEN`; rate-limited; same `node:http` server.
- Appointment request status: `new -> confirmed | cancelled | no_show` with
  `handled_by` and `handled_at`.
- Optional: outbound "your appointment is confirmed" text when staff confirm
  inside the 24-hour window (template later).
- Tests for every endpoint.

### Phase C: dashboard MVP (done, 2026-12-25)
`dashboard/` (Next.js App Router, TypeScript, Tailwind, shadcn/ui):
- Fleet config: list of agents `{ id, name, baseUrl, token }` from env or a
  small JSON file; health polling.
- **Overview**: today's appointment requests across the fleet, handoff queue,
  per-agent cards (status, last message, conversations today, model/provider).
- **Agent page**: conversation list with mode badges, message thread view,
  Resume / Pause buttons, appointment requests table with status actions.
- **Appointments page**: fleet-wide table, filters by day and status, confirm /
  cancel, export CSV.
- Single admin login (password from env, signed cookie). Responsive from
  phone to desktop; minimal, calm styling; no charts until the data earns them.
- Live updates via the agents' SSE endpoint with polling fallback.

### Phase D: multi-clinic and production hardening
- Users and roles (owner, staff) per clinic; audit log of dashboard actions.
- Agents registered from the dashboard (not env), tokens rotated from the UI.
- Postgres option behind `store.ts` for agents that outgrow SQLite.
- Deployment: Docker Compose for one clinic (N agents + dashboard); README.
- Analytics: response times, handoff rate, bookings per day, per agent.

## 4. Key decisions

| Decision | Why |
|---|---|
| Dashboard reads through the agent's Admin API, no shared DB | Each agent stays self-contained and deployable alone; fleet of N agents is just N base URLs; no schema coupling |
| Admin API inside the existing `node:http` server | No new process or dependency; auth is one bearer token per agent |
| Next.js for the dashboard | Server components keep agent tokens server-side; shadcn/ui gives minimal, accessible components quickly; one deploy target (Vercel or Docker) |
| SSE for live updates | One-way server push is all the console needs; trivial on `node:http`; falls back to polling |
| Monorepo without a root package.json | The two projects have different runtimes and release cadences; folder isolation keeps tooling simple |

## 5. Keeping the plans in sync

- Phase status is recorded here first, then mirrored in the sub-project plans.
- The Admin API contract lives in root `spec.md` §4 only; sub-project specs
  reference it by section, never copy it.
- Every PR that changes an endpoint, a status value, or a shared type updates
  root `spec.md`, `wa_agent/spec.md` and `dashboard/spec.md` together.
