import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MessageSquareOff, Search } from "lucide-react";
import { loadAgentPage } from "@/lib/data";
import { getAgent } from "@/lib/fleet";
import { patientLabel } from "@/lib/format";
import { TimeAgo } from "@/components/time";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ModeBadge } from "@/components/mode-badge";
import { Thread } from "@/components/thread";
import { AppointmentsTable } from "@/components/appointments-table";
import { EmptyState } from "@/components/empty-state";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: getAgent(id)?.name ?? "Agent" };
}

type Search = { wa?: string; q?: string; mode?: "bot" | "human"; tab?: string };

export default async function AgentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params;
  const sp = await searchParams;
  const data = await loadAgentPage(id, { waId: sp.wa, mode: sp.mode, q: sp.q });
  if (!data) notFound();
  const { status, conversations, selected, requests, errors } = data;
  const base = `/agents/${id}`;
  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const merged = { ...sp, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, String(v));
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{status.agent.name}</h1>
          <p className="font-mono text-xs text-muted-foreground">
            {status.health?.displayPhoneNumber ?? status.health?.phoneNumberId ?? status.agent.baseUrl}
            {status.reachable ? "" : " · unreachable"}
          </p>
        </div>
        {status.health ? (
          <p className="text-xs text-muted-foreground">
            {status.health.model} · {status.health.provider}
          </p>
        ) : null}
      </div>

      {errors.length ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      ) : null}

      <Tabs defaultValue={sp.tab === "requests" ? "requests" : "chats"}>
        <TabsList>
          <TabsTrigger value="chats">Conversations</TabsTrigger>
          <TabsTrigger value="requests">Requests ({requests.filter((r) => r.status === "new").length} new)</TabsTrigger>
        </TabsList>

        <TabsContent value="chats" className="mt-4">
          <div className="grid min-h-[60dvh] gap-4 md:grid-cols-[18rem_1fr] md:gap-0 md:overflow-hidden md:rounded-lg md:border md:bg-card">
            <aside className={cn("flex flex-col md:border-r", selected && "hidden md:flex")}>
              <form className="flex flex-col gap-2 p-3 md:border-b" action={base}>
                <Label htmlFor="q" className="sr-only">
                  Search by name or number
                </Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input id="q" name="q" defaultValue={sp.q ?? ""} placeholder="Search name or number" className="pl-8" autoComplete="off" />
                </div>
                {sp.mode ? <input type="hidden" name="mode" value={sp.mode} /> : null}
                <div className="flex gap-1 text-xs">
                  {(["", "human", "bot"] as const).map((m) => (
                    <Link
                      key={m || "all"}
                      href={qs({ mode: (m || undefined) as Search["mode"], wa: undefined })}
                      className={cn(
                        "rounded-md px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        (sp.mode ?? "") === m ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {m === "" ? "All" : m === "human" ? "With a person" : "Bot"}
                    </Link>
                  ))}
                </div>
              </form>
              {conversations.length === 0 ? (
                <div className="p-3">
                  <EmptyState icon={MessageSquareOff} title="No conversations" hint={sp.q || sp.mode ? "Try clearing the search or filter." : "Patients who message this number will appear here."} />
                </div>
              ) : (
                <ul className="divide-y overflow-y-auto md:max-h-[60dvh]">
                  {conversations.map((c) => (
                    <li key={c.waId}>
                      <Link
                        href={qs({ wa: c.waId })}
                        aria-current={selected?.conversation.waId === c.waId ? "true" : undefined}
                        className={cn(
                          "flex flex-col gap-1 px-3 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          selected?.conversation.waId === c.waId && "bg-accent/60",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium">{patientLabel(c)}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            <TimeAgo iso={c.lastInboundAt ?? c.lastOutboundAt} />
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs text-muted-foreground">{c.lastMessagePreview ?? "—"}</span>
                          <span className="flex shrink-0 items-center gap-1">
                            {c.unansweredCount > 0 ? (
                              <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground tabular-nums" aria-label={`${c.unansweredCount} unanswered`}>
                                {c.unansweredCount}
                              </span>
                            ) : null}
                            <ModeBadge mode={c.mode} emergency={c.emergency} className="h-5 px-1.5 text-[10px]" />
                          </span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
            <section className={cn("flex min-h-[60dvh] flex-col rounded-lg border bg-card md:rounded-none md:border-0", !selected && "hidden md:flex")}>
              {selected ? (
                <>
                  <Link href={qs({ wa: undefined })} className="flex items-center gap-1 px-4 pt-3 text-sm text-muted-foreground md:hidden">
                    <ArrowLeft className="size-4" aria-hidden /> All conversations
                  </Link>
                  <Thread agentId={id} conversation={selected.conversation} messages={selected.messages} />
                </>
              ) : (
                <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">Select a conversation to read it.</div>
              )}
            </section>
          </div>
        </TabsContent>

        <TabsContent value="requests" className="mt-4">
          <AppointmentsTable items={requests.map((r) => ({ ...r, agentId: id, agentName: status.agent.name }))} showAgent={false} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
