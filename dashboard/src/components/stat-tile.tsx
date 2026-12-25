import type { Trend } from "@/lib/data";
import { Sparkline } from "@/components/sparkline";
import { cn } from "@/lib/utils";

type Tone = "default" | "warning" | "destructive" | "success";

/**
 * DB-020/024: label, value, delta vs yesterday and a 7-day sparkline.
 * `upIsGood` decides the delta colour (more bookings good, more emergencies bad).
 */
export function StatTile({ label, value, tone = "default", hint, trend, upIsGood = true }: { label: string; value: number | string; tone?: Tone; hint?: string; trend?: Trend; upIsGood?: boolean }) {
  const d = trend?.delta;
  const deltaTone =
    !d || d.direction === "flat" ? "text-muted-foreground" : (d.direction === "up") === upIsGood ? "text-success" : "text-destructive";
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        {trend ? <Sparkline values={trend.series} days={trend.days} label={label} width={88} height={24} className="hidden sm:block" /> : null}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <p
          className={cn(
            "text-3xl font-semibold leading-none",
            tone === "warning" && "text-warning-foreground dark:text-warning",
            tone === "destructive" && "text-destructive",
            tone === "success" && "text-success",
          )}
        >
          {value}
        </p>
        {hint ? <p className="truncate text-xs tabular-nums text-muted-foreground">{hint}</p> : null}
      </div>
      {d || trend ? (
        <div className="flex items-end justify-between gap-2">
          {d ? <p className={cn("text-xs tabular-nums", deltaTone)}>{d.label}</p> : <span />}
          {/* Narrow tiles (two per row on phones) have no room beside the label; the sparkline sits by the delta instead. */}
          {trend ? <Sparkline values={trend.series} days={trend.days} label={label} width={64} height={20} className="sm:hidden" /> : null}
        </div>
      ) : null}
    </div>
  );
}
