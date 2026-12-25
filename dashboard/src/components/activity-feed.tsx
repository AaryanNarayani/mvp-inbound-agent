"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, ArrowDownLeft, ArrowUpRight, CalendarCheck, CalendarPlus, CalendarX, Play, Siren, UserRound } from "lucide-react";
import type { ActivityItem, ActivityKind } from "@/lib/data";
import { formatPhone, truncate } from "@/lib/format";
import { subscribeLive } from "@/lib/live-source";
import { TimeAgo } from "@/components/time";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";

const ICON: Record<ActivityKind, typeof Activity> = {
  in: ArrowDownLeft,
  out: ArrowUpRight,
  handoff: UserRound,
  emergency: Siren,
  resumed: Play,
  request_new: CalendarPlus,
  request_confirmed: CalendarCheck,
  request_cancelled: CalendarX,
  request_no_show: CalendarX,
};

const TONE: Partial<Record<ActivityKind, string>> = {
  emergency: "bg-destructive/10 text-destructive",
  handoff: "bg-warning/15 text-warning-foreground dark:text-warning",
  request_confirmed: "bg-success/15 text-success",
  request_new: "bg-accent text-accent-foreground",
};

type Props = { initial: ActivityItem[]; agents: Record<string, string>; names: Record<string, Record<string, string>>; limit?: number };

type Payload = Record<string, unknown> & { agentId?: string };

function pick<T = unknown>(p: Payload, key: string): T | undefined {
  // Real agents send flat payloads; tolerate a nested shape too.
  const nested = (p.message ?? p.conversation ?? p.request) as Record<string, unknown> | undefined;
  return (p[key] ?? nested?.[key]) as T | undefined;
}

/** DB-025: live activity across the fleet, newest first. */
export function ActivityFeed({ initial, agents, names, limit = 15 }: Props) {
  const [live, setLive] = useState<ActivityItem[]>([]);

  useEffect(() => {
    return subscribeLive((type, raw) => {
      const p = (raw ?? {}) as Payload;
      const agentId = String(p.agentId ?? "");
      const agentName = agents[agentId] ?? agentId;
      if (!agentId) return;
      const waId = pick<string>(p, "waId") ?? "";
      const who = names[agentId]?.[waId] ?? pick<string>(p, "profileName") ?? (waId ? formatPhone(waId) : "patient");
      const at = pick<string>(p, "createdAt") ?? pick<string>(p, "handoffAt") ?? pick<string>(p, "handledAt") ?? new Date().toISOString();
      let item: ActivityItem | null = null;
      if (type === "message") {
        const role = pick<string>(p, "role");
        const kind = pick<string>(p, "kind");
        if (kind === "tool") return;
        const text = pick<string | null>(p, "text") ?? (kind === "unsupported" ? "[media]" : "");
        item = { key: `${agentId}:msg:${waId}:${at}`, kind: role === "user" ? "in" : "out", text: `${role === "user" ? who : `Reply to ${who}`}: “${truncate(text ?? "", 60)}”`, agentId, agentName, at, href: `/agents/${agentId}?wa=${waId}` };
      } else if (type === "mode") {
        const mode = pick<string>(p, "mode");
        const emergency = Boolean(pick<boolean>(p, "emergency"));
        const reason = pick<string | null>(p, "handoffReason");
        item =
          mode === "human"
            ? { key: `${agentId}:handoff:${waId}:${at}`, kind: emergency ? "emergency" : "handoff", text: `${emergency ? "Emergency" : "Handed off"}: ${who}${reason ? ` · ${truncate(reason.replace(/^EMERGENCY:\s*/i, ""), 50)}` : ""}`, agentId, agentName, at, href: `/agents/${agentId}?wa=${waId}` }
            : { key: `${agentId}:resumed:${waId}:${at}`, kind: "resumed", text: `Bot resumed for ${who}`, agentId, agentName, at: new Date().toISOString(), href: `/agents/${agentId}?wa=${waId}` };
      } else if (type === "appointment_request") {
        const status = pick<string>(p, "status") ?? "new";
        const id = pick<number>(p, "id");
        const name = pick<string>(p, "patientName") ?? who;
        const by = pick<string | null>(p, "handledBy");
        const kindMap: Record<string, ActivityKind> = { new: "request_new", confirmed: "request_confirmed", cancelled: "request_cancelled", no_show: "request_no_show" };
        item = {
          key: `${agentId}:req:${id}:${status}`,
          kind: kindMap[status] ?? "request_new",
          text: status === "new" ? `Request from ${name}: ${truncate(pick<string>(p, "reason") ?? "", 40)}` : `${name} marked ${status.replace("_", "-")}${by ? ` by ${by}` : ""}`,
          agentId,
          agentName,
          at: status === "new" ? at : (pick<string>(p, "handledAt") ?? new Date().toISOString()),
          href: "/appointments?all=1",
        };
      }
      if (item) setLive((prev) => [item!, ...prev.filter((x) => x.key !== item!.key)].slice(0, limit));
    });
  }, [agents, names, limit]);

  const items = useMemo(() => {
    const seen = new Set<string>();
    return [...live, ...initial]
      .filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit);
  }, [live, initial, limit]);

  if (items.length === 0) {
    return <EmptyState icon={Activity} title="Nothing yet today" hint="Messages, handoffs and requests will stream in here as they happen." />;
  }

  return (
    <ol className="flex flex-col divide-y rounded-lg border bg-card">
      {items.map((it) => {
        const Icon = ICON[it.kind];
        return (
          <li key={it.key}>
            <Link
              href={it.href}
              className="flex items-start gap-3 px-3 py-2.5 transition-colors duration-100 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground", TONE[it.kind])} aria-hidden>
                <Icon className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm leading-5">{it.text}</span>
                <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="truncate rounded-sm bg-muted px-1.5 py-px text-[11px] font-medium">{it.agentName}</span>
                  <span className="shrink-0 tabular-nums">
                    <TimeAgo iso={it.at} />
                  </span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
