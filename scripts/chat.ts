// REQ-DEV-001: talk to the real agent from the terminal. No WhatsApp credentials needed.
// Usage: npm run chat        (needs ANTHROPIC_API_KEY or an `ant auth login` profile)
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import Anthropic from "@anthropic-ai/sdk";
import { loadEnv, loadClinicProfile } from "../src/config.ts";
import { setLogLevel } from "../src/logger.ts";
import { Store } from "../src/conversation/store.ts";
import { DryRunClient } from "../src/whatsapp/client.ts";
import { createNotifier } from "../src/notify.ts";
import { Agent, createAnthropicCreateMessage } from "../src/agent/agent.ts";
import { Pipeline } from "../src/pipeline.ts";
import type { InboundMessage } from "../src/whatsapp/types.ts";

if (existsSync(".env")) process.loadEnvFile(".env");
const env = loadEnv(process.env, { requireWhatsApp: false });
setLogLevel(process.env.LOG_LEVEL ?? "warn");
const profile = loadClinicProfile(env.clinicProfilePath);

const store = new Store(":memory:");
const whatsapp = new DryRunClient();
const notifier = createNotifier({ staffNumbers: [], whatsapp });
const agent = new Agent({
  createMessage: createAnthropicCreateMessage(new Anthropic()),
  profile,
  store,
  notifier,
  options: {
    model: env.anthropicModel,
    effort: env.agentEffort,
    maxTokens: env.agentMaxTokens,
    maxToolIterations: env.agentMaxToolIterations,
    historyMessages: env.agentHistoryMessages,
    fallbacks: env.agentFallbacks,
  },
});
const pipeline = new Pipeline({
  store,
  whatsapp,
  agent,
  profile,
  historyMessages: env.agentHistoryMessages,
  options: { coalesceMs: 100, coalesceMaxMs: 500, handoffTtlMs: env.handoffTtlHours * 3600_000, staffNumbers: [] },
});

const WA_ID = process.env.CHAT_WA_ID ?? "919999999999";
const NAME = process.env.CHAT_NAME ?? "Asha";
let n = 0;

function msg(text: string): InboundMessage {
  return { wamid: `wamid.chat.${++n}`, from: WA_ID, profileName: NAME, phoneNumberId: "local", timestamp: Math.floor(Date.now() / 1000), kind: "text", text, rawType: "text" };
}

console.log(`Chatting with ${profile.name} as ${NAME} (${WA_ID}). Model ${env.anthropicModel}, effort ${env.agentEffort}.`);
console.log(`Commands: /burst a | b | c  (send several messages at once), /mode, /resume, /quit\n`);

const rl = createInterface({ input: stdin, output: stdout });
for (;;) {
  const line = (await rl.question("you> ")).trim();
  if (!line) continue;
  if (line === "/quit" || line === "/exit") break;
  if (line === "/mode") {
    const c = store.getConversation(WA_ID);
    console.log(`mode: ${c?.mode ?? "bot"}${c?.handoffReason ? ` (${c.handoffReason})` : ""}`);
    continue;
  }
  if (line === "/resume") {
    store.setMode(WA_ID, "bot");
    console.log("mode: bot");
    continue;
  }
  const sentBefore = whatsapp.sent.length;
  const t0 = Date.now();
  if (line.startsWith("/burst ")) {
    for (const part of line.slice(7).split("|")) pipeline.ingest([msg(part.trim())]);
  } else {
    pipeline.ingest([msg(line)]);
  }
  await pipeline.idle(WA_ID);
  const replies = whatsapp.sent.slice(sentBefore);
  if (replies.length === 0) console.log(`(no reply, ${store.getConversation(WA_ID)?.mode} mode)  [${Date.now() - t0} ms]`);
  for (const r of replies) console.log(`\nclinic> ${r.body}\n        [${Date.now() - t0} ms]\n`);
}
rl.close();
store.close();
