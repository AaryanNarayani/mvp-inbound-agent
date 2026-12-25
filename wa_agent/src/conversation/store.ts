import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { AgentEvents } from "../admin/events.ts";
import type { AppointmentRequest, ConversationSummary, Message, RequestStatus, Stats } from "../admin/types.ts";
import { dayBounds, iso } from "../admin/day.ts";

export type ConversationMode = "bot" | "human";

export interface Conversation {
  waId: string;
  profileName: string | null;
  mode: ConversationMode;
  handoffReason: string | null;
  handoffAt: number | null;
  emergency: boolean;
  lastInboundAt: number | null;
  lastOutboundAt: number | null;
  lastUnsupportedReplyAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export type MessageKind = "text" | "unsupported" | "tool";

export interface StoredMessage {
  id: number;
  waId: string;
  role: "user" | "assistant";
  content: Anthropic.Beta.BetaContentBlockParam[] | string;
  kind: MessageKind;
  wamid: string | null;
  processed: boolean;
  createdAt: number;
}

export interface AppointmentRequestInput {
  waId: string;
  patientName: string;
  reason: string;
  preferredWindow: string;
  callbackNumber?: string | null;
  notes?: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  wa_id TEXT PRIMARY KEY,
  profile_name TEXT,
  mode TEXT NOT NULL DEFAULT 'bot',
  handoff_reason TEXT,
  handoff_at INTEGER,
  emergency INTEGER NOT NULL DEFAULT 0,
  last_inbound_at INTEGER,
  last_outbound_at INTEGER,
  last_unsupported_reply_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inbound_wamids (
  wamid TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content_json TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  wamid TEXT,
  processed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS appointment_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id TEXT NOT NULL,
  patient_name TEXT,
  reason TEXT,
  preferred_window TEXT,
  callback_number TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  wa_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_wa ON messages(wa_id, id);
CREATE INDEX IF NOT EXISTS idx_agent_events_time ON agent_events(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_pending ON messages(wa_id, processed) WHERE role = 'user';
`;

type Row = Record<string, string | number | null>;

/** Persistence on node:sqlite (spec §8). Synchronous API; all calls are cheap. */
export class Store {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  /** Optional event sink (SYS-014); set by the Admin API wiring. */
  private events: AgentEvents | null = null;

  constructor(path: string = ":memory:", now: () => number = Date.now) {
    this.now = now;
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA); // REQ-DB-001: idempotent
    this.migrate();
  }

  /** Additive, idempotent migrations for databases created by earlier versions (REQ-API-010). */
  private migrate(): void {
    const cols = (this.db.prepare("PRAGMA table_info(appointment_requests)").all() as Row[]).map((r) => String(r.name));
    if (!cols.includes("handled_by")) this.db.exec("ALTER TABLE appointment_requests ADD COLUMN handled_by TEXT");
    if (!cols.includes("handled_at")) this.db.exec("ALTER TABLE appointment_requests ADD COLUMN handled_at INTEGER");
  }

  setEvents(events: AgentEvents | null): void {
    this.events = events;
  }

  close(): void {
    this.db.close();
  }

  // ---- dedupe (REQ-CONV-001) ----

  /** Returns true if this wamid is new (and records it), false if seen before. */
  recordInboundWamid(wamid: string): boolean {
    const res = this.db
      .prepare("INSERT OR IGNORE INTO inbound_wamids (wamid, received_at) VALUES (?, ?)")
      .run(wamid, this.now());
    return Number(res.changes) === 1;
  }

  // ---- conversations ----

  upsertConversation(waId: string, profileName?: string): Conversation {
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO conversations (wa_id, profile_name, created_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(wa_id) DO UPDATE SET
           profile_name = COALESCE(excluded.profile_name, conversations.profile_name),
           updated_at = excluded.updated_at`,
      )
      .run(waId, profileName ?? null, ts, ts);
    return this.getConversation(waId)!;
  }

  getConversation(waId: string): Conversation | undefined {
    const row = this.db.prepare("SELECT * FROM conversations WHERE wa_id = ?").get(waId) as Row | undefined;
    return row ? toConversation(row) : undefined;
  }

