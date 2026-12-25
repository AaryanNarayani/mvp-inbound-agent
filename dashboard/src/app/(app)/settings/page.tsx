import { loadFleet, publicAgent } from "@/lib/fleet";
import { agentStatus } from "@/lib/data";
import { formatDisplayPhone } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { TimeAgo } from "@/components/time";
import { TestConnection } from "@/components/test-connection";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

function uptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export default async function SettingsPage() {
  const fleet = loadFleet();
  const statuses = await Promise.all(fleet.map(agentStatus));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings" description="The fleet comes from FLEET_JSON on the server. Tokens never leave it." />
      <ul className="flex flex-col gap-3">
        {statuses.map((s) => {
          const a = publicAgent(fleet.find((f) => f.id === s.agent.id)!);
          const h = s.health;
          return (
            <li key={a.id} className="flex flex-col gap-4 rounded-lg border bg-card p-4 md:flex-row md:items-start md:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={cn("size-2 rounded-full", s.reachable ? "bg-success" : "bg-destructive")} aria-hidden />
                  <p className="font-medium">{a.name}</p>
                  <span className="text-xs text-muted-foreground">{s.reachable ? "Online" : "Unreachable"}</span>
                </div>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {a.id} · {a.baseUrl}
                </p>
                <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Number</dt>
                    <dd className="font-mono tabular-nums">{h?.displayPhoneNumber ? formatDisplayPhone(h.displayPhoneNumber) : h?.phoneNumberId ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Model</dt>
                    <dd className="truncate">{h?.model ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Provider</dt>
                    <dd className="truncate">{h?.provider ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Uptime</dt>
                    <dd className="tabular-nums">{h ? uptime(h.uptimeSec) : "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Last webhook</dt>
                    <dd className="tabular-nums">
                      <TimeAgo iso={h?.lastWebhookAt} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">API version</dt>
                    <dd className="tabular-nums">{h?.apiVersion ?? "—"}</dd>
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
