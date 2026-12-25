import type { AgentEvent, AgentEventType } from "./types.ts";

type Listener = (event: AgentEvent) => void;

/**
 * Tiny in-process event bus (SYS-014). The store emits on every data change so the
 * pipeline, tools, staff commands and the Admin API all produce events without
 * knowing about SSE. Listeners must not throw; errors are swallowed.
 */
export class AgentEvents {
  private readonly listeners = new Set<Listener>();

  emit(type: AgentEventType, data: Record<string, unknown>): void {
    const event: AgentEvent = { type, data };
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        // listener errors never affect the data path
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  get size(): number {
    return this.listeners.size;
  }
}
