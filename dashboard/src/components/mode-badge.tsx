import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ConversationMode } from "@/lib/types";

export function ModeBadge({ mode, emergency, className }: { mode: ConversationMode; emergency?: boolean; className?: string }) {
  if (emergency) {
    return (
      <Badge className={cn("bg-destructive text-destructive-foreground border-transparent", className)}>Emergency</Badge>
    );
  }
  if (mode === "human") {
    return <Badge className={cn("bg-warning text-warning-foreground border-transparent", className)}>Human</Badge>;
  }
  return (
    <Badge variant="secondary" className={cn("text-muted-foreground", className)}>
      Bot
    </Badge>
  );
}
