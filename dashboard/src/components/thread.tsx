"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarPlus, Pause, Play, Siren, UserRound } from "lucide-react";
import { sendStaffReply, setConversationMode } from "@/lib/actions";
import type { ConversationSummary, Message } from "@/lib/types";
import { formatDayLabel, formatPhone, patientLabel } from "@/lib/format";
import { LocalTime, useClock } from "@/components/time";
import { Avatar } from "@/components/avatar";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ModeBadge } from "@/components/mode-badge";

const WINDOW_MS = 24 * 3600_000;

function toolChip(name: string, input: unknown): { icon: typeof CalendarPlus; text: string; tone: string } {
  const i = (input ?? {}) as Record<string, unknown>;
  if (name === "create_appointment_request")
    return { icon: CalendarPlus, tone: "bg-accent text-accent-foreground", text: `Appointment request recorded · ${String(i.patientName ?? "patient")}, ${String(i.preferredWindow ?? "")}`.replace(/, $/, "") };
  if (name === "request_human_handoff") return { icon: UserRound, tone: "bg-warning/15 text-warning-foreground dark:text-warning", text: `Handed off · ${String(i.reason ?? "")}` };
  if (name === "flag_emergency") return { icon: Siren, tone: "bg-destructive/10 text-destructive", text: `Emergency flagged · ${String(i.summary ?? "")}` };
  return { icon: CalendarPlus, tone: "bg-muted text-muted-foreground", text: name };
}

type Row = { type: "day"; key: string; label: string } | { type: "msg"; key: string; m: Message; first: boolean; last: boolean } | { type: "tool"; key: string; m: Message };

/** Group consecutive bubbles from the same sender within 5 minutes; insert day separators. */
function buildRows(messages: Message[]): Row[] {
  const rows: Row[] = [];
  let lastDay = "";
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    const day = m.createdAt.slice(0, 10);
    if (day !== lastDay) {
      rows.push({ type: "day", key: `day:${day}`, label: formatDayLabel(m.createdAt) });
      lastDay = day;
    }
    if (m.kind === "tool" || (m.toolCalls && m.toolCalls.length)) {
      rows.push({ type: "tool", key: `t:${m.id}`, m });
      continue;
    }
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const near = (a?: Message, b?: Message) => !!a && !!b && a.role === b.role && a.kind !== "tool" && !(a.toolCalls?.length) && Math.abs(new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) < 5 * 60_000 && a.createdAt.slice(0, 10) === b.createdAt.slice(0, 10);
    rows.push({ type: "msg", key: `m:${m.id}`, m, first: !near(prev, m), last: !near(m, next) });
  }
  return rows;
}

