import { readFileSync, existsSync } from "node:fs";
import { z } from "zod";

// DB-010: fleet registry from FLEET_JSON or ./fleet.json, validated at boot.

export const AgentConfigSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]+$/, "id must be lowercase letters, digits or dashes"),
  name: z.string().min(1),
  baseUrl: z.string().url().transform((u) => u.replace(/\/$/, "")),
  token: z.string().min(1),
});

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export const FleetSchema = z
  .array(AgentConfigSchema)
  .min(1, "fleet must contain at least one agent")
  .superRefine((agents, ctx) => {
    const seen = new Set<string>();
    agents.forEach((a, i) => {
      if (seen.has(a.id)) ctx.addIssue({ code: "custom", message: `duplicate agent id "${a.id}"`, path: [i, "id"] });
      seen.add(a.id);
    });
  });

export function parseFleet(raw: string, source = "FLEET_JSON"): AgentConfig[] {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`${source} is not valid JSON`);
  }
  const result = FleetSchema.safeParse(json);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`${source} is invalid:\n${lines.join("\n")}`);
  }
  return result.data;
}

let cached: AgentConfig[] | null = null;

/** Load once per process. Throws with a readable message when misconfigured. */
export function loadFleet(env: NodeJS.ProcessEnv = process.env, filePath = "fleet.json"): AgentConfig[] {
  if (cached) return cached;
  if (env.FLEET_JSON) {
    cached = parseFleet(env.FLEET_JSON, "FLEET_JSON");
  } else if (existsSync(/*turbopackIgnore: true*/ filePath)) {
    cached = parseFleet(readFileSync(/*turbopackIgnore: true*/ filePath, "utf8"), filePath);
  } else {
    throw new Error("No fleet configured: set FLEET_JSON or create fleet.json (see .env.example)");
  }
  return cached;
}

export function resetFleetCache(): void {
  cached = null;
}

export function getAgent(id: string): AgentConfig | undefined {
  return loadFleet().find((a) => a.id === id);
}

/** What the browser is allowed to see about an agent: never the token. */
export function publicAgent(a: AgentConfig): { id: string; name: string; baseUrl: string } {
  return { id: a.id, name: a.name, baseUrl: a.baseUrl };
}
