import Link from "next/link";
import { ArrowUpRight, CalendarDays, Mail, Radio } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StaggerGroup, StaggerItem } from "@/components/ui/motion";
import { requirePageRole } from "@/lib/auth/authorization";
import { listAdminMonitorableExaminations } from "@/lib/monitoring/service";

export const instant = false;

function formatSchedule(value: Date) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value);
}

export default async function AdminExaminationsPage() {
  const user = await requirePageRole("ADMIN");
  const examinations = await listAdminMonitorableExaminations();

  return (
    <AppShell user={user}>
      <div className="space-y-8">
        <header className="border-b border-border pb-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Administrator workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Examination monitoring
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Open live operational records and candidate progress for published
            examinations across the platform.
          </p>
        </header>

        {examinations.length > 0 ? (
          <StaggerGroup className="space-y-3">
            {examinations.map((examination) => (
              <StaggerItem key={examination.id}>
                <Link
                  className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  href={`/examiner/examinations/${examination.id}/monitor`}
                >
                  <Card
                    className="group grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-6"
                    interactive
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="truncate font-heading text-lg font-semibold text-foreground group-hover:text-primary sm:text-xl">
                          {examination.title}
                        </h2>
                        <Badge dot pulse variant="primary">
                          Published
                        </Badge>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground sm:text-sm">
                        <span className="inline-flex items-center gap-1.5">
                          <Mail aria-hidden="true" className="size-3.5" />
                          Examiner {examination.examinerEmail}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays aria-hidden="true" className="size-3.5" />
                          {formatSchedule(examination.startsAt)} UTC –{" "}
                          {formatSchedule(examination.endsAt)} UTC
                        </span>
                      </div>
                    </div>
                    <span className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-surface-muted/60 px-3.5 text-sm font-medium text-foreground transition-colors group-hover:border-primary/40 group-hover:bg-primary-subtle group-hover:text-primary">
                      Open monitoring
                      <ArrowUpRight
                        aria-hidden="true"
                        className="size-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                      />
                    </span>
                  </Card>
                </Link>
              </StaggerItem>
            ))}
          </StaggerGroup>
        ) : (
          <EmptyState
            description="No published examinations are currently available to monitor."
            icon={Radio}
            title="No published examinations"
          />
        )}
      </div>
    </AppShell>
  );
}
