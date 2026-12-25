# AGENTS.md (repository root)

This repository holds two products that ship together:

| Folder | What | Status |
|---|---|---|
| `wa_agent/` | 24/7 inbound WhatsApp receptionist for one clinic number (Meta Cloud API + LLM). One running instance = one "agent" in the fleet. | Live, tested end to end on a real phone |
| `dashboard/` | Web console for the clinic owner: today's bookings, handoff queue, conversations, agent health, fleet management. | Planned; see `dashboard/plan.md` |

Read the root `plan.md` (roadmap, phases) and `spec.md` (system contract: how the
two talk to each other, shared data model, `SYS-xxx` requirements) before touching
either project. Then read the sub-project's own `AGENTS.md`, `plan.md` and `spec.md`.

## Rules that span both projects

- **The agent owns the data.** Conversations, messages and appointment requests
  live in each `wa_agent` instance's SQLite file. The dashboard reads and writes
  them only through the agent's Admin API (`spec.md` §4). No shared database.
- **One contract, three specs.** The Admin API shape is defined once in the root
  `spec.md` §4. `wa_agent/spec.md` (REQ-xxx) says how the agent implements it;
  `dashboard/spec.md` (DB-xxx) says how the dashboard consumes it. A change to
  the contract touches all three in the same commit.
- **Keep sub-project docs in sync with the root.** When a phase in the root
  `plan.md` starts or finishes, update the sub-project `plan.md` the same day.
- **Secrets never cross folders.** Each project has its own `.env`; the root
  `.gitignore` ignores every `.env` below it.
- **Patient data is health data.** Hash wa_ids in logs, never log message text
  above debug, and keep the dashboard behind authentication from the first commit.

## Commands

```bash
cd wa_agent && npm test            # agent tests
cd dashboard && npm test           # dashboard tests (once scaffolded)
```

Run each project from its own folder; there is no root package.json by design.
