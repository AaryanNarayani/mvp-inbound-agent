"use client";

// One EventSource per browser tab, shared by every subscriber, so the dashboard
// opens a single upstream connection per agent regardless of how many widgets listen.

type Listener = (type: string, data: unknown) => void;
type StateListener = (state: "connecting" | "live" | "paused") => void;

const TYPES = ["message", "mode", "appointment_request", "health", "agent_connected", "agent_disconnected", "dashboard"] as const;

let source: EventSource | null = null;
let refs = 0;
let state: "connecting" | "live" | "paused" = "connecting";
const listeners = new Set<Listener>();
const stateListeners = new Set<StateListener>();

function setState(next: typeof state) {
  state = next;
  for (const l of stateListeners) l(next);
}

function open() {
  const es = new EventSource("/api/events");
  es.onopen = () => setState("live");
  es.onerror = () => setState("paused");
  for (const type of TYPES) {
    es.addEventListener(type, (ev) => {
      let data: unknown = null;
      try {
        data = JSON.parse((ev as MessageEvent).data);
      } catch {
        /* ignore malformed frames */
      }
      for (const l of listeners) l(type, data);
    });
  }
  source = es;
}

export function subscribeLive(listener: Listener, onState?: StateListener): () => void {
  listeners.add(listener);
  if (onState) {
    stateListeners.add(onState);
    onState(state);
  }
  if (refs++ === 0) open();
  return () => {
    listeners.delete(listener);
    if (onState) stateListeners.delete(onState);
    if (--refs === 0) {
      source?.close();
      source = null;
      state = "connecting";
    }
  };
}
