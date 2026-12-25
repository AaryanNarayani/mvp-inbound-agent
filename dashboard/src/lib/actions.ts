"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { AgentError } from "./agent-client";
import { clientFor, agentStatus, invalidateAgentStatus } from "./data";
import { getAgent } from "./fleet";
import { dashboardPassword, sessionSecret } from "./env";
import { passwordMatches, SESSION_COOKIE, SESSION_TTL_SEC, signSession } from "./session";
import type { ConversationMode, RequestStatus } from "./types";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string; status?: number };

function actor(): string {
  return process.env.DASHBOARD_ACTOR || "dashboard";
}

function fail(err: unknown): ActionResult<never> {
  if (err instanceof AgentError) return { ok: false, error: err.message, status: err.status };
  return { ok: false, error: err instanceof Error ? err.message : "Unexpected error" };
}

// ---- auth ----

export async function login(_prev: { error: string } | undefined, formData: FormData): Promise<{ error: string }> {
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "/");
  if (!passwordMatches(password, dashboardPassword())) {
    return { error: "That password is not right." };
  }
  const token = await signSession({ user: actor(), exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC }, sessionSecret());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SEC,
  });
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

// ---- agent mutations (tokens stay on the server, SYS-021) ----

export async function setConversationMode(agentId: string, waId: string, mode: ConversationMode): Promise<ActionResult> {
  const agent = getAgent(agentId);
  if (!agent) return { ok: false, error: "Unknown agent" };
  try {
    await clientFor(agent).setMode(waId, { mode, by: actor(), reason: mode === "human" ? "Paused from dashboard" : undefined });
    invalidateAgentStatus(agentId);
    revalidatePath("/");
    revalidatePath(`/agents/${agentId}`);
    return { ok: true, data: undefined };
  } catch (err) {
    return fail(err);
  }
}

export async function sendStaffReply(agentId: string, waId: string, text: string): Promise<ActionResult> {
  const agent = getAgent(agentId);
  if (!agent) return { ok: false, error: "Unknown agent" };
  const body = text.trim();
  if (!body) return { ok: false, error: "Type a message first." };
  try {
    await clientFor(agent).sendMessage(waId, { text: body, by: actor() });
    revalidatePath(`/agents/${agentId}`);
    return { ok: true, data: undefined };
  } catch (err) {
    return fail(err);
  }
}

export async function setAppointmentStatus(agentId: string, id: number, status: RequestStatus): Promise<ActionResult> {
  const agent = getAgent(agentId);
  if (!agent) return { ok: false, error: "Unknown agent" };
  try {
    await clientFor(agent).setRequestStatus(id, { status, by: actor() });
    invalidateAgentStatus(agentId);
    revalidatePath("/");
    revalidatePath("/appointments");
    revalidatePath(`/agents/${agentId}`);
    return { ok: true, data: undefined };
  } catch (err) {
    return fail(err);
  }
}

export async function testAgentConnection(agentId: string): Promise<ActionResult<{ reachable: boolean; detail: string; latencyMs: number }>> {
  const agent = getAgent(agentId);
  if (!agent) return { ok: false, error: "Unknown agent" };
  const t0 = Date.now();
  const s = await agentStatus(agent);
  const latencyMs = Date.now() - t0;
  return {
    ok: true,
    data: {
      reachable: s.reachable,
      latencyMs,
      detail: s.reachable ? `${s.health?.name} on ${s.health?.model} via ${s.health?.provider}, up ${s.health?.uptimeSec}s` : s.error ?? "unreachable",
    },
  };
}