export function Thread({ agentId, conversation, messages }: { agentId: string; conversation: ConversationSummary; messages: Message[] }) {
  const [text, setText] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [modePending, startMode] = useTransition();
  const scroller = useRef<HTMLOListElement>(null);
  const rows = useMemo(() => buildRows(messages), [messages]);

  const now = useClock();
  const lastInbound = conversation.lastInboundAt ? new Date(conversation.lastInboundAt).getTime() : 0;
  const windowOpen = now - lastInbound < WINDOW_MS;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const toggleMode = () => {
    const next = conversation.mode === "human" ? "bot" : "human";
    startMode(async () => {
      const r = await setConversationMode(agentId, conversation.waId, next);
      if (r.ok) toast.success(next === "bot" ? "Bot resumed" : "Bot paused. This chat is yours now.");
      else toast.error(r.error);
    });
  };

  const send = () => {
    if (!text.trim() || pending || !windowOpen) return;
    setReplyError(null);
    start(async () => {
      const r = await sendStaffReply(agentId, conversation.waId, text);
      if (r.ok) {
        setText("");
        toast.success("Sent to the patient");
      } else if (r.status === 409) {
        setReplyError("WhatsApp's 24-hour window has closed: the patient has to message first, or you need an approved template.");
      } else {
        setReplyError(r.error);
      }
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-3 py-2 sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={conversation.profileName} tone={conversation.emergency ? "destructive" : conversation.mode === "human" ? "warning" : "default"} />
          <div className="min-w-0">
            <p className="truncate font-medium leading-tight">{patientLabel(conversation)}</p>
            <p className="font-mono text-xs text-muted-foreground">{formatPhone(conversation.waId)}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ModeBadge mode={conversation.mode} emergency={conversation.emergency} className="hidden sm:inline-flex" />
          <Button size="sm" variant="outline" onClick={toggleMode} disabled={modePending} aria-busy={modePending}>
            {conversation.mode === "human" ? <Play aria-hidden /> : <Pause aria-hidden />}
            <span className="hidden sm:inline">{conversation.mode === "human" ? "Resume bot" : "Pause bot"}</span>
            <span className="sm:hidden">{conversation.mode === "human" ? "Resume" : "Pause"}</span>
          </Button>
        </div>
      </div>
      {conversation.handoffReason ? (
        <p className={cn("flex items-center gap-2 border-b px-4 py-2 text-sm", conversation.emergency ? "bg-destructive/10 text-destructive" : "bg-warning/10")}>
          {conversation.emergency ? <Siren className="size-4 shrink-0" aria-hidden /> : <UserRound className="size-4 shrink-0" aria-hidden />}
          <span className="min-w-0 truncate">
            <span className="font-medium">{conversation.emergency ? "Emergency" : "Handed off"}:</span> {conversation.handoffReason.replace(/^EMERGENCY:\s*/i, "")}
          </span>
        </p>
      ) : null}

      <ol ref={scroller} className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-3 sm:px-4 sm:py-4" aria-label="Messages">
        {messages.length === 0 ? <li className="text-sm text-muted-foreground">No messages yet.</li> : null}
        {rows.map((row) => {
          if (row.type === "day") {
            return (
              <li key={row.key} className="my-2 flex items-center gap-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground" aria-label={row.label}>
                <span className="h-px flex-1 bg-border" aria-hidden />
                {row.label}
                <span className="h-px flex-1 bg-border" aria-hidden />
              </li>
            );
          }
          if (row.type === "tool") {
            const chips = (row.m.toolCalls ?? []).map((t) => toolChip(t.name, t.input));
            return (
              <li key={row.key} className="my-1 flex flex-col items-center gap-1">
                {chips.map((c, i) => (
                  <span key={i} className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs", c.tone)}>
                    <c.icon className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{c.text}</span>
                  </span>
                ))}
              </li>
            );
          }
          const { m, first, last } = row;
          const mine = m.role === "assistant";
          return (
            <li key={row.key} className={cn("flex max-w-[85%] flex-col", mine ? "items-end self-end" : "items-start self-start", first && "mt-2")}>
              <div
                className={cn(
                  "rounded-2xl px-3 py-2 text-sm leading-relaxed",
                  mine ? "bg-primary text-primary-foreground" : "bg-muted",
                  mine ? (first ? "rounded-tr-md" : "rounded-tr-md rounded-br-md") : first ? "rounded-tl-md" : "rounded-tl-md rounded-bl-md",
                  !last && (mine ? "rounded-br-md" : "rounded-bl-md"),
                )}
              >
                {m.kind === "unsupported" ? <span className="italic opacity-80">Media the agent could not read</span> : m.text}
              </div>
              {last ? (
                <span className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                  {mine ? "Clinic · " : ""}
                  <LocalTime iso={m.createdAt} timeOnly />
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>

      <form
        className="flex shrink-0 flex-col gap-2 border-t px-3 py-2 sm:px-4 sm:py-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <Label htmlFor="reply" className="sr-only">
          Reply as the clinic
        </Label>
        <div className="flex items-end gap-2">
          <textarea
            id="reply"
            value={text}
            rows={1}
            disabled={!windowOpen}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                send();
              }
            }}
            placeholder={
              !windowOpen
                ? "Replies are closed until the patient messages again"
                : conversation.mode === "human"
                  ? "Reply as the clinic…"
                  : "Type to reply as the clinic (the bot stays on)"
            }
            autoComplete="off"
            aria-invalid={replyError ? true : undefined}
            aria-describedby={replyError ? "reply-error" : "reply-hint"}
            className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-input/30"
          />
          <Button type="submit" disabled={pending || !text.trim() || !windowOpen} aria-busy={pending}>
            {pending ? "Sending…" : "Send"}
          </Button>
        </div>
        {replyError ? (
          <p id="reply-error" role="alert" className="text-sm text-destructive">
            {replyError}
          </p>
        ) : (
          <p id="reply-hint" className="hidden text-xs text-muted-foreground sm:block">
            {windowOpen ? (
              <>
                <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">⌘</kbd>/<kbd className="rounded border bg-muted px-1 font-mono text-[10px]">Ctrl</kbd> + <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">Enter</kbd> to send
              </>
            ) : (
              "WhatsApp only allows free-text replies within 24 hours of the patient's last message. After that you need an approved template."
            )}
          </p>
        )}
      </form>
    </div>
  );
}
