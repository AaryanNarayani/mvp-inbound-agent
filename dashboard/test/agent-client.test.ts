import { describe, expect, it } from "vitest";
import { AgentClient, AgentError } from "@/lib/agent-client";

const agent = { id: "a", name: "A", baseUrl: "http://agent.test", token: "tok" };

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): typeof fetch {
  return ((url: string | URL | Request, init?: RequestInit) => handler(String(url), init ?? {})) as typeof fetch;
}

describe("AgentClient", () => {
  it("sends the bearer token and parses JSON", async () => {
    let seen: RequestInit | undefined;
    const client = new AgentClient(agent, {
      fetchImpl: fakeFetch((url, init) => {
        seen = init;
        expect(url).toBe("http://agent.test/api/stats?day=2026-12-25");
        return new Response(JSON.stringify({ day: "2026-12-25", conversations: 3 }), { status: 200 });
      }),
    });
    const s = await client.stats("2026-12-25");
    expect(s.conversations).toBe(3);
    expect((seen!.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("maps API errors to AgentError with code and status", async () => {
    const client = new AgentClient(agent, {
      fetchImpl: fakeFetch(() => new Response(JSON.stringify({ error: { code: "outside_window", message: "24h" } }), { status: 409 })),
    });
    await expect(client.sendMessage("1", { text: "x", by: "me" })).rejects.toMatchObject({ status: 409, code: "outside_window" });
  });

  it("times out and reports unreachable", async () => {
    const client = new AgentClient(agent, {
      timeoutMs: 30,
      fetchImpl: fakeFetch((_url, init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))),
    });
    const err = await client.health().catch((e) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect(err.code).toBe("timeout");
    expect(err.unreachable).toBe(true);
  });

  it("treats 503 as unreachable", async () => {
    const client = new AgentClient(agent, { fetchImpl: fakeFetch(() => new Response("", { status: 503 })) });
    const err = await client.health().catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.unreachable).toBe(true);
  });
});
