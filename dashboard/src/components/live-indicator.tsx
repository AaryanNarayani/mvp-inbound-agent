"use client";

import { useLiveEvents } from "@/hooks/use-live-events";
import { cn } from "@/lib/utils";

export function LiveIndicator({ compact = false }: { compact?: boolean }) {
  const state = useLiveEvents();
  const label = state === "live" ? "Live" : state === "connecting" ? "Connecting" : "Live updates paused";
  return (
    <span className={cn("inline-flex items-center gap-2 text-xs text-muted-foreground", compact && "px-2")} aria-live="polite" title={label}>
      <span
        className={cn(
          "size-2 rounded-full",
          state === "live" && "bg-success",
          state === "connecting" && "bg-muted-foreground/50",
          state === "paused" && "bg-warning",
        )}
        aria-hidden
      />
      <span className={compact ? "sr-only" : ""}>{label}</span>
    </span>
  );
}
