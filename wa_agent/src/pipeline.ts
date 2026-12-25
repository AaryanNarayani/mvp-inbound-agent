import type { ClinicProfile } from "./config.ts";
import type { Store, StoredMessage } from "./conversation/store.ts";
import { Coalescer } from "./conversation/coalescer.ts";
import type { WhatsAppClient } from "./whatsapp/client.ts";
import type { InboundMessage } from "./whatsapp/types.ts";
import type { Agent, TurnResult, TurnInput } from "./agent/agent.ts";
import { toWhatsAppText, wordCount } from "./agent/format.ts";
import { localParts } from "./agent/prompt.ts";
import { log, hashId } from "./logger.ts";

export interface PipelineOptions {
  coalesceMs: number;
  coalesceMaxMs: number;
  handoffTtlMs: number;
  staffNumbers: string[];
  /** Minimum gap between two "I can only read text" replies (REQ-CONV-013). */
  unsupportedReplyGapMs?: number;
}

export interface PipelineDeps {
  store: Store;
  whatsapp: WhatsAppClient;
  agent: Pick<Agent, "runTurn">;
  profile: ClinicProfile;
  options: PipelineOptions;
  historyMessages: number;
  now?: () => number;
}

const STAFF_CMD = /^#(resume|pause|status)\s+\+?(\d{6,20})\s*$/i;

/**
 * inbound -> store -> coalesce -> agent -> send (spec §4). One instance per process.
 */
export class Pipeline {
  private readonly coalescer: Coalescer;
  private readonly now: () => number;
  private readonly deps: PipelineDeps;

  constructor(deps: PipelineDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.coalescer = new Coalescer({
      windowMs: deps.options.coalesceMs,
      maxMs: deps.options.coalesceMaxMs,
      onFlush: (waId) => this.flush(waId),
      now: this.now,
    });
  }

  /** Called by the webhook handler after the 200 has been sent. Synchronous and cheap. */
  ingest(messages: InboundMessage[]): void {
    const { store } = this.deps;
    for (const m of messages) {
      if (!store.recordInboundWamid(m.wamid)) {
        log.debug("duplicate wamid dropped", { wamid: m.wamid });
        continue;
      }
      if (m.kind === "text" && this.isStaff(m.from) && STAFF_CMD.test(m.text ?? "")) {
        void this.handleStaffCommand(m);
        continue;
      }
      store.upsertConversation(m.from, m.profileName);
      store.touchInbound(m.from, m.timestamp * 1000);
      if (m.kind === "text") {
        store.addUserMessage(m.from, m.text ?? "", { wamid: m.wamid, kind: "text", createdAt: m.timestamp * 1000 });
      } else {
        store.addUserMessage(m.from, `[patient sent a ${m.rawType} message which I cannot see]`, {
          wamid: m.wamid,
          kind: "unsupported",
          createdAt: m.timestamp * 1000,
        });
      }
      log.debug("inbound stored", { waId: hashId(m.from), kind: m.kind, rawType: m.rawType });
      this.coalescer.touch(m.from);
    }
  }

  /** §14: re-flush anything left unprocessed by a previous crash. */
  recoverOnBoot(): number {
    const pending = this.deps.store.conversationsWithPending();
    for (const waId of pending) this.coalescer.touch(waId);
    if (pending.length) log.info("recovered pending conversations", { count: pending.length });
    return pending.length;
  }

  /** Resolves when nothing is pending for the conversation (tests). */
  idle(waId: string): Promise<void> {
    return this.coalescer.idle(waId);
  }

  flushNow(waId: string): Promise<void> {
    return this.coalescer.flushNow(waId);
  }

  // ---------------------------------------------------------------------------

  private isStaff(waId: string): boolean {
    return this.deps.options.staffNumbers.includes(waId);
  }

  /** REQ-CONV-012 */
  private async handleStaffCommand(m: InboundMessage): Promise<void> {
    const { store, whatsapp } = this.deps;
    const match = STAFF_CMD.exec(m.text ?? "")!;
    const cmd = match[1]!.toLowerCase();
    const target = match[2]!;
    const conv = store.getConversation(target);
    let reply: string;
    if (!conv) {
      reply = `No conversation found for ${target}.`;
    } else if (cmd === "resume") {
      store.setMode(target, "bot");
      reply = `Resumed ${target}.`;
    } else if (cmd === "pause") {
      store.setMode(target, "human", `Paused by staff ${m.from}`);
      reply = `Paused ${target}. The bot will stay quiet until you send #resume ${target}.`;
    } else {
      reply = `${target} is in ${conv.mode} mode${conv.handoffReason ? ` (${conv.handoffReason})` : ""}.`;
    }
    log.info("staff command", { cmd, target: hashId(target), by: hashId(m.from) });
    try {
      await whatsapp.sendText(m.from, reply);
    } catch (err) {
      log.warn("staff command reply failed", { err });
    }
  }

