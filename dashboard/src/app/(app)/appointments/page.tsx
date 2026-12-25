import Link from "next/link";
import { loadAppointments, todayISO } from "@/lib/data";
import type { RequestStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { AppointmentsTable } from "@/components/appointments-table";

export const dynamic = "force-dynamic";
export const metadata = { title: "Appointments" };

const STATUSES: { value: RequestStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "new", label: "New" },
  { value: "confirmed", label: "Confirmed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "no_show", label: "No-show" },
];

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<{ day?: string; status?: RequestStatus; all?: string }> }) {
  const sp = await searchParams;
  const day = sp.all ? undefined : sp.day || todayISO();
  const { items, unreachable } = await loadAppointments({ day, status: sp.status || undefined });
  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ day: sp.day, status: sp.status, all: sp.all, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/appointments?${s}` : "/appointments";
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Appointment requests</h1>
        <p className="text-sm text-muted-foreground">Recorded by the agents. Confirm by phone or WhatsApp, then mark them here.</p>
      </div>

      <form className="flex flex-wrap items-end gap-3" action="/appointments">
        <div className="flex flex-col gap-1">
          <Label htmlFor="day">Day</Label>
          <Input id="day" name="day" type="date" defaultValue={day ?? ""} className="w-44" />
        </div>
        {sp.status ? <input type="hidden" name="status" value={sp.status} /> : null}
        <Button type="submit" variant="outline">
          Show
        </Button>
        <Link href={link({ all: sp.all ? undefined : "1", day: undefined })} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          {sp.all ? "Back to one day" : "All days"}
        </Link>
      </form>

      <div className="flex flex-wrap gap-1 text-sm" role="group" aria-label="Filter by status">
        {STATUSES.map((s) => (
          <Link
            key={s.value || "all"}
            href={link({ status: s.value || undefined })}
            aria-current={(sp.status ?? "") === s.value ? "true" : undefined}
            className={cn(
              "rounded-md px-3 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              (sp.status ?? "") === s.value ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted",
            )}
          >
            {s.label}
          </Link>
        ))}
      </div>

      {unreachable.length ? (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          Could not reach {unreachable.join(", ")}; their requests are not shown.
        </p>
      ) : null}

      <AppointmentsTable items={items} />
    </div>
  );
}
