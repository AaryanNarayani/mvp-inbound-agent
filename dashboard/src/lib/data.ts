import "server-only";
import { AgentClient, AgentError } from "./agent-client";
import { getAgent, loadFleet, publicAgent, type AgentConfig } from "./fleet";
import { patientLabel, truncate } from "./format";
import { deltaVsYesterday, lastDays, seriesFor, type Delta, type Metric } from "./history";
import type { AgentHealth, AppointmentRequest, ConversationSummary, Message, RequestStatus, Stats } from "./types";

export type PublicAgent = ReturnType<typeof publicAgent>;

export type AgentStatus = {
  agent: PublicAgent;
  reachable: boolean;
  health: AgentHealth | null;
  stats: Stats | null;
  error: string | null;
  checkedAt: string;
};

export type QueueItem = ConversationSummary & { agentId: string; agentName: string };

export type Trend = { series: number[]; days: string[]; delta: Delta };

export type ActivityKind = "in" | "out" | "handoff" | "emergency" | "resumed" | "request_new" | "request_confirmed" | "request_cancelled" | "request_no_show";

export type ActivityItem = {
  key: string;
  kind: ActivityKind;
  text: string;
  agentId: string;
  agentName: string;
  at: string;
  href: string;
};

export type Overview = {
  agents: AgentStatus[];
  queue: QueueItem[];
  totals: {
    requestsNew: number;
    requestsConfirmed: number;
    requestsTotal: number;
    conversations: number;
    handoffsOpen: number;
    emergencies: number;
    reachable: number;
    total: number;
  };
  trends: Record<Metric, Trend>;
  activity: ActivityItem[];
  /** agentId -> waId -> display name, so live events can name patients. */
  names: Record<string, Record<string, string>>;
};

// DB-011: last known health per agent so an unreachable agent still shows something.
const lastKnown = new Map<string, { health: AgentHealth; stats: Stats | null; at: string }>();
// Past days never change; cache them per agent so the overview does not refetch 6 days on every render.
const statsCache = new Map<string, Stats>();

export function clientFor(agent: AgentConfig): AgentClient {
  return new AgentClient(agent);
}

