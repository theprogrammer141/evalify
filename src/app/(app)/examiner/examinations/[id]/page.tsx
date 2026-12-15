import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, ArrowLeft, FlaskConical, Radio, Upload } from "lucide-react";
import { z } from "zod";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ExaminationContents,
  ExaminationSettingsForm,
} from "@/components/examinations/examination-setup";
import { requirePageRole } from "@/lib/auth/authorization";
import {
  getExaminerExamination,
  listQuestionBank,
} from "@/lib/examinations/service";

export const instant = false;

type PageProps = { params: Promise<{ id: string }> };

const stateLabels = {
  draft: "Draft",
  upcoming: "Upcoming",
  ongoing: "Ongoing",
  completed: "Completed",
} as const;

const stateVariants = {
  draft: "neutral",
  upcoming: "primary",
  ongoing: "success",
  completed: "outline",
} as const;

export default async function ExaminationPage({ params }: PageProps) {
  const user = await requirePageRole("EXAMINER");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [examination, questionBank] = await Promise.all([
    getExaminerExamination(user.id, id),
    listQuestionBank(user.id),
  ]);
  if (!examination) notFound();
  const isMutableForImports =
    examination.status !== "COMPLETED" && examination.closesAt > new Date();

  return (
    <AppShell user={user}>
      <div className="space-y-8">
        <header className="rounded-2xl border border-border bg-card p-6 shadow-2xs sm:p-8">
          <Link
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            href="/examiner"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to examinations
          </Link>

          <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                Examination setup
              </p>
              <h1 className="mt-1.5 break-words font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
                {examination.title}
              </h1>
            </div>
            <Badge
              dot={examination.availability === "ongoing"}
              pulse={examination.availability === "ongoing"}
              variant={stateVariants[examination.availability]}
            >
              {stateLabels[examination.availability]}
            </Badge>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-border pt-6 sm:grid-cols-4">
            <div className="rounded-xl border border-border/70 bg-surface-muted/45 px-4 py-3">
              <p className="text-xs text-muted-foreground">Questions</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {examination.questionCount}
              </p>
            </div>
            <div className="rounded-xl border border-border/70 bg-surface-muted/45 px-4 py-3">
              <p className="text-xs text-muted-foreground">Total marks</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {examination.totalMarks}
              </p>
            </div>
            <div className="rounded-xl border border-border/70 bg-surface-muted/45 px-4 py-3">
              <p className="text-xs text-muted-foreground">Candidates</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {examination.candidateCount}
              </p>
            </div>
            <div className="rounded-xl border border-border/70 bg-surface-muted/45 px-4 py-3">
              <p className="text-xs text-muted-foreground">Duration</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {examination.durationMinutes} min
              </p>
            </div>
          </div>

          {examination.status !== "DRAFT" ||
          isMutableForImports ||
          examination.questionCount > 0 ? (
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              {examination.status === "PUBLISHED" ? (
                <Button asChild>
                  <Link href={`/examiner/examinations/${examination.id}/monitor`}>
                    <Radio aria-hidden="true" className="size-4" />
                    Open monitoring
                  </Link>
                </Button>
              ) : null}
              {examination.questionCount > 0 ? (
                <Button asChild variant="outline">
                  <Link href={`/examiner/examinations/${examination.id}/sandbox`}>
                    <FlaskConical aria-hidden="true" className="size-4" />
                    Preview in sandbox
                  </Link>
                </Button>
              ) : null}
              {examination.status !== "DRAFT" ? (
                <Button asChild variant="outline">
                  <Link
                    href={`/examiner/analytics?examinationId=${examination.id}`}
                  >
                    <Activity aria-hidden="true" className="size-4" />
                    Question analytics
                  </Link>
                </Button>
              ) : null}
              {isMutableForImports ? (
                <>
                  <Button asChild variant="outline">
                    <Link
                      href={`/examiner/imports?type=QUESTIONS&examinationId=${examination.id}`}
                    >
                      <Upload aria-hidden="true" className="size-4" />
                      Bulk import questions
                    </Link>
                  </Button>
                  <Button asChild variant="outline">
                    <Link
                      href={`/examiner/imports?type=CANDIDATES&examinationId=${examination.id}`}
                    >
                      <Upload aria-hidden="true" className="size-4" />
                      Bulk import candidates
                    </Link>
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </header>

        <ExaminationSettingsForm examination={examination} />
        <ExaminationContents
          examination={examination}
          questionBank={questionBank}
        />
      </div>
    </AppShell>
  );
}
