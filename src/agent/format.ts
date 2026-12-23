import { WHATSAPP_TEXT_LIMIT } from "../whatsapp/client.ts";

/**
 * Convert model output into WhatsApp-safe text (REQ-TONE-003, REQ-OUT-005).
 * WhatsApp renders *bold*, _italic_, ~strike~ and ```mono```; it does not render
 * Markdown headings, numbered/dash lists, tables or links.
 */
export function toWhatsAppText(input: string): string {
  let t = input.replace(/\r\n/g, "\n");

  // Code fences: keep the content, drop the fences.
  t = t.replace(/```[a-zA-Z0-9]*\n?([\s\S]*?)```/g, "$1");

  // Headings -> bold line.
  t = t.replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, "*$1*");

  // **bold** / __bold__ -> *bold*; keep single *x* and _x_ as-is.
  t = t.replace(/\*\*(.+?)\*\*/g, "*$1*");
  t = t.replace(/__(.+?)__/g, "*$1*");

  // Markdown links [text](url) -> text (url)
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)");

  // List markers: "- ", "* ", "+ ", "1. ", "1) " -> "• "
  t = t.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, "• ");

  // Inline code backticks
  t = t.replace(/`([^`]+)`/g, "$1");

  // Tables: drop separator rows (with their newline), turn pipes into spaces.
  t = t.replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*\n?/gm, "");
  t = t.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_m, inner: string) => inner.split("|").map((c) => c.trim()).join("  "));

  // Collapse whitespace.
  t = t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  return clampLength(t, WHATSAPP_TEXT_LIMIT);
}

/** Hard cap with an ellipsis, cutting at the last sentence end or whitespace if possible. */
export function clampLength(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("\n"));
  if (sentence > max * 0.6) return head.slice(0, sentence + 1).trimEnd() + "…";
  const space = head.lastIndexOf(" ");
  return (space > max * 0.6 ? head.slice(0, space) : head).trimEnd() + "…";
}

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}
