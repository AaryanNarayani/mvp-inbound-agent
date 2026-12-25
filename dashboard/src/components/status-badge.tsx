import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { RequestStatus } from "@/lib/types";

const LABEL: Record<RequestStatus, string> = { new: "New", confirmed: "Confirmed", cancelled: "Cancelled", no_show: "No-show" };

export function StatusBadge({ status, className }: { status: RequestStatus; className?: string }) {
  const style =
    status === "new"
      ? "bg-accent text-accent-foreground border-transparent"
      : status === "confirmed"
        ? "bg-success/15 text-success border-transparent dark:bg-success/20"
        : "text-muted-foreground";
  return (
    <Badge variant={status === "new" || status === "confirmed" ? "default" : "outline"} className={cn(style, className)}>
      {LABEL[status]}
    </Badge>
  );
}
