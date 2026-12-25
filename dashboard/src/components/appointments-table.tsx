"use client";

import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { CalendarX, Download } from "lucide-react";
import { setAppointmentStatus } from "@/lib/actions";
import type { FleetRequest } from "@/lib/data";
import type { RequestStatus } from "@/lib/types";
import { formatPhone, toCsv } from "@/lib/format";
import { LocalTime } from "@/components/time";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";

const NEXT: Record<RequestStatus, { label: string; status: RequestStatus; variant: "default" | "outline" | "ghost" }[]> = {
  new: [
    { label: "Confirm", status: "confirmed", variant: "default" },
    { label: "Cancel", status: "cancelled", variant: "ghost" },
  ],
  confirmed: [
    { label: "No-show", status: "no_show", variant: "outline" },
    { label: "Cancel", status: "cancelled", variant: "ghost" },
  ],
  cancelled: [],
  no_show: [],
};

export function AppointmentsTable({ items, showAgent = true, compact = false }: { items: FleetRequest[]; showAgent?: boolean; compact?: boolean }) {
  const [rows, apply] = useOptimistic(items, (state: FleetRequest[], patch: { id: number; agentId: string; status: RequestStatus }) =>
    state.map((r) => (r.id === patch.id && r.agentId === patch.agentId ? { ...r, status: patch.status } : r)),
  );
  const [, start] = useTransition();

  const change = (r: FleetRequest, status: RequestStatus) =>
    start(async () => {
      apply({ id: r.id, agentId: r.agentId, status });
      const res = await setAppointmentStatus(r.agentId, r.id, status);
      if (!res.ok) toast.error(`Could not update ${r.patientName}: ${res.error}`); // rollback happens when the server state re-renders
      else toast.success(`${r.patientName}: ${status.replace("_", " ")}`);
    });

  const exportCsv = () => {
    const csv = toCsv(
      rows.map((r) => ({
        agent: r.agentName,
        patient: r.patientName,
        phone: r.waId,
        reason: r.reason,
        preferred_window: r.preferredWindow,
        status: r.status,
        handled_by: r.handledBy,
        created_at: r.createdAt,
      })),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `appointment-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (rows.length === 0) {
    return <EmptyState icon={CalendarX} title="No appointment requests" hint="Requests the agent records for this filter will show up here." />;
  }

  return (
    <div className="flex flex-col gap-3">
      {!compact ? (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="size-4" aria-hidden />
            Export CSV
          </Button>
        </div>
      ) : null}
      {/* Mobile: cards */}
      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <li key={`${r.agentId}:${r.id}`} className="rounded-lg border bg-card p-3">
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
              <div className="mt-3 flex gap-2">
                {NEXT[r.status].map((a) => (
                  <Button key={a.status} size="sm" variant={a.variant} onClick={() => change(r, a.status)}>
                    {a.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {/* Desktop: table */}
      <div className="hidden overflow-hidden rounded-lg border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              {showAgent ? <TableHead>Agent</TableHead> : null}
              <TableHead>Patient</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>Preferred</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Handled by</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={`${r.agentId}:${r.id}`}>
                {showAgent ? <TableCell className="text-muted-foreground">{r.agentName}</TableCell> : null}
                <TableCell>
                  <p className="font-medium">{r.patientName}</p>
                  <p className="font-mono text-xs text-muted-foreground">{formatPhone(r.waId)}</p>
                </TableCell>
                <TableCell className="max-w-56 truncate">{r.reason}</TableCell>
                <TableCell>{r.preferredWindow}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  <LocalTime iso={r.createdAt} />
                </TableCell>
                <TableCell>
                  <StatusBadge status={r.status} />
                </TableCell>
                <TableCell className="text-muted-foreground">{r.handledBy ?? "—"}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    {NEXT[r.status].map((a) => (
                      <Button key={a.status} size="sm" variant={a.variant} onClick={() => change(r, a.status)}>
                        {a.label}
                      </Button>
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
