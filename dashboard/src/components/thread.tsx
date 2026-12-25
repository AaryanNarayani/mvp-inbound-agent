"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Bot, Pause, Play, User, Wrench } from "lucide-react";
import { sendStaffReply, setConversationMode } from "@/lib/actions";
import type { ConversationSummary, Message } from "@/lib/types";
import { formatPhone, patientLabel } from "@/lib/format";
import { LocalTime } from "@/components/time";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModeBadge } from "@/components/mode-badge";

function describeTool(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (name === "create_appointment_request") return `Recorded appointment request for ${String(i.patientName ?? "patient")} (${String(i.preferredWindow ?? "")})`;
  if (name === "request_human_handoff") return `Handed off: ${String(i.reason ?? "")}`;
  if (name === "flag_emergency") return `Emergency flagged: ${String(i.summary ?? "")}`;
  return `${name}`;
}

export function Thread({ agentId, conversation, messages }: { agentId: string; conversation: ConversationSummary; messages: Message[] }) {
  const [text, setText] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [modePending, startMode] = useTransition();
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const toggleMode = () => {
    const next = conversation.mode === "human" ? "bot" : "human";
    startMode(async () => {
      const r = await setConversationMode(agentId, conversation.waId, next);
      if (r.ok) toast.success(next === "bot" ? "Bot resumed" : "Paused; you own this chat now");
      else toast.error(r.error);
    });
  };

  const send = () => {
    setReplyError(null);
    start(async () => {
      const r = await sendStaffReply(agentId, conversation.waId, text);
      if (r.ok) {
        setText("");
        toast.success("Sent");
      } else if (r.status === 409) {
        setReplyError("Outside WhatsApp's 24-hour window: the patient has to message first, or a template is needed.");
      } else {
        setReplyError(r.error);
      }
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{patientLabel(conversation)}</p>
          <p className="font-mono text-xs text-muted-foreground">{formatPhone(conversation.waId)}</p>
        </div>
        <div className="flex items-center gap-2">
          <ModeBadge mode={conversation.mode} emergency={conversation.emergency} />
          <Button size="sm" variant="outline" onClick={toggleMode} disabled={modePending}>
            {conversation.mode === "human" ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
            {conversation.mode === "human" ? "Resume bot" : "Pause bot"}
          </Button>
        </div>
      </div>
      {conversation.handoffReason ? (
        <p className="border-b bg-warning/10 px-4 py-2 text-sm">
          <span className="font-medium">Handed off:</span> {conversation.handoffReason}
        </p>
      ) : null}

      <ol className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? <li className="text-sm text-muted-foreground">No messages yet.</li> : null}
        {messages.map((m) => {
          if (m.kind === "tool" || (m.toolCalls && m.toolCalls.length)) {
            return (
              <li key={m.id} className="flex items-center gap-2 self-center rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
                <Wrench className="size-3" aria-hidden />
                {(m.toolCalls ?? []).map((t) => describeTool(t.name, t.input)).join("; ") || "Tool call"}
              </li>
            );
          }
          const mine = m.role === "assistant";
          return (
            <li key={m.id} className={cn("flex max-w-[85%] flex-col gap-1", mine ? "self-end items-end" : "self-start items-start")}>
              <div className={cn("rounded-2xl px-3 py-2 text-sm", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted")}>
                {m.kind === "unsupported" ? <span className="italic opacity-80">Media the agent could not read</span> : m.text}
              </div>
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                {mine ? <Bot className="size-3" aria-hidden /> : <User className="size-3" aria-hidden />}
                <LocalTime iso={m.createdAt} />
              </span>
            </li>
          );
        })}
        <div ref={bottom} />
      </ol>

      <form
        className="flex flex-col gap-2 border-t px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <Label htmlFor="reply" className="sr-only">
          Reply as the clinic
        </Label>
        <div className="flex gap-2">
          <Input
            id="reply"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={conversation.mode === "human" ? "Reply as the clinic…" : "Pause the bot to reply yourself, or type to send anyway"}
            autoComplete="off"
            aria-invalid={replyError ? true : undefined}
            aria-describedby={replyError ? "reply-error" : undefined}
          />
          <Button type="submit" disabled={pending || !text.trim()}>
            {pending ? "Sending…" : "Send"}
          </Button>
        </div>
        {replyError ? (
          <p id="reply-error" role="alert" className="text-sm text-destructive">
            {replyError}
          </p>
        ) : null}
      </form>
    </div>
  );
}
