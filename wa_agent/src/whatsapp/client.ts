import { log, hashId } from "../logger.ts";
import type { SendMessageResponse } from "./types.ts";

export const WHATSAPP_TEXT_LIMIT = 4096;

export interface WhatsAppClient {
  /** Send a plain text message; resolves with the outbound wamid when Meta returns one. */
  sendText(to: string, body: string): Promise<string | undefined>;
  /** Mark an inbound message read and show the typing indicator (REQ-OUT-003). Never throws. */
  markReadAndTyping(wamid: string): Promise<void>;
}

export interface CloudApiClientOptions {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
}

export class WhatsAppApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
    this.name = "WhatsAppApiError";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Meta Graph API client (spec §3.2). Uses global fetch; no SDK. */
export class CloudApiClient implements WhatsAppClient {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly opts: CloudApiClientOptions;

  constructor(opts: CloudApiClientOptions) {
    this.opts = opts;
    const base = (opts.baseUrl ?? "https://graph.facebook.com").replace(/\/$/, "");
    this.url = `${base}/${opts.apiVersion ?? "v27.0"}/${opts.phoneNumberId}/messages`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? defaultSleep;
    this.maxAttempts = opts.maxAttempts ?? 3;
  }

  async sendText(to: string, body: string): Promise<string | undefined> {
    let text = body;
    if (text.length > WHATSAPP_TEXT_LIMIT) {
      log.error("outbound text exceeds WhatsApp limit, truncating", { to: hashId(to), length: text.length });
      text = text.slice(0, WHATSAPP_TEXT_LIMIT - 1) + "…";
    }
    const res = await this.post({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: text },
    });
    return res.messages?.[0]?.id;
  }

  async markReadAndTyping(wamid: string): Promise<void> {
    try {
      await this.post(
        {
          messaging_product: "whatsapp",
          status: "read",
          message_id: wamid,
          typing_indicator: { type: "text" },
        },
        { maxAttempts: 1 },
      );
    } catch (err) {
      log.warn("markReadAndTyping failed (ignored)", { err });
    }
  }

  /** REQ-OUT-004: retry 429/5xx with exponential backoff; never retry other 4xx. */
  private async post(payload: unknown, override: { maxAttempts?: number } = {}): Promise<SendMessageResponse> {
    const attempts = override.maxAttempts ?? this.maxAttempts;
    let lastErr: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(this.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.opts.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        lastErr = err;
        if (attempt < attempts) await this.sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      const data = (await safeJson(res)) as SendMessageResponse;
      if (res.ok) return data;
      const retryable = res.status === 429 || res.status >= 500;
      lastErr = new WhatsAppApiError(
        `WhatsApp API ${res.status}: ${data?.error?.message ?? "unknown error"}`,
        res.status,
        data,
      );
      if (!retryable || attempt === attempts) throw lastErr;
      await this.sleep(500 * 2 ** (attempt - 1));
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

/** REQ-DEV-002: logs instead of sending. Used by DRY_RUN=1 and the local chat REPL. */
export class DryRunClient implements WhatsAppClient {
  public readonly sent: { to: string; body: string }[] = [];
  private counter = 0;

  async sendText(to: string, body: string): Promise<string | undefined> {
    this.sent.push({ to, body });
    log.info("DRY RUN outbound", { to: hashId(to), body });
    return `wamid.dryrun.${++this.counter}`;
  }

  async markReadAndTyping(wamid: string): Promise<void> {
    log.debug("DRY RUN typing", { wamid });
  }
}
