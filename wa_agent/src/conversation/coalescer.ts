import { log } from "../logger.ts";

export interface CoalescerOptions {
  /** Quiet period after the last message before a flush (REQ-CONV-003). */
  windowMs: number;
  /** Hard cap measured from the first message of the burst. */
  maxMs: number;
  /** Runs one turn for the key. Must not throw; errors are caught and logged anyway. */
  onFlush: (key: string) => Promise<void>;
  now?: () => number;
}

interface Entry {
  timer: NodeJS.Timeout | null;
  firstAt: number;
  running: boolean;
  dirty: boolean;
}

/**
 * Per-key debounce with a hard cap and a single-flight lock (REQ-CONV-003..005).
 * `touch(key)` is called for every inbound message; `onFlush(key)` runs once per burst,
 * never concurrently for the same key. Messages that arrive mid-flush start a new burst
 * once the flush completes.
 */
export class Coalescer {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly opts: CoalescerOptions;

  constructor(opts: CoalescerOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  touch(key: string): void {
    const now = this.now();
    let e = this.entries.get(key);
    if (!e) {
      e = { timer: null, firstAt: now, running: false, dirty: false };
      this.entries.set(key, e);
    }
    if (e.running) {
      e.dirty = true;
      return;
    }
    if (e.timer) clearTimeout(e.timer);
    else e.firstAt = now;
    const elapsed = now - e.firstAt;
    const delay = Math.max(0, Math.min(this.opts.windowMs, this.opts.maxMs - elapsed));
    e.timer = setTimeout(() => void this.run(key), delay);
    e.timer.unref?.();
  }

  /** Flush immediately (boot recovery, tests). Respects the lock. */
  flushNow(key: string): Promise<void> {
    const e = this.entries.get(key);
    if (e?.timer) {
      clearTimeout(e.timer);
      e.timer = null;
    }
    return this.run(key);
  }

  /** Keys with a pending timer or a running flush. */
  pendingKeys(): string[] {
    return [...this.entries.entries()].filter(([, e]) => e.timer || e.running).map(([k]) => k);
  }

  /** Resolves once no flush is pending or running for the key (tests). */
  async idle(key: string, pollMs = 5): Promise<void> {
    while (this.pendingKeys().includes(key)) await new Promise((r) => setTimeout(r, pollMs));
  }

  private async run(key: string): Promise<void> {
    let e = this.entries.get(key);
    if (!e) {
      e = { timer: null, firstAt: this.now(), running: false, dirty: false };
      this.entries.set(key, e);
    }
    if (e.running) {
      e.dirty = true;
      return;
    }
    e.timer = null;
    e.running = true;
    try {
      await this.opts.onFlush(key);
    } catch (err) {
      log.error("coalescer flush failed", { err });
    } finally {
      e.running = false;
      if (e.dirty) {
        e.dirty = false;
        e.firstAt = this.now();
        this.touch(key);
      } else {
        this.entries.delete(key);
      }
    }
  }
}
