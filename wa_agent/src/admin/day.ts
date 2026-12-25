// Clinic-local day helpers (SYS-030). All inputs/outputs in ms since epoch and YYYY-MM-DD.

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD of `ms` in `timeZone`. */
export function localDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

function offsetMs(ms: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Start of the local day (ms) for a YYYY-MM-DD in `timeZone`; DST-safe via two-pass offset. */
export function dayStartMs(day: string, timeZone: string): number {
  if (!DAY_RE.test(day)) throw new Error(`Invalid day "${day}", expected YYYY-MM-DD`);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let start = guess - offsetMs(guess, timeZone);
  start = guess - offsetMs(start, timeZone);
  return start;
}

export interface DayBounds {
  day: string;
  startMs: number;
  endMs: number;
}

/** Bounds for `day` (default: today) in `timeZone`. `endMs` is exclusive. */
export function dayBounds(day: string | undefined, timeZone: string, nowMs: number = Date.now()): DayBounds {
  const d = day && day.trim() ? day.trim() : localDay(nowMs, timeZone);
  const startMs = dayStartMs(d, timeZone);
  const [y, m, dd] = d.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, dd + 1));
  const nextDay = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
  return { day: d, startMs, endMs: dayStartMs(nextDay, timeZone) };
}

export function iso(ms: number | null | undefined): string | null {
  return ms === null || ms === undefined ? null : new Date(ms).toISOString();
}
