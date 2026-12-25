# AGENTS.md (`dashboard`)

Context for coding agents working in this sub-project. The root `../AGENTS.md`
explains how it fits with `wa_agent/`; the integration contract is the root
`../spec.md` §3 and §4. Requirements here are `DB-xxx` in `spec.md`.

## Shape

- Next.js 16 App Router (`src/app`), TypeScript, Tailwind v4, shadcn/ui in
  `src/components/ui`. All pages are `force-dynamic` server components; data
  fetching happens in `src/lib/data.ts`; mutations are server actions in
  `src/lib/actions.ts`. `cacheComponents` is off on purpose.
- Auth: password login, HMAC-signed cookie (`src/lib/session.ts`), enforced by
  `src/proxy.ts` (Next 16's middleware). Agent tokens never reach the browser.
- Fleet registry: `src/lib/fleet.ts` (`FLEET_JSON` or `fleet.json`, zod).
- Agent client: `src/lib/agent-client.ts`, one method per endpoint of root
  spec §4, 5 s timeouts, `AgentError` with `status`/`code`/`unreachable`.
- Live updates: `src/app/api/events/route.ts` multiplexes every agent's SSE
  stream; `src/hooks/use-live-events.ts` refreshes the page on events and
  polls every 15 s when the stream is down.
- Fake agents for dev/tests: `test/fake-agent/server.mjs` (no deps),
  `scripts/fake-agents.mjs` starts a healthy and a down one.

## Conventions

- Wire types in `src/lib/types.ts` mirror the root spec exactly; change the
  root spec first.
- Colours and spacing only through tokens (`brand.md`, `globals.css`). Mode
  and status colours are semantic: `human` amber, emergency red, healthy green.
- Every list has loading (`loading.tsx`), empty (`EmptyState`) and error
  states; every mutation surfaces errors via `sonner` toasts or inline text.
- Real `<button>`/`<a>` elements, visible focus rings, 40 px+ touch targets,
  `prefers-reduced-motion` respected globally.
- Tests run with Vitest in Node (`npm test`); `server-only` is aliased to a
  no-op in `vitest.config.mts`.

## Gotchas

- Next 16: `params`/`searchParams` are Promises; `cookies()` is async;
  middleware lives in `src/proxy.ts` and exports `proxy`.
- `next.config.ts` sets `agentRules: false`; without it `next dev` overwrites
  this file with a generated one.
- `.gitignore` from create-next-app ignores `.env*`; `.env.example` is
  re-allowed at the bottom.
- The default `next dev` port is 3000, which `wa_agent` also uses: run the
  dashboard with `PORT=3001` when both are up.
- `fs` calls in `fleet.ts` carry `/*turbopackIgnore: true*/` so the build does
  not trace the whole project into the server bundle.
