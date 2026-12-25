import { readFileSync } from "node:fs";

// ---------- Environment (spec §9.1) ----------

export interface Env {
  whatsappAccessToken: string;
  whatsappPhoneNumberId: string;
  whatsappBusinessAccountId: string | undefined;
  /** Human-readable number for dashboards; fetched from Graph at boot when unset. */
  whatsappDisplayPhoneNumber: string | undefined;
  whatsappVerifyToken: string;
  metaAppSecret: string;
  graphApiVersion: string;
  anthropicModel: string;
  llmProvider: "anthropic" | "openai-compatible" | "none";
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  agentEffort: "low" | "medium" | "high";
  agentMaxTokens: number;
  agentMaxToolIterations: number;
  agentHistoryMessages: number;
  agentFallbacks: boolean;
  port: number;
  logLevel: string;
  databasePath: string;
  clinicProfilePath: string;
  messageCoalesceMs: number;
  messageCoalesceMaxMs: number;
  handoffTtlHours: number;
  staffWhatsappNumbers: string[];
  staffNotifyWebhookUrl: string | undefined;
  dryRun: boolean;
  /** Admin API (root spec §4). Unset token = API disabled. */
  adminApiToken: string | undefined;
  adminCorsOrigins: string[];
  /** Admin API requests per minute per token (SYS-015). */
  adminRateLimitPerMin: number;
  agentId: string;
  agentName: string | undefined;
}

const REQUIRED = [
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_VERIFY_TOKEN",
  "META_APP_SECRET",
] as const;

