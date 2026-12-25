import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { RequestStatus } from "@/lib/types";

const LABEL: Record<RequestStatus, string> = { new: "New", confirmed: "Confirmed", cancelled: "Cancelled", no_show: "No-show" };

const STYLE: Record<RequestStatus, string> = {
  new: "bg-accent text-accent-foreground",
  confirmed: "bg-success/15 text-success dark:bg-success/20",
  cancelled: "bg-muted text-muted-foreground",
  no_show: "bg-destructive/10 text-destructive dark:bg-destructive/20",
};

export function StatusBadge({ status, className }: { status: RequestStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn("border-transparent", STYLE[status], className)}>
      {LABEL[status]}
    </Badge>
  );
}
