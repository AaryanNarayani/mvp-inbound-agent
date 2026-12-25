# Clinic WhatsApp Fleet

Two projects in one repository:

- **[`wa_agent/`](./wa_agent)**: a 24/7 inbound WhatsApp receptionist for a clinic
  number. Answers patients concisely, records appointment requests, hands off to
  humans. Built on the Meta WhatsApp Cloud API and a pluggable LLM.
- **[`dashboard/`](./dashboard)**: the console for the clinic owner. Shows today's
  bookings, the handoff queue, live conversations and the health of every agent
  in the fleet.

Start with [`plan.md`](./plan.md) for the roadmap and [`spec.md`](./spec.md) for
the contract between the two. Each folder has its own README with setup steps.
