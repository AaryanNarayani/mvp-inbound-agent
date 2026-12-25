"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { subscribeLive } from "@/lib/live-source";

export type LiveState = "connecting" | "live" | "paused";

// "health" ticks arrive every 30 s per agent and carry nothing a page needs re-rendered; refreshing on them
// multiplied Admin API traffic by the fleet size for no visible change.
const REFRESH_ON = new Set(["message", "mode", "appointment_request", "agent_connected", "agent_disconnected"]);

/**
 * DB-061/062: refresh server data when an agent reports a change (debounced).
 * Falls back to polling every 15 s while the stream is unavailable.
 */
export function useLiveEvents(opts: { pollMs?: number; debounceMs?: number } = {}): LiveState {
  const router = useRouter();
  const [state, setState] = useState<LiveState>("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollMs = opts.pollMs ?? 15_000;
  const debounceMs = opts.debounceMs ?? 400;

  useEffect(() => {
    let poll: ReturnType<typeof setInterval> | null = null;
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), debounceMs);
    };
    const unsubscribe = subscribeLive(
      (type) => {
        if (REFRESH_ON.has(type)) refresh();
      },
      (next) => {
        setState(next);
        if (next === "paused" && !poll) poll = setInterval(() => router.refresh(), pollMs);
        if (next === "live" && poll) {
          clearInterval(poll);
          poll = null;
        }
      },
    );
    return () => {
      unsubscribe();
      if (poll) clearInterval(poll);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [router, pollMs, debounceMs]);

  return state;
}
