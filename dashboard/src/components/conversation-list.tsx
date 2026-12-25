import Link from "next/link";
import type { ConversationSummary } from "@/lib/types";
import { formatPhone, patientLabel } from "@/lib/format";
import { Avatar } from "@/components/avatar";
import { TimeAgo } from "@/components/time";
import { ModeBadge } from "@/components/mode-badge";
import { cn } from "@/lib/utils";

/** DB-030: conversation rows with initials, name, number, preview, relative time and an unanswered badge. */
export function ConversationList({ items, selectedWaId, hrefFor }: { items: ConversationSummary[]; selectedWaId?: string; hrefFor: (waId: string) => string }) {
  return (
    <ul className="divide-y overflow-y-auto md:max-h-[62dvh]">
      {items.map((c) => {
        const active = selectedWaId === c.waId;
        return (
          <li key={c.waId}>
            <Link
              href={hrefFor(c.waId)}
              aria-current={active ? "true" : undefined}
              className={cn(
                "flex items-start gap-3 px-3 py-3 transition-colors duration-100 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                active && "bg-accent/60 hover:bg-accent/60",
              )}
            >
              <Avatar name={c.profileName} tone={c.emergency ? "destructive" : c.mode === "human" ? "warning" : "default"} className="mt-0.5 size-8 text-[11px]" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{patientLabel(c)}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    <TimeAgo iso={c.lastInboundAt ?? c.lastOutboundAt} />
                  </span>
                </span>
                {c.profileName ? <span className="block font-mono text-[11px] text-muted-foreground">{formatPhone(c.waId)}</span> : null}
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className={cn("truncate text-xs text-muted-foreground", c.unansweredCount > 0 && "font-medium text-foreground")}>{c.lastMessagePreview ?? "—"}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {c.unansweredCount > 0 ? (
                      <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold tabular-nums text-primary-foreground" aria-label={`${c.unansweredCount} unanswered`}>
                        {c.unansweredCount}
                      </span>
                    ) : null}
                    {c.mode === "human" || c.emergency ? <ModeBadge mode={c.mode} emergency={c.emergency} className="h-5 px-1.5 text-[10px]" /> : null}
                  </span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
