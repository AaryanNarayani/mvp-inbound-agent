"use client";

import { useSyncExternalStore } from "react";
import { duration, formatDateTime, formatTime, timeAgo } from "@/lib/format";

// Hydration-safe clocks: the server (and the first client render) use the
// server snapshot, then the client re-renders with its own locale and clock.

const noop = () => () => {};
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

function tick(ms: number) {
  return (cb: () => void) => {
    const t = setInterval(cb, ms);
    return () => clearInterval(t);
  };
}
// Captured once at module load (outside render) so both snapshots are pure.
const LOAD_TIME = Date.now();
const subscribe30 = tick(30_000);
const subscribe10 = tick(10_000);
const useNow = () => useSyncExternalStore(subscribe30, () => Math.floor(Date.now() / 30_000) * 30_000, () => LOAD_TIME);
const useNowFast = () => useSyncExternalStore(subscribe10, () => Math.floor(Date.now() / 10_000) * 10_000, () => LOAD_TIME);

/** Hydration-safe "now" in ms, refreshed every 30 s, for pure render-time comparisons. */
export const useClock = useNow;

/** Viewer-local date and time; a UTC fallback until hydrated. */
export function LocalTime({ iso, className, timeOnly = false }: { iso: string; className?: string; timeOnly?: boolean }) {
  const hydrated = useHydrated();
  const fallback = timeOnly ? iso.slice(11, 16) + " UTC" : iso.slice(0, 16).replace("T", " ") + " UTC";
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {hydrated ? (timeOnly ? formatTime(iso) : formatDateTime(iso)) : fallback}
    </time>
  );
}

/** "4m ago" style relative time that refreshes every 30 s. */
export function TimeAgo({ iso, prefix = "" }: { iso: string | null | undefined; prefix?: string }) {
  const now = useNow();
  return (
    <span suppressHydrationWarning>
      {prefix}
      {timeAgo(iso, now)}
    </span>
  );
}

/** "waiting 4m" style elapsed time that refreshes every 10 s (handoff queue). */
export function Waiting({ since }: { since: string | null | undefined }) {
  const now = useNowFast();
  return <span suppressHydrationWarning>{duration(since, now)}</span>;
}
