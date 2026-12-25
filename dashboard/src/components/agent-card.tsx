import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { AgentStatus } from "@/lib/data";
import { TimeAgo } from "@/components/time";
import { cn } from "@/lib/utils";

export function AgentCard({ status }: { status: AgentStatus }) {
  const h = status.health;
  return (
    <Link
      href={`/agents/${status.agent.id}`}
      className={cn(
        "group flex flex-col gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        !status.reachable && "opacity-80",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{status.agent.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{h?.displayPhoneNumber ?? h?.phoneNumberId ?? status.agent.baseUrl}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">
          <span className={cn("size-2 rounded-full", status.reachable ? "bg-success" : "bg-destructive")} aria-hidden />
          {status.reachable ? "Online" : "Unreachable"}
        </span>
      </div>
      {h ? (
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Today</dt>
            <dd className="font-medium tabular-nums">{h.counts.conversationsToday} chats</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Waiting</dt>
            <dd className={cn("font-medium tabular-nums", h.counts.handoffsOpen > 0 && "text-warning-foreground dark:text-warning")}>{h.counts.handoffsOpen}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Last message</dt>
            <dd className="font-medium">
              <TimeAgo iso={h.lastInboundAt} />
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">No data yet. {status.error}</p>
      )}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="truncate">{h ? `${h.model} · ${h.provider}` : "—"}</span>
        {!status.reachable && h ? <span className="shrink-0">
            <TimeAgo iso={status.checkedAt} prefix="last seen " />
          </span> : null}
        <ArrowRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </div>
    </Link>
  );
}
