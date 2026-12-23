// Alternative LLM provider: any OpenAI chat-completions compatible endpoint (spec §3.3b).
// Translates the agent's Anthropic-shaped request into the OpenAI wire format and back,
// so the Agent class, tools, prompt and persistence are unchanged. No SDK; global fetch.
import type Anthropic from "@anthropic-ai/sdk";
import type { CreateMessage } from "../agent.ts";
import { log } from "../../logger.ts";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.BetaMessage;

// ---------- OpenAI wire types (only what we use) ----------

export interface ChatToolCall {
  id?: string;
  type?: "function";
  function: { name: string; arguments?: string };
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content?: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: { type: "function"; function: { name: string; description?: string; parameters: unknown } }[];
  tool_choice?: "auto" | "none";
  temperature: number;
  max_tokens: number;
  stream: false;
}

export interface ChatResponse {
  id?: string;
  model?: string;
  choices?: {
    finish_reason?: string | null;
    message?: {
      role?: string;
      content?: string | { type?: string; text?: string }[] | null;
      tool_calls?: ChatToolCall[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string; code?: string | number };
}

export class OpenAICompatibleError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "OpenAICompatibleError";
    this.status = status;
    this.body = body;
  }
}

// ---------- request mapping (pure) ----------

export interface MapRequestOptions {
  /** Overrides params.model (the agent passes its configured model, which is already the provider model). */
  model?: string;
  temperature?: number;
}

/** REQ-LLM-011: Anthropic params -> OpenAI chat-completions body. Unknown fields are dropped. */
export function toChatCompletionsRequest(params: Params, opts: MapRequestOptions = {}): ChatRequest {
  const messages: ChatMessage[] = [];

  const system = systemText(params.system);
  if (system) messages.push({ role: "system", content: system });

  for (const m of params.messages) {
    if (m.role === "user") messages.push(...mapUserMessage(m.content));
    else if (m.role === "assistant") messages.push(mapAssistantMessage(m.content));
    else if ((m as { role: string }).role === "system") {
      const text = blocksText((m as { content: unknown }).content);
      if (text) messages.push({ role: "system", content: text });
    }
  }

  const req: ChatRequest = {
    model: opts.model ?? params.model,
    messages,
    temperature: opts.temperature ?? 0.3,
    max_tokens: params.max_tokens,
    stream: false,
  };

  const tools = (params.tools ?? []).filter((t): t is Anthropic.Beta.BetaTool => "input_schema" in t && typeof (t as Anthropic.Beta.BetaTool).name === "string");
  if (tools.length) {
    req.tools = tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.input_schema },
    }));
    const tc = params.tool_choice?.type;
    if (tc === "auto" || tc === "none") req.tool_choice = tc;
  }
  return req;
}

function systemText(system: Params["system"]): string {
  if (!system) return "";
  if (typeof system === "string") return system;
  return system.map((b) => b.text).join("\n\n");
}

function blocksText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: "text"; text: string } => !!b && (b as { type?: string }).type === "text")
    .map((b) => b.text)
    .join("\n");
}

function mapUserMessage(content: Anthropic.Beta.BetaMessageParam["content"]): ChatMessage[] {
  if (content === undefined) return [];
  if (typeof content === "string") return [{ role: "user", content }];
  const out: ChatMessage[] = [];
  const texts: string[] = [];
  for (const b of content) {
    if (b.type === "tool_result") {
      out.push({ role: "tool", tool_call_id: b.tool_use_id, content: toolResultText(b) });
    } else if (b.type === "text") {
      texts.push(b.text);
    }
    // images/documents are not used by this agent; dropped
  }
  if (texts.length) out.push({ role: "user", content: texts.join("\n") });
  return out;
}

function toolResultText(b: Anthropic.Beta.BetaToolResultBlockParam): string {
  const c = b.content;
  if (c === undefined) return "";
  if (typeof c === "string") return c;
  return blocksText(c);
}

