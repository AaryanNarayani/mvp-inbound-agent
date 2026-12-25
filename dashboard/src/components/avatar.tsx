import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Initials avatar; a bare number shows "#". */
export function Avatar({ name, className, tone = "default" }: { name: string | null | undefined; className?: string; tone?: "default" | "destructive" | "warning" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 select-none items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground",
        tone === "destructive" && "bg-destructive/15 text-destructive",
        tone === "warning" && "bg-warning/20 text-warning-foreground dark:text-warning",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
