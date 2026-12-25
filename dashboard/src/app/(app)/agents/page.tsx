import { loadFleet } from "@/lib/fleet";
import { agentStatus } from "@/lib/data";
import { PageHeader } from "@/components/page-header";
import { AgentCard } from "@/components/agent-card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Agents" };

export default async function AgentsPage() {
  const statuses = await Promise.all(loadFleet().map(agentStatus));
  const online = statuses.filter((s) => s.reachable).length;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Agents" description={`One agent per WhatsApp number · ${online} of ${statuses.length} online`} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {statuses.map((s) => (
          <AgentCard key={s.agent.id} status={s} />
        ))}
      </div>
    </div>
  );
}
