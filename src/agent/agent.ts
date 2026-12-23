import Anthropic from "@anthropic-ai/sdk";
import type { ClinicProfile } from "../config.ts";
import type { Store, StoredMessage } from "../conversation/store.ts";
import type { StaffNotifier } from "../notify.ts";
import { log, hashId } from "../logger.ts";
import { buildStableSystemPrompt, buildVolatileSystemPrompt, type VolatileContext } from "./prompt.ts";
import { TOOL_DEFINITIONS, emptyEffects, executeTool, type ToolEffects } from "./tools.ts";


/** The one API call the agent makes; injectable so tests can fake it. */
export type CreateMessage = (params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming) => Promise<Anthropic.Beta.BetaMessage>;

export interface AgentOptions {
  model: string;
  effort: "low" | "medium" | "high";
  maxTokens: number;
  maxToolIterations: number;
  historyMessages: number;
  /** Server-side refusal fallbacks (REQ-LLM-004). */
  fallbacks: boolean;
}

export interface AgentDeps {
  createMessage: CreateMessage;
  profile: ClinicProfile;
  store: Store;
  notifier: StaffNotifier;
  options: AgentOptions;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface TurnInput {
  waId: string;
  profileName?: string | null;
  /** The coalesced burst, already joined into one user message. */
  userText: string;
  /** Prior stored turns, oldest first (REQ-CONV-015). */
  history: StoredMessage[];
  firstTurnToday: boolean;
}

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  iterations: number;
  toolsCalled: string[];
  latencyMs: number;
}

export interface TurnResult {
  /** Final reply text; empty string means "send nothing". */
  replyText: string;
  effects: ToolEffects;
  /**
   * Messages produced during this turn after the user burst (assistant turns and tool_result
   * user turns), in order, with thinking blocks stripped, ready to persist (REQ-CONV-015).
   */
  transcript: { role: "user" | "assistant"; content: Anthropic.Beta.BetaContentBlockParam[] }[];
  usage: TurnUsage;
  /** Set when the model never produced usable text and the profile fallback was used. */
  usedFallback: boolean;
}

/** Build the request `messages` array from history + the current burst. */
export function buildMessages(history: StoredMessage[], userText: string): Anthropic.Beta.BetaMessageParam[] {
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of history) {
    const content = typeof m.content === "string" ? m.content : m.content;
    messages.push({ role: m.role, content } as Anthropic.Beta.BetaMessageParam);
  }
  messages.push({ role: "user", content: userText });
  // The API requires the first message to be from the user; drop any leading assistant rows
  // left over from the history window.
  while (messages.length && messages[0]!.role !== "user") messages.shift();
  return messages;
}

/** Keep text, tool_use and tool_result blocks; drop thinking (REQ-CONV-015). */
export function stripForPersistence(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlockParam[] {
  const out: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const b of content) {
    if (b.type === "text") out.push({ type: "text", text: b.text });
    else if (b.type === "tool_use") out.push({ type: "tool_use", id: b.id, name: b.name, input: b.input });
  }
  return out;
}

export class Agent {
  private readonly stableSystem: string;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;

  private readonly deps: AgentDeps;

