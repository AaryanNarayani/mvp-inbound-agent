// Minimal structured JSON logger (REQ-OBS-001). One line per event, no deps.
import { createHash } from "node:crypto";

export type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let currentLevel: LogLevel = "info";

export function setLogLevel(level: string | undefined): void {
  if (level && level in ORDER) currentLevel = level as LogLevel;
}

export function getLogLevel(): LogLevel {
  return currentLevel;
}

type Fields = Record<string, unknown>;

function serializeFields(fields?: Fields): Fields {
  if (!fields) return {};
  const out: Fields = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = v instanceof Error ? { name: v.name, message: v.message, stack: v.stack } : v;
  }
  return out;
}

function write(level: LogLevel, msg: string, fields?: Fields): void {
  if (ORDER[level] < ORDER[currentLevel]) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...serializeFields(fields) });
  (level === "error" || level === "warn" ? process.stderr : process.stdout).write(line + "\n");
}

export const log = {
  debug: (msg: string, fields?: Fields) => write("debug", msg, fields),
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};

/** Short, non-reversible identifier for a wa_id so logs never carry phone numbers (REQ-OBS-003). */
export function hashId(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 12);
}
