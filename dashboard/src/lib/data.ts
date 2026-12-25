import "server-only";
import { AgentClient, AgentError } from "./agent-client";
import { getAgent, loadFleet, publicAgent, type AgentConfig } from "./fleet";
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

export type Overview = {
  agents: AgentStatus[];
  queue: QueueItem[];
  totals: {
    requestsNew: number;
    requestsConfirmed: number;
    conversations: number;
    handoffsOpen: number;
    emergencies: number;
    reachable: number;
    total: number;
  };
};

// DB-011: last known health per agent so an unreachable agent still shows something.
const lastKnown = new Map<string, { health: AgentHealth; stats: Stats | null; at: string }>();

export function clientFor(agent: AgentConfig): AgentClient {
  return new AgentClient(agent);
}

function errorMessage(err: unknown): string {
  if (err instanceof AgentError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

/** Health + today's stats for one agent, never throws (SYS-022). */
export async function agentStatus(agent: AgentConfig): Promise<AgentStatus> {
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

/** DB-020..023: everything the overview needs, fetched in parallel per agent. */
export async function loadOverview(): Promise<Overview> {
  const fleet = loadFleet();
  const results = await Promise.all(
    fleet.map(async (agent) => {
      const [status, queue] = await Promise.all([
        agentStatus(agent),
        clientFor(agent)
          .conversations({ mode: "human", limit: 50 })
          .then((r) => r.items.map((c) => ({ ...c, agentId: agent.id, agentName: agent.name })))
          .catch(() => [] as QueueItem[]),
      ]);
      return { status, queue };
    }),
  );
  const agents = results.map((r) => r.status);
  const queue = results
    .flatMap((r) => r.queue)
    .sort((a, b) => Number(b.emergency) - Number(a.emergency) || (b.handoffAt ?? "").localeCompare(a.handoffAt ?? ""));
  const totals = agents.reduce(
    (t, a) => {
      if (a.reachable) t.reachable += 1;
      if (a.stats) {
        t.requestsNew += a.stats.appointmentRequests.new;
        t.requestsConfirmed += a.stats.appointmentRequests.confirmed;
        t.conversations += a.stats.conversations;
        t.emergencies += a.stats.emergencies;
      }
      if (a.health) t.handoffsOpen += a.health.counts.handoffsOpen;
      return t;
    },
    { requestsNew: 0, requestsConfirmed: 0, conversations: 0, handoffsOpen: 0, emergencies: 0, reachable: 0, total: agents.length },
  );
  return { agents, queue, totals };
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

export async function loadAppointments(opts: { day?: string; status?: RequestStatus }): Promise<{ items: FleetRequest[]; unreachable: string[] }> {
  const fleet = loadFleet();
  const unreachable: string[] = [];
  const perAgent = await Promise.all(
    fleet.map((agent) =>
      clientFor(agent)
        .appointmentRequests({ day: opts.day, status: opts.status, limit: 200 })
        .then((r) => r.items.map((x) => ({ ...x, agentId: agent.id, agentName: agent.name })))
        .catch(() => {
          unreachable.push(agent.name);
          return [] as FleetRequest[];
        }),
    ),
  );
  const items = perAgent.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, unreachable };
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