  constructor(deps: AgentDeps) {
    this.deps = deps;
    this.stableSystem = buildStableSystemPrompt(deps.profile);
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async runTurn(input: TurnInput): Promise<TurnResult> {
    const { profile, options } = this.deps;
    const started = Date.now();
    const effects = emptyEffects();
    const transcript: TurnResult["transcript"] = [];
    const usage: TurnUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, iterations: 0, toolsCalled: [], latencyMs: 0 };
    const messages = buildMessages(input.history, input.userText);
    const volatileCtx: VolatileContext = { profileName: input.profileName, firstTurnToday: input.firstTurnToday, mode: "bot" };
    const system: Anthropic.Beta.BetaTextBlockParam[] = [
      { type: "text", text: this.stableSystem, cache_control: { type: "ephemeral" } },
      { type: "text", text: buildVolatileSystemPrompt(profile, this.now(), volatileCtx) },
    ];

    let replyText = "";
    let usedFallback = false;

    for (let i = 0; i < options.maxToolIterations; i++) {
      usage.iterations = i + 1;
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await this.createWithRetry({
          model: options.model,
          max_tokens: options.maxTokens,
          system,
          messages,
          tools: TOOL_DEFINITIONS,
          tool_choice: { type: "auto" },
          output_config: { effort: options.effort },
          ...(options.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        });
      } catch (err) {
        log.error("model call failed; using fallback reply", { waId: hashId(input.waId), err });
        return this.finish({ replyText: profile.fallbackReply, effects, transcript, usage, usedFallback: true }, started);
      }

      accumulateUsage(usage, response);

      if (response.stop_reason === "refusal") {
        log.warn("model refused; handing off", { waId: hashId(input.waId), category: response.stop_details?.type === "refusal" ? response.stop_details.category : null });
        await executeTool("request_human_handoff", { reason: "Automated assistant declined to answer", urgency: "normal" }, this.toolCtx(input, effects));
        return this.finish({ replyText: profile.fallbackReply, effects, transcript, usage, usedFallback: true }, started);
      }

      const persisted = stripForPersistence(response.content);
      if (persisted.length) transcript.push({ role: "assistant", content: persisted });

      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

      if (response.stop_reason === "max_tokens") {
        log.warn("reply hit max_tokens", { waId: hashId(input.waId) });
      }

      if (toolUses.length === 0 || response.stop_reason === "max_tokens") {
        replyText = text;
        break;
      }

      // Execute every tool call, return all results in one user message (parallel-tool contract).
      // Replay the full assistant content (including thinking) within this turn.
      messages.push({ role: "assistant", content: response.content as unknown as Anthropic.Beta.BetaContentBlockParam[] });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        usage.toolsCalled.push(tu.name);
        const exec = await executeTool(tu.name, tu.input, this.toolCtx(input, effects));
        results.push({ type: "tool_result", tool_use_id: tu.id, content: exec.content, ...(exec.isError ? { is_error: true } : {}) });
      }
      messages.push({ role: "user", content: results });
      transcript.push({ role: "user", content: results });

      // Emergency: the reply is fixed (REQ-SAFE-001); no need for another model call.
      if (effects.emergency) {
        replyText = profile.emergencyReply;
        transcript.push({ role: "assistant", content: [{ type: "text", text: replyText }] });
        break;
      }
    }

    if (!replyText && !effects.emergency) {
      if (effects.handoff) {
        replyText = profile.humanHandoffClosing;
      } else if (usage.iterations >= options.maxToolIterations) {
        // REQ-LLM-006: iteration cap without text.
        replyText = profile.fallbackReply;
        usedFallback = true;
      }
      if (replyText) transcript.push({ role: "assistant", content: [{ type: "text", text: replyText }] });
    }

    return this.finish({ replyText, effects, transcript, usage, usedFallback }, started);
  }

  private toolCtx(input: TurnInput, effects: ToolEffects) {
    return {
      waId: input.waId,
      profileName: input.profileName,
      profile: this.deps.profile,
      store: this.deps.store,
      notifier: this.deps.notifier,
      effects,
    };
  }

  /** REQ-LLM-007: one retry on rate limit, connection error or 5xx. */
  private async createWithRetry(params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage> {
    try {
      return await this.deps.createMessage(params);
    } catch (err) {
      const retryable =
        err instanceof Anthropic.RateLimitError ||
        err instanceof Anthropic.APIConnectionError ||
        err instanceof Anthropic.InternalServerError ||
        (err instanceof Anthropic.APIError && typeof err.status === "number" && err.status >= 500);
      if (!retryable) throw err;
      log.warn("model call failed, retrying once", { err });
      await this.sleep(2000);
      return await this.deps.createMessage(params);
    }
  }

  private finish(r: Omit<TurnResult, "usage"> & { usage: TurnUsage }, started: number): TurnResult {
    r.usage.latencyMs = Date.now() - started;
    return r;
  }
}

function accumulateUsage(u: TurnUsage, r: Anthropic.Beta.BetaMessage): void {
  u.inputTokens += r.usage.input_tokens ?? 0;
  u.outputTokens += r.usage.output_tokens ?? 0;
  u.cacheReadTokens += r.usage.cache_read_input_tokens ?? 0;
  u.cacheWriteTokens += r.usage.cache_creation_input_tokens ?? 0;
}

/** Production wiring: the real SDK client. */
export function createAnthropicCreateMessage(client: Anthropic = new Anthropic()): CreateMessage {
  return (params) => client.beta.messages.create(params);
}
