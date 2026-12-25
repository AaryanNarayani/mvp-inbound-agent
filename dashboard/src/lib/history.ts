import type { Stats } from "./types";

/** Last `n` day strings ending today, oldest first (YYYY-MM-DD, local calendar). */
export function lastDays(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  return out;
}

export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, (d ?? 1) + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export type Metric = "requests" | "conversations" | "handoffs" | "emergencies";

export function metricValue(s: Stats, metric: Metric): number {
  switch (metric) {
    case "requests": {
      const r = s.appointmentRequests;
      return r.new + r.confirmed + r.cancelled + r.no_show;
    }
    case "conversations":
      return s.conversations;
    case "handoffs":
      return s.handoffs;
    case "emergencies":
      return s.emergencies;
  }
}

/** Sum a metric per day across agents; a day missing for an agent counts as 0. */
export function seriesFor(days: string[], perAgent: Array<Record<string, Stats | null>>, metric: Metric): number[] {
  return days.map((day) => perAgent.reduce((sum, byDay) => sum + (byDay[day] ? metricValue(byDay[day]!, metric) : 0), 0));
}

export type Delta = { diff: number; label: string; direction: "up" | "down" | "flat" };

export function deltaVsYesterday(series: number[]): Delta {
  if (series.length < 2) return { diff: 0, label: "no history", direction: "flat" };
  const today = series[series.length - 1]!;
  const yesterday = series[series.length - 2]!;
  const diff = today - yesterday;
  if (diff === 0) return { diff, label: "same as yesterday", direction: "flat" };
  return { diff, label: `${diff > 0 ? "+" : "−"}${Math.abs(diff)} vs yesterday`, direction: diff > 0 ? "up" : "down" };
}

/** SVG polyline points for a sparkline; returns null when there is nothing to draw. */
export function sparklinePoints(values: number[], width: number, height: number, pad = 2): { points: string; last: { x: number; y: number } } | null {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const stepX = (width - pad * 2) / (values.length - 1);
  const pts = values.map((v, i) => ({ x: pad + i * stepX, y: height - pad - (v / max) * (height - pad * 2) }));
  return { points: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "), last: pts[pts.length - 1]! };
}
