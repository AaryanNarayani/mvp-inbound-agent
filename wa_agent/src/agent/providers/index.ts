import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "../../config.ts";
import { createAnthropicCreateMessage, type CreateMessage } from "../agent.ts";
import { createOpenAICompatibleCreateMessage } from "./openai-compatible.ts";

export interface ProviderOptions {
  /** Text the `none` provider answers with (demo / dry-run agents). Defaults to an empty reply. */
  fallbackText?: string;
}

/** REQ-LLM-010: pick the LLM backend from config. Anthropic is the default and unchanged. */
export function createProviderCreateMessage(env: Env, opts: ProviderOptions = {}): CreateMessage {
  if (env.llmProvider === "none") return createNoneCreateMessage(opts.fallbackText ?? "");
  if (env.llmProvider === "openai-compatible") {
    const extraBody: Record<string, unknown> = {};
    // OpenRouter: refuse providers that may train on prompts (clinic data). Harmless elsewhere? No:
    // unknown top-level fields can be rejected by strict servers, so only send it to OpenRouter.
    if (/openrouter\.ai/i.test(env.llmBaseUrl)) extraBody.provider = { data_collection: "deny" };
    return createOpenAICompatibleCreateMessage({ baseUrl: env.llmBaseUrl, apiKey: env.llmApiKey, model: env.llmModel, extraBody });
  }
  return createAnthropicCreateMessage(new Anthropic());
}

/**
 * REQ-LLM-015: `LLM_PROVIDER=none` makes no network calls and always answers with `fallbackText`.
 * Used by demo fleet agents and smoke tests so an agent can boot without any LLM credentials.
 */
export function createNoneCreateMessage(fallbackText: string): CreateMessage {
  let n = 0;
  return async (params) => {
    const text = fallbackText;
    return {
      id: `msg_none_${++n}`,
      type: "message",
      role: "assistant",
      model: params.model,
      content: text ? [{ type: "text", text, citations: null }] : [],
      stop_reason: "end_turn",
      stop_sequence: null,
      stop_details: null,
      container: null,
      context_management: null,
      usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_creation: null, server_tool_use: null, service_tier: null, iterations: null },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
}

/** The model id the agent should put in its requests for the active provider. */
export function activeModel(env: Env): string {
  if (env.llmProvider === "none") return "none";
  return env.llmProvider === "openai-compatible" ? env.llmModel : env.anthropicModel;
}

/** Human-readable provider label for logs. */
export function providerLabel(env: Env): string {
  if (env.llmProvider === "none") return "none (canned replies)";
  return env.llmProvider === "openai-compatible" ? `openai-compatible (${env.llmBaseUrl})` : "anthropic";
}
