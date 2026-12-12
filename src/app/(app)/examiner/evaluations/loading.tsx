import {
  ListRowsSkeleton,
  PageHeaderSkeleton,
  Skeleton,
} from "@/components/ui/skeleton";

export default function EvaluationsLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading evaluation queue"
      className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-12"
      role="status"
    >
      <PageHeaderSkeleton withAction={false} />
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_15rem]">
        <Skeleton className="h-11 w-full rounded-lg" />
        <Skeleton className="h-11 w-full rounded-lg" />
      </div>
      <ListRowsSkeleton rows={5} />
      <span className="sr-only">Loading evaluation queue</span>
    </div>
  );
}
