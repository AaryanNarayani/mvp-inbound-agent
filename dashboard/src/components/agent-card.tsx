import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { AgentStatus } from "@/lib/data";
import { formatDisplayPhone } from "@/lib/format";
import { TimeAgo } from "@/components/time";
import { cn } from "@/lib/utils";

/** DB-022: one card per agent; unreachable agents keep their last known numbers, greyed. */
export function AgentCard({ status }: { status: AgentStatus }) {
  const h = status.health;
  const phone = h?.displayPhoneNumber ? formatDisplayPhone(h.displayPhoneNumber) : h?.phoneNumberId ?? status.agent.baseUrl;
  return (
    <Link
      href={`/agents/${status.agent.id}`}
      className={cn(
        "group flex flex-col gap-4 rounded-lg border bg-card p-4 transition-colors duration-100 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        !status.reachable && "opacity-75 grayscale-[30%]",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{status.agent.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{phone}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn("size-2 rounded-full", status.reachable ? "bg-success" : "bg-destructive")} aria-hidden />
          {status.reachable ? "Online" : "Unreachable"}
        </span>
      </div>
      {h ? (
        <dl className="grid grid-cols-3 gap-3">
          <div>
            <dt className="text-xs text-muted-foreground">Chats today</dt>
            <dd className="text-lg font-semibold leading-tight tabular-nums">{h.counts.conversationsToday}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Waiting</dt>
            <dd className={cn("text-lg font-semibold leading-tight tabular-nums", h.counts.handoffsOpen > 0 && "text-warning-foreground dark:text-warning")}>{h.counts.handoffsOpen}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">New requests</dt>
            <dd className={cn("text-lg font-semibold leading-tight tabular-nums", h.counts.requestsNew > 0 && "text-primary")}>{h.counts.requestsNew}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">No data yet. {status.error}</p>
      )}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{h ? `${h.model} · ${h.provider.replace(/\s*\(.*\)$/, "")}` : "—"}</span>
        <span className="flex shrink-0 items-center gap-2">
          {h ? (
            status.reachable ? (
              <span className="tabular-nums">
                last message <TimeAgo iso={h.lastInboundAt} />
              </span>
            ) : (
              <span className="tabular-nums">
                last seen <TimeAgo iso={status.checkedAt} />
              </span>
            )
          ) : null}
          <ArrowRight className="size-4 transition-transform duration-100 ease-out group-hover:translate-x-0.5" aria-hidden />
        </span>
      </div>
    </Link>
  );
}