function mapAssistantMessage(content: Anthropic.Beta.BetaMessageParam["content"]): ChatMessage {
  if (content === undefined) return { role: "assistant", content: "" };
  if (typeof content === "string") return { role: "assistant", content };
  const texts: string[] = [];
  const toolCalls: ChatToolCall[] = [];
  for (const b of content) {
    if (b.type === "text") texts.push(b.text);
    else if (b.type === "tool_use") {
      toolCalls.push({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } });
    }
    // thinking / redacted_thinking blocks are dropped
  }
  const msg: ChatMessage = { role: "assistant" };
  const text = texts.join("\n");
  if (text || toolCalls.length === 0) msg.content = text;
  if (toolCalls.length) msg.tool_calls = toolCalls;
  return msg;
}

// ---------- response mapping (pure) ----------

/** REQ-LLM-012: OpenAI chat-completions response -> BetaMessage. */
export function fromChatCompletionsResponse(res: ChatResponse, model: string): BetaMessage {
  const choice = res.choices?.[0];
  const msg = choice?.message ?? {};
  const content: Anthropic.Beta.BetaContentBlock[] = [];

  const text = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((p) => p?.text ?? "").join("") : "";
  if (text.trim()) content.push({ type: "text", text, citations: null } as Anthropic.Beta.BetaTextBlock);

  const toolCalls = msg.tool_calls ?? [];
  toolCalls.forEach((tc, i) => {
    let input: unknown = {};
    const args = tc.function?.arguments;
    if (args && args.trim()) {
      try {
        input = JSON.parse(args);
      } catch {
        log.warn("tool call arguments were not valid JSON; using empty input", { tool: tc.function?.name });
        input = {};
      }
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
    content.push({ type: "tool_use", id: tc.id || `call_${i}_${Date.now()}`, name: tc.function?.name ?? "", input } as Anthropic.Beta.BetaToolUseBlock);
  });

  const finish = choice?.finish_reason ?? null;
  const stop_reason: Anthropic.Beta.BetaStopReason =
    toolCalls.length > 0 || finish === "tool_calls" ? "tool_use" : finish === "length" ? "max_tokens" : "end_turn";

  return {
    id: res.id ?? `chatcmpl_${Date.now()}`,
    type: "message",
    role: "assistant",
    model: res.model ?? model,
    content,
    stop_reason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    context_management: null,
    usage: {
      input_tokens: res.usage?.prompt_tokens ?? 0,
      output_tokens: res.usage?.completion_tokens ?? 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation: null,
      server_tool_use: null,
      service_tier: null,
      iterations: null,
    },
  } as unknown as BetaMessage;
}

// ---------- transport ----------

export interface OpenAICompatibleOptions {
  /** e.g. https://api.groq.com/openai/v1 (no trailing slash needed) */
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Extra JSON fields merged into every request body (e.g. OpenRouter's provider.data_collection). */
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** REQ-LLM-013: one retry on 429/5xx/network error honouring Retry-After, then throw. */
export function createOpenAICompatibleCreateMessage(opts: OpenAICompatibleOptions): CreateMessage {
  const url = `${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;

  return async (params) => {
    const body = { ...toChatCompletionsRequest(params, { model: opts.model, temperature: opts.temperature }), ...(opts.extraBody ?? {}) };
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json", ...(opts.extraHeaders ?? {}) },
          body: JSON.stringify(body),
        });
      } catch (err) {
        lastErr = err;
        if (attempt === 1) await sleep(2000);
        continue;
      }
      const json = (await safeJson(res)) as ChatResponse;
      if (res.ok) {
        if (!json.choices?.length) throw new OpenAICompatibleError("LLM response had no choices", res.status, json);
        return fromChatCompletionsResponse(json, opts.model);
      }
      lastErr = new OpenAICompatibleError(`LLM provider ${res.status}: ${json?.error?.message ?? res.statusText}`, res.status, json);
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === 2) throw lastErr;
      await sleep(retryAfterMs(res.headers.get("retry-after")));
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  };
}

export function retryAfterMs(header: string | null, fallbackMs = 2000, capMs = 30_000): number {
  if (!header) return fallbackMs;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, capMs);
  const at = Date.parse(header);
  if (Number.isFinite(at)) return Math.min(Math.max(at - Date.now(), 0), capMs);
  return fallbackMs;
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}
