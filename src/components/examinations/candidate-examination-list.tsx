import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AttemptEntry } from "@/components/candidate/attempt-entry";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

type CandidateExamination = {
  id: string;
  title: string;
  instructions: string;
  startsAt: Date | string;
  endsAt: Date | string;
  durationMinutes: number;
  enrolledAt: Date | string;
  availability: "upcoming" | "ongoing" | "completed";
  questionCount: number;
  totalMarks: number;
};

const stateLabels = {
  upcoming: "Upcoming",
  ongoing: "Available now",
  completed: "Availability ended",
} as const;

const stateVariants = {
  upcoming: "primary",
  ongoing: "success",
  completed: "neutral",
} as const;

function formatSchedule(value: Date | string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

export function CandidateExaminationDetail({
  examination,
}: {
  examination: CandidateExamination;
}) {
  return (
    <div className="space-y-6">
      <Link
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        href="/candidate"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to your examinations
      </Link>

      <Card className="p-6 sm:p-9">
        <header className="border-b border-border pb-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Assigned examination
          </p>
          <div className="mt-2.5 flex flex-wrap items-start justify-between gap-4">
            <h1 className="max-w-3xl break-words font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              {examination.title}
            </h1>
            <Badge
              dot={examination.availability === "ongoing"}
              pulse={examination.availability === "ongoing"}
              variant={stateVariants[examination.availability]}
            >
              {stateLabels[examination.availability]}
            </Badge>
          </div>
        </header>

        <dl className="grid gap-4 border-b border-border py-6 sm:grid-cols-2">
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 p-4">
            <dt className="text-xs font-medium text-muted-foreground">
              Available from (UTC)
            </dt>
            <dd className="mt-1.5 text-sm font-semibold text-foreground sm:text-base">
              {formatSchedule(examination.startsAt)}
            </dd>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 p-4">
            <dt className="text-xs font-medium text-muted-foreground">
              Available until (UTC)
            </dt>
            <dd className="mt-1.5 text-sm font-semibold text-foreground sm:text-base">
              {formatSchedule(examination.endsAt)}
            </dd>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 p-4">
            <dt className="text-xs font-medium text-muted-foreground">
              Examination duration
            </dt>
            <dd className="mt-1.5 text-sm font-semibold text-foreground sm:text-base">
              {examination.durationMinutes} minutes
            </dd>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 p-4">
            <dt className="text-xs font-medium text-muted-foreground">
              Question set
            </dt>
            <dd className="mt-1.5 text-sm font-semibold text-foreground sm:text-base">
              {examination.questionCount} questions · {examination.totalMarks}{" "}
              marks
            </dd>
          </div>
        </dl>

        <section className="py-6">
          <h2 className="font-heading text-xl font-semibold tracking-tight">
            Instructions
          </h2>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-foreground/90 sm:text-base">
            {examination.instructions}
          </p>
        </section>

        <AttemptEntry
          available={examination.availability === "ongoing"}
          examinationId={examination.id}
        />
      </Card>
    </div>
  );
}