  /** One turn for one conversation (REQ-CONV-004..010, 013, 014). */
  private async flush(waId: string): Promise<void> {
    const { store, whatsapp, profile, agent, options } = this.deps;
    const batch = store.claimPendingUserMessages(waId);
    if (batch.length === 0) return;

    const conv = store.expireHandoffIfIdle(waId, options.handoffTtlMs);
    if (!conv) return;
    if (conv.mode === "human") {
      log.info("human mode: stored without reply", { waId: hashId(waId), count: batch.length });
      return;
    }

    const textMsgs = batch.filter((m) => m.kind === "text");
    const unsupported = batch.filter((m) => m.kind === "unsupported");
    const latestWamid = batch[batch.length - 1]!.wamid;

    if (textMsgs.length === 0) {
      const gap = options.unsupportedReplyGapMs ?? 10 * 60 * 1000;
      const last = conv.lastUnsupportedReplyAt ?? 0;
      if (this.now() - last >= gap) {
        await this.send(waId, profile.unsupportedMediaReply, [{ type: "text", text: profile.unsupportedMediaReply }]);
        store.markUnsupportedReplied(waId);
      } else {
        log.debug("unsupported media: reply suppressed (rate limit)", { waId: hashId(waId) });
      }
      return;
    }

    if (latestWamid) await whatsapp.markReadAndTyping(latestWamid);

    const userText = buildUserText(textMsgs, unsupported);
    const history = store.getHistory(waId, this.deps.historyMessages, batch.map((m) => m.id));
    const input: TurnInput = {
      waId,
      profileName: conv.profileName,
      userText,
      history,
      firstTurnToday: isFirstTurnToday(history, this.now(), profile.timezone),
    };

    let result: TurnResult;
    try {
      result = await agent.runTurn(input);
    } catch (err) {
      log.error("agent turn threw; sending fallback", { waId: hashId(waId), err });
      await this.send(waId, profile.fallbackReply, [{ type: "text", text: profile.fallbackReply }]);
      return;
    }

    // Persist tool traffic and intermediate assistant turns (REQ-CONV-016); the final text is
    // persisted together with its outbound wamid below.
    const finalIndex = findFinalTextIndex(result.transcript, result.replyText);
    result.transcript.forEach((t, i) => {
      if (i === finalIndex) return;
      if (t.role === "assistant") store.addAssistantMessage(waId, t.content);
      else store.addToolResultMessage(waId, t.content);
    });

    if (result.usedFallback) store.logAgentEvent("fallback", waId);
    const reply = toWhatsAppText(result.replyText);
    log.info("turn complete", {
      waId: hashId(waId),
      burst: batch.length,
      iterations: result.usage.iterations,
      tools: result.usage.toolsCalled,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      cacheRead: result.usage.cacheReadTokens,
      cacheWrite: result.usage.cacheWriteTokens,
      latencyMs: result.usage.latencyMs,
      replyChars: reply.length,
      replyWords: wordCount(reply),
      handoff: result.effects.handoff,
      emergency: result.effects.emergency,
      usedFallback: result.usedFallback,
    });
    if (wordCount(reply) > 90) log.warn("reply is long for a receptionist", { waId: hashId(waId), words: wordCount(reply) });

    if (!reply) {
      log.info("empty reply; nothing sent", { waId: hashId(waId) });
      return;
    }
    await this.send(waId, reply, [{ type: "text", text: reply }]);
  }

  private async send(waId: string, text: string, persisted: StoredMessage["content"]): Promise<void> {
    const { store, whatsapp } = this.deps;
    try {
      const wamid = await whatsapp.sendText(waId, text);
      store.addAssistantMessage(waId, persisted, wamid);
      store.touchOutbound(waId);
    } catch (err) {
      log.error("send failed", { waId: hashId(waId), err });
    }
  }
}

/** REQ-CONV-004 and REQ-CONV-014: join the burst; note unseen media. */
export function buildUserText(textMsgs: StoredMessage[], unsupported: StoredMessage[]): string {
  const lines = textMsgs.map((m) => (typeof m.content === "string" ? m.content : "")).filter((s) => s.trim());
  if (unsupported.length) {
    const types = unsupported.map((m) => (typeof m.content === "string" ? m.content : "")).filter(Boolean);
    lines.push(types.length ? types.join("\n") : "[patient also sent media I cannot see]");
  }
  return lines.join("\n");
}

function isFirstTurnToday(history: StoredMessage[], nowMs: number, timeZone: string): boolean {
  const today = localParts(new Date(nowMs), timeZone).date;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role !== "assistant") continue;
    return localParts(new Date(m.createdAt), timeZone).date !== today;
  }
  return true;
}

function findFinalTextIndex(transcript: TurnResult["transcript"], replyText: string): number {
  for (let i = transcript.length - 1; i >= 0; i--) {
    const t = transcript[i]!;
    if (t.role !== "assistant") continue;
    const text = t.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
    if (text === replyText.trim() && !t.content.some((b) => b.type === "tool_use")) return i;
    return -1;
  }
  return -1;
}
