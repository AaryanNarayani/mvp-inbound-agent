"use client";

import { useSyncExternalStore } from "react";
import { formatDateTime, timeAgo } from "@/lib/format";

// Hydration-safe clocks: the server (and the first client render) use the
// server snapshot, then the client re-renders with its own locale and clock.

const noop = () => () => {};
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

function subscribeTick(cb: () => void) {
  const t = setInterval(cb, 30_000);
  return () => clearInterval(t);
}
// Captured once at module load (outside render) so both snapshots are pure.
const LOAD_TIME = Date.now();
const useNow = () => useSyncExternalStore(subscribeTick, () => Math.floor(Date.now() / 30_000) * 30_000, () => LOAD_TIME);

/** Viewer-local date and time; a UTC fallback until hydrated. */
export function LocalTime({ iso, className }: { iso: string; className?: string }) {
  const hydrated = useHydrated();
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {hydrated ? formatDateTime(iso) : iso.slice(0, 16).replace("T", " ") + " UTC"}
    </time>
  );
}

/** "4 min" style relative time that refreshes every 30 s. */
export function TimeAgo({ iso, prefix = "" }: { iso: string | null | undefined; prefix?: string }) {
  const now = useNow();
  return (
    <span suppressHydrationWarning>
      {prefix}
      {timeAgo(iso, now)}
    </span>
  );
}
