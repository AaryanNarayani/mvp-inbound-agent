# Specification: Dashboard

Status: v1.1 (2026-12-25). Requirement ids `DB-xxx`. Integration contract:
root `spec.md` §3 (types) and §4 (Admin API). Phase C scope only.

## 1. Users and auth

**DB-001** Single admin login for the MVP: password from `DASHBOARD_PASSWORD`,
session in an HTTP-only signed cookie (`DASHBOARD_SESSION_SECRET`), 12-hour
expiry, logout. **DB-002** Every page and route handler except `/login` requires
a valid session (SYS-020). **DB-003** Agent tokens are read from server env only
(SYS-021).

## 2. Fleet configuration

**DB-010** `FLEET_JSON` env var or `fleet.json` file:
`[{ "id": "riverside-main", "name": "Riverside Main", "baseUrl": "https://...", "token": "..." }]`.
Validated at boot; invalid entries fail boot with a message naming the entry.
**DB-011** Agents are polled for `/api/health` every 30 s server-side; results
cached per agent with `reachable: boolean` and `checkedAt`.

## 3. Pages

### 3.1 Overview `/`
**DB-020** Top row: today's totals across reachable agents: appointment
requests (new / confirmed), conversations, handoffs open, emergencies. Each is
a number with a one-word label; no charts in the MVP.
**DB-021** Handoff queue: conversations in `human` mode, newest first, showing
agent name, patient name or number, reason, waiting time, and a Resume action.
**DB-022** Agent cards: name, phone number, reachable state, model/provider,
conversations today, last inbound time. Unreachable agents are greyed with the
last known values (SYS-022).
**DB-023** The page renders within 1 s with any agent down (SYS-023).
**DB-024** Each stat tile shows a signed delta against yesterday and a 7-day sparkline (one series, muted line, current day in the accent, native per-point tooltip); past days are fetched once per agent and cached server-side. Delta colour follows direction × whether up is good (requests and conversations up = good; handoffs and emergencies up = bad).
**DB-025** A "Today's activity" feed (right column on desktop, below on mobile) lists the last 15 events across the fleet: messages in and out, handoffs, emergencies, bot resumed, requests created and status changes. It is filled server-side from recent conversations and requests, then updated from the SSE stream; patient text is capped at 60 characters.
**DB-026** Handoff queue rows show initials, a live waiting time (10 s tick), the reason, an agent chip and an optimistic Resume; emergencies are pinned first with a red accent bar.

### 3.2 Agent `/agents/[id]`
**DB-030** Left: conversation list (search by name/number, filter by mode),
mode badge, unanswered count. Right: thread with user/assistant bubbles, tool
calls shown as small grey notes ("Recorded appointment request #12"),
timestamps in the agent's local time.
**DB-031** Actions: Pause / Resume (POST mode), staff reply box (POST message)
with the 24-hour-window error surfaced inline.
**DB-032** Appointment requests tab: table for this agent with status actions.
**DB-033** The thread groups consecutive bubbles from one sender within 5 minutes, inserts day separators, renders tool calls as inline chips, shows handoff and emergency banners, auto-scrolls to the newest message, sends on Cmd/Ctrl+Enter, and disables the composer with an explanation once WhatsApp's 24-hour window has closed.

### 3.3 Appointments `/appointments`
**DB-040** Fleet-wide table: day picker (default today), status filter,
columns agent, patient, reason, preferred window, created, status, handled by.
**DB-041** Row actions: Confirm, Cancel, No-show (PATCH). Optimistic update
with rollback on error. **DB-042** Export CSV of the current filter.
**DB-043** Day navigation has previous/next arrows and a Today button; a totals strip above the table shows new, confirmed, cancelled and no-show counts for the selection (status filtering is applied after totals); the desktop table is sortable by created with a sticky header; row actions are a primary Confirm for new requests plus a compact menu.

### 3.4 Settings `/settings`
**DB-050** Read-only view of the fleet config and per-agent health detail;
"Test connection" button per agent.

## 4. Live updates

**DB-060** A server route proxies each agent's `/api/events` SSE stream to the
browser (one multiplexed stream, events tagged with `agentId`). **DB-061** The
handoff queue, overview counters and open thread update in place within 2 s of
an agent event. **DB-062** If the stream drops, poll every 15 s and show a
subtle "live updates paused" indicator.

## 5. Design

**DB-070** Responsive: single column with bottom tabs under 768 px; sidebar
plus content above. Touch targets at least 44 px. **DB-071** Minimal palette:
neutral surfaces, one accent for primary actions, semantic colours only for
mode (`bot` neutral, `human` amber, emergency red) and health. **DB-072** Light
and dark themes following the system. **DB-075** A theme toggle in the sidebar footer (and mobile top bar) cycles system, light and dark; the choice persists in localStorage. **DB-073** Empty states say what will
appear and why it is empty. **DB-074** No patient message text in page titles,
URLs or analytics. **DB-076** Counts in lists and tables use tabular numerals; stat-tile values use proportional figures. A compact top bar on mobile shows the page title.

## 6. Non-functional

**DB-080** Lighthouse performance and accessibility at or above 90 on the
overview. **DB-081** All agent calls have a 5 s timeout and never block other
agents. **DB-082** `Cache-Control: no-store` on data routes (SYS-043).

## 7. Implementation notes (v1.0)

- Live updates (§4) are implemented as "refresh on event": the multiplexed
  stream triggers a debounced server re-render of the current page rather than
  patching client state. It meets DB-061 (under 2 s) with far less code.
- Agent cards and settings show "last seen" for an unreachable agent only when
  a previous successful health check exists in this server process (DB-022).
- Dates render in the viewer's locale after hydration; the server renders a UTC
  fallback (hydration-safe).
- The mobile layout of the appointments table is a card list with the same
  actions and CSV export.

## 8. Tests

Component tests for the queue, agent card and appointment row; route tests for
login and the fleet loader; an integration test against two fake agents (one
returning 503) asserting DB-022/023.
