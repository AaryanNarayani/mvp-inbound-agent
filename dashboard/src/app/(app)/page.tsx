import { AlertTriangle } from "lucide-react";
import { loadOverview } from "@/lib/data";
import { PageHeader } from "@/components/page-header";
import { StatTile } from "@/components/stat-tile";
import { HandoffQueue } from "@/components/handoff-queue";
import { AgentCard } from "@/components/agent-card";
import { ActivityFeed } from "@/components/activity-feed";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const { agents, queue, totals, trends, activity, names } = await loadOverview();
  const down = agents.filter((a) => !a.reachable);
  const agentNames = Object.fromEntries(agents.map((a) => [a.agent.id, a.agent.name]));
  const todayLabel = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Today"
        description={
          <>
            {todayLabel} · {totals.reachable} of {totals.total} agent{totals.total === 1 ? "" : "s"} online
          </>
        }
      />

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
        <StatTile label="Appointment requests" value={totals.requestsTotal} hint={`${totals.requestsNew} new · ${totals.requestsConfirmed} confirmed`} trend={trends.requests} />
        <StatTile label="Conversations" value={totals.conversations} trend={trends.conversations} />
        <StatTile label="Waiting for a person" value={totals.handoffsOpen} tone={totals.handoffsOpen ? "warning" : "default"} trend={trends.handoffs} upIsGood={false} />
        <StatTile label="Emergencies" value={totals.emergencies} tone={totals.emergencies ? "destructive" : "default"} trend={trends.emergencies} upIsGood={false} />
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-8">
          <section aria-labelledby="queue" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 id="queue" className="text-base font-semibold">
                Handoff queue
              </h2>
              {queue.length ? <span className="text-xs tabular-nums text-muted-foreground">{queue.length} waiting</span> : null}
            </div>
            <HandoffQueue items={queue} />
          </section>

          <section aria-labelledby="agents" className="flex flex-col gap-3">
            <h2 id="agents" className="text-base font-semibold">
              Agents
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {agents.map((a) => (
                <AgentCard key={a.agent.id} status={a} />
              ))}
            </div>
          </section>
        </div>

        <section aria-labelledby="activity" className="flex min-w-0 flex-col gap-3">
          <h2 id="activity" className="text-base font-semibold">
            Today&apos;s activity
          </h2>
          <ActivityFeed initial={activity} agents={agentNames} names={names} />
        </section>
      </div>
    </div>
  );
}