  setMode(waId: string, mode: ConversationMode, reason?: string, emergency?: boolean): void {
    const ts = this.now();
    if (mode === "human") {
      this.db
        .prepare(
          `UPDATE conversations SET mode = 'human', handoff_reason = ?, handoff_at = ?,
             emergency = CASE WHEN ? THEN 1 ELSE emergency END, updated_at = ? WHERE wa_id = ?`,
        )
        .run(reason ?? null, ts, emergency ? 1 : 0, ts, waId);
    } else {
      this.db
        .prepare(
          `UPDATE conversations SET mode = 'bot', handoff_reason = NULL, handoff_at = NULL, emergency = 0, updated_at = ?
           WHERE wa_id = ?`,
        )
        .run(ts, waId);
    }
    if (mode === "human") {
      this.logAgentEvent("handoff", waId);
      if (emergency) this.logAgentEvent("emergency", waId);
    }
    const summary = this.getConversationSummary(waId);
    if (summary) this.events?.emit("mode", { ...summary, by: undefined });
  }

  /** Append-only audit of countable events (handoff, emergency, fallback) for stats. */
  logAgentEvent(type: "handoff" | "emergency" | "fallback", waId: string | null): void {
    this.db.prepare("INSERT INTO agent_events (type, wa_id, created_at) VALUES (?, ?, ?)").run(type, waId, this.now());
  }

  /** REQ-CONV-011: revert an idle handoff to bot mode. Returns the (possibly updated) conversation. */
  expireHandoffIfIdle(waId: string, ttlMs: number): Conversation | undefined {
    const c = this.getConversation(waId);
    if (!c || c.mode !== "human") return c;
    const lastActivity = Math.max(c.handoffAt ?? 0, c.lastInboundAt ?? 0, c.lastOutboundAt ?? 0);
    if (lastActivity && this.now() - lastActivity > ttlMs) {
      this.setMode(waId, "bot");
      return this.getConversation(waId);
    }
    return c;
  }

  touchInbound(waId: string, at: number = this.now()): void {
    this.db.prepare("UPDATE conversations SET last_inbound_at = ?, updated_at = ? WHERE wa_id = ?").run(at, this.now(), waId);
  }

  touchOutbound(waId: string, at: number = this.now()): void {
    this.db.prepare("UPDATE conversations SET last_outbound_at = ?, updated_at = ? WHERE wa_id = ?").run(at, this.now(), waId);
  }

  markUnsupportedReplied(waId: string): void {
    const ts = this.now();
    this.db.prepare("UPDATE conversations SET last_unsupported_reply_at = ?, updated_at = ? WHERE wa_id = ?").run(ts, ts, waId);
  }

  // ---- messages ----

  addUserMessage(waId: string, text: string, opts: { wamid?: string; kind?: MessageKind; createdAt?: number } = {}): number {
    const res = this.db
      .prepare("INSERT INTO messages (wa_id, role, content_json, kind, wamid, processed, created_at) VALUES (?, 'user', ?, ?, ?, 0, ?)")
      .run(waId, JSON.stringify(text), opts.kind ?? "text", opts.wamid ?? null, opts.createdAt ?? this.now());
    const id = Number(res.lastInsertRowid);
    this.emitMessage(id, waId);
    return id;
  }

  /** Persist a tool_result user turn (already processed; part of a completed agent turn). */
  addToolResultMessage(waId: string, content: Anthropic.Beta.BetaContentBlockParam[]): number {
    const res = this.db
      .prepare("INSERT INTO messages (wa_id, role, content_json, kind, wamid, processed, created_at) VALUES (?, 'user', ?, 'tool', NULL, 1, ?)")
      .run(waId, JSON.stringify(content), this.now());
    return Number(res.lastInsertRowid);
  }

  addAssistantMessage(waId: string, content: Anthropic.Beta.BetaContentBlockParam[] | string, wamid?: string): number {
    const res = this.db
      .prepare("INSERT INTO messages (wa_id, role, content_json, kind, wamid, processed, created_at) VALUES (?, 'assistant', ?, 'text', ?, 1, ?)")
      .run(waId, JSON.stringify(content), wamid ?? null, this.now());
    const id = Number(res.lastInsertRowid);
    this.emitMessage(id, waId);
    return id;
  }

