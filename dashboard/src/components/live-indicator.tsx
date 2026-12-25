"use client";

import { useLiveEvents } from "@/hooks/use-live-events";
import { cn } from "@/lib/utils";

export function LiveIndicator() {
  const state = useLiveEvents();
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
      <span
        className={cn(
          "size-2 rounded-full",
          state === "live" && "bg-success",
          state === "connecting" && "bg-muted-foreground/50",
          state === "paused" && "bg-warning",
        )}
        aria-hidden
      />
      {state === "live" ? "Live" : state === "connecting" ? "Connecting" : "Live updates paused"}
    </span>
  );
}
