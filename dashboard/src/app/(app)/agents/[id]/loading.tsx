import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-56" />
      </div>
      <Skeleton className="h-8 w-56" />
      <div className="grid min-h-[60dvh] gap-4 md:grid-cols-[20rem_1fr] md:gap-0 md:overflow-hidden md:rounded-lg md:border md:bg-card">
        <div className="flex flex-col gap-3 p-3 md:border-r">
          <Skeleton className="h-8" />
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-8 rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-48" />
              </div>
            </div>
          ))}
        </div>
        <div className="hidden md:block" />
      </div>
    </div>
  );
}