  private emitMessage(id: number, waId: string): void {
    if (!this.events) return;
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as Row | undefined;
    if (row) this.events.emit("message", { waId, ...toWireMessage(row) });
  }

  /** REQ-CONV-004: atomically take every pending user message of a conversation. */
  claimPendingUserMessages(waId: string): StoredMessage[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE wa_id = ? AND role = 'user' AND processed = 0 ORDER BY created_at, id")
      .all(waId) as Row[];
    if (rows.length === 0) return [];
    const ids = rows.map((r) => Number(r.id));
    this.db.prepare(`UPDATE messages SET processed = 1 WHERE id IN (${ids.map(() => "?").join(",")})`).run(...ids);
    return rows.map(toMessage);
  }

  /** Conversations that still have unclaimed user messages (boot recovery, §14). */
  conversationsWithPending(): string[] {
    const rows = this.db.prepare("SELECT DISTINCT wa_id FROM messages WHERE role = 'user' AND processed = 0").all() as Row[];
    return rows.map((r) => String(r.wa_id));
  }

  /** REQ-CONV-015: last `limit` messages, oldest first, excluding the given ids. */
  getHistory(waId: string, limit: number, excludeIds: number[] = []): StoredMessage[] {
    const exclude = excludeIds.length ? `AND id NOT IN (${excludeIds.map(() => "?").join(",")})` : "";
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE wa_id = ? AND processed = 1 ${exclude} ORDER BY id DESC LIMIT ?`)
      .all(waId, ...excludeIds, limit) as Row[];
    return rows.reverse().map(toMessage);
  }

  /** Human-readable last N messages for staff notifications. */
  recentTranscript(waId: string, limit = 5): string[] {
    const rows = this.db
      .prepare("SELECT role, content_json, kind FROM messages WHERE wa_id = ? AND kind != 'tool' ORDER BY id DESC LIMIT ?")
      .all(waId, limit) as Row[];
    return rows.reverse().map((r) => {
      const content = JSON.parse(String(r.content_json)) as unknown;
      const text =
        typeof content === "string"
          ? content
          : (content as { type: string; text?: string }[])
              .filter((b) => b.type === "text")
              .map((b) => b.text ?? "")
              .join(" ");
      return `${r.role === "user" ? "Patient" : "Bot"}: ${text}`.trim();
    });
  }

  // ---- appointment requests ----

  createAppointmentRequest(input: AppointmentRequestInput): number {
    const res = this.db
      .prepare(
        `INSERT INTO appointment_requests (wa_id, patient_name, reason, preferred_window, callback_number, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.waId, input.patientName, input.reason, input.preferredWindow, input.callbackNumber ?? null, input.notes ?? null, this.now());
    const id = Number(res.lastInsertRowid);
    const wire = this.getAppointmentRequest(id);
    if (wire) this.events?.emit("appointment_request", { ...wire });
    return id;
  }

  listAppointmentRequests(status = "new"): Row[] {
    return this.db.prepare("SELECT * FROM appointment_requests WHERE status = ? ORDER BY id").all(status) as Row[];
  }

  // ---- Admin API queries (root spec §3/§4, REQ-API-xxx) ----

  getAppointmentRequest(id: number): AppointmentRequest | undefined {
    const row = this.db.prepare("SELECT * FROM appointment_requests WHERE id = ?").get(id) as Row | undefined;
    return row ? toWireRequest(row) : undefined;
  }

