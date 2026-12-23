import type Anthropic from "@anthropic-ai/sdk";
import type { ClinicProfile } from "../config.ts";
import type { Store } from "../conversation/store.ts";
import type { StaffNotifier } from "../notify.ts";
import { log, hashId } from "../logger.ts";

/** Side effects a turn can have, surfaced to the pipeline (spec §6). */
export interface ToolEffects {
  handoff: boolean;
  emergency: boolean;
  appointmentRequestIds: number[];
}

export function emptyEffects(): ToolEffects {
  return { handoff: false, emergency: false, appointmentRequestIds: [] };
}

export interface ToolContext {
  waId: string;
  profileName?: string | null;
  profile: ClinicProfile;
  store: Store;
  notifier: StaffNotifier;
  effects: ToolEffects;
}

/** REQ-LLM-005: every tool is strict with additionalProperties: false. */
export const TOOL_DEFINITIONS: Anthropic.Beta.BetaTool[] = [
  {
    name: "create_appointment_request",
    description:
      "Record a request for an appointment so the front-desk team can confirm it. Use once you know the patient's name, what the visit is for, and when suits them. This does not book anything; the team confirms by WhatsApp or phone.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["patientName", "reason", "preferredWindow", "callbackNumber", "notes"],
      properties: {
        patientName: { type: "string", description: "Patient's name as they gave it." },
        reason: { type: "string", description: "Reason for the visit in the patient's own words." },
        preferredWindow: { type: "string", description: "Preferred day and time window, e.g. 'tomorrow morning' or 'Friday after 5pm'." },
        callbackNumber: { type: ["string", "null"], description: "A different phone number to call back on, if the patient gave one. Otherwise null." },
        notes: { type: ["string", "null"], description: "Anything else useful for the team, e.g. preferred clinician. Otherwise null." },
      },
    },
  },
  {
    name: "request_human_handoff",
    description:
      "Hand this conversation to a human team member and stop replying automatically. Use when the patient needs a person: complaints, results, billing, prescriptions, anything personal to their record, questions not covered by what you know, or when they ask for a person.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["reason", "urgency"],
      properties: {
        reason: { type: "string", description: "One line on why a human is needed." },
        urgency: { type: "string", enum: ["low", "normal", "high"] },
      },
    },
  },
  {
    name: "flag_emergency",
    description:
      "Flag a possible medical emergency. Alerts the team immediately and hands the conversation to them. Call this before replying whenever a message could describe an emergency.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["summary"],
      properties: {
        summary: { type: "string", description: "One line describing what the patient reported." },
      },
    },
  },
];

export interface ToolExecution {
  content: string;
  isError?: boolean;
}

/** Executes one tool call. Never throws; errors come back as is_error tool results. */
export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolExecution> {
  const input = (rawInput ?? {}) as Record<string, unknown>;
  try {
    switch (name) {
      case "create_appointment_request":
        return await createAppointmentRequest(input, ctx);
      case "request_human_handoff":
        return await requestHumanHandoff(input, ctx);
      case "flag_emergency":
        return await flagEmergency(input, ctx);
      default:
        return { content: `Unknown tool: ${name}`, isError: true };
    }
  } catch (err) {
    log.error("tool execution failed", { tool: name, err });
    return { content: `Tool failed: ${(err as Error).message}`, isError: true };
  }
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

async function createAppointmentRequest(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolExecution> {
  const patientName = str(input.patientName);
  const reason = str(input.reason);
  const preferredWindow = str(input.preferredWindow);
  if (!patientName || !reason || !preferredWindow) {
    return { content: "Missing patientName, reason or preferredWindow. Ask the patient for what is missing.", isError: true };
  }
  const id = ctx.store.createAppointmentRequest({
    waId: ctx.waId,
    patientName,
    reason,
    preferredWindow,
    callbackNumber: str(input.callbackNumber) || null,
    notes: str(input.notes) || null,
  });
  ctx.effects.appointmentRequestIds.push(id);
  log.info("appointment request recorded", { waId: hashId(ctx.waId), requestId: id });
  await ctx.notifier.notify({
    type: "appointment_request",
    waId: ctx.waId,
    profileName: ctx.profileName ?? null,
    urgency: "normal",
    reason: `${patientName}: ${reason} (${preferredWindow})`,
    lastMessages: ctx.store.recentTranscript(ctx.waId, 5),
    at: new Date().toISOString(),
  });
  return {
    content: JSON.stringify({
      requestId: id,
      message: "Recorded. Tell the patient the team will confirm the time by WhatsApp or phone. Do not promise a specific slot.",
    }),
  };
}

async function requestHumanHandoff(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolExecution> {
  const reason = str(input.reason) || "Patient needs a person";
  const urgency = (["low", "normal", "high"] as const).includes(input.urgency as never) ? (input.urgency as "low" | "normal" | "high") : "normal";
  ctx.store.setMode(ctx.waId, "human", reason);
  ctx.effects.handoff = true;
  log.info("handoff to human", { waId: hashId(ctx.waId), urgency });
  await ctx.notifier.notify({
    type: "handoff",
    waId: ctx.waId,
    profileName: ctx.profileName ?? null,
    urgency,
    reason,
    lastMessages: ctx.store.recentTranscript(ctx.waId, 5),
    at: new Date().toISOString(),
  });
  return {
    content: JSON.stringify({
      ok: true,
      message: "Handed off. Reply with one short line that says what you are passing to the team and that someone will reply here shortly, then stop.",
    }),
  };
}

async function flagEmergency(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolExecution> {
  const summary = str(input.summary) || "Possible emergency reported";
  ctx.store.setMode(ctx.waId, "human", `EMERGENCY: ${summary}`, true);
  ctx.effects.handoff = true;
  ctx.effects.emergency = true;
  log.warn("emergency flagged", { waId: hashId(ctx.waId) });
  await ctx.notifier.notify({
    type: "emergency",
    waId: ctx.waId,
    profileName: ctx.profileName ?? null,
    urgency: "high",
    reason: summary,
    lastMessages: ctx.store.recentTranscript(ctx.waId, 5),
    at: new Date().toISOString(),
  });
  return {
    content: JSON.stringify({
      ok: true,
      emergencyReply: ctx.profile.emergencyReply,
      message: "Team alerted. Reply with emergencyReply verbatim and nothing else.",
    }),
  };
}
