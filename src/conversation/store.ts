import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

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
CREATE INDEX IF NOT EXISTS idx_messages_wa ON messages(wa_id, id);
CREATE INDEX IF NOT EXISTS idx_messages_pending ON messages(wa_id, processed) WHERE role = 'user';
`;

type Row = Record<string, string | number | null>;

/** Persistence on node:sqlite (spec §8). Synchronous API; all calls are cheap. */
export class Store {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(path: string = ":memory:", now: () => number = Date.now) {
    this.now = now;
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA); // REQ-DB-001: idempotent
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
    return Number(res.lastInsertRowid);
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
    return Number(res.lastInsertRowid);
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
    return Number(res.lastInsertRowid);
  }

  listAppointmentRequests(status = "new"): Row[] {
    return this.db.prepare("SELECT * FROM appointment_requests WHERE status = ? ORDER BY id").all(status) as Row[];
  }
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
