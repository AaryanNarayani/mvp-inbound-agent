"use client";

import { useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Inbox } from "lucide-react";
import { setConversationMode } from "@/lib/actions";
import type { QueueItem } from "@/lib/data";
import { patientLabel } from "@/lib/format";
import { TimeAgo } from "@/components/time";
import { Button } from "@/components/ui/button";
import { ModeBadge } from "@/components/mode-badge";
import { EmptyState } from "@/components/empty-state";

function ResumeButton({ item }: { item: QueueItem }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await setConversationMode(item.agentId, item.waId, "bot");
          if (r.ok) toast.success(`Bot resumed for ${patientLabel(item)}`);
          else toast.error(r.error);
        })
      }
    >
      {pending ? "Resuming…" : "Resume bot"}
    </Button>
  );
}

export function HandoffQueue({ items }: { items: QueueItem[] }) {
  if (items.length === 0) {
    return <EmptyState icon={Inbox} title="No handoffs waiting" hint="Conversations appear here when the agent hands a patient to a person." />;
  }
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {items.map((item) => (
        <li key={`${item.agentId}:${item.waId}`} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/agents/${item.agentId}?wa=${item.waId}`}
                className="truncate font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              >
                {patientLabel(item)}
              </Link>
              <ModeBadge mode={item.mode} emergency={item.emergency} />
              <span className="text-xs text-muted-foreground">{item.agentName}</span>
            </div>
            <p className="mt-1 truncate text-sm text-muted-foreground">{item.handoffReason ?? "Handed to a person"}</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-xs tabular-nums text-muted-foreground">
              <TimeAgo iso={item.handoffAt} prefix="waiting " />
            </span>
            <ResumeButton item={item} />
          </div>
        </li>
      ))}
    </ul>
  );
}
