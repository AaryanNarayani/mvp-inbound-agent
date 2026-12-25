import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Clinic Console</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sign in to see bookings and handoffs.</p>
        <LoginForm next={next ?? "/"} />
      </div>
    </main>
  );
}
