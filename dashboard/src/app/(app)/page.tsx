import { AlertTriangle } from "lucide-react";
import { loadOverview } from "@/lib/data";
import { StatTile } from "@/components/stat-tile";
import { HandoffQueue } from "@/components/handoff-queue";
import { AgentCard } from "@/components/agent-card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const { agents, queue, totals } = await loadOverview();
  const down = agents.filter((a) => !a.reachable);
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-xl font-semibold">Today</h1>
        <p className="text-sm text-muted-foreground">
          {totals.reachable} of {totals.total} agents online
        </p>
      </div>

      {down.length ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning" aria-hidden />
          <p>
            {down.map((a) => a.agent.name).join(", ")} {down.length === 1 ? "is" : "are"} unreachable. Numbers below exclude {down.length === 1 ? "it" : "them"}.
          </p>
        </div>
      ) : null}

      <section aria-labelledby="totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <h2 id="totals" className="sr-only">
          Totals
        </h2>
        <StatTile label="New requests" value={totals.requestsNew} hint={`${totals.requestsConfirmed} confirmed`} />
        <StatTile label="Conversations" value={totals.conversations} />
        <StatTile label="Waiting for a person" value={totals.handoffsOpen} tone={totals.handoffsOpen ? "warning" : "default"} />
        <StatTile label="Emergencies" value={totals.emergencies} tone={totals.emergencies ? "destructive" : "default"} />
      </section>

      <section aria-labelledby="queue" className="flex flex-col gap-3">
        <h2 id="queue" className="text-base font-semibold">
          Handoff queue
        </h2>
        <HandoffQueue items={queue} />
      </section>

      <section aria-labelledby="agents" className="flex flex-col gap-3">
        <h2 id="agents" className="text-base font-semibold">
          Agents
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((a) => (
            <AgentCard key={a.agent.id} status={a} />
          ))}
        </div>
      </section>
    </div>
  );
}
