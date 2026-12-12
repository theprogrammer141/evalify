import type * as React from "react";
import { cn } from "@/lib/utils";

export function Skeleton({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      className={cn("evalify-skeleton rounded-lg", className)}
      {...props}
    />
  );
}

export function PageHeaderSkeleton({
  withAction = true,
}: {
  withAction?: boolean;
}) {
  return (
    <div className="flex flex-col justify-between gap-6 border-b border-border pb-8 md:flex-row md:items-end">
      <div className="space-y-3">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-10 w-64 sm:w-80" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
      {withAction ? (
        <div className="flex gap-3">
          <Skeleton className="h-10 w-36 rounded-lg" />
          <Skeleton className="h-10 w-40 rounded-lg" />
        </div>
      ) : null}
    </div>
  );
}

export function MetricStripSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div
      className={cn(
        "grid gap-4",
        count === 4 ? "grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3",
      )}
    >
      {Array.from({ length: count }).map((_, index) => (
        <div
          className="rounded-2xl border border-border bg-card p-5"
          key={index}
        >
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-3 h-8 w-16" />
        </div>
      ))}
    </div>
  );
}

export function ListRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, index) => (
        <div
          className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center"
          key={index}
        >
          <div className="space-y-2.5 sm:w-2/3">
            <div className="flex items-center gap-3">
              <Skeleton className="h-6 w-52" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-4 w-44" />
          </div>
          <div className="flex items-center gap-4">
            <Skeleton className="h-9 w-28 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function WorkspaceSkeleton({
  metrics = 3,
  rows = 4,
}: {
  metrics?: number;
  rows?: number;
}) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading workspace"
      className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-12"
      role="status"
    >
      <PageHeaderSkeleton />
      {metrics > 0 ? <MetricStripSkeleton count={metrics} /> : null}
      <ListRowsSkeleton rows={rows} />
      <span className="sr-only">Loading page</span>
    </div>
  );
}