  listAppointmentRequestsWire(opts: { status?: RequestStatus; day?: string; limit?: number; timeZone: string }): AppointmentRequest[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (opts.status) {
      clauses.push("status = ?");
      params.push(opts.status);
    }
    if (opts.day) {
      const b = dayBounds(opts.day, opts.timeZone, this.now());
      clauses.push("created_at >= ? AND created_at < ?");
      params.push(b.startMs, b.endMs);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM appointment_requests ${where} ORDER BY id DESC LIMIT ?`)
      .all(...params, Math.min(Math.max(opts.limit ?? 100, 1), 500)) as Row[];
    return rows.map(toWireRequest);
  }

  /**
   * SYS-013: new -> confirmed | cancelled | no_show; confirmed -> cancelled | no_show.
   * Returns { error } instead of throwing so the API can map it to 404/409.
   */
  updateAppointmentRequestStatus(
    id: number,
    status: RequestStatus,
    by: string,
    note?: string,
  ): { request?: AppointmentRequest; error?: "not_found" | "invalid_transition" } {
    const current = this.getAppointmentRequest(id);
    if (!current) return { error: "not_found" };
    const allowed: Record<RequestStatus, RequestStatus[]> = {
      new: ["confirmed", "cancelled", "no_show"],
      confirmed: ["cancelled", "no_show"],
      cancelled: [],
      no_show: [],
    };
    if (!allowed[current.status].includes(status)) return { error: "invalid_transition" };
    const ts = this.now();
    const notes = note && note.trim() ? [current.notes, `[${by}] ${note.trim()}`].filter(Boolean).join("\n") : current.notes;
    this.db
      .prepare("UPDATE appointment_requests SET status = ?, handled_by = ?, handled_at = ?, notes = ? WHERE id = ?")
      .run(status, by, ts, notes, id);
    const request = this.getAppointmentRequest(id)!;
    this.events?.emit("appointment_request", { ...request });
    return { request };
  }

  getConversationSummary(waId: string): ConversationSummary | undefined {
    const row = this.db.prepare(`SELECT c.*, ${SUMMARY_SUBQUERIES} FROM conversations c WHERE c.wa_id = ?`).get(waId) as Row | undefined;
    return row ? toSummary(row) : undefined;
  }

  /** Newest activity first; cursor = "<activityMs>|<waId>". */
  listConversations(opts: { mode?: "bot" | "human"; limit?: number; cursor?: string }): { items: ConversationSummary[]; nextCursor: string | null } {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (opts.mode) {
      clauses.push("c.mode = ?");
      params.push(opts.mode);
    }
    if (opts.cursor) {
      const [ms, waId] = opts.cursor.split("|");
      const n = Number(ms);
      if (Number.isFinite(n) && waId) {
        clauses.push(`(${ACTIVITY} < ? OR (${ACTIVITY} = ? AND c.wa_id < ?))`);
        params.push(n, n, waId);
      }
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT c.*, ${ACTIVITY} AS activity, ${SUMMARY_SUBQUERIES} FROM conversations c ${where} ORDER BY activity DESC, c.wa_id DESC LIMIT ?`)
      .all(...params, limit + 1) as Row[];
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit && last ? `${Number(last.activity)}|${String(last.wa_id)}` : null;
    return { items: page.map(toSummary), nextCursor };
  }

