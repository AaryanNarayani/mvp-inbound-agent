import { existsSync } from "node:fs";
import { loadEnv, loadClinicProfile } from "./config.ts";
import { log, setLogLevel } from "./logger.ts";
import { Store } from "./conversation/store.ts";
import { CloudApiClient, DryRunClient, type WhatsAppClient } from "./whatsapp/client.ts";
import { createNotifier } from "./notify.ts";
import { Agent } from "./agent/agent.ts";
import { activeModel, createProviderCreateMessage, providerLabel } from "./agent/providers/index.ts";
import { Pipeline } from "./pipeline.ts";
import { createWebhookServer } from "./server.ts";
import { AgentEvents } from "./admin/events.ts";
import { createAdminApi } from "./admin/api.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const env = loadEnv();
setLogLevel(env.logLevel);
const profile = loadClinicProfile(env.clinicProfilePath);

const store = new Store(env.databasePath);
const events = new AgentEvents();
store.setEvents(events);
const whatsapp: WhatsAppClient = env.dryRun
  ? new DryRunClient()
  : new CloudApiClient({ accessToken: env.whatsappAccessToken, phoneNumberId: env.whatsappPhoneNumberId, apiVersion: env.graphApiVersion });
const notifier = createNotifier({ staffNumbers: env.staffWhatsappNumbers, webhookUrl: env.staffNotifyWebhookUrl, whatsapp });

const agent = new Agent({
  createMessage: createProviderCreateMessage(env, { fallbackText: profile.fallbackReply }),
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
  options: {
    coalesceMs: env.messageCoalesceMs,
    coalesceMaxMs: env.messageCoalesceMaxMs,
    handoffTtlMs: env.handoffTtlHours * 3600 * 1000,
    staffNumbers: env.staffWhatsappNumbers,
  },
});

const adminOpts = {
  token: env.adminApiToken,
  corsOrigins: env.adminCorsOrigins,
  rateLimitPerMinute: env.adminRateLimitPerMin,
  store,
  whatsapp,
  events,
  profile,
  agentId: env.agentId,
  agentName: env.agentName ?? profile.name,
  phoneNumberId: env.whatsappPhoneNumberId,
  displayPhoneNumber: env.whatsappDisplayPhoneNumber,
  model: activeModel(env),
  provider: providerLabel(env),
};
const admin = createAdminApi(adminOpts);
if (!env.adminApiToken) log.warn("admin API disabled: set ADMIN_API_TOKEN to enable /api for the dashboard");

const server = createWebhookServer({
  verifyToken: env.whatsappVerifyToken,
  appSecret: env.metaAppSecret,
  expectedPhoneNumberId: env.whatsappPhoneNumberId,
  onInbound: (messages) => pipeline.ingest(messages),
  admin,
});

server.listen(env.port, () => {
  log.info("inbound agent listening", {
    port: env.port,
    agentId: env.agentId,
    agentName: env.agentName ?? profile.name,
    adminApi: Boolean(env.adminApiToken),
    clinic: profile.name,
    model: activeModel(env),
    provider: providerLabel(env),
    effort: env.agentEffort,
    dryRun: env.dryRun,
    coalesceMs: env.messageCoalesceMs,
  });
  pipeline.recoverOnBoot();
});

function shutdown(signal: string) {
  log.info("shutting down", { signal });
  admin.close();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => log.error("unhandled rejection", { err }));

// Resolve the human-readable number for the dashboard when it is not configured (best effort).
if (!adminOpts.displayPhoneNumber && !env.dryRun && env.whatsappAccessToken && env.whatsappPhoneNumberId) {
  fetch(`https://graph.facebook.com/${env.graphApiVersion}/${env.whatsappPhoneNumberId}?fields=display_phone_number`, {
    headers: { Authorization: `Bearer ${env.whatsappAccessToken}` },
    signal: AbortSignal.timeout(8000),
  })
    .then(async (res) => {
      const body = (await res.json()) as { display_phone_number?: string };
      if (res.ok && body.display_phone_number) {
        adminOpts.displayPhoneNumber = body.display_phone_number;
        log.info("resolved display phone number", { displayPhoneNumber: body.display_phone_number });
      }
    })
    .catch((err) => log.debug("display phone number lookup failed", { err }));
}
