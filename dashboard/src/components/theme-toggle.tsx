"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

const ORDER = ["system", "light", "dark"] as const;
const LABEL = { system: "System theme", light: "Light theme", dark: "Dark theme" } as const;

const noop = () => () => {};
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

/** DB-075: cycles system -> light -> dark; next-themes persists the choice in localStorage. */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();
  const current = (ORDER.includes(theme as never) ? theme : "system") as (typeof ORDER)[number];
  const Icon = !hydrated || current === "system" ? Monitor : current === "light" ? Sun : Moon;
  const next = ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!;
  // Theme is only known on the client; keep server and first client render identical.
  const label = hydrated ? `${LABEL[current]}. Switch to ${LABEL[next].toLowerCase()}` : "Change theme";
  const title = hydrated ? `Switch to ${LABEL[next].toLowerCase()}` : "Change theme";
  return (
    <Button
      type="button"
      variant="ghost"
      size={compact ? "icon" : "sm"}
      className={compact ? "" : "w-full justify-start px-2 text-muted-foreground"}
      onClick={() => setTheme(next)}
      aria-label={label}
      title={title}
    >
      <Icon className="size-4" aria-hidden />
      {compact ? null : <span suppressHydrationWarning>{hydrated ? LABEL[current] : "Theme"}</span>}
    </Button>
  );
}
