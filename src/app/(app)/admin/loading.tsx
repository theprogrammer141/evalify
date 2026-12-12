import {
  ListRowsSkeleton,
  PageHeaderSkeleton,
  Skeleton,
} from "@/components/ui/skeleton";

export default function AdminLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading administrator workspace"
      className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 sm:py-12"
      role="status"
    >
      <PageHeaderSkeleton withAction={false} />
      <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-3 h-7 w-48" />
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-11 w-full rounded-lg" />
        </div>
      </div>
      <ListRowsSkeleton rows={5} />
      <span className="sr-only">Loading accounts</span>
    </div>
  );
}