function num(v: string | undefined, fallback: number): number {
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Expected a number, got "${v}"`);
  return n;
}

function list(v: string | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim().replace(/^\+/, ""))
    .filter(Boolean);
}

/** SYS-003: stable lowercase id; defaults to the phone number id. */
export function agentIdFrom(explicit: string | undefined, phoneNumberId: string | undefined): string {
  const raw = (explicit || (phoneNumberId ? `agent-${phoneNumberId}` : "agent")).toLowerCase();
  const id = raw.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!id) throw new Error(`AGENT_ID "${explicit}" has no valid characters (use a-z, 0-9, -)`);
  return id;
}

/** REQ-CFG-001: fail fast listing every missing required variable. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env, opts: { requireWhatsApp?: boolean } = {}): Env {
  const requireWhatsApp = opts.requireWhatsApp ?? true;
  if (requireWhatsApp) {
    const missing = REQUIRED.filter((k) => !source[k]);
    if (missing.length) {
      throw new Error(`Missing required environment variables: ${missing.join(", ")}. See .env.example.`);
    }
  }
  const llmProvider = (source.LLM_PROVIDER || "anthropic") as Env["llmProvider"];
  if (!["anthropic", "openai-compatible", "none"].includes(llmProvider)) {
    throw new Error(`LLM_PROVIDER must be anthropic, openai-compatible or none (got "${llmProvider}")`);
  }
  if (llmProvider === "openai-compatible") {
    const missingLlm = ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"].filter((k) => !source[k]);
    if (missingLlm.length) throw new Error(`LLM_PROVIDER=openai-compatible requires: ${missingLlm.join(", ")}. See .env.example.`);
    try {
      new URL(source.LLM_BASE_URL!);
    } catch {
      throw new Error(`LLM_BASE_URL is not a valid URL: "${source.LLM_BASE_URL}"`);
    }
  }
  const effort = (source.AGENT_EFFORT ?? "low") as Env["agentEffort"];
  if (!["low", "medium", "high"].includes(effort)) {
    throw new Error(`AGENT_EFFORT must be low, medium or high (got "${effort}")`);
  }
  return {
    whatsappAccessToken: source.WHATSAPP_ACCESS_TOKEN ?? "",
    whatsappPhoneNumberId: source.WHATSAPP_PHONE_NUMBER_ID ?? "",
    whatsappBusinessAccountId: source.WHATSAPP_BUSINESS_ACCOUNT_ID || undefined,
    whatsappDisplayPhoneNumber: source.WHATSAPP_DISPLAY_PHONE_NUMBER || undefined,
    whatsappVerifyToken: source.WHATSAPP_VERIFY_TOKEN ?? "",
    metaAppSecret: source.META_APP_SECRET ?? "",
    graphApiVersion: source.GRAPH_API_VERSION || "v27.0",
    anthropicModel: source.ANTHROPIC_MODEL || "claude-opus-5-5",
    llmProvider,
    llmBaseUrl: source.LLM_BASE_URL ?? "",
    llmApiKey: source.LLM_API_KEY ?? "",
    llmModel: source.LLM_MODEL ?? "",
    agentEffort: effort,
    agentMaxTokens: num(source.AGENT_MAX_TOKENS, 600),
    agentMaxToolIterations: num(source.AGENT_MAX_TOOL_ITERATIONS, 4),
    agentHistoryMessages: num(source.AGENT_HISTORY_MESSAGES, 30),
    agentFallbacks: (source.AGENT_FALLBACKS ?? "default") !== "off",
    port: num(source.PORT, 3000),
    logLevel: source.LOG_LEVEL || "info",
    databasePath: source.DATABASE_PATH || "./data/agent.db",
    clinicProfilePath: source.CLINIC_PROFILE_PATH || "./config/clinic.json",
    messageCoalesceMs: num(source.MESSAGE_COALESCE_MS, 2500),
    messageCoalesceMaxMs: num(source.MESSAGE_COALESCE_MAX_MS, 8000),
    handoffTtlHours: num(source.HANDOFF_TTL_HOURS, 12),
    staffWhatsappNumbers: list(source.STAFF_WHATSAPP_NUMBERS),
    staffNotifyWebhookUrl: source.STAFF_NOTIFY_WEBHOOK_URL || undefined,
    dryRun: source.DRY_RUN === "1" || source.DRY_RUN === "true",
    adminApiToken: source.ADMIN_API_TOKEN || undefined,
    adminCorsOrigins: (source.ADMIN_CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    adminRateLimitPerMin: num(source.ADMIN_RATE_LIMIT_PER_MIN, 600),
    agentId: agentIdFrom(source.AGENT_ID, source.WHATSAPP_PHONE_NUMBER_ID),
    agentName: source.AGENT_NAME || undefined,
  };
}

// ---------- Clinic profile (spec §9.2) ----------

export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export const DAY_KEYS: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export interface Clinician {
  name: string;
  specialty: string;
  days?: DayKey[];
  notes?: string;
}

export interface ClinicProfile {
  name: string;
  timezone: string;
  address: string;
  phone: string;
  emergencyNumber: string;
  website?: string;
  /** "09:00-18:00", "09:00-13:00,16:00-20:00" or "closed" */
  hours: Record<DayKey, string>;
  services: string[];
  clinicians: Clinician[];
  bookingPolicy: string;
  fees?: string;
  insurance?: string;
  preparation?: Record<string, string>;
  faqs?: { q: string; a: string }[];
  languages?: string[];
  unsupportedMediaReply: string;
  emergencyReply: string;
  fallbackReply: string;
  humanHandoffClosing: string;
}

const REQUIRED_STRINGS: (keyof ClinicProfile)[] = [
  "name",
  "timezone",
  "address",
  "phone",
  "emergencyNumber",
  "bookingPolicy",
  "unsupportedMediaReply",
  "emergencyReply",
  "fallbackReply",
  "humanHandoffClosing",
];

const HOURS_RE = /^(closed|(\d{2}:\d{2}-\d{2}:\d{2})(,\d{2}:\d{2}-\d{2}:\d{2})*)$/;

/** REQ-CFG-002 */
export function validateClinicProfile(raw: unknown): ClinicProfile {
  if (!raw || typeof raw !== "object") throw new Error("Clinic profile must be a JSON object");
  const p = raw as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of REQUIRED_STRINGS) {
    if (typeof p[key] !== "string" || !(p[key] as string).trim()) problems.push(`"${key}" must be a non-empty string`);
  }
  const hours = p.hours as Record<string, unknown> | undefined;
  if (!hours || typeof hours !== "object") {
    problems.push('"hours" must be an object with mon..sun');
  } else {
    for (const d of DAY_KEYS) {
      const v = hours[d];
      if (typeof v !== "string" || !HOURS_RE.test(v)) problems.push(`"hours.${d}" must be "closed" or "HH:MM-HH:MM[,HH:MM-HH:MM]"`);
    }
  }
  if (!Array.isArray(p.services)) problems.push('"services" must be an array of strings');
  if (!Array.isArray(p.clinicians)) problems.push('"clinicians" must be an array');
  if (typeof p.timezone === "string") {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: p.timezone });
    } catch {
      problems.push(`"timezone" is not a valid IANA zone: ${p.timezone}`);
    }
  }
  if (problems.length) throw new Error(`Invalid clinic profile:\n - ${problems.join("\n - ")}`);
  return p as unknown as ClinicProfile;
}

export function loadClinicProfile(path: string): ClinicProfile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`Cannot read clinic profile at ${path}: ${(err as Error).message}`);
  }
  return validateClinicProfile(JSON.parse(text));
}
