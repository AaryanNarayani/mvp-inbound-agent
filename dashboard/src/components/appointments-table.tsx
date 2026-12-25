"use client";

import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, CalendarX, Check, Download, MoreHorizontal } from "lucide-react";
import { setAppointmentStatus } from "@/lib/actions";
import type { FleetRequest } from "@/lib/data";
import type { RequestStatus } from "@/lib/types";
import { formatPhone, toCsv } from "@/lib/format";
import { LocalTime } from "@/components/time";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";

const LABEL: Record<RequestStatus, string> = { new: "new", confirmed: "confirmed", cancelled: "cancelled", no_show: "no-show" };
const NEXT: Record<RequestStatus, RequestStatus[]> = { new: ["confirmed", "cancelled", "no_show"], confirmed: ["cancelled", "no_show"], cancelled: [], no_show: [] };
const ACTION: Record<RequestStatus, string> = { new: "Reopen", confirmed: "Confirm", cancelled: "Cancel", no_show: "Mark no-show" };

type Props = { items: FleetRequest[]; showAgent?: boolean; sort?: "asc" | "desc"; sortHref?: string };

/** DB-040..043: sortable table on desktop (sticky header), cards on mobile, optimistic status changes. */
export function AppointmentsTable({ items, showAgent = true, sort, sortHref }: Props) {
  const [rows, apply] = useOptimistic(items, (state: FleetRequest[], patch: { id: number; agentId: string; status: RequestStatus }) =>
    state.map((r) => (r.id === patch.id && r.agentId === patch.agentId ? { ...r, status: patch.status, handledBy: r.handledBy ?? "you" } : r)),
  );
  const [, start] = useTransition();

  const change = (r: FleetRequest, status: RequestStatus) =>
    start(async () => {
      apply({ id: r.id, agentId: r.agentId, status });
      const res = await setAppointmentStatus(r.agentId, r.id, status);
      if (!res.ok) toast.error(`Could not update ${r.patientName}: ${res.error}`); // rollback happens when the server state re-renders
      else toast.success(`${r.patientName} marked ${LABEL[status]}`);
    });

  const exportCsv = () => {
    const csv = toCsv(
      rows.map((r) => ({ agent: r.agentName, patient: r.patientName, phone: r.waId, reason: r.reason, preferred_window: r.preferredWindow, status: r.status, handled_by: r.handledBy, created_at: r.createdAt })),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `appointment-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} request${rows.length === 1 ? "" : "s"}`);
  };

  if (rows.length === 0) {
    return <EmptyState icon={CalendarX} title="No requests here" hint="Change the day or status filter, or wait for the agents to record new ones." />;
  }

  const Actions = ({ r, compact }: { r: FleetRequest; compact?: boolean }) => {
    const next = NEXT[r.status];
    if (next.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
    const primary = r.status === "new" ? "confirmed" : null;
    const rest = next.filter((s) => s !== primary);
    return (
      <div className={cn("flex items-center gap-1", compact ? "" : "justify-end")}>
        {primary ? (
          <Button size="sm" onClick={() => change(r, primary)}>
            <Check aria-hidden />
            Confirm
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={`More actions for ${r.patientName}`} />}>
            <MoreHorizontal aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {rest.map((s) => (
              <DropdownMenuItem key={s} variant={s === "cancelled" ? "destructive" : "default"} onClick={() => change(r, s)}>
                {ACTION[s]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={exportCsv}>
          <Download aria-hidden />
          Export CSV
        </Button>
      </div>

      {/* Mobile: cards */}
      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <li key={`${r.agentId}:${r.id}`} className="rounded-lg border bg-card p-3">
            <div className="flex items-start gap-3">
              <Avatar name={r.patientName} className="size-8 text-[11px]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{r.patientName}</p>
                    <p className="font-mono text-xs text-muted-foreground">{formatPhone(r.waId)}</p>
                  </div>
                  <StatusBadge status={r.status} />
                </div>
                <p className="mt-2 text-sm">{r.reason}</p>
                <p className="text-sm text-muted-foreground">{r.preferredWindow}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {showAgent ? `${r.agentName} · ` : ""}
                  <LocalTime iso={r.createdAt} />
                </p>
                {NEXT[r.status].length ? (
                  <div className="mt-3">
                    <Actions r={r} compact />
                  </div>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {/* Desktop: table */}
      <div className="hidden max-h-[70dvh] overflow-auto rounded-lg border bg-card md:block">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-card [&_th]:bg-card">
            <TableRow>
              {showAgent ? <TableHead>Agent</TableHead> : null}
              <TableHead>Patient</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>Preferred</TableHead>
              <TableHead>
                {sortHref ? (
                  <Link href={sortHref} className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Sort by created, ${sort === "asc" ? "newest first" : "oldest first"}`}>
                    Created {sort === "asc" ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />}
                  </Link>
                ) : (
                  "Created"
                )}
              </TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden 2xl:table-cell">Handled by</TableHead>
              <TableHead className="sticky right-0 z-20 bg-card text-right shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={`${r.agentId}:${r.id}`}>
                {showAgent ? <TableCell className="text-muted-foreground">{r.agentName}</TableCell> : null}
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.patientName} className="size-7 text-[10px]" />
                    <div className="min-w-0">
                      <p className="font-medium">{r.patientName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{formatPhone(r.waId)}</p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="max-w-36 truncate 2xl:max-w-56" title={r.reason}>{r.reason}</TableCell>
                <TableCell className="max-w-36 truncate" title={r.preferredWindow}>{r.preferredWindow}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                  <LocalTime iso={r.createdAt} />
                </TableCell>
                <TableCell>
                  <StatusBadge status={r.status} />
                </TableCell>
                <TableCell className="hidden text-muted-foreground 2xl:table-cell">{r.handledBy ?? "—"}</TableCell>
                <TableCell className="sticky right-0 z-10 bg-card text-right shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">
                  <Actions r={r} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
