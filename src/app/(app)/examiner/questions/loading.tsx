import {
  ListRowsSkeleton,
  PageHeaderSkeleton,
  Skeleton,
} from "@/components/ui/skeleton";

export default function QuestionsLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading question bank"
      className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-12"
      role="status"
    >
      <PageHeaderSkeleton />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <div className="space-y-4 rounded-2xl border border-border bg-card p-6">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-24 w-full rounded-lg" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-11 w-full rounded-lg" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
          <Skeleton className="h-11 w-36 rounded-lg" />
        </div>
        <ListRowsSkeleton rows={4} />
      </div>
      <span className="sr-only">Loading question bank</span>
    </div>
  );
}
