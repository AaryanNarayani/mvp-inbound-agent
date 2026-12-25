import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { handleVerifyHandshake, verifySignature } from "./whatsapp/verify.ts";
import { parseWebhook } from "./whatsapp/parse.ts";
import type { InboundMessage, StatusUpdate } from "./whatsapp/types.ts";
import { log } from "./logger.ts";
import type { AdminApi } from "./admin/api.ts";

export interface ServerOptions {
  verifyToken: string;
  appSecret: string;
  expectedPhoneNumberId?: string;
  onInbound: (messages: InboundMessage[]) => void;
  onStatus?: (statuses: StatusUpdate[]) => void;
  maxBodyBytes?: number;
  /** Admin API (root spec §4); when absent, /api routes return 404. */
  admin?: AdminApi;
}

const started = Date.now();

/** node:http server with the three routes from spec §3.1 and §10. */
export function createWebhookServer(opts: ServerOptions): Server {
  const maxBody = opts.maxBodyBytes ?? 1024 * 1024;

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        if (opts.admin && (await opts.admin.handle(req, res, url))) return;
        return text(res, 404, "Not found");
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { ok: true, uptimeSec: Math.floor((Date.now() - started) / 1000) });
      }
      if (req.method === "GET" && url.pathname === "/webhook") {
        const r = handleVerifyHandshake(url.searchParams, opts.verifyToken);
        if (r.status !== 200) log.warn("webhook verification failed", { mode: url.searchParams.get("hub.mode") });
        else log.info("webhook verified");
        return text(res, r.status, r.body);
      }
      if (req.method === "POST" && url.pathname === "/webhook") {
        const raw = await readBody(req, maxBody);
        if (raw === null) return text(res, 413, "Payload too large");
        if (!verifySignature(raw, req.headers["x-hub-signature-256"], opts.appSecret)) {
          log.warn("webhook signature invalid");
          return text(res, 401, "Invalid signature");
        }
        let payload: unknown;
        try {
          payload = JSON.parse(raw.toString("utf8"));
        } catch {
          return text(res, 400, "Invalid JSON");
        }
        // REQ-WH-003: acknowledge first, process after.
        text(res, 200, "OK");
        opts.admin?.noteWebhook();
        setImmediate(() => {
          try {
            const parsed = parseWebhook(payload, opts.expectedPhoneNumberId);
            if (parsed.statuses.length) {
              for (const s of parsed.statuses) {
                if (s.status === "failed") log.warn("outbound message failed", { wamid: s.wamid, errors: s.errors });
                else log.debug("status", { wamid: s.wamid, status: s.status });
              }
              opts.onStatus?.(parsed.statuses);
            }
            if (parsed.messages.length) opts.onInbound(parsed.messages);
          } catch (err) {
            log.error("webhook processing failed", { err });
          }
        });
        return;
      }
      return text(res, 404, "Not found");
    } catch (err) {
      log.error("request handler error", { err });
      if (!res.headersSent) text(res, 500, "Internal error");
    }
  });
}

function readBody(req: IncomingMessage, max: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function text(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}
