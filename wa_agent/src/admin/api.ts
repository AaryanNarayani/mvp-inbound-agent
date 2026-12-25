import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ClinicProfile } from "../config.ts";
import type { Store } from "../conversation/store.ts";
import type { WhatsAppClient } from "../whatsapp/client.ts";
import { log, hashId } from "../logger.ts";
import type { AgentEvents } from "./events.ts";
import type { AgentHealth, RequestStatus } from "./types.ts";
import { iso } from "./day.ts";

export const ADMIN_API_VERSION = 1;
const WINDOW_MS = 24 * 3600 * 1000;
const STATUSES: RequestStatus[] = ["new", "confirmed", "cancelled", "no_show"];

export interface AdminApiOptions {
  /** Undefined disables the API: every /api route answers 404 (REQ-API-002). */
  token: string | undefined;
  corsOrigins: string[];
  store: Store;
  whatsapp: WhatsAppClient;
  events: AgentEvents;
  profile: ClinicProfile;
  agentId: string;
  agentName: string;
  phoneNumberId: string;
  displayPhoneNumber?: string;
  model: string;
  provider: string;
  now?: () => number;
  rateLimitPerMinute?: number;
  /** Intervals for SSE; overridable in tests. */
  heartbeatMs?: number;
  healthEventMs?: number;
}

export interface AdminApi {
  /** Returns true when the request was for /api and has been answered. */
  handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
  /** Called by the webhook route on every verified delivery (for lastWebhookAt). */
  noteWebhook(): void;
  health(): AgentHealth;
  /** Stops SSE timers (tests / shutdown). */
  close(): void;
}

class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createAdminApi(opts: AdminApiOptions): AdminApi {
  const now = opts.now ?? Date.now;
  const startedAt = now();
  const limitPerMin = opts.rateLimitPerMinute ?? 600;
  const buckets = new Map<string, { windowStart: number; count: number }>();
  const sseClients = new Set<ServerResponse>();
  const timers: NodeJS.Timeout[] = [];
  let lastWebhookAt: number | null = null;
  const tokenBuf = opts.token ? Buffer.from(opts.token, "utf8") : null;

  function health(): AgentHealth {
    const c = opts.store.healthCounts(opts.profile.timezone);
    return {
      apiVersion: ADMIN_API_VERSION,
      agentId: opts.agentId,
      name: opts.agentName,
      phoneNumberId: opts.phoneNumberId,
      ...(opts.displayPhoneNumber ? { displayPhoneNumber: opts.displayPhoneNumber } : {}),
      uptimeSec: Math.floor((now() - startedAt) / 1000),
      model: opts.model,
      provider: opts.provider,
      lastInboundAt: iso(c.lastInboundAt),
      lastOutboundAt: iso(c.lastOutboundAt),
      lastWebhookAt: iso(lastWebhookAt),
      counts: { conversationsToday: c.conversationsToday, messagesToday: c.messagesToday, handoffsOpen: c.handoffsOpen, requestsNew: c.requestsNew },
    };
  }

  // ---- helpers ----

  function corsHeaders(req: IncomingMessage): Record<string, string> {
    const origin = req.headers.origin;
    if (!origin || !opts.corsOrigins.includes(origin)) return {};
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
  }

