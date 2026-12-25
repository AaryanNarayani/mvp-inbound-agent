import { LogOut } from "lucide-react";
import { logout } from "@/lib/actions";
import { Button } from "@/components/ui/button";
import { LiveIndicator } from "@/components/live-indicator";
import { BottomTabs, SidebarNav } from "./nav";

export function AppShell({ children, user }: { children: React.ReactNode; user: string }) {
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r bg-sidebar px-3 py-4 md:flex">
        <div className="mb-6 px-3">
          <p className="text-sm font-semibold">Clinic Console</p>
          <p className="text-xs text-muted-foreground">WhatsApp fleet</p>
        </div>
        <SidebarNav />
        <div className="mt-auto flex flex-col gap-3 px-3">
          <LiveIndicator />
          <form action={logout}>
            <Button type="submit" variant="ghost" size="sm" className="w-full justify-start px-0 text-muted-foreground">
              <LogOut className="size-4" aria-hidden />
              Sign out ({user})
            </Button>
          </form>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b px-4 py-3 md:hidden">
          <p className="text-sm font-semibold">Clinic Console</p>
          <div className="flex items-center gap-3">
            <LiveIndicator />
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
