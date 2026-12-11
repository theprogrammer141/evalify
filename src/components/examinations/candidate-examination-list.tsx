import Link from "next/link";
import { AttemptEntry } from "@/components/candidate/attempt-entry";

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
    <div className="space-y-8">
      <Link
        className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        href="/candidate"
      >
        Back to your examinations
      </Link>

      <article className="border border-border bg-card p-5 sm:p-9">
        <header className="border-b border-border pb-7">
          <p className="text-sm font-medium text-muted-foreground">
            Assigned examination
          </p>
          <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
            <h1 className="max-w-3xl break-words font-heading text-4xl tracking-tight sm:text-5xl">
              {examination.title}
            </h1>
            <span className="border border-border px-3 py-2 text-sm font-medium">
              {stateLabels[examination.availability]}
            </span>
          </div>
        </header>

        <dl className="grid gap-x-8 gap-y-6 border-b border-border py-7 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">
              Available from (UTC)
            </dt>
            <dd className="mt-2 text-base font-medium">
              {formatSchedule(examination.startsAt)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">
              Available until (UTC)
            </dt>
            <dd className="mt-2 text-base font-medium">
              {formatSchedule(examination.endsAt)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">
              Examination duration
            </dt>
            <dd className="mt-2 text-base font-medium">
              {examination.durationMinutes} minutes
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Question set</dt>
            <dd className="mt-2 text-base font-medium">
              {examination.questionCount} questions · {examination.totalMarks}{" "}
              marks
            </dd>
          </div>
        </dl>

        <section className="py-7">
          <h2 className="font-heading text-2xl">Instructions</h2>
          <p className="mt-4 whitespace-pre-wrap text-base leading-7">
            {examination.instructions}
          </p>
        </section>

        <AttemptEntry
          available={examination.availability === "ongoing"}
          examinationId={examination.id}
        />
      </article>
    </div>
  );
}