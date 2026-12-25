import { LogOut } from "lucide-react";
import { logout } from "@/lib/actions";
import { Button } from "@/components/ui/button";
import { LiveIndicator } from "@/components/live-indicator";
import { ThemeToggle } from "@/components/theme-toggle";
import { BottomTabs, MobileTitle, SidebarNav } from "./nav";

export function AppShell({ children, user }: { children: React.ReactNode; user: string }) {
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r bg-sidebar px-3 py-4 md:flex">
        <div className="mb-6 flex items-center gap-2.5 px-3">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground" aria-hidden>
            <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2.5v11M2.5 8h11" />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">Clinic Console</p>
            <p className="text-xs text-muted-foreground">WhatsApp fleet</p>
          </div>
        </div>
        <SidebarNav />
        <div className="mt-auto flex flex-col gap-1 px-1">
          <div className="px-2 pb-2">
            <LiveIndicator />
          </div>
          <ThemeToggle />
          <form action={logout}>
            <Button type="submit" variant="ghost" size="sm" className="w-full justify-start px-2 text-muted-foreground">
              <LogOut className="size-4" aria-hidden />
              <span className="truncate">Sign out ({user})</span>
            </Button>
          </form>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-12 items-center justify-between border-b bg-background/95 px-4 backdrop-blur md:hidden">
          <MobileTitle />
          <div className="flex items-center gap-1">
            <LiveIndicator compact />
            <ThemeToggle compact />
            <form action={logout}>
              <Button type="submit" variant="ghost" size="icon" aria-label="Sign out">
                <LogOut className="size-4" aria-hidden />
              </Button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-4 md:px-8 md:pb-10 md:pt-8">{children}</main>
      </div>
      <BottomTabs />
    </div>
  );
}
