"use client";

import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Inbox } from "lucide-react";
import { setConversationMode } from "@/lib/actions";
import type { QueueItem } from "@/lib/data";
import { patientLabel } from "@/lib/format";
import { Waiting } from "@/components/time";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { ModeBadge } from "@/components/mode-badge";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";

/** DB-021: human-mode conversations across the fleet; emergencies pinned first with a red accent bar. */
export function HandoffQueue({ items }: { items: QueueItem[] }) {
  const [rows, remove] = useOptimistic(items, (state: QueueItem[], key: string) => state.filter((i) => `${i.agentId}:${i.waId}` !== key));
  const [, start] = useTransition();

  const resume = (item: QueueItem) =>
    start(async () => {
      remove(`${item.agentId}:${item.waId}`);
      const r = await setConversationMode(item.agentId, item.waId, "bot");
      if (r.ok) toast.success(`Bot resumed for ${patientLabel(item)}`);
      else toast.error(`Could not resume ${patientLabel(item)}: ${r.error}`);
    });

  if (rows.length === 0) {
    return <EmptyState icon={Inbox} title="No one is waiting" hint="When the agent hands a patient to a person, they appear here until you resume the bot." />;
  }
  return (
    <ul className="divide-y overflow-hidden rounded-lg border bg-card">
      {rows.map((item) => (
        <li
          key={`${item.agentId}:${item.waId}`}
          className={cn("flex items-center gap-3 p-3 sm:p-4", item.emergency && "border-l-2 border-l-destructive")}
        >
          <Avatar name={item.profileName} tone={item.emergency ? "destructive" : "warning"} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                href={`/agents/${item.agentId}?wa=${item.waId}`}
                className="truncate rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {patientLabel(item)}
              </Link>
              <ModeBadge mode={item.mode} emergency={item.emergency} />
              <span className="rounded-sm bg-muted px-1.5 py-px text-[11px] font-medium text-muted-foreground">{item.agentName}</span>
            </div>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">{(item.handoffReason ?? "Handed to a person").replace(/^EMERGENCY:\s*/i, "")}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <span className={cn("text-xs tabular-nums text-muted-foreground", item.emergency && "font-medium text-destructive")}>
              waiting <Waiting since={item.handoffAt} />
            </span>
            <Button size="sm" variant={item.emergency ? "outline" : "outline"} onClick={() => resume(item)}>
              Resume bot
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
