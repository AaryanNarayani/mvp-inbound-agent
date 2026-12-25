import { sparklinePoints } from "@/lib/history";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * 7-day sparkline for a stat tile (dataviz: single series, de-emphasised line,
 * current period in the accent, no axes). Each point has a native tooltip.
 */
export function Sparkline({ values, days, label, className, width = 96, height = 28 }: { values: number[]; days: string[]; label: string; className?: string; width?: number; height?: number }) {
  const shape = sparklinePoints(values, width, height, 3);
  if (!shape) return null;
  const summary = values.join(", ");
  const stepX = (width - 6) / (values.length - 1);
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label}, last ${values.length} days: ${summary}`}
      className={cn("shrink-0 overflow-visible text-muted-foreground/70", className)}
    >
      <polyline points={shape.points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={shape.last.x} cy={shape.last.y} r="2.5" className="fill-primary" />
      {values.map((v, i) => (
        <rect key={days[i] ?? i} x={3 + i * stepX - stepX / 2} y={0} width={stepX} height={height} fill="transparent">
          <title>{`${days[i] ? formatDay(days[i]!) : ""}: ${v}`}</title>
        </rect>
      ))}
    </svg>
  );
}
