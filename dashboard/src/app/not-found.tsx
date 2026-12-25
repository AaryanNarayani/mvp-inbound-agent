import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-lg font-semibold">Not found</h1>
      <p className="text-sm text-muted-foreground">That page or agent does not exist.</p>
      <Link href="/" className="text-sm underline underline-offset-4">
        Back to overview
      </Link>
    </main>
  );
}
