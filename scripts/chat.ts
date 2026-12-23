// REQ-DEV-001: talk to the real agent from the terminal. No WhatsApp credentials needed.
// Usage: npm run chat        (needs ANTHROPIC_API_KEY or an `ant auth login` profile)
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { loadEnv, loadClinicProfile } from "../src/config.ts";
import { setLogLevel } from "../src/logger.ts";
import { Store } from "../src/conversation/store.ts";
import { DryRunClient } from "../src/whatsapp/client.ts";
import { createNotifier } from "../src/notify.ts";
import { Agent } from "../src/agent/agent.ts";
import { activeModel, createProviderCreateMessage, providerLabel } from "../src/agent/providers/index.ts";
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
  createMessage: createProviderCreateMessage(env),
  profile,
  store,
  notifier,
  options: {
    model: activeModel(env),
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

console.log(`Chatting with ${profile.name} as ${NAME} (${WA_ID}). Provider ${providerLabel(env)}, model ${activeModel(env)}, effort ${env.agentEffort}.`);
console.log(`Commands: /burst a | b | c  (send several messages at once), /mode, /resume, /quit\n`);

// Interactive: readline prompt. Piped stdin (tests, scripts): read every line up front so
// nothing is lost when EOF arrives while a turn is still running.
const scripted = !stdin.isTTY;
const rl = scripted ? null : createInterface({ input: stdin, output: stdout });
const queued: string[] = scripted ? (await readAll(stdin)).split("\n") : [];

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  let data = "";
  for await (const chunk of stream) data += chunk;
  return data;
}

async function nextLine(): Promise<string | null> {
  if (scripted) {
    const line = queued.shift();
    if (line === undefined) return null;
    console.log(`you> ${line}`);
    return line;
  }
  try {
    return await rl!.question("you> ");
  } catch {
    return null;
  }
}

for (;;) {
  const raw = await nextLine();
  if (raw === null) break;
  const line = raw.trim();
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
rl?.close();
store.close();