  /** Oldest first within the page; `before` is a message id for paging backwards. */
  getMessagesPage(waId: string, opts: { limit?: number; before?: number } = {}): Message[] {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const rows = (opts.before
      ? this.db.prepare("SELECT * FROM messages WHERE wa_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(waId, opts.before, limit)
      : this.db.prepare("SELECT * FROM messages WHERE wa_id = ? ORDER BY id DESC LIMIT ?").all(waId, limit)) as Row[];
    return rows.reverse().map(toWireMessage);
  }

  stats(day: string | undefined, timeZone: string): Stats {
    const b = dayBounds(day, timeZone, this.now());
    const one = (sql: string, ...params: (string | number)[]) => Number((this.db.prepare(sql).get(...params) as Row).n ?? 0);
    const inRange = "created_at >= ? AND created_at < ?";
    const conversations = one(`SELECT COUNT(DISTINCT wa_id) AS n FROM messages WHERE role = 'user' AND kind != 'tool' AND ${inRange}`, b.startMs, b.endMs);
    const inboundMessages = one(`SELECT COUNT(*) AS n FROM messages WHERE role = 'user' AND kind != 'tool' AND ${inRange}`, b.startMs, b.endMs);
    const repliesSent = one(`SELECT COUNT(*) AS n FROM messages WHERE role = 'assistant' AND wamid IS NOT NULL AND ${inRange}`, b.startMs, b.endMs);
    const byStatus = { new: 0, confirmed: 0, cancelled: 0, no_show: 0 };
    for (const r of this.db.prepare(`SELECT status, COUNT(*) AS n FROM appointment_requests WHERE ${inRange} GROUP BY status`).all(b.startMs, b.endMs) as Row[]) {
      const s = String(r.status) as RequestStatus;
      if (s in byStatus) byStatus[s] = Number(r.n);
    }
    const events = { handoff: 0, emergency: 0, fallback: 0 };
    for (const r of this.db.prepare(`SELECT type, COUNT(*) AS n FROM agent_events WHERE ${inRange} GROUP BY type`).all(b.startMs, b.endMs) as Row[]) {
      const k = String(r.type) as keyof typeof events;
      if (k in events) events[k] = Number(r.n);
    }
    const lat = this.db
      .prepare(
        `SELECT AVG(m.created_at - (SELECT MAX(u.created_at) FROM messages u WHERE u.wa_id = m.wa_id AND u.role = 'user' AND u.kind != 'tool' AND u.id < m.id)) AS n
         FROM messages m WHERE m.role = 'assistant' AND m.wamid IS NOT NULL AND m.${inRange}`,
      )
      .get(b.startMs, b.endMs) as Row;
    return {
      day: b.day,
      conversations,
      inboundMessages,
      repliesSent,
      appointmentRequests: byStatus,
      handoffs: events.handoff,
      emergencies: events.emergency,
      avgReplyLatencyMs: lat.n === null || lat.n === undefined ? null : Math.round(Number(lat.n)),
      fallbackReplies: events.fallback,
    };
  }

  healthCounts(timeZone: string): { conversationsToday: number; messagesToday: number; handoffsOpen: number; requestsNew: number; lastInboundAt: number | null; lastOutboundAt: number | null } {
    const b = dayBounds(undefined, timeZone, this.now());
    const one = (sql: string, ...params: (string | number)[]) => (this.db.prepare(sql).get(...params) as Row).n;
    const num = (v: string | number | null | undefined) => (v === null || v === undefined ? null : Number(v));
    return {
      conversationsToday: Number(one("SELECT COUNT(DISTINCT wa_id) AS n FROM messages WHERE role = 'user' AND kind != 'tool' AND created_at >= ? AND created_at < ?", b.startMs, b.endMs) ?? 0),
      messagesToday: Number(one("SELECT COUNT(*) AS n FROM messages WHERE role = 'user' AND kind != 'tool' AND created_at >= ? AND created_at < ?", b.startMs, b.endMs) ?? 0),
      handoffsOpen: Number(one("SELECT COUNT(*) AS n FROM conversations WHERE mode = 'human'") ?? 0),
      requestsNew: Number(one("SELECT COUNT(*) AS n FROM appointment_requests WHERE status = 'new'") ?? 0),
      lastInboundAt: num(one("SELECT MAX(last_inbound_at) AS n FROM conversations")),
      lastOutboundAt: num(one("SELECT MAX(last_outbound_at) AS n FROM conversations")),
    };
  }
}

const ACTIVITY = "MAX(COALESCE(c.last_inbound_at, 0), COALESCE(c.last_outbound_at, 0), c.updated_at)";
const SUMMARY_SUBQUERIES = `
  (SELECT content_json FROM messages m WHERE m.wa_id = c.wa_id AND m.kind != 'tool' ORDER BY m.id DESC LIMIT 1) AS last_content_json,
  (SELECT COUNT(*) FROM messages m WHERE m.wa_id = c.wa_id AND m.role = 'user' AND m.kind != 'tool'
     AND m.id > COALESCE((SELECT MAX(a.id) FROM messages a WHERE a.wa_id = c.wa_id AND a.role = 'assistant'), 0)) AS unanswered`;

function previewOf(contentJson: string | number | null): string | null {
  if (contentJson === null || contentJson === undefined) return null;
  try {
    const content = JSON.parse(String(contentJson)) as unknown;
    const text = typeof content === "string"
      ? content
      : (content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join(" ");
    const t = text.replace(/\s+/g, " ").trim();
    return t ? (t.length > 120 ? t.slice(0, 119) + "…" : t) : null;
  } catch {
    return null;
  }
}

function toSummary(r: Row): ConversationSummary {
  return {
    waId: String(r.wa_id),
    profileName: r.profile_name === null ? null : String(r.profile_name),
    mode: r.mode === "human" ? "human" : "bot",
    handoffReason: r.handoff_reason === null ? null : String(r.handoff_reason),
    handoffAt: iso(r.handoff_at === null ? null : Number(r.handoff_at)),
    emergency: Number(r.emergency) === 1,
    lastInboundAt: iso(r.last_inbound_at === null ? null : Number(r.last_inbound_at)),
    lastOutboundAt: iso(r.last_outbound_at === null ? null : Number(r.last_outbound_at)),
    lastMessagePreview: previewOf(r.last_content_json ?? null),
    unansweredCount: Number(r.unanswered ?? 0),
  };
}

function toWireMessage(r: Row): Message {
  const role = r.role === "assistant" ? "assistant" : "user";
  const kind = (r.kind as Message["kind"]) ?? "text";
  let text: string | null = null;
  let toolCalls: Message["toolCalls"];
  try {
    const content = JSON.parse(String(r.content_json)) as unknown;
    if (typeof content === "string") text = content;
    else if (Array.isArray(content)) {
      const blocks = content as { type: string; text?: string; name?: string; input?: unknown }[];
      const t = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
      text = t || null;
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ name: b.name ?? "", input: b.input }));
      if (calls.length) toolCalls = calls;
    }
  } catch {
    text = null;
  }
  if (kind === "tool") text = null;
  return {
    id: Number(r.id),
    role,
    kind,
    text,
    ...(toolCalls ? { toolCalls } : {}),
    wamid: r.wamid === null ? null : String(r.wamid),
    createdAt: new Date(Number(r.created_at)).toISOString(),
  };
}

