import { loadFleet } from "@/lib/fleet";
import { clientFor } from "@/lib/data";

export const dynamic = "force-dynamic";

// DB-060: one multiplexed SSE stream for the browser; the agent tokens never leave the server.
export async function GET(request: Request) {
  const fleet = loadFleet();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const abort = new AbortController();
      let open = true;
      const send = (frame: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          open = false;
        }
      };
      send(`event: dashboard\ndata: ${JSON.stringify({ agents: fleet.map((a) => a.id) })}\n\n`);

      const pump = async (agent: (typeof fleet)[number]) => {
        let backoff = 2000;
        while (open && !abort.signal.aborted) {
          try {
            const res = await clientFor(agent).events(abort.signal);
            backoff = 2000;
            send(`event: agent_connected\ndata: ${JSON.stringify({ agentId: agent.id })}\n\n`);
            const reader = res.body!.getReader();
            let buffer = "";
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              let idx: number;
              while ((idx = buffer.indexOf("\n\n")) >= 0) {
                const frame = buffer.slice(0, idx);
                buffer = buffer.slice(idx + 2);
                if (frame.startsWith(":")) continue; // keepalive comment
                send(frame + "\n\n");
              }
            }
          } catch {
            // fall through to retry
          }
          if (!open || abort.signal.aborted) break;
          send(`event: agent_disconnected\ndata: ${JSON.stringify({ agentId: agent.id })}\n\n`);
          await new Promise((r) => setTimeout(r, backoff));
          backoff = Math.min(backoff * 2, 30_000);
        }
      };

      for (const agent of fleet) void pump(agent);
      const ping = setInterval(() => send(": ping\n\n"), 15_000);
      request.signal.addEventListener("abort", () => {
        open = false;
        clearInterval(ping);
        abort.abort();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
