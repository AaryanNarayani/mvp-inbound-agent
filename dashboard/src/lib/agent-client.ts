import type {
  AgentHealth,
  AppointmentRequest,
  ConversationMode,
  ConversationSummary,
  Message,
  RequestStatus,
  Stats,
} from "./types";
import type { AgentConfig } from "./fleet";

export const AGENT_TIMEOUT_MS = 5000;

/** Typed failure from an agent call. `status` 0 means network/timeout. */
export class AgentError extends Error {
  readonly status: number;
  readonly code: string;
  readonly agentId: string;

  constructor(agentId: string, status: number, code: string, message: string) {
    super(message);
    this.name = "AgentError";
    this.agentId = agentId;
    this.status = status;
    this.code = code;
  }

  get unreachable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

type Query = Record<string, string | number | undefined>;

/** Client for one agent's Admin API (root spec §4). Server-side only: it holds the token. */
export class AgentClient {
  readonly id: string;
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(agent: AgentConfig, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}) {
    this.id = agent.id;
    this.baseUrl = agent.baseUrl;
    this.token = agent.token;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? AGENT_TIMEOUT_MS;
  }

  health(): Promise<AgentHealth> {
    return this.request<AgentHealth>("GET", "/api/health");
  }

  stats(day?: string): Promise<Stats> {
    return this.request<Stats>("GET", "/api/stats", { query: { day } });
  }

  conversations(q: { mode?: ConversationMode; limit?: number; cursor?: string } = {}) {
    return this.request<{ items: ConversationSummary[]; nextCursor: string | null }>("GET", "/api/conversations", {
      query: q,
    });
  }

  conversation(waId: string): Promise<ConversationSummary> {
    return this.request<ConversationSummary>("GET", `/api/conversations/${encodeURIComponent(waId)}`);
  }

  messages(waId: string, q: { limit?: number; before?: number } = {}) {
    return this.request<{ items: Message[] }>("GET", `/api/conversations/${encodeURIComponent(waId)}/messages`, {
      query: q,
    });
  }

  setMode(waId: string, body: { mode: ConversationMode; reason?: string; by: string }) {
    return this.request<ConversationSummary>("POST", `/api/conversations/${encodeURIComponent(waId)}/mode`, { body });
  }

  sendMessage(waId: string, body: { text: string; by: string }) {
    return this.request<Message>("POST", `/api/conversations/${encodeURIComponent(waId)}/messages`, { body });
  }

  appointmentRequests(q: { status?: RequestStatus; day?: string; limit?: number } = {}) {
    return this.request<{ items: AppointmentRequest[] }>("GET", "/api/appointment-requests", { query: q });
  }

  setRequestStatus(id: number, body: { status: RequestStatus; by: string; note?: string }) {
    return this.request<AppointmentRequest>("PATCH", `/api/appointment-requests/${id}`, { body });
  }

  /** Raw SSE connection; the caller reads the body stream. */
  async events(signal?: AbortSignal): Promise<Response> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: "text/event-stream" },
      signal,
      cache: "no-store",
    });
    if (!res.ok || !res.body) throw new AgentError(this.id, res.status, "events_failed", `events stream returned ${res.status}`);
    return res;
  }

  private async request<T>(
    method: "GET" | "POST" | "PATCH",
    path: string,
    opts: { query?: Query; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/json",
          ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      throw new AgentError(this.id, 0, aborted ? "timeout" : "network", aborted ? `agent did not answer within ${this.timeoutMs} ms` : `agent unreachable: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const e = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new AgentError(this.id, res.status, e?.code ?? `http_${res.status}`, e?.message ?? `agent returned ${res.status}`);
    }
    return data as T;
  }
}
