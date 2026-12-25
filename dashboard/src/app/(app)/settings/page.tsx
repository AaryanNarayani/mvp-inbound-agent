import { loadFleet, publicAgent } from "@/lib/fleet";
import { agentStatus } from "@/lib/data";
import { TimeAgo } from "@/components/time";
import { TestConnection } from "@/components/test-connection";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const fleet = loadFleet();
  const statuses = await Promise.all(fleet.map(agentStatus));
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">The fleet is configured with FLEET_JSON on the server. Tokens are never shown here.</p>
      </div>
      <ul className="flex flex-col gap-3">
        {statuses.map((s) => {
          const a = publicAgent(fleet.find((f) => f.id === s.agent.id)!);
          return (
            <li key={a.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4 md:flex-row md:items-start md:justify-between">
              <div className="min-w-0">
                <p className="font-medium">{a.name}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {a.id} · {a.baseUrl}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Status</dt>
                    <dd className={cn("font-medium", s.reachable ? "text-success" : "text-destructive")}>{s.reachable ? "Online" : "Unreachable"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Model</dt>
                    <dd className="truncate">{s.health?.model ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Provider</dt>
                    <dd className="truncate">{s.health?.provider ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Uptime</dt>
                    <dd>{s.health ? `${Math.floor(s.health.uptimeSec / 3600)} h ${Math.floor((s.health.uptimeSec % 3600) / 60)} min` : "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Last webhook</dt>
                    <dd>
                      <TimeAgo iso={s.health?.lastWebhookAt} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">API version</dt>
                    <dd>{s.health?.apiVersion ?? "—"}</dd>
                  </div>
                </dl>
                {!s.reachable && s.error ? <p className="mt-2 text-xs text-destructive">{s.error}</p> : null}
              </div>
              <TestConnection agentId={a.id} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
