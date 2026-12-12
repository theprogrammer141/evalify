import Link from "next/link";
import {
  ArrowUpRight,
  CalendarDays,
  CirclePlus,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  FileEdit,
  FileSpreadsheet,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StaggerGroup, StaggerItem } from "@/components/ui/motion";

type ExaminationSummary = {
  id: string;
  title: string;
  startsAt: Date | string;
  endsAt: Date | string;
  durationMinutes: number;
  availability: "draft" | "upcoming" | "ongoing" | "completed";
  questionCount: number;
  candidateCount: number;
  totalMarks: number;
};

const stateLabels: Record<ExaminationSummary["availability"], string> = {
  draft: "Draft",
  upcoming: "Upcoming",
  ongoing: "Ongoing",
  completed: "Completed",
};

const stateVariants: Record<
  ExaminationSummary["availability"],
  "neutral" | "primary" | "success" | "outline"
> = {
  draft: "neutral",
  upcoming: "primary",
  ongoing: "success",
  completed: "outline",
};

function formatSchedule(value: Date | string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

export function ExaminerDashboard({
  examinations,
}: {
  examinations: ExaminationSummary[];
}) {
  const draftCount = examinations.filter(
    (examination) => examination.availability === "draft",
  ).length;
  const publishedCount = examinations.length - draftCount;
  const candidateCount = examinations.reduce(
    (total, examination) => total + examination.candidateCount,
    0,
  );

  return (
    <div className="space-y-10">
      <section className="flex flex-col justify-between gap-6 border-b border-border pb-8 md:flex-row md:items-end">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Examiner workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Examination setup
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Prepare question sets, schedule availability windows, and enroll
            candidates before publishing an examination.
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <Button asChild size="lg" variant="outline">
            <Link href="/examiner/evaluations">
              <ClipboardCheck aria-hidden="true" className="size-4" />
              Evaluation queue
            </Link>
          </Button>
          <Button asChild size="lg">
            <Link href="/examiner/examinations/new">
              <CirclePlus aria-hidden="true" className="size-4" />
              Create examination
            </Link>
          </Button>
        </div>
      </section>

      <section
        aria-label="Examination overview"
        className="grid gap-4 sm:grid-cols-3"
      >
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Examinations
            </p>
            <FileSpreadsheet
              aria-hidden="true"
              className="size-4 text-primary"
            />
          </div>
          <p className="mt-2 font-heading text-3xl font-semibold tabular-nums">
            {examinations.length}
          </p>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Drafts to review
            </p>
            <FileEdit
              aria-hidden="true"
              className="size-4 text-warning"
            />
          </div>
          <p className="mt-2 font-heading text-3xl font-semibold tabular-nums">
            {draftCount}
          </p>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Enrolled places
            </p>
            <Users aria-hidden="true" className="size-4 text-success" />
          </div>
          <p className="mt-2 font-heading text-3xl font-semibold tabular-nums">
            {candidateCount}
          </p>
        </Card>
      </section>

      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-heading text-2xl font-semibold tracking-tight">
              Your examinations
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {publishedCount} published · {draftCount} in draft
            </p>
          </div>
          <Button asChild size="sm" variant="ghost">
            <Link href="/examiner/questions">
              <ClipboardList aria-hidden="true" className="size-4" />
              Open question bank
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </Link>
          </Button>
        </div>

        {examinations.length === 0 ? (
          <EmptyState
            action={
              <Button asChild>
                <Link href="/examiner/examinations/new">
                  <CirclePlus aria-hidden="true" className="size-4" />
                  Start a draft
                </Link>
              </Button>
            }
            description="Create a draft to add its instructions and schedule. Then build the question set and enroll its candidates."
            icon={FileSpreadsheet}
            title="No examinations yet"
          />
        ) : (
          <StaggerGroup className="space-y-3">
            {examinations.map((examination) => (
              <StaggerItem key={examination.id}>
                <Link
                  className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  href={`/examiner/examinations/${examination.id}`}
                >
                  <Card
                    className="group grid gap-5 p-5 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center sm:px-6"
                    interactive
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="truncate font-heading text-lg font-semibold text-foreground transition-colors group-hover:text-primary sm:text-xl">
                          {examination.title}
                        </h3>
                        <Badge
                          dot={examination.availability === "ongoing"}
                          pulse={examination.availability === "ongoing"}
                          variant={stateVariants[examination.availability]}
                        >
                          {stateLabels[examination.availability]}
                        </Badge>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:text-sm">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays
                            aria-hidden="true"
                            className="size-3.5"
                          />
                          {formatSchedule(examination.startsAt)} UTC
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Clock3 aria-hidden="true" className="size-3.5" />
                          {examination.durationMinutes} min
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3 rounded-xl bg-surface-muted/50 px-4 py-2.5 text-center sm:bg-transparent sm:px-0 sm:py-0 sm:text-right">
                      <span>
                        <strong className="block text-base font-semibold tabular-nums text-foreground">
                          {examination.questionCount}
                        </strong>
                        <span className="text-xs text-muted-foreground">
                          questions
                        </span>
                      </span>
                      <span>
                        <strong className="block text-base font-semibold tabular-nums text-foreground">
                          {examination.candidateCount}
                        </strong>
                        <span className="text-xs text-muted-foreground">
                          candidates
                        </span>
                      </span>
                      <span>
                        <strong className="block text-base font-semibold tabular-nums text-foreground">
                          {examination.totalMarks}
                        </strong>
                        <span className="text-xs text-muted-foreground">
                          marks
                        </span>
                      </span>
                    </div>

                    <ArrowUpRight
                      aria-hidden="true"
                      className="hidden size-5 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary sm:block"
                    />
                  </Card>
                </Link>
              </StaggerItem>
            ))}
          </StaggerGroup>
        )}
      </section>
    </div>
  );
}
