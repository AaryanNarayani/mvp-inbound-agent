# Plan: Dashboard (clinic console)

> Sub-project plan. Phases mirror the root `plan.md` (Phase C and D). The
> integration contract is the root `spec.md` §4; requirements here are `DB-xxx`
> in `dashboard/spec.md`.

## Goal

One screen that tells the clinic owner how the day is going and lets staff act:
how many people booked today, who is waiting for a human, what each WhatsApp
agent is saying, and whether every agent is up. Minimal, calm, fast, and usable
on a phone at the front desk.

## Stack

- Next.js (App Router) + TypeScript, Tailwind CSS, shadcn/ui components.
- Server components and route handlers call the agents' Admin API; tokens stay
  on the server. No client-side agent credentials.
- No database in the MVP: fleet config from env/JSON, auth from an env password
  with a signed cookie. Phase D adds users.
- Tests: Vitest + Testing Library for components, MSW-style fakes for agents.

## Milestones (Phase C) — done 2026-12-25 unless noted

1. [x] **Scaffold**: `create-next-app`, Tailwind, shadcn init, layout shell
   (sidebar on desktop, bottom tabs on phone), login page, fleet config loader,
   agent client with 5 s timeouts and typed responses from root `spec.md` §3.
2. [x] **Overview**: today's numbers (bookings, conversations, handoffs,
   emergencies) across the fleet; handoff queue; agent cards with health.
3. [x] **Agent page**: conversations list with mode badges, thread view,
   Resume / Pause, staff reply box, appointment requests with status actions.
4. [x] **Appointments page**: fleet-wide table, day and status filters, confirm /
   cancel / no-show, CSV export.
5. [x] **Live**: subscribe to each agent's SSE through a server route; update the
   queue and threads without reload; polling fallback every 15 s.
6. [x] **Polish**: empty states, loading skeletons, error toasts for unreachable
   agents, keyboard shortcuts for the queue, dark mode.
   Second pass (2026-12-25): sparklines and deltas on stat tiles, activity feed,
   avatar initials, grouped thread bubbles with day separators and tool chips,
   Cmd/Ctrl+Enter composer with 24-hour-window state, sortable appointments
   table with totals strip and day navigation, theme toggle, mobile title bar,
   layout-matched skeletons, richer fake-agent seed with 7 days of history.

## Dependencies on `wa_agent` (Phase B must land first)

Admin API, appointment status workflow, agent identity, SSE. The dashboard
was built and verified against `dashboard/test/fake-agent/server.mjs`, which
implements the full root §4 contract; swap `FLEET_JSON` to a real agent once
Phase B lands.

## Later (Phase D)

Users and roles, audit log, agent registration from the UI, analytics.