function toWireRequest(r: Row): AppointmentRequest {
  return {
    id: Number(r.id),
    waId: String(r.wa_id),
    patientName: String(r.patient_name ?? ""),
    reason: String(r.reason ?? ""),
    preferredWindow: String(r.preferred_window ?? ""),
    callbackNumber: r.callback_number === null ? null : String(r.callback_number),
    notes: r.notes === null || r.notes === undefined ? null : String(r.notes),
    status: (String(r.status) as RequestStatus) || "new",
    handledBy: r.handled_by === null || r.handled_by === undefined ? null : String(r.handled_by),
    handledAt: iso(r.handled_at === null || r.handled_at === undefined ? null : Number(r.handled_at)),
    createdAt: new Date(Number(r.created_at)).toISOString(),
  };
}

function toConversation(r: Row): Conversation {
  return {
    waId: String(r.wa_id),
    profileName: r.profile_name === null ? null : String(r.profile_name),
    mode: r.mode === "human" ? "human" : "bot",
    handoffReason: r.handoff_reason === null ? null : String(r.handoff_reason),
    handoffAt: r.handoff_at === null ? null : Number(r.handoff_at),
    emergency: Number(r.emergency) === 1,
    lastInboundAt: r.last_inbound_at === null ? null : Number(r.last_inbound_at),
    lastOutboundAt: r.last_outbound_at === null ? null : Number(r.last_outbound_at),
    lastUnsupportedReplyAt: r.last_unsupported_reply_at === null ? null : Number(r.last_unsupported_reply_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function toMessage(r: Row): StoredMessage {
  return {
    id: Number(r.id),
    waId: String(r.wa_id),
    role: r.role === "assistant" ? "assistant" : "user",
    content: JSON.parse(String(r.content_json)),
    kind: (r.kind as MessageKind) ?? "text",
    wamid: r.wamid === null ? null : String(r.wamid),
    processed: Number(r.processed) === 1,
    createdAt: Number(r.created_at),
  };
}
