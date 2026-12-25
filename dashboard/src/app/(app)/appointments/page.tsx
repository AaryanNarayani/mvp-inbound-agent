import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { loadAppointments, todayISO } from "@/lib/data";
import { addDays } from "@/lib/history";
import { formatDay } from "@/lib/format";
import type { RequestStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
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

type Search = { day?: string; status?: RequestStatus; all?: string; sort?: "asc" | "desc" };

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const today = todayISO();
  const day = sp.all ? undefined : sp.day || today;
  const sort = sp.sort === "asc" ? "asc" : "desc";
  const { items, totals, unreachable } = await loadAppointments({ day, status: sp.status || undefined, sort });
  const link = (patch: Partial<Record<keyof Search, string | undefined>>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ day: sp.day, status: sp.status, all: sp.all, sort: sp.sort, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/appointments?${s}` : "/appointments";
  };
  const total = totals.new + totals.confirmed + totals.cancelled + totals.no_show;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Appointment requests" description="Recorded by the agents. Confirm by phone or WhatsApp, then mark them here.">
        <form className="flex flex-wrap items-center gap-2" action="/appointments">
          <div className="flex items-center gap-1" role="group" aria-label="Choose a day">
            <Button variant="outline" size="icon" aria-label="Previous day" nativeButton={false} render={<Link href={link({ day: addDays(day ?? today, -1), all: undefined })} />}>
              <ChevronLeft aria-hidden />
            </Button>
            <Label htmlFor="day" className="sr-only">
              Day
            </Label>
            <Input id="day" name="day" type="date" defaultValue={day ?? today} className="w-40" />
            <Button variant="outline" size="icon" aria-label="Next day" nativeButton={false} render={<Link href={link({ day: addDays(day ?? today, 1), all: undefined })} />}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
          {sp.status ? <input type="hidden" name="status" value={sp.status} /> : null}
          {sp.sort ? <input type="hidden" name="sort" value={sp.sort} /> : null}
          <Button type="submit" variant="outline">
            Show
          </Button>
          <Button variant={day === today ? "secondary" : "ghost"} nativeButton={false} render={<Link href={link({ day: undefined, all: undefined })} />}>
            Today
          </Button>
          <Button variant={sp.all ? "secondary" : "ghost"} nativeButton={false} render={<Link href={link({ all: sp.all ? undefined : "1", day: undefined })} />}>
            All days
          </Button>
        </form>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label={`Totals for ${day ? formatDay(day) : "all days"}`}>
        {STATUSES.filter((s) => s.value).map((s) => {
          const v = s.value as RequestStatus;
          const active = (sp.status ?? "") === v;
          return (
            <Link
              key={v}
              href={link({ status: active ? undefined : v })}
              aria-pressed={active}
              className={cn(
                "flex items-baseline justify-between rounded-lg border bg-card px-4 py-3 transition-colors duration-100 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                active && "border-primary bg-accent/40",
              )}
            >
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{s.label}</span>
              <span className={cn("text-2xl font-semibold tabular-nums", v === "new" && totals.new > 0 && "text-primary")}>{totals[v]}</span>
            </Link>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 text-sm" role="group" aria-label="Filter by status">
          {STATUSES.map((s) => (
            <Link
              key={s.value || "all"}
              href={link({ status: s.value || undefined })}
              aria-current={(sp.status ?? "") === s.value ? "true" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                (sp.status ?? "") === s.value ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {s.label}
            </Link>
          ))}
        </div>
        <p className="text-xs tabular-nums text-muted-foreground">
          {items.length} of {total} · {day ? formatDay(day) : "all days"}
        </p>
      </div>

      {unreachable.length ? (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          Could not reach {unreachable.join(", ")}; their requests are not shown.
        </p>
      ) : null}

      <AppointmentsTable items={items} sort={sort} sortHref={link({ sort: sort === "asc" ? "desc" : "asc" })} />
    </div>
  );
}
