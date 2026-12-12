import {
  MetricStripSkeleton,
  PageHeaderSkeleton,
  Skeleton,
} from "@/components/ui/skeleton";

export default function ImportsLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading bulk import workspace"
      className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-12"
      role="status"
    >
      <PageHeaderSkeleton />
      <MetricStripSkeleton count={3} />
      <div className="rounded-2xl border border-border bg-card p-6 space-y-5">
        <div className="flex gap-3">
          <Skeleton className="h-10 w-48 rounded-lg" />
          <Skeleton className="h-10 w-56 rounded-lg" />
        </div>
        <Skeleton className="h-44 w-full rounded-xl" />
      </div>
      <span className="sr-only">Loading bulk import</span>
    </div>
  );
}