function errorMessage(err: unknown): string {
  if (err instanceof AgentError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

/** Health + today's stats for one agent, never throws (SYS-022). */
/** Health + stats are reused for a few seconds so prefetches and back-to-back renders do not multiply Admin API calls. */
const STATUS_TTL_MS = 5_000;
const statusInFlight = new Map<string, { at: number; promise: Promise<AgentStatus> }>();

export function agentStatus(agent: AgentConfig): Promise<AgentStatus> {
  const cached = statusInFlight.get(agent.id);
  if (cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.promise;
  const promise = fetchAgentStatus(agent);
  statusInFlight.set(agent.id, { at: Date.now(), promise });
  return promise;
}

/** Drop the short-lived status cache for one agent (after a mutation) or all agents. */
export function invalidateAgentStatus(agentId?: string): void {
  if (agentId) statusInFlight.delete(agentId);
  else statusInFlight.clear();
}

async function fetchAgentStatus(agent: AgentConfig): Promise<AgentStatus> {
  const client = clientFor(agent);
  const checkedAt = new Date().toISOString();
  const [h, s] = await Promise.allSettled([client.health(), client.stats()]);
  if (h.status === "fulfilled") {
    const stats = s.status === "fulfilled" ? s.value : null;
    lastKnown.set(agent.id, { health: h.value, stats, at: checkedAt });
    return { agent: publicAgent(agent), reachable: true, health: h.value, stats, error: null, checkedAt };
  }
  const prev = lastKnown.get(agent.id);
  return {
    agent: publicAgent(agent),
    reachable: false,
    health: prev?.health ?? null,
    stats: prev?.stats ?? null,
    error: errorMessage(h.reason),
    checkedAt: prev?.at ?? checkedAt,
  };
}

/** DB-024: stats for the last 7 days; past days are cached, today comes from `agentStatus`. */
async function statsHistory(agent: AgentConfig, days: string[], today: Stats | null): Promise<Record<string, Stats | null>> {
  const client = clientFor(agent);
  const out: Record<string, Stats | null> = {};
  await Promise.all(
    days.map(async (day) => {
      if (day === days[days.length - 1]) {
        out[day] = today;
        return;
      }
      const key = `${agent.id}:${day}`;
      const cached = statsCache.get(key);
      if (cached) {
        out[day] = cached;
        return;
      }
      try {
        const s = await client.stats(day);
        statsCache.set(key, s);
        out[day] = s;
      } catch {
        out[day] = null;
      }
    }),
  );
  return out;
}

const REQUEST_KIND: Record<RequestStatus, ActivityKind> = { new: "request_new", confirmed: "request_confirmed", cancelled: "request_cancelled", no_show: "request_no_show" };

/** DB-025: initial activity fill from recent conversations and requests. */
function activityFrom(agent: PublicAgent, convs: ConversationSummary[], requests: AppointmentRequest[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  const base = { agentId: agent.id, agentName: agent.name };
  for (const c of convs) {
    const who = patientLabel(c);
    const href = `/agents/${agent.id}?wa=${c.waId}`;
    const inbound = !!c.lastInboundAt && (!c.lastOutboundAt || c.lastInboundAt > c.lastOutboundAt);
    const at = inbound ? c.lastInboundAt! : c.lastOutboundAt;
    if (at && c.lastMessagePreview) {
      items.push({ ...base, key: `${agent.id}:msg:${c.waId}:${at}`, kind: inbound ? "in" : "out", text: `${inbound ? who : `Reply to ${who}`}: “${truncate(c.lastMessagePreview, 60)}”`, at, href });
    }
    if (c.mode === "human" && c.handoffAt) {
      items.push({ ...base, key: `${agent.id}:handoff:${c.waId}:${c.handoffAt}`, kind: c.emergency ? "emergency" : "handoff", text: `${c.emergency ? "Emergency" : "Handed off"}: ${who}${c.handoffReason ? ` · ${truncate(c.handoffReason.replace(/^EMERGENCY:\s*/i, ""), 50)}` : ""}`, at: c.handoffAt, href });
    }
  }
  for (const r of requests) {
    const href = `/appointments?all=1`;
    items.push({ ...base, key: `${agent.id}:req:${r.id}:new`, kind: "request_new", text: `Request from ${r.patientName}: ${truncate(r.reason, 40)}`, at: r.createdAt, href });
    if (r.status !== "new" && r.handledAt) {
      items.push({ ...base, key: `${agent.id}:req:${r.id}:${r.status}`, kind: REQUEST_KIND[r.status], text: `${r.patientName} marked ${r.status.replace("_", "-")}${r.handledBy ? ` by ${r.handledBy}` : ""}`, at: r.handledAt, href });
    }
  }
  return items;
}

/** DB-020..025: everything the overview needs, fetched in parallel per agent. */
export async function loadOverview(): Promise<Overview> {
  const fleet = loadFleet();
  const days = lastDays(7);
  const results = await Promise.all(
    fleet.map(async (agent) => {
      const status = await agentStatus(agent);
      const client = clientFor(agent);
      const [queue, recent, requests, history] = await Promise.all([
        client
          .conversations({ mode: "human", limit: 50 })
          .then((r) => r.items.map((c) => ({ ...c, agentId: agent.id, agentName: agent.name })))
          .catch(() => [] as QueueItem[]),
        client.conversations({ limit: 25 }).then((r) => r.items).catch(() => [] as ConversationSummary[]),
        client.appointmentRequests({ limit: 25 }).then((r) => r.items).catch(() => [] as AppointmentRequest[]),
        status.reachable ? statsHistory(agent, days, status.stats) : Promise.resolve({} as Record<string, Stats | null>),
      ]);
      return { status, queue, recent, requests, history };
    }),
  );
  const agents = results.map((r) => r.status);
  const queue = results
    .flatMap((r) => r.queue)
    .sort((a, b) => Number(b.emergency) - Number(a.emergency) || (a.handoffAt ?? "").localeCompare(b.handoffAt ?? ""));
  const totals = agents.reduce(
    (t, a) => {
      if (a.reachable) t.reachable += 1;
      if (a.stats) {
        const r = a.stats.appointmentRequests;
        t.requestsNew += r.new;
        t.requestsConfirmed += r.confirmed;
        t.requestsTotal += r.new + r.confirmed + r.cancelled + r.no_show;
        t.conversations += a.stats.conversations;
        t.emergencies += a.stats.emergencies;
      }
      if (a.health) t.handoffsOpen += a.health.counts.handoffsOpen;
      return t;
    },
    { requestsNew: 0, requestsConfirmed: 0, requestsTotal: 0, conversations: 0, handoffsOpen: 0, emergencies: 0, reachable: 0, total: agents.length },
  );
  const histories = results.map((r) => r.history);
  const trend = (metric: Metric): Trend => {
    const series = seriesFor(days, histories, metric);
    return { series, days, delta: deltaVsYesterday(series) };
  };
  const trends: Record<Metric, Trend> = { requests: trend("requests"), conversations: trend("conversations"), handoffs: trend("handoffs"), emergencies: trend("emergencies") };
  const activity = results
    .flatMap((r) => activityFrom(r.status.agent, r.recent, r.requests))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 15);
  const names: Overview["names"] = {};
  for (const r of results) {
    names[r.status.agent.id] = Object.fromEntries(r.recent.map((c) => [c.waId, patientLabel(c)]));
  }
  return { agents, queue, totals, trends, activity, names };
}

export type AgentPageData = {
  status: AgentStatus;
  conversations: ConversationSummary[];
  selected: { conversation: ConversationSummary; messages: Message[] } | null;
  requests: AppointmentRequest[];
  errors: string[];
};

export async function loadAgentPage(agentId: string, opts: { waId?: string; mode?: "bot" | "human"; q?: string }): Promise<AgentPageData | null> {
  const agent = getAgent(agentId);
  if (!agent) return null;
  const client = clientFor(agent);
  const errors: string[] = [];
  const [status, convs, requests, selectedConv, selectedMsgs] = await Promise.all([
    agentStatus(agent),
    client.conversations({ mode: opts.mode, limit: 100 }).catch((e) => (errors.push(`Conversations: ${errorMessage(e)}`), { items: [] as ConversationSummary[] })),
    client.appointmentRequests({ limit: 100 }).catch((e) => (errors.push(`Appointment requests: ${errorMessage(e)}`), { items: [] as AppointmentRequest[] })),
    opts.waId ? client.conversation(opts.waId).catch((e) => (errors.push(`Conversation: ${errorMessage(e)}`), null)) : Promise.resolve(null),
    opts.waId ? client.messages(opts.waId, { limit: 200 }).catch(() => ({ items: [] as Message[] })) : Promise.resolve({ items: [] as Message[] }),
  ]);
  const q = opts.q?.trim().toLowerCase();
  const conversations = q
    ? convs.items.filter((c) => c.waId.includes(q) || (c.profileName ?? "").toLowerCase().includes(q))
    : convs.items;
  return {
    status,
    conversations,
    selected: selectedConv ? { conversation: selectedConv, messages: selectedMsgs.items } : null,
    requests: requests.items,
    errors,
  };
}

export type FleetRequest = AppointmentRequest & { agentId: string; agentName: string };

export type AppointmentsData = {
  items: FleetRequest[];
  totals: Record<RequestStatus, number>;
  unreachable: string[];
};

/** DB-040..043: one day (or all days) across the fleet; status filtering happens here so totals cover the whole selection. */
export async function loadAppointments(opts: { day?: string; status?: RequestStatus; sort?: "asc" | "desc" }): Promise<AppointmentsData> {
  const fleet = loadFleet();
  const unreachable: string[] = [];
  const perAgent = await Promise.all(
    fleet.map((agent) =>
      clientFor(agent)
        .appointmentRequests({ day: opts.day, limit: 200 })
        .then((r) => r.items.map((x) => ({ ...x, agentId: agent.id, agentName: agent.name })))
        .catch(() => {
          unreachable.push(agent.name);
          return [] as FleetRequest[];
        }),
    ),
  );
  const all = perAgent.flat();
  const totals: Record<RequestStatus, number> = { new: 0, confirmed: 0, cancelled: 0, no_show: 0 };
  for (const r of all) totals[r.status] += 1;
  const dir = opts.sort === "asc" ? 1 : -1;
  const items = all.filter((r) => !opts.status || r.status === opts.status).sort((a, b) => dir * a.createdAt.localeCompare(b.createdAt));
  return { items, totals, unreachable };
}

export function todayISO(): string {
  return lastDays(1)[0]!;
}
