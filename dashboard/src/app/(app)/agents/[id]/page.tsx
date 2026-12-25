import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MessageSquareOff, Search } from "lucide-react";
import { loadAgentPage } from "@/lib/data";
import { getAgent } from "@/lib/fleet";
import { formatDisplayPhone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/page-header";
import { ConversationList } from "@/components/conversation-list";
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
  const h = status.health;
  const phone = h?.displayPhoneNumber ? formatDisplayPhone(h.displayPhoneNumber) : h?.phoneNumberId ?? status.agent.baseUrl;
  const newCount = requests.filter((r) => r.status === "new").length;

  return (
    <div className="flex flex-col gap-4">
      <div className={cn("flex flex-col gap-4", selected && "hidden md:flex")}>
      <PageHeader
        title={status.agent.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono">{phone}</span>
            <span className="inline-flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", status.reachable ? "bg-success" : "bg-destructive")} aria-hidden />
              {status.reachable ? "Online" : "Unreachable"}
            </span>
            {h ? (
              <>
                <span aria-hidden className="hidden sm:inline">·</span>
                <span className="hidden truncate sm:inline">
                  {h.model} · {h.provider.replace(/\s*\(.*\)$/, "")}
                </span>
              </>
            ) : null}
          </span>
        }
      />

      {errors.length ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      ) : null}
      </div>

      <Tabs defaultValue={sp.tab === "requests" ? "requests" : "chats"}>
        <TabsList className={cn(selected && "hidden md:inline-flex")}>
          <TabsTrigger value="chats">Conversations</TabsTrigger>
          <TabsTrigger value="requests">
            Requests
            {newCount ? <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold tabular-nums text-primary-foreground">{newCount}</span> : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="chats" className="mt-4">
          <div className="grid min-h-[62dvh] min-w-0 gap-4 md:grid-cols-[20rem_1fr] md:gap-0 md:overflow-hidden md:rounded-lg md:border md:bg-card">
            <aside className={cn("flex min-w-0 flex-col md:border-r", selected && "hidden md:flex")}>
              <form className="sticky top-12 z-10 -mx-4 flex flex-col gap-2 bg-background/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-b md:bg-transparent md:p-3 md:backdrop-blur-none" action={base}>
                <Label htmlFor="q" className="sr-only">
                  Search by name or number
                </Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input id="q" name="q" type="search" defaultValue={sp.q ?? ""} placeholder="Search name or number" className="pl-8" autoComplete="off" />
                </div>
                {sp.mode ? <input type="hidden" name="mode" value={sp.mode} /> : null}
                <div className="flex gap-1 text-xs" role="group" aria-label="Filter by mode">
                  {(["", "human", "bot"] as const).map((m) => (
                    <Link
                      key={m || "all"}
                      href={qs({ mode: (m || undefined) as Search["mode"], wa: undefined })}
                      aria-current={(sp.mode ?? "") === m ? "true" : undefined}
                      className={cn(
                        "rounded-md px-2.5 py-1.5 font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        (sp.mode ?? "") === m ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {m === "" ? "All" : m === "human" ? "With a person" : "Bot"}
                    </Link>
                  ))}
                </div>
              </form>
              {conversations.length === 0 ? (
                <div className="p-3">
                  <EmptyState icon={MessageSquareOff} title="No conversations" hint={sp.q || sp.mode ? "Clear the search or filter to see everything." : "Patients who message this number will appear here."} />
                </div>
              ) : (
                <ConversationList items={conversations} selectedWaId={selected?.conversation.waId} hrefFor={(waId) => qs({ wa: waId })} />
              )}
            </aside>
            <section
              className={cn(
                "flex min-h-[62dvh] min-w-0 flex-col bg-card md:rounded-none md:border-0",
                selected ? "fixed inset-x-0 top-12 z-10 min-h-0 md:static md:z-auto md:min-h-[62dvh]" : "hidden rounded-lg border md:flex",
              )}
              style={selected ? { bottom: "calc(3.5rem + env(safe-area-inset-bottom))" } : undefined}
            >
              {selected ? (
                <>
                  <Link href={qs({ wa: undefined })} className="flex h-10 shrink-0 items-center gap-1 border-b px-3 text-sm text-muted-foreground md:hidden">
                    <ArrowLeft className="size-4" aria-hidden /> All conversations
                  </Link>
                  <Thread agentId={id} conversation={selected.conversation} messages={selected.messages} />
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center">
                  <p className="text-sm font-medium">Pick a conversation</p>
                  <p className="text-sm text-muted-foreground">Read the thread, pause the bot, or reply as the clinic.</p>
                </div>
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
