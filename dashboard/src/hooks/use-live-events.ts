"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export type LiveState = "connecting" | "live" | "paused";

const EVENT_TYPES = ["message", "mode", "appointment_request", "health", "agent_connected", "agent_disconnected"] as const;

/**
 * DB-061/062: subscribe to /api/events and refresh server data when something changes.
 * Falls back to polling every 15 s when the stream is unavailable.
 */
export function useLiveEvents(opts: { pollMs?: number; debounceMs?: number } = {}): LiveState {
  const router = useRouter();
  const [state, setState] = useState<LiveState>("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollMs = opts.pollMs ?? 15_000;
  const debounceMs = opts.debounceMs ?? 400;

  useEffect(() => {
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), debounceMs);
    };
    const es = new EventSource("/api/events");
    let poll: ReturnType<typeof setInterval> | null = null;
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = null;
    };
    es.onopen = () => {
      setState("live");
      stopPolling();
    };
    es.onerror = () => {
      setState("paused");
      if (!poll) poll = setInterval(() => router.refresh(), pollMs);
    };
    for (const type of EVENT_TYPES) es.addEventListener(type, refresh);
    return () => {
      es.close();
      stopPolling();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [router, pollMs, debounceMs]);

  return state;
}
