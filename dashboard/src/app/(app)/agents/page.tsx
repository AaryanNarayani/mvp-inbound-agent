import { loadFleet } from "@/lib/fleet";
import { agentStatus } from "@/lib/data";
import { AgentCard } from "@/components/agent-card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Agents" };

export default async function AgentsPage() {
  const statuses = await Promise.all(loadFleet().map(agentStatus));
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Agents</h1>
        <p className="text-sm text-muted-foreground">One agent per WhatsApp number.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {statuses.map((s) => (
          <AgentCard key={s.agent.id} status={s} />
        ))}
      </div>
    </div>
  );
}