  function json(req: IncomingMessage, res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(req), ...extra });
    res.end(JSON.stringify(body));
  }

  function fail(req: IncomingMessage, res: ServerResponse, err: ApiError, extra: Record<string, string> = {}): void {
    json(req, res, err.status, { error: { code: err.code, message: err.message } }, extra);
  }

  function authorized(req: IncomingMessage): boolean {
    if (!tokenBuf) return false;
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) return false;
    const given = Buffer.from(header.slice(7).trim(), "utf8");
    return given.length === tokenBuf.length && timingSafeEqual(given, tokenBuf);
  }

  /** SYS-015: fixed window per token, 600/min by default (ADMIN_RATE_LIMIT_PER_MIN). Returns seconds to wait when limited. */
  function rateLimited(key: string): number | null {
    const t = now();
    const b = buckets.get(key);
    if (!b || t - b.windowStart >= 60_000) {
      buckets.set(key, { windowStart: t, count: 1 });
      return null;
    }
    b.count += 1;
    if (b.count > limitPerMin) return Math.max(1, Math.ceil((b.windowStart + 60_000 - t) / 1000));
    return null;
  }

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 64 * 1024) throw new ApiError(413, "payload_too_large", "Body over 64 KiB");
      chunks.push(c as Buffer);
    }
    if (!chunks.length) return {};
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      return parsed as Record<string, unknown>;
    } catch {
      throw new ApiError(400, "invalid_json", "Body must be a JSON object");
    }
  }

  function str(v: unknown, name: string, required = true): string {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (required) throw new ApiError(400, "invalid_body", `"${name}" is required`);
    return "";
  }

  function intParam(url: URL, name: string, fallback: number): number {
    const raw = url.searchParams.get(name);
    if (raw === null || raw === "") return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) throw new ApiError(400, "invalid_query", `"${name}" must be a non-negative integer`);
    return n;
  }

  // ---- SSE (SYS-014) ----

  function broadcast(type: string, data: Record<string, unknown>): void {
    if (sseClients.size === 0) return;
    const frame = `event: ${type}\ndata: ${JSON.stringify({ agentId: opts.agentId, ...data })}\n\n`;
    for (const res of sseClients) res.write(frame);
  }
  opts.events.subscribe((e) => broadcast(e.type, e.data));
  const heartbeat = setInterval(() => {
    for (const res of sseClients) res.write(": ping\n\n");
  }, opts.heartbeatMs ?? 15_000);
  const healthTick = setInterval(() => broadcast("health", { ...health() }), opts.healthEventMs ?? 30_000);
  heartbeat.unref();
  healthTick.unref();
  timers.push(heartbeat, healthTick);

  function openStream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...corsHeaders(req),
    });
    res.write(": connected\n\n");
    res.write(`event: health\ndata: ${JSON.stringify({ ...health() })}\n\n`);
    sseClients.add(res);
    const drop = () => void sseClients.delete(res);
    req.on("close", drop);
    res.on("close", drop);
  }

  // ---- routes ----

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method ?? "GET";
    const path = url.pathname.replace(/\/+$/, "") || "/api";
    const seg = path.split("/").filter(Boolean); // ["api", ...]

    if (seg.length === 2 && seg[1] === "health" && method === "GET") return json(req, res, 200, health());

    if (seg.length === 2 && seg[1] === "stats" && method === "GET") {
      const day = url.searchParams.get("day") ?? undefined;
      if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ApiError(400, "invalid_query", '"day" must be YYYY-MM-DD');
      return json(req, res, 200, opts.store.stats(day, opts.profile.timezone));
    }

    if (seg.length === 2 && seg[1] === "events" && method === "GET") return openStream(req, res);

    if (seg[1] === "conversations") {
      if (seg.length === 2 && method === "GET") {
        const modeRaw = url.searchParams.get("mode");
        const mode = modeRaw === "bot" || modeRaw === "human" ? modeRaw : undefined;
        if (modeRaw && !mode) throw new ApiError(400, "invalid_query", '"mode" must be bot or human');
        const limit = intParam(url, "limit", 50);
        const cursor = url.searchParams.get("cursor") ?? undefined;
        return json(req, res, 200, opts.store.listConversations({ mode, limit, cursor }));
      }
      const waId = seg[2] ? decodeURIComponent(seg[2]) : "";
      if (!/^\d{6,20}$/.test(waId)) throw new ApiError(400, "invalid_wa_id", "waId must be 6 to 20 digits");
      const summary = opts.store.getConversationSummary(waId);
      if (!summary) throw new ApiError(404, "not_found", "Conversation not found");

      if (seg.length === 3 && method === "GET") return json(req, res, 200, summary);

      if (seg.length === 4 && seg[3] === "messages" && method === "GET") {
        const limit = intParam(url, "limit", 50);
        const beforeRaw = url.searchParams.get("before");
        const before = beforeRaw ? intParam(url, "before", 0) : undefined;
        return json(req, res, 200, { items: opts.store.getMessagesPage(waId, { limit, before }) });
      }

      if (seg.length === 4 && seg[3] === "mode" && method === "POST") {
        const body = await readJson(req);
        const mode = str(body.mode, "mode");
        if (mode !== "bot" && mode !== "human") throw new ApiError(400, "invalid_body", '"mode" must be bot or human');
        const by = str(body.by, "by");
        const reason = str(body.reason, "reason", false) || `Set by ${by} via dashboard`;
        opts.store.setMode(waId, mode, mode === "human" ? reason : undefined);
        log.info("admin: mode changed", { waId: hashId(waId), mode, by });
        return json(req, res, 200, opts.store.getConversationSummary(waId));
      }

      if (seg.length === 4 && seg[3] === "messages" && method === "POST") {
        const body = await readJson(req);
        const text = str(body.text, "text");
        const by = str(body.by, "by");
        if (text.length > 4096) throw new ApiError(400, "invalid_body", '"text" exceeds 4096 characters');
        const conv = opts.store.getConversation(waId)!;
        if (!conv.lastInboundAt || now() - conv.lastInboundAt > WINDOW_MS) {
          throw new ApiError(409, "outside_window", "The patient has not messaged in the last 24 hours; a template message is required");
        }
        let wamid: string | undefined;
        try {
          wamid = await opts.whatsapp.sendText(waId, text);
        } catch (err) {
          log.error("admin: staff reply send failed", { waId: hashId(waId), err });
          throw new ApiError(502, "send_failed", "WhatsApp send failed");
        }
        const id = opts.store.addAssistantMessage(waId, [{ type: "text", text }], wamid);
        opts.store.touchOutbound(waId);
        log.info("admin: staff reply sent", { waId: hashId(waId), by, chars: text.length });
        const msg = opts.store.getMessagesPage(waId, { limit: 1 }).find((m) => m.id === id) ?? opts.store.getMessagesPage(waId, { limit: 50 }).find((m) => m.id === id);
        return json(req, res, 201, msg);
      }
      throw new ApiError(404, "not_found", "No such route");
    }

    if (seg[1] === "appointment-requests") {
      if (seg.length === 2 && method === "GET") {
        const statusRaw = url.searchParams.get("status");
        const status = statusRaw && (STATUSES as string[]).includes(statusRaw) ? (statusRaw as RequestStatus) : undefined;
        if (statusRaw && !status) throw new ApiError(400, "invalid_query", `"status" must be one of ${STATUSES.join(", ")}`);
        const day = url.searchParams.get("day") ?? undefined;
        if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ApiError(400, "invalid_query", '"day" must be YYYY-MM-DD');
        const limit = intParam(url, "limit", 100);
        return json(req, res, 200, { items: opts.store.listAppointmentRequestsWire({ status, day, limit, timeZone: opts.profile.timezone }) });
      }
      if (seg.length === 3 && method === "PATCH") {
        const id = Number(seg[2]);
        if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, "invalid_id", "id must be a positive integer");
        const body = await readJson(req);
        const status = str(body.status, "status");
        if (!(STATUSES as string[]).includes(status)) throw new ApiError(400, "invalid_body", `"status" must be one of ${STATUSES.join(", ")}`);
        const by = str(body.by, "by");
        const note = str(body.note, "note", false) || undefined;
        const r = opts.store.updateAppointmentRequestStatus(id, status as RequestStatus, by, note);
        if (r.error === "not_found") throw new ApiError(404, "not_found", "Appointment request not found");
        if (r.error === "invalid_transition") throw new ApiError(409, "invalid_transition", "Status cannot change from its current value to the requested one");
        log.info("admin: appointment request updated", { requestId: id, status, by });
        return json(req, res, 200, r.request);
      }
    }
    throw new ApiError(404, "not_found", "No such route");
  }

  return {
    async handle(req, res, url) {
      if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") return false;
      if (!tokenBuf) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return true;
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders(req));
        res.end();
        return true;
      }
      if (!authorized(req)) {
        fail(req, res, new ApiError(401, "unauthorized", "Missing or invalid bearer token"));
        return true;
      }
      const wait = rateLimited("token");
      if (wait !== null) {
        fail(req, res, new ApiError(429, "rate_limited", "Too many requests"), { "Retry-After": String(wait) });
        return true;
      }
      try {
        await route(req, res, url);
      } catch (err) {
        if (err instanceof ApiError) fail(req, res, err);
        else {
          log.error("admin api error", { err, path: url.pathname });
          if (!res.headersSent) fail(req, res, new ApiError(500, "internal", "Internal error"));
        }
      }
      return true;
    },
    noteWebhook() {
      lastWebhookAt = now();
    },
    health,
    close() {
      for (const t of timers) clearInterval(t);
      for (const res of sseClients) res.end();
      sseClients.clear();
    },
  };
}
