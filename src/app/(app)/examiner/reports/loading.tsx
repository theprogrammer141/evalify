import {
  ListRowsSkeleton,
  MetricStripSkeleton,
  PageHeaderSkeleton,
} from "@/components/ui/skeleton";

export default function ReportsLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading reports"
      className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-12"
      role="status"
    >
      <PageHeaderSkeleton />
      <MetricStripSkeleton count={4} />
      <ListRowsSkeleton rows={4} />
      <span className="sr-only">Loading reports</span>
    </div>
  );
}
