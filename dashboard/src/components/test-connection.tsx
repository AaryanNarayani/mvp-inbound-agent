"use client";

import { useState, useTransition } from "react";
import { testAgentConnection } from "@/lib/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function TestConnection({ agentId }: { agentId: string }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await testAgentConnection(agentId);
            if (!r.ok) setResult({ ok: false, text: r.error });
            else setResult({ ok: r.data.reachable, text: `${r.data.detail} (${r.data.latencyMs} ms)` });
          })
        }
      >
        {pending ? "Testing…" : "Test connection"}
      </Button>
      {result ? (
        <p role="status" className={cn("text-xs", result.ok ? "text-success" : "text-destructive")}>
          {result.text}
        </p>
      ) : null}
    </div>
  );
}
