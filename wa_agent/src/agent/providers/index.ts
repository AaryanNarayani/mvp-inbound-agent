import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "../../config.ts";
import { createAnthropicCreateMessage, type CreateMessage } from "../agent.ts";
import { createOpenAICompatibleCreateMessage } from "./openai-compatible.ts";

/** REQ-LLM-010: pick the LLM backend from config. Anthropic is the default and unchanged. */
export function createProviderCreateMessage(env: Env): CreateMessage {
  if (env.llmProvider === "openai-compatible") {
    const extraBody: Record<string, unknown> = {};
    // OpenRouter: refuse providers that may train on prompts (clinic data). Harmless elsewhere? No:
    // unknown top-level fields can be rejected by strict servers, so only send it to OpenRouter.
    if (/openrouter\.ai/i.test(env.llmBaseUrl)) extraBody.provider = { data_collection: "deny" };
    return createOpenAICompatibleCreateMessage({ baseUrl: env.llmBaseUrl, apiKey: env.llmApiKey, model: env.llmModel, extraBody });
  }
  return createAnthropicCreateMessage(new Anthropic());
}

/** The model id the agent should put in its requests for the active provider. */
export function activeModel(env: Env): string {
  return env.llmProvider === "openai-compatible" ? env.llmModel : env.anthropicModel;
}

/** Human-readable provider label for logs. */
export function providerLabel(env: Env): string {
  return env.llmProvider === "openai-compatible" ? `openai-compatible (${env.llmBaseUrl})` : "anthropic";
}
